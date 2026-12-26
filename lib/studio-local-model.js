'use strict';

// The owner's own Mac answers when Venice has no credit left, so that Marketing never stops. The question waits in the
// store, a small worker on the paired Mac takes it, asks Ollama there and brings the answer back. Nothing is opened on
// the Mac: it only calls out, with the pass of the paired computer.
const { randomBytes, randomUUID } = require('node:crypto');
const { digest, sameDigest } = require('./studio-crypto');
const PREFIX = 'local-model:', WORKER = 'local-model-worker', AWAKE = 90000, OLD = 30 * 60000, ROOM = 60000, MOST = 16000;
const problem = (status, code, message) => Object.assign(new Error(message), { status, code, studioSafe: true });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const get = (store, key) => store.recordGet({ namespace: 'job', key });
async function drop(store, key) { try { const row = await get(store, key); if (row) await store.recordDelete({ namespace: 'job', key, version: row.version }); } catch { /* An old question is cleared away with the next one. */ } }
async function awake(store) {
  const worker = await get(store, WORKER);
  if (!(Date.now() - Date.parse(worker?.value.seen_at) < AWAKE)) throw problem(503, 'LOCAL_MODEL_OFFLINE', 'Venice has no credit left, and the model on your Mac cannot be reached.');
}
// The same question has the same key. Whoever runs out of time finds the finished answer at the next try, and so do the
// questions before it, so slow work always gets further and nothing is written twice.
async function ask(messages, { store, signal, max_tokens = 1000, every = 1000 }) {
  await awake(store);
  const text = JSON.stringify(messages); if (Buffer.byteLength(text) > ROOM) throw problem(413, 'LOCAL_MODEL_SIZE', 'This is too long for the model on your Mac.');
  const key = PREFIX + digest(text), old = await get(store, key);
  if (old && (old.value.status === 'failed' || Date.now() - Date.parse(old.value.asked_at) > OLD)) await drop(store, key);
  if (!await get(store, key)) try { await store.recordPut({ namespace: 'job', key, version: null, value: { kind: 'local_model', status: 'queued', messages: text, max_tokens: Math.min(MOST, max_tokens), asked_at: new Date().toISOString() } }); }
  catch (error) { if (error.code !== 'CONFLICT') throw error; }
  for (;;) {
    const row = await get(store, key);
    if (row?.value.status === 'completed') return { text: row.value.text, model: row.value.model };
    if (!row || row.value.status === 'failed') { await drop(store, key); throw problem(502, 'LOCAL_MODEL_FAILED', 'The model on your Mac did not answer.'); }
    if (signal?.aborted) throw problem(504, 'LOCAL_MODEL_SLOW', 'The model on your Mac needs more time.');
    await pause(every);
  }
}
// The worker says that it is there and takes the oldest question. While it works on one it only asks whether anybody
// still waits for that answer, so that an old question never holds up a new one.
async function take(device, value, store) {
  const model = String(value.model || '').slice(0, 120), was = await get(store, WORKER);
  try { await store.recordPut({ namespace: 'job', key: WORKER, version: was?.version || null, value: { kind: 'local_model_worker', device_id: device.key, model, seen_at: new Date().toISOString() } }); }
  catch (error) { if (error.code !== 'CONFLICT') throw error; }
  if (value.busy) { const key = String(value.busy); return { job: null, cancel: !key.startsWith(PREFIX) || !await get(store, key) }; }
  const rows = (await store.recordList({ namespace: 'job', prefix: PREFIX, limit: 50 })).sort((a, b) => Date.parse(a.value.asked_at) - Date.parse(b.value.asked_at));
  for (const row of rows) {
    if (Date.now() - Date.parse(row.value.asked_at) > OLD) { await drop(store, row.key); continue; }
    // It asks for work, so whatever it had taken before is not being worked on: it was started again in between.
    if (row.value.status !== 'queued' && !(row.value.status === 'running' && row.value.device_id === device.key)) continue;
    const claim = randomBytes(24).toString('base64url');
    try { await store.recordPut({ namespace: 'job', key: row.key, version: row.version, value: { ...row.value, status: 'running', device_id: device.key, claim_hash: digest(claim) } }); }
    catch (error) { if (error.code === 'CONFLICT') continue; throw error; }
    return { job: { id: row.key, claim, messages: JSON.parse(row.value.messages), max_tokens: row.value.max_tokens } };
  }
  return { job: null };
}
async function bring(device, value, store) {
  const key = String(value.id || ''), row = key.startsWith(PREFIX) ? await get(store, key) : null;
  // Whoever asked may have given up. Then the answer is not needed any more.
  if (!row) return { accepted: false };
  if (row.value.status !== 'running' || row.value.device_id !== device.key || !sameDigest(row.value.claim_hash, digest(String(value.claim || '')))) throw problem(403, 'DEVICE_FORBIDDEN', 'The job claim is invalid.');
  // An answer that is cut off is none. It would only come back at every try.
  let text = typeof value.text === 'string' ? value.text.slice(0, 50000) : ''; try { JSON.parse(text); } catch { text = ''; }
  const { messages, ...kept } = row.value;
  await store.recordPut({ namespace: 'job', key, version: row.version, value: { ...kept, status: text.trim() ? 'completed' : 'failed', text, model: String(value.model || '').slice(0, 120), finished_at: new Date().toISOString() } });
  return { accepted: true };
}
module.exports = { PREFIX, WORKER, awake, ask, take, bring };
