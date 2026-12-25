'use strict';

// The personal join link that the Instagram assistant gives out. It opens the
// affiliate page and shows the owner who looked and who signed up.
const brand = require('../config/brand.json');
const { measurableVisit } = require('./partner-program');
const NAME = 'md_join', DAYS = 30, TOKEN = /^[a-z0-9]{10}$/;
const PEOPLE = 'ap_marketing_dm_people', EVENTS = 'ap_marketing_dm_events';
async function person(db, token) {
  const { data, error } = await db.from(PEOPLE).select('*').eq('link_token', token).maybeSingle();
  return error ? null : data;
}
// Counts once, and never in the way: a failure here must not stop the visit or the sign-up.
async function mark(db, token, column, kind, change = {}) {
  const at = new Date().toISOString(), { data } = await db.from(PEOPLE).update({ [column]: at, ...change }).eq('link_token', token).is(column, null).select('ig_user_id,participant_id').maybeSingle();
  if (data) await db.from(EVENTS).insert({ ig_user_id: data.ig_user_id, participant_id: data.participant_id, kind, detail: {} });
}
async function open(req, res, token, deps = {}) {
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Robots-Tag', 'noindex'); res.setHeader('Location', brand.origin + '/affiliates');
  if (!['GET', 'HEAD'].includes(req.method)) { res.setHeader('Allow', 'GET, HEAD'); return res.status(405).json({ error: 'Method not allowed.' }); }
  // Instagram opens every link once to draw its preview. That is not a visit.
  if (req.method === 'GET' && TOKEN.test(token || '') && measurableVisit(req.headers || {}, { count_start: true })) try {
    const db = deps.db || require('./inventory-db').inventoryDb();
    if (await person(db, token)) {
      await mark(db, token, 'link_clicked_at', 'link_opened');
      res.setHeader('Set-Cookie', NAME + '=' + token + '; Max-Age=' + DAYS * 86400 + '; Path=/; Secure; HttpOnly; SameSite=Lax');
    }
  } catch { /* The page still opens. */ }
  return res.status(302).end();
}
async function joined(db, header) {
  const token = String(header || '').split(';').map(part => part.trim()).find(part => part.startsWith(NAME + '='))?.slice(NAME.length + 1);
  if (!TOKEN.test(token || '')) return;
  try {
    const found = await person(db, token);
    if (found) await mark(db, token, 'joined_at', 'joined', found.mode === 'stopped' ? {} : { stage: 'joined', draft: '', note: '', version: found.version + 1 });
  } catch { /* Their affiliate account is already open. */ }
}
module.exports = { open, joined };
