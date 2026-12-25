'use strict';

// Natural speech stays on the trusted server. Kokoro is an open model that Venice runs itself, without keeping the text.
// https://docs.venice.ai/api-reference/endpoint/audio/speech
const { ORIGIN } = require('./studio-provider');
const { ownerHash } = require('./admin-auth');
const charges = require('./studio-compute/service-usage');
const {UUID}=require('./studio-compute/protocol');
const MODEL = charges.voice.model, VOICE = 'am_michael';
const MAX_TEXT = charges.voice.characters, MAX_AUDIO = 24000 * 2 * 60;
const key = env => { const value = typeof env.VENICE_API_KEY === 'string' ? env.VENICE_API_KEY.trim() : ''; return value.length <= 4096 && !/\s/.test(value) ? value : ''; };
const limits = new Map();

function error(status, code, message, retryable = false) {
  return Object.assign(new Error(message), { status, code, retryable, studioSafe: true });
}
function capability(env = process.env) {
  return key(env)
    ? { state: 'ready', provider: 'Venice AI', voice: VOICE, pricing: charges.voice, reason: 'Natural AI voice with device speech recognition. Microphone and speech permissions are required.' }
    : { state: 'needs_connection', reason: 'Natural voice needs the server Venice connection. Keyboard dictation remains available.' };
}
function body(req) {
  if (String(req.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') throw error(415, 'JSON_REQUIRED', 'Send a JSON voice request.');
  let raw;
  try { raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body); }
  catch { throw error(400, 'INVALID_REQUEST', 'This voice request is invalid.'); }
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > 8192) throw error(413, 'REQUEST_TOO_LARGE', 'This voice request is too long.');
  let value; try { value = JSON.parse(raw); } catch { throw error(400, 'INVALID_REQUEST', 'This voice request is invalid.'); }
  if (!value || Array.isArray(value) || typeof value !== 'object' || Object.keys(value).some(name => !['text','model','request_id','session_id','allow_paid','maximum_usd','session_usd'].includes(name)) ||
      typeof value.text !== 'string' || !value.text.trim() || [...value.text].length > MAX_TEXT || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value.text)) {
    throw error(400, 'INVALID_REQUEST', 'Choose a shorter, valid passage to read aloud.');
  }
  return {...value,text:value.text.trim()};
}
function approved(data) {
  const {request_id:request,session_id:group,allow_paid,model,maximum_usd:reserve,session_usd:limit}=data;
  if(typeof request!=='string'||!UUID.test(request)||typeof group!=='string'||!UUID.test(group)||request===group||
      allow_paid!==true||model!==MODEL||reserve!==charges.voice.maximum_usd||!Number.isFinite(limit)||
      limit<reserve||limit>100||Number(limit.toFixed(2))!==limit)
    throw error(409,'VOICE_REVIEW','Review the voice price and session limit before starting paid speech.');
  return {service:'voice',request,group,model,reserve,limit};
}
function reserve(actor, deps) {
  // Per-instance guard for this owner-only endpoint; provider account limits
  // remain responsible for global spend across server instances.
  const buckets = deps.voiceLimits || limits, now = (deps.now || Date.now)(), id = actor.owner_hash;
  const bucket = buckets.get(id) || { started: now, count: 0, active: 0 };
  if (now - bucket.started >= 60000) { bucket.started = now; bucket.count = 0; }
  if (bucket.active >= 2 || bucket.count >= 24) throw error(429, 'VOICE_BUSY', 'Voice is busy. Wait a moment, then resume voice.', true);
  bucket.count++; bucket.active++; buckets.set(id, bucket);
  return () => { bucket.active = Math.max(0, bucket.active - 1); };
}
function providerError(status) {
  if (status === 401) return error(503, 'VOICE_CONNECTION', 'The natural voice connection needs attention. Your written reply is still available.');
  if (status === 403 || status === 404) return error(503, 'VOICE_ACCESS', 'Natural voice is unavailable for the connected account. Your written reply is still available.');
  if (status === 402) return error(503, 'VOICE_CREDITS', 'Natural voice credits are unavailable. Your written reply is still available.');
  if (status === 429) return error(429, 'VOICE_BUSY', 'Natural voice is busy. Wait a moment, then resume voice.', true);
  return error(503, 'VOICE_UNAVAILABLE', 'Natural voice could not connect. Try again or continue in chat.', true);
}
// A streamed WAV can state a wrong length. Read the sound itself and write a header that fits it.
function wav(bytes) {
  let rate = 0;
  if (bytes.length > 44 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WAVE') {
    for (let at = 12; at + 8 <= bytes.length;) {
      const name = bytes.toString('latin1', at, at + 4), size = bytes.readUInt32LE(at + 4), start = at + 8;
      if (name === 'fmt ' && size >= 16 && start + 16 <= bytes.length && [1, 65534].includes(bytes.readUInt16LE(start)) && bytes.readUInt16LE(start + 2) === 1 && bytes.readUInt16LE(start + 14) === 16) rate = bytes.readUInt32LE(start + 4);
      if (name === 'data') {
        const pcm = bytes.subarray(start, Math.min(bytes.length, start + size)), header = Buffer.alloc(44);
        if (rate < 8000 || rate > 48000 || !pcm.length || pcm.length % 2) break;
        if (pcm.length > MAX_AUDIO) throw error(503, 'VOICE_RESPONSE', 'This voice reply was too long. Continue reading it in chat.', true);
        header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVEfmt ', 8);
        header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
        header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
        header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
        return Buffer.concat([header, pcm]);
      }
      at = start + size + size % 2;
    }
  }
  throw providerError();
}
async function synthesize(text, deps, signal, meter, evidence) {
  if (signal.aborted) throw error(499, 'STOPPED', 'Voice was stopped.');
  const late = AbortSignal.timeout(Math.max(1, Math.min(40000, deps.voiceTimeoutMs || 40000)));
  try {
    const request = (deps.fetchImpl || fetch)(ORIGIN + '/api/v1/audio/speech', { method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, late]),
      headers: { Authorization: 'Bearer ' + key(deps.env || process.env), 'Content-Type': 'application/json', Accept: 'audio/wav' },
      body: JSON.stringify({ model: MODEL, voice: VOICE, input: text, response_format: 'wav', streaming: false }) });
    // From here the passage may be billed, whatever comes back.
    meter.dispatch();
    const response = await request;
    if (!response.ok) { void response.body?.cancel().catch(() => {}); throw providerError(response.status); }
    evidence.receipt = charges.voiceReceipt(text);
    const chunks = []; let total = 0;
    for await (const chunk of response.body) {
      total += chunk.length; if (total > MAX_AUDIO + 4096) throw error(503, 'VOICE_RESPONSE', 'This voice reply was too long. Continue reading it in chat.', true);
      chunks.push(chunk);
    }
    return wav(Buffer.concat(chunks, total));
  } catch (caught) {
    if (caught?.studioSafe) throw caught;
    if (signal.aborted) throw error(499, 'STOPPED', 'Voice was stopped.');
    throw late.aborted ? error(504, 'VOICE_TIMEOUT', 'Natural voice took too long. Tap the microphone to try again.', true) : providerError();
  }
}
async function handle(req, res, params, deps = {}) {
  const env = deps.env || process.env, actor = deps.actor;
  res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Vary', 'Cookie');
  let release, controller, meter;
  const evidence={};
  const abort = () => controller?.abort();
  const disconnect = () => { if (!res.writableEnded) abort(); };
  try {
    // admin-studio authenticates Origin, CSRF and session before delegation.
    // Keep this handler closed if it is ever called another way.
    if (!actor || actor.method !== 'session' || actor.role !== 'ADMIN' || actor.actor_role !== 'ADMIN' || actor.impersonating || actor.owner_hash !== ownerHash(env)) throw error(403, 'ACCESS_DENIED', 'Sign in to your ADMIN workspace to use voice.');
    if (req.method === 'GET' && params.get('studio') === 'voice_status') return res.status(200).json(capability(env));
    if (req.method !== 'POST' || params.get('studio') !== 'voice_speech') { res.setHeader('Allow', 'POST'); throw error(405, 'METHOD_NOT_ALLOWED', 'Use POST for voice playback.'); }
    const data = body(req);
    if (!key(env)) throw error(503, 'VOICE_NOT_CONFIGURED', 'Natural voice is not connected yet. Continue in chat until the Venice connection is available.');
    const quote=approved(data);
    release = reserve(actor, deps); controller = new AbortController();
    req.on?.('aborted', abort); res.on?.('close', disconnect); deps.signal?.addEventListener('abort', abort, { once: true });
    if (req.aborted || deps.signal?.aborted) abort();
    meter=await charges.begin(deps.db||require('./inventory-db').inventoryDb(),actor,quote);
    const audio = await synthesize(data.text, deps, controller.signal, meter, evidence);
    await meter.finish(evidence.receipt,true,audio.length);
    if (controller.signal.aborted || res.destroyed || res.writableEnded) return;
    res.status(200); res.setHeader('Content-Type', 'audio/wav'); res.setHeader('Content-Length', String(audio.length));
    res.setHeader('X-Studio-Voice', VOICE); return res.end(audio);
  } catch (caught) {
    if(meter)await meter.finish(evidence.receipt,false).catch(()=>{});
    if (res.destroyed || res.writableEnded) return;
    const failure = caught?.code==='BUDGET_EXCEEDED' ? error(409,'VOICE_LIMIT','This passage would exceed your Studio or voice session limit. Review spending before continuing.') :
      caught?.code==='CONFLICT'?error(409,'VOICE_REVIEW','This voice request was used or its approval expired. Review voice settings.') :
      caught?.studioSafe ? caught : providerError();
    if (failure.status === 429) res.setHeader('Retry-After', '5');
    return res.status(failure.status).json({ error: failure.message, code: failure.code, retryable: failure.retryable === true });
  } finally {
    req.removeListener?.('aborted', abort); res.removeListener?.('close', disconnect); deps.signal?.removeEventListener('abort', abort); release?.();
  }
}
module.exports = { handle, capability, MODEL, VOICE, MAX_TEXT, MAX_AUDIO };
