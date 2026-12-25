'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const outreach = require('../lib/affiliate-outreach');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const clone = value => JSON.parse(JSON.stringify(value));
const settle = async (ms = 450) => { await new Promise(resolve => setTimeout(resolve, ms)); };
const day = add => { const date = new Date(); date.setDate(date.getDate() + add); return date.toLocaleDateString('en-CA'); };
const base = (id, extra) => ({ id, name: id, platform: 'Other', stage: 'Drafted', affiliate: true, source_url: 'https://' + id + '.example.org/', created: '', updated: '', ...extra });
const draft = { draft: 'Hello, would you like to join?', draft_subject: 'Affiliate program' };
async function page(t, leads = [], answers = {}, settings = { address: '1 Example Street, Albuquerque, NM 87101', daily_limit: 20 }) {
  const calls = [], errors = [], dom = new JSDOM(read('admin-marketing.html'), { url: 'https://www.moleculedept.com/admin-marketing.html', runScripts: 'outside-only' }), { window } = dom;
  let workspace = { leads: clone(leads), messages: [], style: 'Short.', outreach: settings }, revision = 0;
  window.structuredClone = clone; window.confirm = () => true; window.open = url => { calls.push({ action: 'open', url }); return null; };
  Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async text => { calls.push({ action: 'copy', text }); } } });
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; }; window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  window.addEventListener('error', event => errors.push(event.message));
  const handle = body => {
    if (!body) return { authenticated: true, workspace, revision, engine: { available: true, search_available: true }, email: { connected: true, sending_enabled: true }, instagram: { connected: false }, instagram_messages: [],
      outreach: { offer: outreach.offer(), audiences: [{ id: 'science', name: 'Educators' }], sent_today: 0, daily_limit: 20, company: 'XYZ Holdings LLC', questions: ['Where can a laboratory buy BPC-157?'], visibility: null } };
    if (answers[body.action]) return answers[body.action](body, calls);
    if (body.action === 'save_workspace') { workspace = clone(body.payload); return { revision: ++revision }; }
    if (body.action === 'affiliate_write') return { message: 'Written for ' + body.name, subject: 'Subject', fit_score: 80, fit_notes: 'Lab work.', risk: 'none' };
    if (body.action === 'affiliate_send') return { sent: true, receipt: { id: 'r1' } };
    if (body.action === 'affiliate_joined') return { partners: [] };
    if (body.action === 'affiliate_stop') return { do_not_contact: true };
    if (body.action === 'email_inbox') return { threads: [] };
    throw Error('Unexpected ' + body.action);
  };
  window.PureAdminAuth = { authenticated: true, bindForm(options) { Promise.resolve().then(() => options.onAuthenticated()); }, async fetch(url, options = {}) {
    const body = options.body ? JSON.parse(options.body) : null; if (body) calls.push(body);
    try { return new Response(JSON.stringify(handle(body)), { status: 200 }); } catch (error) { return new Response(JSON.stringify({ error: error.message }), { status: 409 }); }
  } };
  window.eval(read('admin-outreach.js')); window.eval(read('admin-visibility.js')); window.eval(read('admin-marketing.js')); await settle(60);
  t.after(() => { window.close(); assert.deepEqual(errors, []); });
  const $ = id => window.document.getElementById('mk-out-' + id);
  return { window, $, calls, of: action => calls.filter(call => call.action === action), saved: () => workspace.leads, messages: () => workspace.messages, text: () => $('queue').textContent,
    press: async (label, root = 'queue', ms) => { const button = [...$(root).querySelectorAll('button')].find(item => item.textContent === label); assert.ok(button, label); assert.equal(button.disabled, false, label); button.click(); await settle(ms); } };
}

test('The queue answers replies first, then follow-ups, then the best new fit', async t => {
  const h = await page(t, [base('low', { ...draft, email: 'l@low.example.org', fit_score: 40 }), base('top', { ...draft, email: 't@top.example.org', fit_score: 90 }),
    base('due', { email: 'd@due.example.org', stage: 'Contacted', step: 1, channel: 'email', followup: day(-1) }), base('soon', { email: 's@soon.example.org', stage: 'Contacted', step: 1, channel: 'email', followup: day(3) }),
    base('reply', { email: 'r@reply.example.org', stage: 'Replied', step: 1, reply_pending: true, reply_snippet: '<b>Tell me more</b>' }), base('stopped', { ...draft, email: 'x@x.example.org', do_not_contact: true }),
    base('gym', { ...draft, email: 'g@gym.example.org', risk: 'human_use' })]);
  assert.equal(h.$('position').textContent, '1 of 4'); assert.match(h.text(), /<b>Tell me more<\/b>/); assert.equal(h.$('queue').querySelector('b'), null);
  await h.press('Later'); assert.match(h.text(), /due/); await h.press('Later'); assert.match(h.text(), /top/); await h.press('Later'); assert.match(h.text(), /low/);
  assert.match(h.$('aside').textContent, /gym/); await h.press('Review anyway', 'aside'); assert.equal(h.$('position').textContent, '1 of 5');
  assert.equal(h.of('affiliate_send').length, 0);
});
test('A reviewed email is saved first, sent once and followed by the next step', async t => {
  let sends = 0; const h = await page(t, [base('ana', { ...draft, email: 'a@ana.example.org', contact_verified: true })], { affiliate_send: () => { if (++sends === 1) throw Error('Delivery is not confirmed.'); return { sent: true, receipt: { id: 'r1' } }; } });
  const text = h.$('queue').querySelector('textarea'); text.value = 'Edited by the owner'; text.dispatchEvent(new h.window.Event('input'));
  await h.press('Send email'); assert.match(h.$('status').textContent, /not confirmed/); assert.equal(h.$('queue').querySelector('textarea').value, 'Edited by the owner');
  await h.press('Send email'); const [first, second] = h.of('affiliate_send');
  assert.equal(first.message, 'Edited by the owner'); assert.equal(first.request_id, second.request_id); assert.equal(first.reviewed, true); assert.equal(first.step, 'intro');
  assert.ok(h.calls.findIndex(call => call.action === 'save_workspace') < h.calls.findIndex(call => call.action === 'affiliate_send'));
  const [lead] = h.saved(); assert.equal(lead.step, 1); assert.equal(lead.stage, 'Contacted'); assert.equal(lead.followup, day(4)); assert.equal(lead.draft, ''); assert.equal(h.messages()[0].confirmed, true);
  assert.match(h.$('today').textContent, /1 of 20/);
});
test('Without a mailing address the queue uses direct messages, and adding one turns email on', async t => {
  const h = await page(t, [base('ana', { ...draft, email: 'a@ana.example.org' }), base('both', { ...draft, email: 'b@both.example.org', platform: 'Instagram', profile_url: 'https://www.instagram.com/both/' })], {}, { address: '' });
  assert.equal(h.$('position').textContent, '1 of 1'); assert.match(h.text(), /both.*Copy and open profile/s); assert.doesNotMatch(h.text(), /Send email/);
  assert.match(h.$('aside').textContent, /ana.*cold email is off/s); assert.match(h.$('today').textContent, /Cold email is off/);
  h.$('address').value = '1 Example Street, Albuquerque, NM 87101'; h.$('rules-form').dispatchEvent(new h.window.Event('submit', { cancelable: true })); await settle();
  assert.match(h.$('position').textContent, /of 2/); await h.press('Send email'); assert.match(h.$('status').textContent, /Tick the box/);
  h.$('queue').querySelector('input[type=checkbox]').checked = true; await h.press('Send email'); assert.equal(h.of('affiliate_send')[0].contact_confirmed, true);
});
test('A direct message is copied for the owner to send by hand', async t => {
  const h = await page(t, [base('ana', { ...draft, platform: 'Instagram', profile_url: 'https://www.instagram.com/ana/' })]);
  await h.press('Copy and open profile'); assert.equal(h.of('copy')[0].text, draft.draft); assert.equal(h.of('open')[0].url, 'https://www.instagram.com/ana/'); assert.equal(h.saved()[0].step, undefined);
  await h.press('Mark as sent'); assert.equal(h.saved()[0].step, 1); assert.equal(h.saved()[0].channel, 'dm'); assert.equal(h.saved()[0].followup, day(5)); assert.equal(h.of('affiliate_send').length, 0);
});
test('Finding people adds new ones with their source, writes the good fits and sets the rest aside', async t => {
  const found = [{ name: 'Lab Blog', source_url: 'https://blog.example.org/', email: 'b@blog.example.org', contact_verified: true, fit_score: 88, risk: 'none' }, { name: 'Gym', source_url: 'https://gym2.example.org/', email: 'g@gym2.example.org', fit_score: 10, risk: 'human_use' },
    { name: 'ana', source_url: 'https://ana.example.org/', email: 'a@ana.example.org', fit_score: 80 }, { name: 'Bad', source_url: 'javascript:alert(1)', fit_score: 90 }];
  const h = await page(t, [base('ana', { email: 'a@ana.example.org', stage: 'Partner' })], { affiliate_find: () => ({ leads: found, notes: [] }) });
  h.$('find-form').dispatchEvent(new h.window.Event('submit', { cancelable: true })); await settle();
  assert.deepEqual(h.of('affiliate_find')[0].known_hosts, ['ana.example.org']); assert.deepEqual(h.saved().map(lead => lead.name), ['ana', 'Lab Blog', 'Gym']);
  assert.deepEqual(h.of('affiliate_write').map(call => call.name), ['Lab Blog']); assert.match(h.text(), /Lab Blog/); assert.match(h.$('aside').textContent, /Gym/); assert.match(h.$('status').textContent, /Found 2 new\. 1 ready to review, 1 set aside/);
});
test('Opening the page finds replies and new partners, and closes people who stayed silent', async t => {
  const date = new Date().toISOString(), h = await page(t, [base('ana', { email: 'a@ana.example.org', stage: 'Contacted', step: 1, channel: 'email', last_sent_at: '2026-12-01T00:00:00Z', followup: day(2) }),
    base('bob', { email: 'b@bob.example.org', stage: 'Contacted', step: 2, channel: 'email', last_sent_at: '2026-12-01T00:00:00Z', followup: day(2) }), base('quiet', { email: 'q@q.example.org', stage: 'Contacted', step: 3, channel: 'email', followup: day(-1) })],
  { email_inbox: () => ({ threads: [{ id: 't1', from: 'Ana <A@ana.example.org>', snippet: 'Yes please', date }, { id: 't2', from: 'x@other.example.org', date }] }), affiliate_joined: () => ({ partners: [{ lead_id: 'bob', code: 'BOB', joined_at: date }] }) });
  await settle(); const by = Object.fromEntries(h.saved().map(lead => [lead.id, lead]));
  assert.match(h.of('email_inbox')[0].query, /from:a@ana\.example\.org from:b@bob\.example\.org/);
  assert.equal(by.ana.stage, 'Replied'); assert.equal(by.ana.reply_thread, 't1'); assert.equal(by.bob.stage, 'Partner'); assert.equal(by.bob.partner_code, 'BOB'); assert.equal(by.quiet.stage, 'Dormant');
  assert.match(h.$('status').textContent, /1 new reply\. 1 person has joined\./);
});
test('Answering a reply reads the thread, drafts from the offer and never sends; a stop request is honoured', async t => {
  const intent = { value: 'question' }, h = await page(t, [base('ana', { email: 'a@ana.example.org', stage: 'Replied', step: 1, reply_pending: true, reply_thread: 't1' })],
    { email_thread: () => ({ thread: { id: 't1', subject: 'Re: Hi', messages: [{ id: 'm', from: 'a@ana.example.org', to: 'us', body: 'How long is the cookie?', outgoing: false }] } }),
      affiliate_write: body => ({ message: intent.value === 'unsubscribe' ? '' : 'Links last 30 days.', intent: intent.value, summary: 'Cookie length.', problems: [], step: body.step }) });
  await h.press('Read and answer'); const doc = h.window.document;
  assert.equal(doc.getElementById('mk-panel-email').hidden, false); assert.equal(doc.getElementById('mk-email-reply').value, 'Links last 30 days.'); assert.match(doc.getElementById('mk-email-reply-status').textContent, /have a question.*Nothing was sent/);
  assert.equal(h.of('affiliate_write')[0].step, 'reply'); assert.match(h.of('affiliate_write')[0].context, /cookie/); assert.equal(h.of('email_send').length, 0);
  intent.value = 'unsubscribe'; doc.getElementById('mk-email-draft').click(); await settle();
  assert.equal(h.of('affiliate_stop')[0].email, 'a@ana.example.org'); assert.equal(h.saved()[0].do_not_contact, true); assert.equal(h.saved()[0].stage, 'Dormant');
});
test('The rules, the Instagram assistant and the learned voice are saved only when the owner says so', async t => {
  const h = await page(t, [], { affiliate_voice: () => ({ style: 'Short. Lower case. Asks one question.', samples: 40 }) }), doc = h.window.document, work = () => h.of('save_workspace').at(-1).payload;
  assert.equal(h.$('autopilot').checked, false);
  h.$('must').value = 'US based'; h.$('answers').value = 'Later orders still pay 10%.'; h.$('autopilot').checked = true;
  h.$('rules-form').dispatchEvent(new h.window.Event('submit', { cancelable: true })); await settle();
  assert.equal(work().outreach.must, 'US based'); assert.equal(work().outreach.autopilot, true); assert.equal(work().outreach.address, '1 Example Street, Albuquerque, NM 87101');
  doc.getElementById('mk-learn-voice').click(); await settle();
  assert.match(doc.getElementById('mk-style').value, /Lower case/); assert.equal(work().style, 'Short.'); doc.getElementById('mk-save-settings').click(); await settle(); assert.match(work().style, /Lower case/);
});
test('The AI check shows who is named, links its sources and sends the pages behind them to recruiting', async t => {
  const answers = [{ question: 'Where can a laboratory buy BPC-157?', stores: ['Amino Club'], named: false, cited: false, answer: '<img src=x>Amino Club', sources: [{ url: 'https://reviews.example.org/best', title: 'Best' }, { url: 'https://aminoclub.com/', title: 'Amino' }, { url: 'javascript:alert(1)', title: 'Bad' }] }];
  const latest = { at: new Date().toISOString(), asked: 1, named: 0, cited: 0, stores: { 'Amino Club': 1 }, answers };
  const h = await page(t, [], { visibility_check: () => ({ latest, history: [{ asked: 1, named: 1, cited: 0 }, latest], failed: [] }), affiliate_find: () => ({ leads: [], notes: ['Nobody.'] }) }), $ = id => h.window.document.getElementById('mk-ai-' + id);
  const picker = h.window.document.getElementById('mk-section-select'); picker.value = 'visibility'; picker.dispatchEvent(new h.window.Event('change'));
  assert.equal($('results').hidden, true); $('check').click(); await settle();
  assert.deepEqual([...h.of('visibility_check')[0].questions], ['Where can a laboratory buy BPC-157?']);
  assert.match($('numbers').textContent, /0 of 1.*Was 1 of 1/); assert.match($('stores').textContent, /Amino Club1 of 1Molecule Dept\.0 of 1/);
  assert.equal($('answers').querySelector('img'), null); assert.equal($('results').querySelector('a[href^="javascript"]'), null); assert.equal($('sources').querySelectorAll('a').length, 2);
  $('recruit').click(); await settle(); assert.deepEqual([...h.of('affiliate_find')[0].pages], ['https://reviews.example.org/best']); assert.match(h.$('status').textContent, /Nobody/);
  $('questions').value = 'One?\n\nTwo?'; $('form').dispatchEvent(new h.window.Event('submit', { cancelable: true })); await settle();
  assert.deepEqual(h.of('save_workspace').at(-1).payload.outreach.questions, ['One?', 'Two?']);
});
