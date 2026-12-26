'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const brain = require('../lib/affiliate-brain');
const outreach = require('../lib/affiliate-outreach');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const clone = value => JSON.parse(JSON.stringify(value));
const settle = async (ms = 450) => { await new Promise(resolve => setTimeout(resolve, ms)); };
const now = Date.now(), at = ago => new Date(now - ago).toISOString(), HOUR = 3600000;
const person = (id, extra) => ({ participant_id: id, username: 'user' + id, name: '', stage: 'qualifying', mode: 'auto', source: 'keyword', note: '', draft: '', nudges: 0, followups: 0, created_at: at(HOUR), updated_at: at(HOUR), answers: [], ...extra });
const ready = { username: 'dept', login: true, reads_messages: true, subscribed: ['messages', 'message_reactions'], permissions: ['instagram_manage_messages'] };
async function page(t, { people = [], chats = {}, answers = {}, settings = {}, contacts = [], leads = [], hash = '', health = {} } = {}) {
  const calls = [], errors = [], dom = new JSDOM(read('admin-marketing.html'), { url: 'https://www.moleculedept.com/admin-marketing.html' + hash, runScripts: 'outside-only' }), { window } = dom;
  let workspace = { leads: clone(leads), messages: [], style: 'Short.', outreach: { must: 'US based', ...settings } }, revision = 0;
  window.structuredClone = clone; window.confirm = () => true; window.open = url => { calls.push({ action: 'open', url }); return null; }; window.fetch = async (url, options) => { calls.push({ action: 'put', url, type: options.headers['Content-Type'] }); return { ok: true }; };
  Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async text => { calls.push({ action: 'copy', text }); } } });
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; }; window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  window.addEventListener('error', event => errors.push(event.message));
  const handle = body => {
    if (!body) return { authenticated: true, workspace, revision, engine: { available: true, search_available: true }, email: { connected: false }, instagram: { connected: true, username: 'dept', callback_url: 'https://altapurelabs.com/api/instagram/callback', webhook_url: 'https://www.moleculedept.com/api/instagram/webhook' },
      outreach: { offer: outreach.offer(), audiences: [], sent_today: 0, daily_limit: 20, company: 'XYZ Holdings LLC', questions: [], visibility: null, assistant: { questions: brain.QUESTIONS }, autopilot: { answered: 1, waiting: [], contacts } } };
    if (answers[body.action]) return answers[body.action](body);
    if (body.action === 'save_workspace') { if (body.revision !== revision) throw Error('Workspace changed in another browser. Refresh before overwriting.'); workspace = clone(body.payload); return { revision: ++revision }; }
    if (body.action === 'affiliate_joined') return { partners: [] };
    if (body.action === 'assistant_board') return { on: workspace.outreach.autopilot === true, connected: true, username: 'dept', stages: brain.STAGES, people, health: { error: '', last_sync_at: at(60000), last_message_at: at(HOUR), token_expires_at: at(-40 * 24 * HOUR), webhook: true, ...health },
      funnel: { answered: 4, wrote_back: 3, qualified: 2, link_sent: 2, link_opened: 1, joined: 1, median_seconds: 95, questions: [{ question: 'Who follows you?', asked: 4, answered: 3 }], sources: [{ source: 'keyword', people: 4, joined: 1 }] } };
    if (body.action === 'assistant_chat') return { person: people.find(row => row.participant_id === body.participant_id), messages: [], events: [], can_reply_until: null, ...chats[body.participant_id] };
    if (body.action === 'assistant_change') return { person: {} };
    if (body.action === 'assistant_connection') return ready;
    if (body.action === 'instagram_send') return { sent: true };
    throw Error('Unexpected ' + body.action);
  };
  window.PureAdminAuth = { authenticated: true, bindForm(options) { Promise.resolve().then(() => options.onAuthenticated()); }, async fetch(url, options = {}) {
    const body = options.body ? JSON.parse(options.body) : null; if (body) calls.push(body);
    try { return new Response(JSON.stringify(handle(body)), { status: 200 }); } catch (error) { return new Response(JSON.stringify({ error: error.message }), { status: 409 }); }
  } };
  for (const file of ['admin-outreach.js', 'admin-assistant.js', 'admin-visibility.js', 'admin-posts.js', 'admin-marketing.js']) window.eval(read(file)); await settle(60);
  const root = window.document.getElementById('mk-dm-root'), fold = window.document.getElementById('mk-panel-assistant'), show = async () => { fold.open = false; await settle(20); fold.open = true; await settle(60); };
  if (!hash) await show();
  t.after(() => { fold.open = false; window.close(); assert.deepEqual(errors, []); });
  const find = label => [...root.querySelectorAll('button')].find(item => item.textContent === label);
  return { window, root, calls, find, saved: () => workspace, elsewhere: change => { change(workspace); revision++; }, reopen: show, of: action => calls.filter(call => call.action === action), label: text => [...root.querySelectorAll('label')].find(row => row.textContent.startsWith(text)).querySelector('input,textarea,select'), status: () => root.querySelector('.mk-out-status').textContent,
    press: async label => { const el = find(label); assert.ok(el, label); assert.equal(el.disabled, false, label); el.click(); await settle(500); }, open: async who => { [...root.querySelectorAll('.mk-email-thread')].find(row => row.textContent.includes(who)).click(); await settle(60); } };
}

test('The owner turns it on after Instagram says it is ready, and off again', async t => {
  let state = { ...ready, subscribed: [] }; const h = await page(t, { answers: { assistant_connection: () => state } });
  assert.match(h.root.textContent, /Off/); await h.press('Turn on'); assert.match(h.status(), /not ready/); assert.match(h.root.textContent, /do not arrive right away/); assert.equal(h.find('Connect again').hidden, false); assert.notEqual(h.saved().outreach.autopilot, true);
  state = ready; await h.press('Turn on'); assert.equal(h.saved().outreach.autopilot, true); assert.equal(h.saved().outreach.must, 'US based'); assert.match(h.root.querySelector('.mk-dm-state').textContent, /On for @dept/);
  await h.press('Turn off'); assert.equal(h.saved().outreach.autopilot, false);
});
test('People who need the owner come first, and the owner can answer them', async t => {
  const people = [person('1', { stage: 'joined' }), person('2', { stage: 'needs_you', mode: 'paused', note: 'Asks for 60%', answers: [{ question: 'Who follows you?', answer: '<b>Lifters</b>' }] })];
  const h = await page(t, { settings: { autopilot: true }, people, chats: { 2: { can_reply_until: at(-HOUR), messages: [{ from: 'them', text: '<img src=x onerror=alert(1)>', at: at(HOUR), assistant: false }, { from: 'us', text: 'Passed on.', at: at(HOUR / 2), assistant: true }] } } });
  assert.equal(h.root.querySelectorAll('.mk-email-thread').length, 1); await h.open('@user2'); const chat = h.root.querySelector('.mk-dm-chat'); assert.match(chat.textContent, /Asks for 60%.*<b>Lifters<\/b>.*<img src=x/s); assert.equal(chat.querySelector('img,b'), null);
  h.label('Your answer').value = 'Let us talk'; await h.press('Send'); assert.deepEqual(h.of('instagram_send'), [{ action: 'instagram_send', recipient_id: '2', message: 'Let us talk' }]);
  await h.press('Let the assistant answer'); assert.equal(h.of('assistant_change')[0].change, 'start'); await h.press('All 2'); assert.equal(h.root.querySelectorAll('.mk-email-thread').length, 2);
  assert.match(h.root.querySelector('.mk-dm-numbers').textContent, /Joined1 \(25%\)/);
});
test('A later follow-up is copied, sent by hand and marked as sent', async t => {
  const h = await page(t, { settings: { autopilot: true }, people: [person('3', { stage: 'link_sent', draft: 'Worth a look?' })], chats: { 3: { can_reply_until: at(HOUR) } } });
  await h.open('@user3'); assert.equal(h.find('Send'), undefined); assert.equal(h.label('Follow-up').value, 'Worth a look?');
  await h.press('Copy and open Instagram'); assert.equal(h.of('copy')[0].text, 'Worth a look?'); assert.equal(h.of('open')[0].url, 'https://ig.me/m/user3'); await h.press('Mark as sent'); assert.equal(h.of('assistant_change')[0].change, 'followed'); assert.equal(h.of('instagram_send').length, 0);
});
test('A test chat keeps its place and sends nothing', async t => {
  let turn = 0; const h = await page(t, { answers: { assistant_try: () => ({ message: 'Answer ' + ++turn, stage: 'qualifying', stage_name: 'Qualifying', note: '', paused: false, file: '', person: { stage: 'qualifying', facts: { turn } } }) } });
  for (const text of ['affiliate?', 'lifters']) { h.label('Your message').value = text; await h.press('Send as them'); }
  const second = h.of('assistant_try')[1]; assert.deepEqual(second.messages.map(row => row.text), ['affiliate?', 'Answer 1', 'lifters']); assert.deepEqual(second.person.facts, { turn: 1 }); assert.equal(h.of('instagram_send').length, 0); assert.match(h.root.textContent, /Stage: Qualifying\./);
  await h.press('Start over'); h.label('Your message').value = 'again'; await h.press('Send as them'); assert.equal(h.of('assistant_try')[2].messages.length, 1);
});
test('Settings and files are saved without touching the outreach rules', async t => {
  const h = await page(t, { answers: { assistant_file: () => ({ upload_url: 'https://up.example.org/x', url: 'https://files.example.org/pay.m4a' }) } }); assert.match(h.label('What it asks').value, /Who follows you/);
  h.label('Start words').value = 'lab, Lab code,,lab'; h.label('Reminders').value = '2, 21, 40'; h.label('Later follow-ups').value = ''; h.label('Answers it needs').value = '2'; h.label('Send one private').checked = true; await h.press('Save');
  let set = h.saved().outreach; assert.deepEqual([set.keywords, set.nudges, set.followups, set.link_after, set.start_comments, set.qualify, set.must], [['lab', 'Lab code'], [2, 21], [], 2, true, [], 'US based']); assert.deepEqual(outreach.settings(set).followups, []);
  await h.press('Add file'); assert.match(h.root.textContent, /Choose a file, give it a name/); h.label('Name').value = 'Payouts'; h.label('Send it when').value = 'They ask about pay'; Object.defineProperty(h.label('Voice note'), 'files', { value: [new h.window.File(['x'], 'pay.M4A')] });
  await h.press('Add file'); assert.equal(h.of('assistant_file')[0].type, 'audio/mp4'); assert.equal(h.of('put')[0].url, 'https://up.example.org/x'); set = outreach.settings(h.saved().outreach); assert.deepEqual([set.files[0].name, set.files[0].type], ['Payouts', 'audio']);
});
test('The email link opens the assistant, and answers on Instagram update the outreach queue', async t => {
  const lead = (id, extra) => ({ id, name: id, platform: 'Instagram', handle: '@' + id, stage: 'Contacted', affiliate: true, step: 1, channel: 'dm', followup: '2020-01-01', source_url: 'https://' + id + '.example.org/', created: '', updated: '', ...extra });
  const h = await page(t, { hash: '#assistant', leads: [lead('Ana'), lead('kim'), lead('leo'), lead('max')], contacts: [{ username: 'ana', stage: 'qualifying', at: at(HOUR) }, { username: 'kim', stage: 'stopped', at: at(HOUR) }, { username: 'leo', stage: 'joined', at: at(HOUR), joined: true }] });
  assert.equal(h.root.closest('section').hidden, false); assert.equal(h.window.location.hash, ''); await settle();
  const by = Object.fromEntries(h.saved().leads.map(row => [row.id, row])); assert.deepEqual([by.Ana.stage, by.Ana.followup, by.kim.do_not_contact, by.leo.stage, by.max.stage], ['Replied', '', true, 'Partner', 'Contacted']);
});
test('Instagram is connected from here, and connected again without deleting anything', async t => {
  const signIn = { instagram_connect: () => ({ authorization_url: 'https://www.facebook.com/dialog/oauth?state=x' }) };
  const off = await page(t, { answers: { ...signIn, assistant_board: () => ({ on: false, connected: false, people: [], funnel: null }) } });
  assert.match(off.root.textContent, /Instagram is not connected/); assert.equal(off.find('Turn on').disabled, true); assert.equal(off.find('Check connection').disabled, true); assert.equal(off.find('Disconnect').hidden, true);
  await off.press('Connect Instagram'); assert.equal(off.of('open')[0].url, 'https://www.facebook.com/dialog/oauth?state=x');
  const fine = await page(t); assert.equal(fine.find('Connect again').hidden, true); assert.match(fine.root.textContent, /altapurelabs\.com\/api\/instagram\/callback/);
  const refused = await page(t, { answers: signIn, health: { error: 'Meta no longer accepts the login.', reconnect: true } });
  assert.match(refused.root.querySelector('.mk-dm-state').textContent, /no longer accepts/); assert.equal(refused.find('Connect again').hidden, false); await refused.press('Connect again');
  assert.equal(refused.of('open').length, 1); assert.equal(refused.of('instagram_disconnect').length, 0);
});
test('Coming back from Meta says what happened, and a connection is checked at once', async t => {
  for (const [result, text] of [['denied', /sent you back without connecting/], ['expired', /no longer valid/], ['wrong_account', /no Instagram account was shared/], ['choose_one', /tick only the store/], ['connection_failed&code=200', /its code is 200/], ['connection_failed&code=<b>', /did not complete the connection\. Try again/]]) {
    const h = await page(t, { hash: '?instagram=' + result }); assert.equal(h.root.closest('section').hidden, false); assert.match(h.status(), text); assert.equal(h.window.location.search, ''); assert.equal(h.of('assistant_connection').length, 0);
  }
  const good = await page(t, { hash: '?instagram=connected' }); await settle(); assert.match(good.status(), /Instagram is connected\./); assert.equal(good.of('assistant_connection').length, 1); assert.match(good.root.querySelector('.mk-dm-checks').textContent, /Can read messages/);
});
test('Disconnecting asks first and says that the saved messages go and the people stay', async t => {
  let connected = true, asked = ''; const h = await page(t, { answers: { instagram_disconnect: () => { connected = false; return { disconnected: true }; }, assistant_board: () => ({ on: false, connected, username: 'dept', stages: brain.STAGES, people: [], health: {}, funnel: null }) } });
  h.window.confirm = text => { asked = text; return false; }; await h.press('Disconnect'); assert.match(asked, /removes the Instagram sign-in, so the assistant answers nobody, and it deletes the messages saved from this account\. The people and notes in the assistant are kept\.$/); assert.doesNotMatch(asked, /chats saved so far are kept/); assert.equal(h.of('instagram_disconnect').length, 0);
  h.window.confirm = () => true; await h.press('Disconnect'); assert.equal(h.of('instagram_disconnect').length, 1); assert.match(h.root.textContent, /Instagram is not connected/);
});
test('The switch shows what the server has, also when turning it off could not be saved or it was switched elsewhere', async t => {
  const h = await page(t, { settings: { autopilot: true } }), state = () => h.root.querySelector('.mk-dm-state').textContent, auth = h.window.PureAdminAuth, real = auth.fetch;
  assert.match(state(), /On for @dept/);
  // The connection drops while the owner turns it off. The server still has it on, so the page must say so.
  auth.fetch = async (url, options = {}) => options.body && JSON.parse(options.body).action === 'save_workspace' ? new Response(JSON.stringify({ error: 'The connection was lost.' }), { status: 502 }) : real.call(auth, url, options);
  await h.press('Turn off'); assert.match(h.status(), /not saved yet/); assert.match(state(), /On for @dept/); assert.ok(h.find('Turn off')); assert.equal(h.saved().outreach.autopilot, true);
  await h.reopen(); assert.match(state(), /On for @dept/); assert.equal(h.find('Turn on'), undefined);
  auth.fetch = real; await settle(); assert.equal(h.saved().outreach.autopilot, true, 'the switch that failed is not made later either');
  // Turned off on another device: this page follows, and turning it on again from here holds.
  h.elsewhere(work => { work.outreach.autopilot = false; }); await h.reopen(); assert.match(state(), /^Off/); assert.match(state(), /answers nobody until you turn it on/);
  await h.press('Turn on'); assert.equal(h.saved().outreach.autopilot, true); assert.match(state(), /On for @dept/); assert.match(h.status(), /The assistant is on/);
  await h.press('Turn off'); assert.equal(h.saved().outreach.autopilot, false); assert.match(state(), /^Off/);
});
test('After Meta sends the owner back without a connection, the button to start again is there', async t => {
  for (const result of ['denied', 'expired', 'unavailable']) {
    const h = await page(t, { hash: '?instagram=' + result }); await settle(100);
    assert.equal(h.find('Connect again').hidden, false, result); assert.doesNotMatch(h.status(), /Connect again|Connect Instagram/, 'no button is named that may read differently');
    if (result === 'unavailable') assert.match(h.status(), /could not be saved just now\. Try again in a few minutes\./);
  }
  // A permission that Meta did not give can only come with a new sign-in.
  const h = await page(t, { answers: { assistant_connection: () => ({ ...ready, permissions: ['instagram_basic'] }) } }); assert.equal(h.find('Connect again').hidden, true);
  await h.press('Check connection'); assert.match(h.root.querySelector('.mk-dm-checks').textContent, /Not allowed by Meta: instagram_manage_messages/); assert.equal(h.find('Connect again').hidden, false);
});
test('Signing in again while the assistant is open shows its chats again, and nothing of the account in between', async t => {
  const h = await page(t, { settings: { autopilot: true }, people: [person('2', { stage: 'needs_you', mode: 'paused', note: 'Asks for 60%' })] }), auth = h.window.PureAdminAuth;
  const sign = async value => { auth.authenticated = value; h.window.dispatchEvent(new h.window.CustomEvent('pure-admin-auth-change', { detail: { authenticated: value } })); await settle(150); };
  assert.equal(h.root.querySelectorAll('.mk-email-thread').length, 1); const before = h.of('assistant_board').length;
  await sign(false); assert.equal(h.root.querySelectorAll('.mk-email-thread').length, 0); assert.match(h.root.querySelector('.mk-dm-state').textContent, /Checking/); assert.doesNotMatch(h.root.querySelector('.mk-dm-state').textContent, /@dept/);
  assert.equal(h.find('Disconnect').hidden, true); assert.equal(h.find('Check connection').disabled, true);
  await sign(true); assert.equal(h.root.closest('section').hidden, false); assert.ok(h.of('assistant_board').length > before); assert.equal(h.root.querySelectorAll('.mk-email-thread').length, 1); assert.match(h.root.textContent, /Asks for 60%/);
});
test('The keyboard keeps its place in the chat list when the list is drawn again', async t => {
  const h = await page(t, { settings: { autopilot: true }, people: [person('1'), person('2', { stage: 'needs_you', mode: 'paused' })] }), active = () => h.window.document.activeElement;
  const all = h.find('All 2'); all.focus(); all.click(); assert.equal(active().textContent, 'All 2'); assert.notEqual(active(), all, 'the list was drawn again');
  const row = [...h.root.querySelectorAll('.mk-email-thread')].find(item => item.textContent.includes('@user2')); row.focus(); row.click(); await settle(60);
  assert.equal(active().className, 'mk-email-thread'); assert.match(active().textContent, /@user2/);
  await h.reopen(); assert.equal(active().className, 'mk-email-thread'); assert.match(active().textContent, /@user2/);
  // Their chat left this view: the keyboard stays in the list.
  const needs = h.find('Needs you 1'); needs.click(); await settle(60); const first = [...h.root.querySelectorAll('.mk-email-thread')].find(item => item.textContent.includes('@user2')); first.focus();
  h.find('All 2').click(); await settle(60); assert.match(active().textContent, /@user2/);
});
