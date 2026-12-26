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
async function page(t, leads = [], answers = {}, settings = { address: '1 Example Street, Albuquerque, NM 87101', daily_limit: 20, limit_set: true }) {
  const calls = [], errors = [], dom = new JSDOM(read('admin-marketing.html'), { url: 'https://www.moleculedept.com/admin-marketing.html', runScripts: 'outside-only' }), { window } = dom;
  let workspace = { leads: clone(leads), messages: [], style: 'Short.', outreach: settings }, revision = 0;
  window.structuredClone = clone; window.confirm = () => true; window.open = url => { calls.push({ action: 'open', url }); return null; };
  Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async text => { calls.push({ action: 'copy', text }); } } });
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; }; window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  window.addEventListener('error', event => errors.push(event.message));
  const handle = body => {
    if (!body) return { authenticated: true, workspace, revision, engine: { available: true, search_available: true }, email: answers.mailbox || { connected: true, sending_enabled: true }, instagram: { connected: false }, instagram_messages: [], ...(answers.daily ? { daily: answers.daily } : {}),
      outreach: { offer: outreach.offer(), audiences: [{ id: 'science', name: 'Educators' }], channels: outreach.CHANNELS, sent_today: 0, daily_limit: 20, company: 'XYZ Holdings LLC', questions: ['Where can a laboratory buy BPC-157?'], visibility: null, ...answers.status } };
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
    try { return new Response(JSON.stringify(handle(body)), { status: 200 }); } catch (error) { return new Response(JSON.stringify({ error: error.message }), { status: error.status || 409 }); }
  } };
  window.eval(read('admin-outreach.js')); window.eval(read('admin-assistant.js')); window.eval(read('admin-visibility.js')); window.eval(read('admin-posts.js')); window.eval(read('admin-marketing.js')); await settle(60);
  t.after(() => { window.close(); assert.deepEqual(errors, []); });
  const $ = id => window.document.getElementById('mk-out-' + id);
  return { window, $, calls, of: action => calls.filter(call => call.action === action), saved: () => workspace.leads, messages: () => workspace.messages, text: () => $('queue').textContent,
    press: async (label, root = 'queue', ms) => { const button = [...$(root).querySelectorAll('button')].find(item => item.textContent === label); assert.ok(button, label); assert.equal(button.disabled, false, label); button.click(); await settle(ms); } };
}

test('A person on YouTube without an address waits for one and never asks for the owner’s hand', async t => {
  const h = await page(t, [base('yt', { ...draft, platform: 'YouTube', handle: '@yt', profile_url: 'https://www.youtube.com/@yt' }), base('ig', { ...draft, platform: 'Instagram', handle: '@ig', profile_url: 'https://www.instagram.com/ig/' })], { daily: { on: true, day: '2026-12-26', counts: {}, sending: [] } });
  assert.equal(h.$('position').textContent, '1 of 1'); assert.match(h.text(), /@ig/); assert.doesNotMatch(h.text(), /@yt/);
});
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
test('An answer to the last email is found before the person is closed, and for 45 days after', async t => {
  const ago = days => new Date(Date.now() - days * 86400000).toISOString(), last = { stage: 'Contacted', step: 3, channel: 'email', followup: day(-1), last_sent_at: ago(9) };
  const people = [base('ana', { ...last, email: 'a@ana.example.org' }), base('silent', { ...last, email: 's@silent.example.org' }), base('late', { ...last, email: 'l@late.example.org', stage: 'Dormant', followup: '', last_sent_at: ago(20) }),
    base('pat', { email: 'p@pat.example.org', stage: 'Partner', step: 1, channel: 'email', partner_code: 'PAT', last_sent_at: ago(10) }), base('old', { ...last, email: 'o@old.example.org', stage: 'Dormant', followup: '', last_sent_at: ago(60) }),
    base('stopped', { ...last, email: 'x@stopped.example.org', stage: 'Dormant', followup: '', do_not_contact: true, last_sent_at: ago(5) })];
  const mail = { 'a@ana.example.org': ago(2), 'l@late.example.org': ago(1), 'p@pat.example.org': ago(1), 'o@old.example.org': ago(1), 'x@stopped.example.org': ago(1) };
  const inbox = body => ({ threads: Object.entries(mail).filter(([address]) => body.query.includes('from:' + address + ' ') || body.query.includes('from:' + address + '}')).map(([address, date]) => ({ id: 't-' + address[0], from: address, snippet: 'Yes, I am interested. How do I join?', date })) });
  const h = await page(t, people, { email_inbox: inbox }); await settle(); const by = Object.fromEntries(h.saved().map(lead => [lead.id, lead])), asked = h.of('email_inbox').map(call => call.query).join(' ');
  for (const name of ['a@ana', 's@silent', 'l@late', 'p@pat']) assert.match(asked, new RegExp('from:' + name), name); assert.doesNotMatch(asked, /from:o@old|from:x@stopped/);
  assert.deepEqual([by.ana.stage, by.ana.reply_pending, by.ana.reply_thread], ['Replied', true, 't-a']); assert.deepEqual([by.late.stage, by.late.reply_pending], ['Replied', true]); assert.deepEqual([by.pat.stage, by.pat.reply_pending], ['Partner', true]);
  assert.equal(by.silent.stage, 'Dormant'); assert.deepEqual([by.old.stage, by.old.reply_pending, by.stopped.reply_pending], ['Dormant', undefined, undefined]);
  assert.match(h.$('status').textContent, /3 new replies\./); assert.equal(h.$('position').textContent, '1 of 3'); assert.match(h.text(), /How do I join\?/);
  // A mailbox that cannot be asked closes nobody it should have been asked about.
  const down = await page(t, people, { email_inbox: () => { throw Error('Gmail is not reachable.'); } }); await settle();
  assert.match(down.$('status').textContent, /^Gmail is not reachable\. Replies could not be checked\. Choose “Check replies” to try again\.$/); assert.equal(down.saved().find(lead => lead.id === 'silent').stage, 'Contacted'); assert.equal(down.saved().find(lead => lead.id === 'ana').stage, 'Contacted');
  // Without a mailbox the page does not call the list up to date, and it still closes whoever was written to by direct message.
  const dm = base('dm', { profile_url: 'https://www.instagram.com/dm.person/', handle: '@dm.person', platform: 'Instagram', stage: 'Contacted', step: 2, channel: 'dm', followup: day(-1), last_sent_at: ago(9) });
  const none = await page(t, [...people, dm], { mailbox: { connected: false, sending_enabled: false, reason: 'Connect Gmail in Studio.' } }); await settle();
  assert.equal(none.$('status').textContent, 'Gmail is not connected, so replies by email were not checked.'); assert.equal(none.of('email_inbox').length, 0);
  assert.deepEqual(['silent', 'ana', 'dm'].map(id => none.saved().find(lead => lead.id === id).stage), ['Contacted', 'Contacted', 'Dormant']);
});
test('Checking replies asks about everyone who is waiting, and says so when the mailbox stops answering', async t => {
  const sent = new Date(Date.now() - 3 * 86400000).toISOString(), people = Array.from({ length: 130 }, (unused, at) => base('p' + at, { email: 'p' + at + '@x.example.org', stage: 'Contacted', step: 1, channel: 'email', followup: day(2), last_sent_at: sent }));
  const thread = at => ({ id: 't' + at, from: 'P <p' + at + '@x.example.org>', snippet: 'Tell me more', date: new Date().toISOString() }), has = (body, at) => body.query.includes('from:p' + at + '@');
  let confirm = false;
  const inbox = body => confirm && has(body, 60) ? { pending: true, request_id: 'r-60', provider_confirmation: { provider: 'Gmail', forms: [{ id: 'read', message: 'Allow reading?', schema: { properties: { answer: { enum: ['yes', 'no'] } }, required: ['answer'] } }] } }
    // The first group has more threads than one page holds: the second page has the answer.
    : has(body, 5) && !body.page_token ? { threads: [], next_page_token: 'page-2' } : { threads: [...(body.page_token === 'page-2' ? [thread(5)] : []), ...(has(body, 110) ? [thread(110)] : [])], next_page_token: null };
  const h = await page(t, people, { email_inbox: inbox }); await settle(); const calls = h.of('email_inbox'), by = () => Object.fromEntries(h.saved().map(lead => [lead.id, lead]));
  for (const call of calls) { assert.ok(call.query.length <= 1800, 'the mailbox takes 1,800 characters'); assert.ok(call.query.split('from:').length - 1 <= 25); }
  for (let at = 0; at < 130; at++) assert.ok(calls.some(call => has(call, at)), 'p' + at + ' is asked about');
  assert.equal(calls.filter(call => call.page_token === 'page-2').length, 1); assert.deepEqual([by().p5.stage, by().p110.stage, by().p129.stage], ['Replied', 'Replied', 'Contacted']); assert.match(h.$('status').textContent, /^2 new replies\.$/);
  // The mailbox asks a question back in the third group. The page says how far it came, not “No new replies”.
  confirm = true; h.$('refresh').click(); await settle();
  assert.equal(h.window.document.getElementById('mk-mail-confirmation').open, true); assert.match(h.$('status').textContent, /^Only 50 of 128 people were checked\. Choose “Check replies” to check the rest\.$/); assert.doesNotMatch(h.$('status').textContent, /No new replies/);
  // A mailbox that fails half way: the reply that was already found is kept and shown, with the count.
  const broken = await page(t, people, { email_inbox: body => { if (has(body, 60)) throw Error('The mailbox did not answer.'); return { threads: has(body, 5) ? [thread(5)] : [] }; } }); await settle();
  assert.equal(broken.$('status').textContent, '1 new reply. The mailbox did not answer. Only 50 of 130 people were checked. Choose “Check replies” to check the rest.');
  assert.equal(broken.saved().find(lead => lead.id === 'p5').stage, 'Replied'); assert.match(broken.text(), /Tell me more/);
});
test('A link to a post is not taken for a profile, and a post of theirs still names them', async t => {
  const h = await page(t, [base('ana', { stage: 'New' }), base('bea', { stage: 'New' }), base('cy', { stage: 'New' })]), form = () => h.$('aside').querySelector('form'), lead = id => h.saved().find(row => row.id === id);
  const enter = async value => { const input = form().querySelector('input'); input.value = value; input.dispatchEvent(new h.window.Event('input', { bubbles: true })); form().dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true })); await settle(); };
  await h.press('Add contact', 'aside', 60);
  for (const post of ['https://www.instagram.com/p/DBx9ABCDEF/', 'instagram.com/reel/Cxyz123/', 'https://www.instagram.com/stories/ana.lifts/31/', 'https://vm.tiktok.com/ZMabc12/', 'https://www.tiktok.com/t/ZT8abc/', 'https://www.youtube.com/watch?v=abc']) {
    await enter(post); assert.match(h.$('status').textContent, /does not lead to their profile\. Paste the link to the profile itself\./, post); assert.ok(form(), 'the form stays open');
  }
  assert.equal(lead('ana').handle || '', ''); assert.equal(lead('ana').profile_url, undefined);
  await enter('https://www.instagram.com/ana.lifts/reel/Cxyz123/?igsh=1'); assert.deepEqual([lead('ana').handle, lead('ana').profile_url, lead('ana').platform], ['@ana.lifts', 'https://www.instagram.com/ana.lifts/', 'Instagram']); assert.match(h.$('status').textContent, /ana is back on your list/);
  await h.press('Add contact', 'aside', 60); await enter('https://www.tiktok.com/@bea.labs/video/7301'); assert.deepEqual([lead('bea').handle, lead('bea').profile_url, lead('bea').platform], ['@bea.labs', 'https://www.tiktok.com/@bea.labs/', 'TikTok']);
  await h.press('Add contact', 'aside', 60); await enter('https://www.youtube.com/@cylab'); assert.deepEqual([lead('cy').profile_url, lead('cy').platform], ['https://www.youtube.com/@cylab', 'YouTube']);
});
test('An X or Reddit profile is taken from a typed link, and a page of the site is not taken for a person', async t => {
  const h = await page(t, ['ana', 'bea', 'cy', 'dee'].map(id => base(id, { stage: 'New' }))), form = () => h.$('aside').querySelector('form'), lead = id => h.saved().find(row => row.id === id), kept = id => [lead(id).handle, lead(id).profile_url, lead(id).platform];
  const enter = async (value, ms) => { const input = form().querySelector('input'); input.value = value; input.dispatchEvent(new h.window.Event('input', { bubbles: true })); form().dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true })); await settle(ms); };
  await h.press('Add contact', 'aside', 60);
  for (const other of ['https://x.com/home', 'x.com/i/flow/login', 'https://x.com/search?q=peptides', 'https://twitter.com/intent/follow?screen_name=ana', 'https://x.com/hashtag/lab', 'https://x.com/explore', 'https://x.com/settings/profile', 'https://x.com/messages', 'https://x.com/notifications',
    'https://www.reddit.com/r/Peptides/', 'https://www.reddit.com/r/Peptides/comments/abc/title/', 'https://www.reddit.com/comments/abc', 'https://www.reddit.com/submit', 'https://old.reddit.com/user/', 'https://www.reddit.com/user/ab', 'https://www.reddit.com/search/?q=ana']) {
    await enter(other, 30); assert.match(h.$('status').textContent, /does not lead to their profile\. Paste the link to the profile itself\./, other); assert.ok(form(), 'the form stays open');
  }
  assert.equal(lead('ana').profile_url, undefined); assert.equal(lead('ana').platform, 'Other');
  // A post of theirs names them, and the link kept is the one to the profile.
  await enter('https://twitter.com/Ana_Lab/status/1790000000000000000?s=20'); assert.deepEqual(kept('ana'), ['@Ana_Lab', 'https://x.com/Ana_Lab', 'X']); assert.match(h.$('status').textContent, /ana is back on your list/);
  await h.press('Add contact', 'aside', 60); await enter('x.com/@bea_lab'); assert.deepEqual(kept('bea'), ['@bea_lab', 'https://x.com/bea_lab', 'X']);
  await h.press('Add contact', 'aside', 60); await enter('https://old.reddit.com/user/cy-lab/comments/'); assert.deepEqual(kept('cy'), ['u/cy-lab', 'https://www.reddit.com/user/cy-lab/', 'Reddit']);
  await h.press('Add contact', 'aside', 60); await enter('reddit.com/u/dee_lab'); assert.deepEqual(kept('dee'), ['u/dee_lab', 'https://www.reddit.com/user/dee_lab/', 'Reddit']);
  // All four are written to by direct message, each as its own platform.
  assert.deepEqual(h.of('affiliate_write').length, 0); await h.press('Write 4 messages', 'root'); assert.deepEqual(h.of('affiliate_write').map(call => [call.name, call.platform, call.channel, call.step]).sort(), [['ana', 'X', 'dm', 'intro'], ['bea', 'X', 'dm', 'intro'], ['cy', 'Reddit', 'dm', 'intro'], ['dee', 'Reddit', 'dm', 'intro']]);
});
test('Each platform shows its own rule beside the message and waits its own time before the follow-up', async t => {
  const profiles = { X: 'https://x.com/ana_lab', Reddit: 'https://www.reddit.com/user/ana_lab/', TikTok: 'https://www.tiktok.com/@ana.lab/', Instagram: 'https://www.instagram.com/ana.lab/', YouTube: 'https://www.youtube.com/@analab', Other: 'https://links.example.org/ana' };
  const copy = ' Copy this, paste it in their inbox, then mark it as sent.', press = ' Send opens their page in Chrome and sends this one from your own account.', bare = ' It has no link, because the link goes in your answer once they reply.';
  for (const [platform, link] of Object.entries(profiles)) {
    const rule = outreach.CHANNELS[platform], h = await page(t, [base('ana', { ...draft, ...(platform === 'Reddit' ? { draft: 'I run Molecule Dept. Would you like to join?' } : {}), platform, profile_url: link })]), notice = [...h.$('queue').querySelectorAll('p.mk-muted')].at(-1).textContent;
    assert.equal(h.$('queue').querySelector('textarea').maxLength, rule.limit, platform); assert.equal(notice, rule.notice + (rule.link ? '' : bare) + (['X', 'Instagram'].includes(platform) ? press : copy), platform); assert.equal(notice.includes(bare), ['X', 'Reddit', 'TikTok'].includes(platform), platform);
    await h.press('Mark as sent'); const [lead] = h.saved();
    assert.deepEqual([lead.step, lead.channel, lead.followup, lead.platform], [1, 'dm', day(rule.wait), platform], platform); assert.equal(h.of('affiliate_send').length + h.of('email_send').length, 0);
  }
  // A server that does not send the rules yet leaves the page with the ones it always had.
  const old = await page(t, [base('ana', { ...draft, platform: 'X', profile_url: profiles.X })], { status: { channels: undefined } });
  assert.equal(old.$('queue').querySelector('textarea').maxLength, 900); assert.match(old.text(), /X does not let apps send the first message\. Send opens their page/);
  await old.press('Mark as sent'); assert.equal(old.saved()[0].followup, day(5));
});
test('An answer on a channel no app can read is pasted in by the owner, read like an email reply and answered by hand', async t => {
  const intent = { value: 'question' }, asks = 'Sounds good. How long does the link last?', reply = 'The link remembers a visitor for 30 days. You can join here: ' + outreach.JOIN;
  const h = await page(t, [base('ana', { ...draft, platform: 'X', handle: '@ana_lab', profile_url: 'https://x.com/ana_lab' })], { affiliate_write: () => ({ message: intent.value === 'unsubscribe' ? '' : reply, intent: intent.value, summary: intent.value === 'unsubscribe' ? 'Wants no more messages.' : 'Asks how long the link lasts.', problems: [] }) });
  const box = root => h.$(root).querySelector('form.mk-out-heard'), paste = async (root, text) => { const field = box(root).querySelector('textarea'); field.value = text; field.dispatchEvent(new h.window.Event('input', { bubbles: true })); box(root).dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true })); await settle(); };
  const offered = () => [...h.window.document.querySelectorAll('#mk-out-root button')].filter(el => el.textContent === 'They answered').length;
  // Nobody can have answered a message that was not sent yet.
  h.$('everyone').open = true; await settle(60); assert.equal(offered(), 0);
  await h.press('Mark as sent'); assert.match(h.$('everyone-rows').textContent, /Written to once.*X.*@ana_lab/s); assert.equal(offered(), 1);
  await h.press('They answered', 'everyone-rows', 60); assert.equal(box('everyone-rows').querySelector('textarea').maxLength, 4000); assert.match(box('everyone-rows').textContent, /What they wrote.*Read and answer.*Cancel/s);
  await paste('everyone-rows', '   '); assert.match(h.$('status').textContent, /^Paste what they wrote first\.$/); assert.equal(h.saved()[0].reply_pending, undefined); assert.equal(h.of('affiliate_write').length, 0);
  await h.press('Cancel', 'everyone-rows', 60); assert.equal(box('everyone-rows'), null); await h.press('They answered', 'everyone-rows', 60);
  await paste('everyone-rows', asks);
  // It is kept in the fields an email reply uses, and the same writer answers it, now with the conversation and the platform.
  let [lead] = h.saved(); const [asked] = h.of('affiliate_write');
  assert.deepEqual([lead.stage, lead.reply_pending, lead.reply_snippet, lead.followup, lead.reply_intent, lead.reply_note, lead.reply_thread], ['Replied', true, asks, '', 'question', 'Asks how long the link lasts.', undefined]); assert.ok(Date.parse(lead.replied_at));
  assert.deepEqual(h.messages().map(row => [row.type, row.channel, row.lead_id, row.text]), [['outbound', 'dm', 'ana', draft.draft], ['inbound', 'dm', 'ana', asks]]);
  assert.deepEqual([asked.step, asked.channel, asked.platform, asked.handle, asked.context], ['reply', 'dm', 'X', '@ana_lab', 'Us: ' + draft.draft + '\n\nThem: ' + asks]);
  assert.equal(box('everyone-rows'), null); assert.equal(h.$('position').textContent, '1 of 1'); assert.equal(h.$('queue').querySelector('blockquote').textContent, asks); assert.equal(h.$('queue').querySelector('textarea').value, reply);
  assert.match(h.$('status').textContent, /^They have a question\. Asks how long the link lasts\. Nothing was sent\.$/); assert.match(h.text(), /Send puts this in your chat with them, from your own account\./);
  // The answer goes out the way the first message did: copied, and sent by the owner.
  await h.press('Copy and open profile', 'queue', 60); assert.equal(h.of('copy').at(-1).text, reply); assert.equal(h.of('open').at(-1).url, 'https://x.com/ana_lab'); assert.equal(h.saved()[0].reply_pending, true);
  await h.press('Mark as sent'); [lead] = h.saved();
  assert.deepEqual([lead.stage, lead.reply_pending, lead.step], ['Negotiating', undefined, 1]); assert.deepEqual(h.messages().map(row => row.type), ['outbound', 'inbound', 'outbound']); assert.equal(h.messages()[2].text, reply); assert.equal(h.$('position').textContent, '');
  // They write again and say no. That stops everything for them, as it does by email.
  intent.value = 'unsubscribe'; await h.press('They answered', 'everyone-rows', 60); await paste('everyone-rows', 'No thanks. Please do not message me again.'); [lead] = h.saved();
  assert.deepEqual([lead.do_not_contact, lead.stage, lead.reply_pending], [true, 'Dormant', undefined]); assert.match(h.of('affiliate_write')[1].context, /^Us: .*\n\nThem: .*\n\nUs: .*\n\nThem: No thanks\. Please do not message me again\.$/s);
  assert.match(h.$('status').textContent, /They asked us to stop writing\..*They are now on your do-not-contact list\.$/); assert.match(h.$('everyone-rows').textContent, /Do not contact/); assert.equal(offered(), 0); assert.equal(h.$('position').textContent, '');
  for (const sent of ['affiliate_send', 'email_send', 'instagram_send', 'affiliate_stop']) assert.equal(h.of(sent).length, 0, sent);
  // A follow-up that is due offers the same in the queue, because the answer may have come first. With an address on file the stop reaches the email list too.
  const due = await page(t, [base('red', { platform: 'Reddit', handle: 'u/red_lab', profile_url: 'https://www.reddit.com/user/red_lab/', email: 'r@red.example.org', stage: 'Contacted', step: 1, channel: 'dm', followup: day(-1), last_sent_at: new Date(Date.now() - 11 * 86400000).toISOString() })],
    { affiliate_write: () => ({ message: '', intent: 'unsubscribe', summary: 'Wants no more messages.', problems: [] }) }); await settle(60);
  assert.match(due.text(), /They have not answered since/); await due.press('They answered', 'queue', 60);
  const field = due.$('queue').querySelector('form.mk-out-heard textarea'); field.value = 'Stop writing to me.'; field.dispatchEvent(new due.window.Event('input', { bubbles: true })); field.form.dispatchEvent(new due.window.Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(due.of('affiliate_stop')[0].email, 'r@red.example.org'); assert.deepEqual([due.saved()[0].do_not_contact, due.saved()[0].stage], [true, 'Dormant']); assert.equal(due.$('position').textContent, '');
  // Instagram and email answers are found by the engine itself, so only the other channels offer it, and only once we have written.
  const sent = extra => ({ stage: 'Contacted', step: 1, channel: 'dm', followup: day(3), ...extra }), on = (platform, link, extra) => sent({ platform, profile_url: link, ...extra });
  const who = await page(t, [base('ig', on('Instagram', 'https://www.instagram.com/ig.lab/')), base('mail', sent({ email: 'm@mail.example.org', channel: 'email' })), base('fresh', { ...draft, platform: 'X', profile_url: 'https://x.com/fresh' }), base('stopped', on('X', 'https://x.com/stopped', { do_not_contact: true })),
    base('waiting', on('X', 'https://x.com/waiting', { reply_pending: true, reply_snippet: 'Yes?' })), base('tok', on('TikTok', 'https://www.tiktok.com/@tok.lab/')), base('yt', on('YouTube', 'https://www.youtube.com/@ytlab')), base('other', on('Other', 'https://links.example.org/other'))]);
  who.$('everyone').open = true; await settle(60);
  assert.deepEqual([...who.$('everyone-rows').querySelectorAll('.mk-out-row')].filter(row => [...row.querySelectorAll('button')].some(el => el.textContent === 'They answered')).map(row => row.querySelector('strong').textContent).sort(), ['other', 'tok', 'yt']);
});
test('A plain no gets one thank you and then stops for good, and a stopped person does not come back through another page or link', async t => {
  const sent = { platform: 'TikTok', handle: '@ana.lab', profile_url: 'https://www.tiktok.com/@ana.lab/', stage: 'Contacted', step: 1, channel: 'dm', followup: day(3) };
  const found = [{ name: 'Ana from another page', source_url: 'https://links.example.org/ana', profile_url: 'https://www.tiktok.com/@Ana.Lab', platform: 'TikTok', handle: '@Ana.Lab', fit_score: 80, risk: 'none' }];
  const h = await page(t, [base('ana', sent), base('bob', { stage: 'New' })], { affiliate_write: () => ({ message: 'Thank you for telling us.', intent: 'not_interested', summary: 'Says no.', problems: [] }), affiliate_find: () => ({ leads: found, notes: [] }) });
  h.$('everyone').open = true; await settle(60); await h.press('They answered', 'everyone-rows', 60);
  const field = h.$('everyone-rows').querySelector('form.mk-out-heard textarea'); field.value = 'Not for me.'; field.form.dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.match(h.$('status').textContent, /Once your thank you is sent, they go on your do-not-contact list\. Nothing was sent\.$/); assert.equal(h.saved()[0].do_not_contact, undefined);
  await h.press('Mark as sent'); assert.deepEqual([h.saved()[0].do_not_contact, h.saved()[0].stage, h.saved()[0].reply_pending], [true, 'Dormant', undefined]); assert.match(h.$('status').textContent, /They said no, so they are now on your do-not-contact list\. To undo it, open “Everyone on your list” and choose “Take off the list”\.$/);
  // By email it is the same: the thank you goes out, then the address goes on the list.
  const mail = await page(t, [base('eve', { email: 'e@eve.example.org', stage: 'Replied', step: 1, channel: 'email', reply_pending: true, reply_thread: 't1' })], { email_thread: () => ({ thread: { id: 't1', subject: 'Re: Hi', messages: [{ id: 'm', from: 'e@eve.example.org', to: 'us', body: 'No thanks', outgoing: false }] } }),
    affiliate_write: () => ({ message: 'Thank you for telling us.', intent: 'not_interested', summary: 'Says no.', problems: [] }), email_send: () => ({ sent: true, receipt: { id: 'r2' } }) });
  await mail.press('Read and answer'); assert.equal(mail.of('affiliate_stop').length, 0); await mail.press('Send answer');
  assert.deepEqual([mail.of('email_send').length, mail.of('affiliate_stop')[0].email, mail.saved()[0].do_not_contact, mail.saved()[0].stage], [1, 'e@eve.example.org', true, 'Dormant']);
  h.$('query').value = 'creators'; h.$('audience').value = 'custom'; h.$('find-form').dispatchEvent(new h.window.Event('submit', { cancelable: true })); await settle();
  assert.equal(h.of('affiliate_find').length, 1); assert.equal(h.saved().length, 2); assert.match(h.$('status').textContent, /already on your list/);
  await h.press('Add contact', 'aside', 60); const input = h.$('aside').querySelector('form input'); input.value = 'https://www.tiktok.com/@ANA.lab'; input.dispatchEvent(new h.window.Event('input', { bubbles: true })); input.form.dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true })); await settle();
  const bob = h.saved().find(row => row.id === 'bob'); assert.deepEqual([bob.do_not_contact, bob.stage], [true, 'Dormant']); assert.match(h.$('status').textContent, /on your do-not-contact list, so bob is not written to either/);
});
test('The list, its filter and the results show every channel, and the search offers creators on X and TikTok', async t => {
  const audiences = Object.entries(outreach.AUDIENCES).map(([id, row]) => ({ id, name: row.name })), sent = extra => ({ stage: 'Contacted', step: 1, channel: 'dm', followup: day(3), ...extra });
  const found = [{ name: 'Sam Lab', source_url: 'https://links.example.org/sam', profile_url: 'https://x.com/sam_lab', platform: 'X', handle: '@sam_lab', fit_score: 80, risk: 'none' }];
  const h = await page(t, [base('mail', sent({ email: 'm@mail.example.org', channel: 'email' })), base('xa', sent({ platform: 'X', handle: '@xa', profile_url: 'https://x.com/xa', stage: 'Replied', replied_at: '2026-12-20T00:00:00Z' })), base('xb', sent({ platform: 'X', handle: '@xb', profile_url: 'https://x.com/xb' })),
    base('red', sent({ platform: 'Reddit', handle: 'u/red_lab', profile_url: 'https://www.reddit.com/user/red_lab/', stage: 'Partner', partner_code: 'RED' })), base('new', { ...draft, platform: 'Reddit', handle: 'u/new_lab', profile_url: 'https://www.reddit.com/user/new_lab/' })],
  { status: { audiences }, affiliate_find: () => ({ leads: found, notes: [] }) }); await settle(60);
  const rows = Object.fromEntries([...h.$('results').querySelectorAll('tr')].map(row => [row.querySelector('th').textContent, [...row.querySelectorAll('td')].map(cell => cell.textContent)]));
  assert.deepEqual(Object.keys(rows), ['Email', 'Instagram', 'TikTok', 'YouTube', 'X', 'Reddit', 'Other']); assert.deepEqual([rows.Email, rows.X, rows.Reddit, rows.TikTok], [['1', '0 (0%)', '0'], ['2', '1 (50%)', '0'], ['1', '1 (100%)', '1'], ['0', '0', '0']]);
  h.$('everyone').open = true; await settle(60);
  const names = () => [...h.$('everyone-rows').querySelectorAll('.mk-out-row strong')].map(el => el.textContent).sort(), choose = value => { h.$('channel').value = value; h.$('channel').dispatchEvent(new h.window.Event('change')); };
  assert.deepEqual([...h.$('channel').options].map(option => option.textContent), ['All channels', 'Email', 'Instagram', 'TikTok', 'YouTube', 'X', 'Reddit', 'Other']); assert.equal(names().length, 5);
  choose('X'); assert.deepEqual(names(), ['xa', 'xb']); assert.match(h.$('everyone-rows').textContent, /X@xa|X@xb/); choose('Reddit'); assert.deepEqual(names(), ['new', 'red']); assert.match(h.$('everyone-rows').textContent, /Redditu\/new_lab/);
  choose('Email'); assert.deepEqual(names(), ['mail']); choose('TikTok'); assert.match(h.$('everyone-rows').textContent, /^Nobody matches\.$/);
  // The filter and the search narrow the list together.
  choose('X'); h.$('search').value = 'XB'; h.$('search').dispatchEvent(new h.window.Event('input')); assert.deepEqual(names(), ['xb']); h.$('search').value = ''; choose(''); assert.equal(names().length, 5);
  assert.deepEqual([...h.$('audience').options].map(option => option.textContent).slice(-3), ['X creators with a public link page', 'TikTok creators with a public link page', 'Someone else']);
  h.$('audience').value = 'x'; h.$('find-form').dispatchEvent(new h.window.Event('submit', { cancelable: true })); await settle();
  const sam = h.saved().find(lead => lead.name === 'Sam Lab'), asked = h.of('affiliate_write').at(-1);
  assert.equal(h.of('affiliate_find')[0].audience, 'x'); assert.deepEqual([sam.platform, sam.handle, sam.profile_url], ['X', '@sam_lab', 'https://x.com/sam_lab']); assert.deepEqual([asked.name, asked.platform, asked.channel, asked.step], ['Sam Lab', 'X', 'dm', 'intro']);
});
test('A saved 20 that nobody chose shows as 400, and a number the owner saves is kept as chosen', async t => {
  const h = await page(t, [], {}, { address: '1 Example Street, Albuquerque, NM 87101', daily_limit: 20 }), kept = () => h.of('save_workspace').at(-1).payload.outreach;
  assert.equal(h.$('limit').value, '400'); assert.match(h.$('today').textContent, /0 of 400/);
  h.$('limit').value = '20'; h.$('rules-form').dispatchEvent(new h.window.Event('submit', { cancelable: true })); await settle();
  assert.deepEqual([kept().daily_limit, kept().limit_set], [20, true]); assert.equal(h.$('limit').value, '20'); assert.equal(outreach.ceiling(outreach.settings(kept())), 20);
  // The forms wrap on a phone.
  const css = read('admin-marketing.css'); assert.match(css, /\.mk-out-contact\{[^}]*flex-wrap:wrap/); assert.match(css, /@media\(max-width:760px\)\{[^@]*\.mk-form-grid\{grid-template-columns:1fr\}/); assert.match(css, /\.mk-card textarea,\.mk-card select\{width:100%/);
});
test('Answering a reply reads the thread, drafts from the offer and never sends; a stop request is honoured', async t => {
  const intent = { value: 'question' }, h = await page(t, [base('ana', { email: 'a@ana.example.org', stage: 'Replied', step: 1, reply_pending: true, reply_thread: 't1' })],
    { email_thread: () => ({ thread: { id: 't1', subject: 'Re: Hi', messages: [{ id: 'm', from: 'a@ana.example.org', to: 'us', body: 'How long is the cookie?', outgoing: false }] } }),
      affiliate_write: body => ({ message: intent.value === 'unsubscribe' ? '' : 'Links last 30 days.', intent: intent.value, summary: 'Cookie length.', problems: [], step: body.step }) });
  await h.press('Read and answer'); const answer = () => h.$('queue').querySelector('textarea');
  assert.equal(answer().value, 'Links last 30 days.'); assert.match(h.text(), /How long is the cookie\?/); assert.match(h.$('status').textContent, /have a question.*Nothing was sent/);
  assert.equal(h.of('affiliate_write')[0].step, 'reply'); assert.match(h.of('affiliate_write')[0].context, /cookie/); assert.equal(h.of('email_send').length, 0);
  intent.value = 'unsubscribe'; await h.press('Write it again');
  assert.equal(h.of('affiliate_stop')[0].email, 'a@ana.example.org'); assert.equal(h.saved()[0].do_not_contact, true); assert.equal(h.saved()[0].stage, 'Dormant');
});
test('The rules and the learned voice are saved only when the owner says so', async t => {
  const h = await page(t, [], { affiliate_voice: () => ({ style: 'Short. Lower case. Asks one question.', samples: 40 }) }), work = () => h.of('save_workspace').at(-1).payload;
  h.$('must').value = 'US based'; h.$('answers').value = 'Later orders still pay 10%.';
  h.$('rules-form').dispatchEvent(new h.window.Event('submit', { cancelable: true })); await settle();
  assert.equal(work().outreach.must, 'US based'); assert.equal(work().outreach.address, '1 Example Street, Albuquerque, NM 87101');
  h.$('learn').click(); await settle(); assert.match(h.$('rules-status').textContent, /Learned from 40/);
  assert.match(h.$('voice').value, /Lower case/); assert.equal(work().style, 'Short.'); h.$('rules-form').dispatchEvent(new h.window.Event('submit', { cancelable: true })); await settle(); assert.match(work().style, /Lower case/);
});
test('Typed rules and a learned voice stay in the form until they are saved', async t => {
  const h = await page(t, [], { affiliate_voice: () => ({ style: 'LEARNED: short warm lines.', samples: 12 }) }), work = () => h.of('save_workspace').at(-1).payload, save = async () => { h.$('rules-form').dispatchEvent(new h.window.Event('submit', { cancelable: true })); await settle(); };
  h.$('must').value = 'US based'; await save(); assert.equal(work().outreach.must, 'US based');
  h.$('learn').click(); await settle(); h.$('avoid').value = 'typed, not saved'; h.$('samples').checked = true;
  // A click on another button takes the keyboard out of the form, as it does in a browser.
  h.$('refresh').focus(); h.$('refresh').click(); await settle();
  assert.equal(h.$('voice').value, 'LEARNED: short warm lines.'); assert.equal(h.$('avoid').value, 'typed, not saved'); assert.equal(h.$('samples').checked, true); assert.equal(work().style, 'Short.'); assert.equal(work().outreach.avoid || '', '');
  h.$('answers').value = '  Later orders still pay 10%. ';
  await save(); assert.equal(work().style, 'LEARNED: short warm lines.'); assert.deepEqual([work().outreach.avoid, work().outreach.samples, work().outreach.must], ['typed, not saved', true, 'US based']);
  assert.equal(h.$('answers').value, 'Later orders still pay 10%.', 'after saving, the form shows what was saved');
});
test('The AI check shows who is named, links its sources and sends the pages behind them to recruiting', async t => {
  const answers = [{ question: 'Where can a laboratory buy BPC-157?', stores: ['Amino Club'], named: false, cited: false, answer: '<img src=x>Amino Club', sources: [{ url: 'https://reviews.example.org/best', title: 'Best' }, { url: 'https://aminoclub.com/', title: 'Amino' }, { url: 'javascript:alert(1)', title: 'Bad' }] }];
  const latest = { at: new Date().toISOString(), asked: 1, named: 0, cited: 0, stores: { 'Amino Club': 1 }, answers };
  const h = await page(t, [], { visibility_check: () => ({ latest, history: [{ asked: 1, named: 1, cited: 0 }, latest], failed: [] }), affiliate_find: () => ({ leads: [], notes: ['Nobody.'] }) }), $ = id => h.window.document.getElementById('mk-ai-' + id);
  h.window.document.getElementById('mk-panel-visibility').open = true; await settle(60);
  assert.equal($('results').hidden, true); $('check').click(); await settle();
  assert.deepEqual([...h.of('visibility_check')[0].questions], ['Where can a laboratory buy BPC-157?']);
  assert.match($('numbers').textContent, /0 of 1.*Was 1 of 1/); assert.match($('stores').textContent, /Amino Club1 of 1Molecule Dept\.0 of 1/);
  assert.equal($('answers').querySelector('img'), null); assert.equal($('results').querySelector('a[href^="javascript"]'), null); assert.equal($('sources').querySelectorAll('a').length, 2);
  $('recruit').click(); await settle(); assert.deepEqual([...h.of('affiliate_find')[0].pages], ['https://reviews.example.org/best']); assert.match(h.$('status').textContent, /Nobody/);
  $('questions').value = 'One?\n\nTwo?'; $('form').dispatchEvent(new h.window.Event('submit', { cancelable: true })); await settle();
  assert.deepEqual(h.of('save_workspace').at(-1).payload.outreach.questions, ['One?', 'Two?']);
});
// People saved before X and Reddit had a name of their own here: platform “Other” with the link to their profile.
const submit = async (h, field, value) => { field.value = value; field.dispatchEvent(new h.window.Event('input', { bubbles: true })); field.form.dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true })); await settle(); };
test('Someone saved as Other with an X or Reddit profile gets that platform on load, and a stopped one never comes back', async t => {
  const joe = { handle: '@joe', profile_url: 'https://x.com/joe' };
  const found = [{ name: 'Joe', source_url: 'https://links.example.org/joe', profile_url: 'https://x.com/Joe', platform: 'X', handle: '@Joe', fit_score: 90, risk: 'none' }];
  const h = await page(t, [base('joe', { ...joe, do_not_contact: true, stage: 'Dormant' }), base('tw', { ...draft, profile_url: 'https://twitter.com/tw_lab/status/12' }), base('red', { stage: 'Contacted', step: 1, channel: 'dm', followup: day(3), handle: '@user', profile_url: 'https://old.reddit.com/user/Red_Lab/' }),
    base('site', { handle: '@help', profile_url: 'https://help.x.com/en/rules' }), base('sub', { handle: '@r', profile_url: 'https://www.reddit.com/r/peptides/' }), base('fake', { handle: '@joe', profile_url: 'https://x.com.evil.example/joe' }), base('bob', { stage: 'New' })], { affiliate_find: () => ({ leads: found, notes: [] }) });
  await settle(); const by = id => h.saved().find(lead => lead.id === id), seen = id => [by(id).platform, by(id).handle];
  assert.deepEqual([seen('joe'), by('joe').do_not_contact, by('joe').stage], [['X', '@joe'], true, 'Dormant']); assert.deepEqual(seen('tw'), ['X', '@tw_lab']); assert.equal(by('tw').profile_url, 'https://x.com/tw_lab');
  assert.deepEqual([...seen('red'), by('red').stage, by('red').step, by('red').followup], ['Reddit', 'u/Red_Lab', 'Contacted', 1, day(3)]);
  assert.deepEqual([seen('site'), seen('sub'), seen('fake')], [['Other', '@help'], ['Reddit', ''], ['Other', '@joe']]);
  h.$('audience').value = 'custom'; await submit(h, h.$('query'), 'creators'); assert.equal(h.saved().length, 7); assert.equal(h.of('affiliate_write').length, 0); assert.match(h.$('status').textContent, /already on your list/);
  // The rules of X hold for them as well, in what is asked from the writer too.
  assert.match(h.text(), /X bans automated cold messages/); await h.press('Rewrite'); assert.equal(h.of('affiliate_write')[0].platform, 'X');
  await h.press('Add contact', 'aside', 60); await submit(h, h.$('aside').querySelector('form input'), 'https://help.x.com/en'); assert.match(h.$('status').textContent, /does not lead to their profile/);
  await submit(h, h.$('aside').querySelector('form input'), 'twitter.com/JOE'); const typed = h.saved().filter(lead => lead.handle === '@JOE' || lead.handle === '@joe' && lead.platform === 'X'); assert.ok(typed.every(lead => lead.do_not_contact === true)); assert.match(h.$('status').textContent, /do-not-contact list/);
});
test('A healed person who is on the list twice becomes one, with the mark, the conversation and the stage kept', async t => {
  const talk = { handle: '@amy', stage: 'Negotiating', step: 1, channel: 'dm', last_sent_at: '2026-12-02T00:00:00Z', replied_at: '2026-12-03T00:00:00Z' };
  const people = [base('a-old', { ...talk, name: 'Amy', profile_url: 'https://twitter.com/amy', updated: '2026-12-03T00:00:00Z' }), base('b-new', { ...draft, name: 'Amy again', platform: 'X', handle: '@Amy', email: 'amy@lab.example.org', profile_url: 'https://x.com/Amy', updated: '2026-12-20T00:00:00Z' }),
    base('c-new', { ...draft, platform: 'X', handle: '@max', profile_url: 'https://x.com/max', updated: '2026-12-20T00:00:00Z' }), base('d-old', { do_not_contact: true, stage: 'Dormant', profile_url: 'https://x.com/max', updated: '2026-11-01T00:00:00Z' }),
    base('e1', { platform: 'X', handle: '@two', email: 'one@two.example.org', profile_url: 'https://x.com/two', do_not_contact: true }), base('e2', { ...draft, handle: '@two', email: 'other@two.example.org', profile_url: 'https://x.com/two' })];
  const h = await page(t, people, {}, { address: '' }); await settle(); const by = Object.fromEntries(h.saved().map(lead => [lead.id, lead]));
  assert.deepEqual(Object.keys(by).sort(), ['a-old', 'c-new', 'e1', 'e2']); assert.deepEqual([by['a-old'].stage, by['a-old'].step, by['a-old'].email, by['a-old'].draft], ['Negotiating', 1, 'amy@lab.example.org', '']);
  assert.deepEqual([by['c-new'].do_not_contact, by['c-new'].stage], [true, 'Dormant']); assert.deepEqual([by.e1.do_not_contact, by.e2.do_not_contact], [true, true], 'two addresses stay, and neither is written to'); assert.match(h.text(), /queue is empty/);
});
test('A message that breaks the rule of its platform cannot be copied or marked until it fits', async t => {
  const old = { platform: 'TikTok', handle: '@ana.lab', profile_url: 'https://www.tiktok.com/@ana.lab', affiliate: true }, link = 'Hi, join here: https://www.moleculedept.com/affiliates';
  const h = await page(t, [base('ana', { ...old, draft: link })]), find = label => [...h.$('queue').querySelectorAll('button')].find(el => el.textContent === label), both = () => [find('Copy and open profile').disabled, find('Mark as sent').disabled];
  const type = text => { const field = h.$('queue').querySelector('textarea'); field.value = text; field.dispatchEvent(new h.window.Event('input', { bubbles: true })); };
  assert.deepEqual(both(), [true, true]); assert.match(h.text(), /does not fit TikTok yet\. It has a web address in it\. Choose “Rewrite” or change it/); assert.doesNotMatch(h.text(), /It has no link/);
  for (const bad of ['See evil.de', 'See MoleculeDept.com today', 'moleculedept dot com', 'www.site', 'a'.repeat(481)]) { type(bad); assert.deepEqual(both(), [true, true], bad); }
  for (const good of ['Hi Ana, we pay 20% on a first order.We sell 0.5 mg vials, e.g. BPC-157. Write to support@moleculedept.com.', 'a'.repeat(480)]) { type(good); assert.deepEqual(both(), [false, false], good); }
  assert.match(h.text(), /It has no link/); type(''); assert.deepEqual(both(), [true, true]); type(link); h.$('refresh').click(); await settle(); assert.deepEqual(both(), [true, true]); assert.equal(h.of('copy').length, 0); assert.equal(h.saved()[0].step, undefined);
  await h.press('Rewrite'); assert.deepEqual(both(), [false, false]); await h.press('Copy and open profile'); assert.equal(h.of('copy').length, 1); await h.press('Mark as sent'); assert.equal(h.saved()[0].step, 1);
  // An email for someone on X turns into a direct message when the mailing address goes. Reddit also wants to know who writes.
  const x = await page(t, [base('sam', { ...draft, draft: 'Hello.\n\n' + 'Long email. '.repeat(60), platform: 'X', handle: '@sam', email: 's@sam.example.org', profile_url: 'https://x.com/sam' })]); assert.match(x.text(), /Send email/);
  x.$('address').value = ''; x.$('rules-form').dispatchEvent(new x.window.Event('submit', { cancelable: true })); await settle(); assert.match(x.text(), /does not fit X yet\. It is \d+ characters long, and the limit is 480\./);
  const r = await page(t, [base('red', { draft: 'Would you like to join?', platform: 'Reddit', handle: 'u/red_lab', profile_url: 'https://www.reddit.com/user/red_lab/' })]); assert.match(r.text(), /does not fit Reddit yet\. It does not say that you run the store\./);
});
test('The do-not-contact mark is saved before anything else, and a block that failed is tried again', async t => {
  let down = true; const eve = base('eve', { email: 'e@eve.example.org', stage: 'Replied', step: 1, channel: 'email', reply_pending: true, reply_thread: 't1' });
  const answers = intent => ({ affiliate_stop: () => { if (down) throw Error('Studio is unavailable.'); return { do_not_contact: true }; }, email_thread: () => ({ thread: { id: 't1', subject: 'Re: Hi', messages: [{ id: 'm', from: 'e@eve.example.org', to: 'us', body: 'It is not for us, sorry.', outgoing: false }] } }),
    affiliate_write: () => ({ message: 'Thank you for telling us.', intent, summary: 'Says no.', problems: [] }), email_send: () => ({ sent: true, receipt: { id: 'r2' } }) });
  const h = await page(t, [eve], answers('not_interested')); await h.press('Read and answer'); await h.press('Send answer');
  assert.deepEqual([h.saved()[0].do_not_contact, h.saved()[0].stage, h.saved()[0].stopped_by, h.saved()[0].stop_unsaved], [true, 'Dormant', 'no', true]);
  assert.match(h.$('status').textContent, /Your answer to eve is sent\. They said no, so they are now on your do-not-contact list\. To undo it, open “Everyone on your list” and choose “Take off the list”\. The email block could not be saved: Studio is unavailable\. Choose “Check replies” to try again\.$/);
  await h.press('Check replies', 'root'); assert.match(h.$('status').textContent, /email block for eve could not be saved/); down = false; await h.press('Check replies', 'root');
  assert.equal(h.saved()[0].stop_unsaved, undefined); assert.equal(h.of('affiliate_stop').at(-1).reason, 'Said no in a reply'); assert.doesNotMatch(h.$('status').textContent, /could not be saved/);
  down = true; const u = await page(t, [eve], answers('unsubscribe')); await u.press('Read and answer'); assert.deepEqual([u.saved()[0].do_not_contact, u.saved()[0].stopped_by], [true, 'them']); assert.match(u.$('status').textContent, /do-not-contact list\..*could not be saved/); assert.match(u.text(), /queue is empty/);
  const o = await page(t, [eve], answers('other')); await o.press('Do not contact'); assert.deepEqual([o.saved()[0].do_not_contact, o.saved()[0].stopped_by], [true, 'owner']); assert.match(o.$('status').textContent, /eve will not be contacted again\. The email block could not be saved/);
});
test('Someone can be taken off the do-not-contact list, unless they asked for it themselves', async t => {
  const refusal = 'This person asked us to stop. Only they can start again, by writing to us.'; let theirs = true, asked = 0, yes = false;
  const h = await page(t, [base('eve', { email: 'e@eve.example.org', stage: 'Dormant', step: 1, channel: 'email', reply_intent: 'not_interested', reply_note: 'Says no.', replied_at: '2026-12-03T00:00:00Z', do_not_contact: true, stopped_by: 'no' }), base('twin', { platform: 'Instagram', handle: '@evelab', email: 'E@eve.example.org', stage: 'Dormant', do_not_contact: true, stopped_by: 'owner', updated: '2026-01-01T00:00:00Z' }), base('else', { email: 'z@else.example.org', stage: 'Dormant', do_not_contact: true, stopped_by: 'owner', updated: '2026-01-01T00:00:00Z' })], { affiliate_unstop: () => { if (theirs) throw Error(refusal); return { ok: true }; } });
  h.window.confirm = () => { asked++; return yes; }; h.$('everyone').open = true; await settle(60);
  await h.press('Take off the list', 'everyone-rows'); assert.deepEqual([asked, h.of('affiliate_unstop').length], [1, 0]); yes = true;
  await h.press('Take off the list', 'everyone-rows'); assert.equal(h.$('status').textContent, refusal); assert.equal((h.saved()[0]).do_not_contact, true); assert.deepEqual(h.of('affiliate_unstop')[0], { action: 'affiliate_unstop', email: 'e@eve.example.org', lead_id: 'eve' });
  theirs = false; await h.press('Take off the list', 'everyone-rows'); const [eve] = h.saved(); assert.deepEqual([eve.do_not_contact, eve.stopped_by, eve.reply_intent, eve.stage], [undefined, undefined, undefined, 'Dormant']); assert.ok(eve.unstopped_at); assert.deepEqual(h.saved().map(lead => lead.do_not_contact === true), [false, false, true], 'the same address goes with them, and nobody else does');
  assert.match(h.$('status').textContent, /eve is off your do-not-contact list\. To write to them again, choose “Put back”\./); assert.equal(h.of('email_send').length + h.of('affiliate_send').length + h.of('affiliate_write').length, 0); await h.press('Put back', 'everyone-rows'); assert.equal(h.saved()[0].stage, 'Negotiating');
});
test('An Instagram chat speaks only for the person with that name on Instagram', async t => {
  const at = '2026-12-20T00:00:00Z', contacts = [{ username: 'joe', stage: 'stopped', at }], lead = (id, platform, extra) => base(id, { platform, handle: '@joe', stage: 'Contacted', step: 1, channel: 'dm', followup: day(3), ...extra });
  const h = await page(t, [lead('ig', 'Instagram'), lead('x', 'X'), lead('tt', 'TikTok'), lead('yt', 'YouTube'), lead('rd', 'Reddit', { handle: 'u/joe' }), lead('off', 'Instagram', { stage: 'Dormant', unstopped_at: '2026-12-21T00:00:00Z' })], { status: { autopilot: { answered: 0, waiting: [], contacts } } }); await settle();
  assert.deepEqual(h.saved().filter(row => row.do_not_contact).map(row => row.id), ['ig']); assert.equal(h.saved().find(row => row.id === 'off').stage, 'Dormant');
});
test('“No thanks” by email is their own request, so the page promises no undo', async t => {
  const run = async (body, more, press = ['Read and answer', 'Send answer']) => {
    const h = await page(t, [base('eve', { email: 'e@eve.example.org', stage: 'Replied', step: 1, channel: 'email', reply_pending: true, reply_thread: 't1', ...more })], { email_thread: () => ({ thread: { id: 't1', subject: 'Re: Hi', messages: [{ id: 'a', from: 'us', to: 'e', body: 'Hello. Reply “no thanks” and we will not email you again.', outgoing: true }, { id: 'm', from: 'e@eve.example.org', to: 'us', body, outgoing: false }] } }),
      affiliate_write: () => ({ message: 'Thank you for telling us.', intent: 'not_interested', summary: 'Says no.', problems: [] }), email_send: () => ({ sent: true, receipt: { id: 'r2' } }) });
    for (const label of press) await h.press(label); return { said: h.$('status').textContent, by: h.saved()[0].stopped_by, reason: h.of('affiliate_stop')[0].reason };
  };
  const under = '\n\nOn Mon, Dec 21, 2026 at 3:00 PM Molecule Dept. <p@moleculedept.com> wrote:\n> Reply “no thanks” and we will not email you again.';
  for (const words of ['No thanks', 'No, thank you.', 'no. Thanks']) {
    const { said, by, reason } = await run(words + under); assert.deepEqual([by, reason], ['them', 'Asked us to stop in a reply'], words); assert.match(said, /They said no thanks to our email, so they are now on your do-not-contact list\.$/); assert.doesNotMatch(said, /undo/);
    // The server reads the same words in the same way.
    assert.equal(outreach.asked(words + under, true), true);
  }
  assert.equal((await run('', { reply_snippet: 'No thanks', reply_intent: 'not_interested' }, ['Answered already'])).by, 'them');
  const soft = await run('It is not for us, sorry.' + under); assert.deepEqual([soft.by, soft.reason], ['no', 'Said no in a reply']); assert.match(soft.said, /To undo it/); assert.equal(outreach.asked('It is not for us, sorry.' + under, true), false);
});
test('Whoever stopped us on Instagram gets no email through another record with the same address', async t => {
  const at = '2026-12-20T00:00:00Z', ana = { platform: 'Instagram', handle: '@ana', email: 'ana@lab.example.org', stage: 'Contacted', step: 1, channel: 'dm', followup: day(3) }, site = base('site', { ...draft, email: 'Ana@lab.example.org', contact_verified: true });
  const open = (contact, extra) => page(t, [base('ig', { ...ana, ...extra }), site, base('zoe', { ...draft, email: 'z@zoe.example.org' })], { status: { autopilot: { answered: 0, waiting: [], contacts: [{ username: 'ana', stage: 'stopped', at, ...contact }] } } });
  const h = await open(); await settle(); assert.deepEqual(h.saved().map(row => [row.id, row.do_not_contact, row.stop_unsaved]), [['ig', true, undefined], ['site', true, undefined], ['zoe', undefined, undefined]]);
  assert.deepEqual(h.of('affiliate_stop').map(row => [row.email, row.reason]), [['ana@lab.example.org', 'Asked us to stop']], 'the address is blocked once'); assert.match(h.text(), /zoe/); assert.doesNotMatch(h.text(), /site/);
  // The owner's own button in the chat can still be undone by the owner.
  const own = await open({ by: 'owner' }); await settle(); assert.deepEqual([own.saved()[1].stopped_by, own.of('affiliate_stop')[0].reason], ['owner', 'Set by the owner']);
  // A list from before this rule: the one from Instagram is marked, the other one not yet.
  const old = await open({}, { do_not_contact: true, stage: 'Dormant' }); await settle(); assert.equal(old.saved()[1].do_not_contact, true);
  // Two marks on one address: a weaker reason that is saved does not stand in for their own request.
  const gone = (id, stopped_by) => base(id, { email: 'q@lab.example.org', stage: 'Dormant', do_not_contact: true, stopped_by, stop_unsaved: true }), mixed = await page(t, [gone('q1', 'owner'), gone('q2', 'them')]); await settle(); assert.deepEqual(mixed.of('affiliate_stop').map(row => row.reason), ['Set by the owner', 'Asked us to stop in a reply']);
  // Pressed here, the same holds.
  const two = await page(t, [base('a', { ...draft, email: 'a@lab.example.org', fit_score: 90 }), base('b', { ...draft, email: 'A@lab.example.org' })]); await two.press('Do not contact'); assert.deepEqual(two.saved().map(row => [row.do_not_contact, row.stopped_by]), [[true, 'owner'], [true, 'owner']]); assert.match(two.text(), /queue is empty/);
});
test('One email block that fails does not hold up the others, and a wrong address is called wrong', async t => {
  const gone = (id, email) => base(id, { email, stage: 'Dormant', do_not_contact: true, stopped_by: 'owner', stop_unsaved: true }); let down = true;
  const h = await page(t, [gone('ann', 'ann@-lab.example.org'), gone('bob', 'b@bob.example.org'), gone('cat', 'c@cat.example.org'), gone('zoe', 'z@zoe.example.org')], { affiliate_stop: body => {
    if (body.email.includes('@-')) throw Object.assign(Error('Enter the email address to stop writing to.'), { status: 400 }); if (down && !body.email.startsWith('z')) throw Object.assign(Error('Studio is unavailable.'), { status: 503 }); return { do_not_contact: true }; } });
  await settle(); assert.deepEqual(h.of('affiliate_stop').map(row => row.lead_id), ['ann', 'bob', 'cat', 'zoe']); assert.deepEqual(h.saved().map(row => row.stop_unsaved === true), [false, true, true, false]);
  assert.match(h.$('status').textContent, /The email block for ann could not be saved: “ann@-lab\.example\.org” is not a valid email address, so there is nothing to block\. The email block for bob, cat could not be saved: Studio is unavailable\. Choose “Check replies” to try again\./);
  down = false; await h.press('Check replies', 'root'); assert.equal(h.of('affiliate_stop').length, 6); assert.ok(h.saved().every(row => row.do_not_contact && !row.stop_unsaved)); assert.doesNotMatch(h.$('status').textContent, /could not be saved/);
});
test('When the answer to “Take off the list” is lost, the email block is saved again', async t => {
  let how = 503; const eve = base('eve', { email: 'e@eve.example.org', stage: 'Dormant', step: 1, channel: 'email', do_not_contact: true, stopped_by: 'owner', updated: '2026-01-01T00:00:00Z' });
  const answers = { affiliate_unstop: () => { throw Object.assign(Error('The connection was lost.'), { status: how }); } }, h = await page(t, [eve], answers); h.$('everyone').open = true; await settle(60);
  await h.press('Take off the list', 'everyone-rows'); assert.deepEqual([h.saved()[0].do_not_contact, h.saved()[0].stop_unsaved], [true, true]); assert.match(h.$('status').textContent, /The connection was lost\. eve stays on your do-not-contact list\. Choose “Check replies” to save the email block again\./);
  await h.press('Check replies', 'root'); assert.deepEqual([h.of('affiliate_stop')[0].email, h.of('affiliate_stop')[0].reason, h.saved()[0].stop_unsaved], ['e@eve.example.org', 'Set by the owner', undefined]);
  // A clear no changed nothing on the server.
  how = 409; await h.press('Take off the list', 'everyone-rows'); assert.equal(h.saved()[0].stop_unsaved, undefined); assert.equal(h.$('status').textContent, 'The connection was lost.');
  // What no app can read is said.
  answers.affiliate_unstop = () => ({ ok: true, unseen: ['Instagram'] }); await h.press('Take off the list', 'everyone-rows'); assert.match(h.$('status').textContent, /is off your do-not-contact list\..* Their messages on Instagram could not be checked, so look there first for one that asks you to stop\.$/);
});
test('An email from somebody the owner stopped can turn that mark into their own request, and nothing else', async t => {
  const ago = days => new Date(Date.now() - days * 86400000).toISOString(), listed = (id, extra) => base(id, { email: id + '@lab.example.org', stage: 'Dormant', step: 1, channel: 'email', last_sent_at: ago(5), do_not_contact: true, stopped_by: 'owner', ...extra });
  const since = ago(2), h = await page(t, [listed('ann'), listed('bob', { stopped_by: 'no' }), listed('cat', { stopped_by: 'them' }), listed('dan', { stopped_by: undefined }), listed('eli', { last_sent_at: ago(60) }), listed('fay', { replied_at: ago(1) })], {
    email_inbox: () => ({ threads: ['ann', 'bob', 'fay'].map(id => ({ id: 't-' + id, from: id + '@lab.example.org', snippet: id === 'ann' ? 'Remove us from your list.' : 'Maybe in spring.', date: since })) }), affiliate_stop: body => ({ do_not_contact: true, theirs: body.lead_id === 'ann' }) });
  await h.press('Check replies', 'root'); const [{ query }] = h.of('email_inbox'); for (const [id, wanted] of [['ann', true], ['bob', true], ['fay', true], ['cat', false], ['dan', false], ['eli', false]]) assert.equal(query.includes(id + '@'), wanted, id);
  assert.deepEqual(h.of('affiliate_stop').map(row => [row.lead_id, row.wrote, row.reason]), [['ann', true, 'Set by the owner'], ['bob', true, 'Said no in a reply']]);
  assert.deepEqual(h.saved().map(row => [row.do_not_contact, row.stopped_by]), [[true, 'them'], [true, 'no'], [true, 'them'], [true, undefined], [true, 'owner'], [true, 'owner']]); assert.ok(h.saved().every(row => !row.reply_pending)); assert.match(h.$('status').textContent, /ann wrote again and asked you to stop, so only they can undo that now\./);
  await h.press('Check replies', 'root'); assert.equal(h.of('affiliate_stop').length, 2, 'the same email is read once');
});
test('The page and the server agree on which names in a link are nobody', async t => {
  const h = await page(t, [base('pam')]), whose = link => h.window.MoleculeOutreach.whose(link);
  assert.deepEqual([...h.window.MoleculeOutreach.NOT_A_NAME].sort(), [...outreach.NOT_A_NAME].sort());
  for (const word of [...outreach.NOT_A_NAME, 'joe_lab']) for (const host of ['x.com', 'twitter.com']) for (const name of [word, word.toUpperCase()]) assert.equal(whose('https://' + host + '/' + name).handle, outreach.handleOf('https://' + host + '/' + name), host + '/' + name);
  await h.press('Add contact', 'aside', 60); const form = h.$('aside').querySelector('form'), input = form.querySelector('input'); input.value = 'https://x.com/premium'; form.dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.match(h.$('status').textContent, /does not lead to their profile/); assert.notEqual(h.saved()[0].handle, '@premium');
});

test('With the Chrome extension one press on Send delivers one direct message and marks it, and a refusal marks nothing', async t => {
  const lead = (id, extra) => base(id, { ...draft, platform: 'Instagram', handle: '@' + id, profile_url: 'https://www.instagram.com/' + id + '/', ...extra }), h = await page(t, [lead('ana', { fit_score: 90 }), lead('popular', { fit_score: 80 })]), asked = [];
  await h.press('Send on Instagram'); assert.match(h.$('status').textContent, /Add the Send button to Chrome once/); assert.equal(h.saved()[0].step, undefined);
  let result = { ok: false, why: 'They do not take messages.' }; h.window.document.documentElement.dataset.sender = '1';
  h.window.addEventListener('message', event => { if (event.data?.sender === 'send') { asked.push(event.data); h.window.dispatchEvent(new h.window.MessageEvent('message', { source: h.window, data: { sender: 'done', id: event.data.id, ...result } })); } });
  h.window.postMessage = data => h.window.dispatchEvent(new h.window.MessageEvent('message', { source: h.window, data }));
  await h.press('Send on Instagram'); assert.match(h.$('status').textContent, /do not take messages/); assert.equal(h.saved()[0].step, undefined);
  result = { ok: true }; await h.press('Send on Instagram'); assert.deepEqual([asked.length, asked[1].platform, asked[1].handle, asked[1].text], [2, 'Instagram', 'ana', draft.draft]);
  assert.deepEqual([h.saved()[0].step, h.saved()[0].channel, h.messages().length], [1, 'dm', 1]); assert.doesNotMatch(h.text(), /Send on Instagram/, 'a page that is not a person has no such button');
});
test('The Chrome extension sends only into a chat that names the person, never over typed words and never twice', async () => {
  const { deliver } = require('../companion/sender/deliver'), run = async ({ who = 'ana', typed = '', old = '', button = true, eats = false } = {}) => {
    const dom = new JSDOM('<main><h2>ana</h2>' + (button ? '<div role="button" id="open">Message</div>' : '') + '</main><section id="chat" hidden><p>' + who + ' · Instagram</p><div id="log">' + old + '</div><textarea placeholder="Message...">' + typed + '</textarea><button id="go">Send</button></section>', { url: 'https://www.instagram.com/ana/' }), { window } = dom, { document } = window, chat = document.getElementById('chat'); let sent = 0;
    window.HTMLElement.prototype.getBoundingClientRect = function () { return this.closest('[hidden]') ? { width: 0, height: 0 } : { width: 9, height: 9 }; }; Object.defineProperty(window.HTMLElement.prototype, 'innerText', { get() { return [...this.childNodes].map(node => node.nodeType === 3 ? node.data : node.tagName === 'TEXTAREA' ? '' : node.innerText).join(' '); } });
    if (button) document.getElementById('open').onclick = () => { chat.hidden = false; }; document.getElementById('go').onclick = () => { sent++; if (eats) return; const box = document.querySelector('textarea'); document.getElementById('log').textContent += ' ' + box.value; box.value = ''; };
    const names = { window, document, location: window.location, HTMLTextAreaElement: window.HTMLTextAreaElement, Event: window.Event }, kept = Object.fromEntries(Object.keys(names).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    for (const [name, value] of Object.entries(names)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    try { return { ...await deliver('Instagram', 'ana', 'Hello Ana.', { patience: 300 }), sent }; } finally { for (const [name, was] of Object.entries(kept)) if (was) Object.defineProperty(globalThis, name, was); else delete globalThis[name]; window.close(); }
  };
  assert.deepEqual(await run(), { ok: true, sent: 1 });
  for (const [setting, why] of [[{ who: 'bea' }, /not certain/], [{ typed: 'Hey' }, /typed/], [{ old: 'Hello Ana.' }, /already/], [{ button: false }, /no Message button/]]) { const result = await run(setting); assert.deepEqual([result.ok, result.sent], [false, 0]); assert.match(result.why, why); }
  const lost = await run({ eats: true }); assert.deepEqual([lost.ok, lost.sent], [false, 1]); assert.match(lost.why, /before you try again/);
});

test('One press on “Send all” sends every ready message in turn, leaves out who takes none, and stops when the platform refuses', async t => {
  const lead = (id, extra) => base(id, { ...draft, platform: 'Instagram', handle: '@' + id, profile_url: 'https://www.instagram.com/' + id + '/', ...extra }), people = () => [lead('ana', { fit_score: 90 }), lead('bea', { fit_score: 80 }), lead('cy', { fit_score: 70 }), lead('dee', { fit_score: 60 })];
  const wire = (h, version, answers) => { const asked = []; h.window.document.documentElement.dataset.sender = version;
    h.window.postMessage = data => h.window.dispatchEvent(new h.window.MessageEvent('message', { source: h.window, data }));
    h.window.addEventListener('message', event => { const ask = event.data; if (ask?.sender !== 'send') { if (ask?.sender && ask.sender !== 'done') asked.push(ask.sender); return; } asked.push(ask.handle + (ask.run ? '' : ' alone')); h.window.postMessage({ sender: 'done', id: ask.id, next: 0, ...(answers[ask.handle] || { ok: true }) }); }); return asked; };
  const old = await page(t, people()); wire(old, '1', {}); await old.press('Send all 4'); assert.match(old.$('status').textContent, /Update the Send button once/); assert.equal(old.saved().filter(row => row.step).length, 0);
  const h = await page(t, people()), asked = wire(h, '2', { bea: { ok: false, why: '@bea has no Message button on Instagram.' } }); await h.press('Send all 4', 'queue', 400);
  assert.deepEqual(asked, ['run', 'ana', 'bea', 'cy', 'dee', 'stop']); assert.equal(h.$('status').textContent, 'Sent 3 of 4. Not sent to bea, who cannot be messaged there.');
  const after = Object.fromEntries(h.saved().map(row => [row.id, row.step || 0])); assert.deepEqual(after, { ana: 1, bea: 0, cy: 1, dee: 1 }); assert.doesNotMatch(h.text(), /Send all/);
  const c = await page(t, people()), calls = wire(c, '2', { bea: { ok: false, why: 'Instagram refused the message to @bea. Wait a few hours before you send more there.' } }); await c.press('Send all 4', 'queue', 400);
  assert.deepEqual(calls, ['run', 'ana', 'bea', 'stop']); assert.match(c.$('status').textContent, /^Sent 1 of 4\. It stopped: Instagram refused/); assert.deepEqual(c.saved().filter(row => row.step).map(row => row.id), ['ana']);
});
