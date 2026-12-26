'use strict';

// What the store has already sent to an address, and who asked it to stop.
// Kept apart from the prospect list, so deleting a prospect or restoring a
// backup never forgets an opt-out and never sends the same step twice.
const { createHash } = require('node:crypto');
const DAY = 86400000;
const STEPS = ['intro', 'followup_1', 'followup_2'];
const LOG = 'outreach-sends';
// The worker clears finished mailbox requests away after seven days at least.
const KNOWN = 6 * DAY;
const THEIR_CHOICE = 'This person asked us to stop. Only they can start again, by writing to us.';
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
// Who put the mark there, read from the saved reason: the owner, the AI's reading of a plain no, or the person.
// A reason nobody knows counts as the person's own choice.
const setBy = reason => /^set by the owner\b/i.test(reason) ? 'owner' : /^said no\b/i.test(reason) ? 'no' : 'them';
async function mark(store, email) { const value = (await read(store, keyFor(email)))?.value; return value?.do_not_contact === true ? setBy(String(value.reason || '')) : ''; }
async function block(store, email, reason = '') {
  const key = keyFor(email), row = await read(store, key);
  // The person's own request replaces a mark by somebody else, and nothing replaces theirs.
  if (row?.value?.do_not_contact === true && (setBy(String(row.value.reason || '')) === 'them' || setBy(String(reason)) !== 'them')) return;
  await write(store, key, row, { kind: 'outreach_contact', sends: [], ...row?.value, do_not_contact: true, reason: String(reason).slice(0, 200), blocked_at: new Date().toISOString() });
}
async function unblock(store, email) {
  const key = keyFor(email), row = await read(store, key);
  if (row?.value?.do_not_contact !== true) return;
  // Asked again here, because they may have written in the meantime.
  if (setBy(String(row.value.reason || '')) === 'them') throw problem(409, 'THEIR_CHOICE', THEIR_CHOICE);
  await write(store, key, row, { ...row.value, do_not_contact: false, reason: '', unblocked_at: new Date().toISOString() });
}
// When we wrote to this address.
async function sent(store, email) { return ((await read(store, keyFor(email)))?.value?.sends || []).map(send => send.at); }
const recent = (row, now, span = DAY) => (row?.value?.sends || []).filter(send => now - Date.parse(send.at) < span);
async function sentToday(store, now = Date.now()) { return recent(await read(store, LOG), now).length; }
// Reserve one step before the email leaves. A step whose request failed, was
// cancelled or never started can be claimed again; an uncertain one cannot. since counts the limit from that moment on
// instead of over 24 hours.
async function claim(store, { email, step, requestId, limit, since = 0, now = Date.now() }) {
  const at = new Date(now).toISOString(), key = keyFor(email), row = await read(store, key), contact = row?.value || { kind: 'outreach_contact', sends: [] };
  if (contact.do_not_contact === true) throw problem(409, 'DO_NOT_CONTACT', 'This person asked not to be contacted.');
  const sends = contact.sends || [], earlier = sends.find(send => send.step === step);
  if (earlier?.request_id === requestId) return;
  // A missing request proves that nothing left only while it is young. An old one was cleared away, so it counts as sent.
  const free = async send => { const job = await read(store, 'marketing-mail:' + send.request_id); return job ? ['failed', 'cancelled'].includes(job.value.status) : now - Date.parse(send.at) < KNOWN; };
  if (earlier && !await free(earlier)) throw problem(409, 'ALREADY_SENT', 'This message was already sent to this person. Check Gmail Sent.');
  const previous = STEPS[STEPS.indexOf(step) - 1], before = previous && sends.find(send => send.step === previous);
  if (previous && (!before || await free(before))) throw problem(409, 'STEP_ORDER', 'Send the earlier message to this person first.');
  if (before && now - Date.parse(before.at) < 2 * DAY) throw problem(409, 'TOO_SOON', 'Wait at least two days between messages to the same person.');
  // Little more than a day is kept, and only the end of each key, so that hundreds of emails a day fit in this one record.
  const log = await read(store, LOG), others = recent(log, now, 1.1 * DAY).filter(send => !key.includes(send.contact) || send.step !== step);
  if (others.filter(send => since ? Date.parse(send.at) >= since : now - Date.parse(send.at) < DAY).length >= limit) throw problem(429, 'DAILY_LIMIT', 'You reached the limit of ' + limit + ' outreach emails ' + (since ? 'today' : 'in 24 hours') + '. The rest stay in the queue.');
  await write(store, LOG, log, { kind: 'outreach_sends', sends: [...others, { contact: key.slice(-20), step, at }] });
  await write(store, key, row, { ...contact, sends: [...sends.filter(send => send.step !== step), { step, request_id: requestId, at }] });
}
module.exports = { STEPS, KNOWN, THEIR_CHOICE, blocked, block, mark, unblock, sent, sentToday, claim };
