'use strict';

// What the store has already sent to an address, and who asked it to stop.
// Kept apart from the prospect list, so deleting a prospect or restoring a
// backup never forgets an opt-out and never sends the same step twice.
const { createHash } = require('node:crypto');
const DAY = 86400000;
const STEPS = ['intro', 'followup_1', 'followup_2'];
const LOG = 'outreach-sends';
const problem = (status, code, message) => Object.assign(new Error(message), { status, code, studioSafe: true });
const normal = email => String(email || '').trim().toLowerCase();
const keyFor = email => 'outreach-contact:' + createHash('sha256').update(normal(email)).digest('hex');
const read = (store, key) => store.recordGet({ namespace: 'job', key });
async function write(store, key, row, value) {
  try { return await store.recordPut({ namespace: 'job', key, version: row ? row.version : null, value }); }
  catch (error) {
    if (error.code === 'CONFLICT') throw problem(409, 'OUTREACH_BUSY', 'Another message is being sent. Try this one again in a moment.');
    throw error;
  }
}
async function blocked(store, email) { return (await read(store, keyFor(email)))?.value?.do_not_contact === true; }
async function block(store, email, reason = '') {
  const key = keyFor(email), row = await read(store, key);
  if (row?.value?.do_not_contact === true) return;
  await write(store, key, row, { kind: 'outreach_contact', sends: [], ...row?.value, do_not_contact: true, reason: String(reason).slice(0, 200), blocked_at: new Date().toISOString() });
}
const recent = (row, now) => (row?.value?.sends || []).filter(send => now - Date.parse(send.at) < DAY);
async function sentToday(store, now = Date.now()) { return recent(await read(store, LOG), now).length; }
// Reserve one step before the email leaves. A step whose request failed, was
// cancelled or never started can be claimed again; an uncertain one cannot.
async function claim(store, { email, step, requestId, limit, now = Date.now() }) {
  const at = new Date(now).toISOString(), key = keyFor(email), row = await read(store, key), contact = row?.value || { kind: 'outreach_contact', sends: [] };
  if (contact.do_not_contact === true) throw problem(409, 'DO_NOT_CONTACT', 'This person asked not to be contacted.');
  const sends = contact.sends || [], earlier = sends.find(send => send.step === step);
  if (earlier?.request_id === requestId) return;
  const free = async send => { const job = await read(store, 'marketing-mail:' + send.request_id); return !job || ['failed', 'cancelled'].includes(job.value.status); };
  if (earlier && !await free(earlier)) throw problem(409, 'ALREADY_SENT', 'This message was already sent to this person. Check Gmail Sent.');
  const previous = STEPS[STEPS.indexOf(step) - 1], before = previous && sends.find(send => send.step === previous);
  if (previous && (!before || await free(before))) throw problem(409, 'STEP_ORDER', 'Send the earlier message to this person first.');
  if (before && now - Date.parse(before.at) < 2 * DAY) throw problem(409, 'TOO_SOON', 'Wait at least two days between messages to the same person.');
  const log = await read(store, LOG), others = recent(log, now).filter(send => send.contact !== key || send.step !== step);
  if (others.length >= limit) throw problem(429, 'DAILY_LIMIT', 'You reached the limit of ' + limit + ' outreach emails in 24 hours. The rest stay in the queue.');
  await write(store, LOG, log, { kind: 'outreach_sends', sends: [...others, { contact: key, step, at }] });
  await write(store, key, row, { ...contact, sends: [...sends.filter(send => send.step !== step), { step, request_id: requestId, at }] });
}
module.exports = { STEPS, blocked, block, sentToday, claim };
