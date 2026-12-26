'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const autopilot = require('../lib/affiliate-autopilot');
const brain = require('../lib/affiliate-brain');
const outreach = require('../lib/affiliate-outreach');
const knowledge = require('../lib/store-knowledge');
const invite = require('../lib/affiliate-invite');
const { assistantFixture, read, ago, MINUTE, HOUR, DAY, IG, THEM } = require('./helpers/assistant-fixture.cjs');
let f;
test.before(async () => { f = await assistantFixture(); });
test.after(async () => { await f?.close(); });
const ASK = 'Hi, do you have an affiliate program?', JOIN = outreach.JOIN;
const [WHO, PLATFORM, WHERE] = brain.questionsOf({ qualify: [] }).map(row => row.id);
const noon = Date.parse('2026-12-23T17:00:00Z');
const go = b => autopilot.tick(b.deps);

test('It does nothing until the owner turns it on, and then checks the inbox by itself', async () => {
  const off = await f.reset({ outreach: { autopilot: false } }); await off.they(ASK);
  assert.equal(await go(off), null); assert.equal(off.syncs + off.reads, 0);
  // A webhook that stopped working must not hide new messages.
  const on = await f.reset(); on.onSync = () => { on.onSync = null; return on.they(ASK); };
  assert.deepEqual(await go(on), { answered: 1, left: 0 }); assert.equal(on.syncs, 1);
  assert.equal(await go(on), null); assert.equal(on.syncs, 1);
});
test('A whole chat: it answers, asks, gives the link, and sees the visit and the sign-up', async () => {
  const b = await f.reset(); await b.they(ASK); await go(b);
  let p = await b.person(); assert.equal(p.stage, 'qualifying'); assert.equal(p.source, 'keyword'); assert.equal(p.username, 'ana.lifts'); assert.equal(p.facts.asked[WHO], 1);
  assert.ok(b.sent[0].message.startsWith(outreach.ASSISTANT)); assert.match(b.sent[0].message, /40%/); assert.equal(b.sent[0].message.includes('http'), false);
  await b.wait(3 * MINUTE); await b.they('Mostly lifters, some work in labs', 2.5 * MINUTE);
  b.reading = read({ intent: 'interested', questions: [], answers: [{ id: WHO, answer: 'Lifters, some lab staff' }, { id: 'made-up', answer: 'x' }] }); b.message = 'That can work when some of them buy for a lab. Open {link}, choose “Join free” and pick a code.';
  await go(b); p = await b.person(); const link = autopilot.linkFor(p);
  assert.equal(p.stage, 'link_sent'); assert.deepEqual(p.facts.answers, { [WHO]: 'Lifters, some lab staff' }); assert.ok(b.sent[1].message.includes(link)); assert.equal(b.sent[1].message.includes(outreach.ASSISTANT), false);
  assert.deepEqual(outreach.faults(b.sent[1].message, { dm: true }), []); assert.match(link, /^https:\/\/www\.moleculedept\.com\/join\/[a-z0-9]{10}$/);

  const visit = async (headers, token = p.link_token, method = 'GET') => { const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(n) { this.code = n; return this; }, end() { return this; }, json() { return this; } }; await invite.open({ method, headers }, res, token, { db: f.db }); return res; };
  const phone = { 'user-agent': 'Mozilla/5.0 (iPhone) Instagram 400' };
  for (const quiet of [{ 'user-agent': 'facebookexternalhit/1.1' }, { ...phone, 'sec-gpc': '1' }]) { const res = await visit(quiet); assert.equal(res.code, 302); assert.equal(res.headers.Location, JOIN); assert.equal(res.headers['Set-Cookie'], undefined); }
  assert.equal((await visit(phone, 'zzzzzzzzzz')).headers['Set-Cookie'], undefined); assert.equal((await b.person()).link_clicked_at, null);
  const res = await visit(phone); await visit(phone); assert.match(res.headers['Set-Cookie'], /^md_join=[a-z0-9]{10}; Max-Age=2592000; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
  await invite.joined(f.db, 'a=b; ' + res.headers['Set-Cookie'].split(';')[0]); await invite.joined(f.db, 'md_join=' + p.link_token); await invite.joined(f.db, undefined);
  p = await b.person(); assert.equal(p.stage, 'joined'); assert.ok(p.joined_at && p.link_clicked_at);
  assert.deepEqual(await b.events(), ['started', 'answered', 'answered', 'link_sent', 'link_opened', 'joined']);
  const board = await autopilot.board(b.deps); assert.deepEqual([board.funnel.answered, board.funnel.wrote_back, board.funnel.qualified, board.funnel.link_sent, board.funnel.link_opened, board.funnel.joined], [1, 1, 1, 1, 1, 1]);
  assert.deepEqual(board.funnel.sources, [{ source: 'keyword', people: 1, joined: 1 }]); assert.equal(board.funnel.questions[0].answered, 1); assert.ok(board.funnel.median_seconds >= 60);
  assert.equal(board.people[0].answers[0].answer, 'Lifters, some lab staff'); assert.equal(JSON.stringify(board).includes('ciphertext'), false);
});
test('It waits one to two minutes, lets people finish, and answers several messages once', async () => {
  const b = await f.reset(); await b.they(ASK, 20000); await go(b); assert.equal(b.sent.length + b.reads, 0);
  const set = outreach.settings({}), at = Date.now(), them = (text, age, id = 'a' + age) => ({ from: 'them', text, at: at - age, id, context: {} });
  for (const id of ['a', 'mid.x', 'zz9']) assert.ok(autopilot.pause(id) >= MINUTE && autopilot.pause(id) < 2 * MINUTE);
  assert.equal(autopilot.due([them(ASK, 55000)], null, set, at), null); assert.equal(autopilot.due([them(ASK, 121000)], null, set, at).kind, 'answer');
  assert.equal(autopilot.due([them(ASK, 100000), them('and', 30000)], null, set, at), null); assert.equal(autopilot.due([them(ASK, 300000), them('and', 30000)], null, set, at).kind, 'answer');
  const c = await f.reset(); await c.they('Hey', 4 * MINUTE); await c.they('affiliate?', 3.5 * MINUTE); await c.they('what do you pay', 3 * MINUTE); await go(c);
  assert.equal(c.sent.length, 1); assert.equal(c.prompts[0].input.LATEST, 'Hey\naffiliate?\nwhat do you pay');
});
test('Every fixed message reads cleanly and stays within what we may say', () => {
  const set = outreach.settings({}), all = [outreach.ASSISTANT, ...Object.values(brain.SAY), autopilot.commentText({ body: 'partner please' }, set), ...outreach.facts(set)];
  for (const text of all) { assert.doesNotMatch(text, /\.\.|undefined|null|  |\{/, text); assert.ok(text.length <= 1000, text); }
  for (const text of [...Object.values(brain.SAY), autopilot.commentText({ body: 'partner' }, set)]) assert.deepEqual(outreach.faults(text), [], text);
});
test('Personal messages never reach the AI', async () => {
  const b = await f.reset(); await b.they('yo you at the gym today?'); await b.they('happy birthday!!', 3 * MINUTE, { who: '3333333' });
  await go(b); assert.equal(b.reads, 0); assert.equal(await b.person(), undefined);
  // A start word in a personal chat is read once, left alone, and does not open the chat to the AI.
  const c = await f.reset(); await c.they('my partner says hi'); c.reading = read({ about_program: false, intent: 'other', summary: 'Greets.' }); await go(c);
  assert.equal(c.sent.length, 0); assert.equal((await c.person()).stage, 'new'); await c.they('how is your mom', 2.5 * MINUTE); await go(c); assert.equal(c.reads, 1); assert.deepEqual((await autopilot.board(c.deps)).people, []);
});
test('It answers people who reply to an invitation the owner pasted by hand', async () => {
  const text = 'Hi Ana, this is Molecule Dept. We would like to have you as an affiliate. Would you like to hear more?';
  for (const pasted of [text + ' ' + JOIN, text.toLowerCase()]) {
    const b = await f.reset({ messages: [{ lead_id: 'l1', type: 'outbound', channel: 'dm', text }], leads: [{ id: 'l1', name: 'Ana', handle: '@Ana.Lifts', niche: 'Strength training' }] });
    await b.owner(pasted, 5 * HOUR); await b.they('sure, tell me'); await go(b);
    assert.equal(b.sent.length, 1, pasted); assert.equal((await b.person()).source, 'invitation'); assert.equal(b.prompts[0].input.about_them.niche, 'Strength training');
  }
  // The same words sent on X are no invitation on Instagram, and the assistant leaves that chat alone.
  const onX = await f.reset({ messages: [{ lead_id: 'l1', type: 'outbound', channel: 'dm', text }], leads: [{ id: 'l1', name: 'Ana', platform: 'X', handle: '@ana' }] });
  await onX.owner(text, 5 * HOUR); await onX.they('sure, tell me'); await go(onX); assert.equal(onX.sent.length, 0);
  const own = await f.reset(); await own.owner('Hey, we met at the expo', 5 * HOUR); await own.they('affiliate program?'); await go(own); assert.equal(own.sent.length, 0);
  const off = await f.reset({ outreach: { start_invited: false } }); await off.owner('Join: ' + JOIN, 5 * HOUR); await off.they('sure'); await go(off); assert.equal(off.sent.length, 0);
});
test('Story replies, start links and ads open a chat, each only when it should', async () => {
  const start = async (body, context, set) => { const b = await f.reset({ outreach: set }); await b.they(body, 3 * MINUTE, { context }); await go(b); return (await b.person())?.source; };
  assert.equal(await start('Collab', { story: true }), 'story'); assert.equal(await start('fire', { story: true }), undefined);
  assert.equal(await start('hello', { ref: 'affiliate' }), 'link'); assert.equal(await start('hello', { ref: 'support' }), undefined);
  assert.equal(await start('hello', { ad: '99' }), undefined); assert.equal(await start('hello', { ad: '99' }, { start_ads: true }), 'ad');
  assert.equal(await start('LABCODE please', {}, { keywords: ['labcode'] }), 'keyword'); assert.equal(await start('labcodes', {}, { keywords: ['labcode'] }), undefined);
});
test('It steps back when the owner writes, and comes back only when asked', async () => {
  const b = await f.reset(); await b.they(ASK); b.onSync = () => { b.onSync = null; return b.owner('I will call you', MINUTE); };
  await go(b); assert.equal(b.reads, 0); assert.equal(b.sent.length, 0);
  const c = await f.reset(); await c.they(ASK); await go(c); await c.wait(5 * MINUTE); await c.owner('Hey, it is me', 4 * MINUTE); await c.they('oh hi', 3 * MINUTE); await go(c);
  let p = await c.person(); assert.equal(p.mode, 'paused'); assert.equal(c.sent.length, 1); assert.deepEqual(await c.events(), ['started', 'answered', 'taken_over']);
  c.message = 'Payouts are monthly, by US bank transfer or USDC. What do you mostly post about these days?';
  await autopilot.change({ participant_id: THEM, change: 'start' }, c.deps); await go(c); assert.equal(c.sent.length, 2); assert.ok(c.sent[1].message.startsWith(outreach.ASSISTANT), 'It says again that it is automated');
  // The owner writes while the AI is thinking.
  const d = await f.reset(); await d.they(ASK); d.message = async () => { await d.owner('Mine!'); return 'You earn 40%. Who follows you?'; }; await go(d); assert.equal(d.sent.length, 0); assert.equal((await d.person()).mode, 'paused');
});
test('A message that arrives while the AI is thinking is answered together with the first', async () => {
  const b = await f.reset(); await b.they(ASK); let once = true;
  b.message = async () => { if (once) { once = false; await b.they('and how do you pay?', 0); } return 'You earn 40% of a first order. Who follows you?'; };
  assert.deepEqual(await go(b), { answered: 0, left: 0, waiting: 1 }); assert.equal(b.sent.length, 0); await b.wait(3 * MINUTE); await go(b); assert.equal(b.sent.length, 1);
  assert.match(b.prompts.at(-1).input.conversation, /how do you pay/);
});
test('Stops, people, prices, age and use get the fixed answer, whatever the AI makes of it', async () => {
  const cases = [['stop', {}, null, 'stopped', 'stopped'], ['please don’t message me again, affiliate spam', {}, null, 'stopped', 'stopped'],
    ['affiliate: can I talk to a person', {}, brain.SAY.person, 'needs_you', 'paused'], ['affiliate? are you a bot', {}, brain.SAY.bot, 'qualifying', 'auto'],
    ['affiliate at 60%?', { intent: 'negotiating' }, brain.SAY.terms, 'needs_you', 'paused'], ['affiliate, I am 17', { under_21: true }, brain.SAY.age, 'not_a_fit', 'paused'],
    ['affiliate, also what dose should I run', {}, brain.SAY.use, 'qualifying', 'auto'], ['affiliate, I would post my cycle', { use: 'plans' }, brain.SAY.posts, 'needs_you', 'auto'],
    ['affiliate? not for me', { intent: 'not_interested' }, brain.SAY.no, 'not_a_fit', 'auto'], ['affiliate, 200 followers', { fit: 'no', fit_reason: 'Too small' }, brain.SAY.fit, 'not_a_fit', 'paused']];
  for (const [text, reading, says, stage, mode] of cases) {
    const b = await f.reset(); await b.owner('Join us: ' + JOIN, HOUR); await b.they(text); b.reading = read(reading); await go(b); const p = await b.person();
    assert.deepEqual([p.stage, p.mode], [stage, mode], text); assert.equal(b.writes, 0, text); if (says) assert.ok(b.sent[0].message.endsWith(says), text); else { assert.equal(b.sent.length, 0); assert.equal(b.reads, 0); }
    assert.equal(b.emails.length, stage === 'needs_you' ? 1 : 0, text); assert.deepEqual(outreach.faults(says || ''), []);
  }
  const b = await f.reset(); await b.owner('Join us: ' + JOIN, HOUR); await b.they('STOP'); await go(b); await b.they('affiliate link?'); assert.equal(await go(b), null);
  await assert.rejects(autopilot.change({ participant_id: THEM, change: 'start' }, b.deps), { code: 'DO_NOT_CONTACT' });
  for (const fine of ['When do you stop paying commission?', 'I don’t message brands often, tell me more', 'Can I contact you by email?']) assert.equal(brain.STOP.test(fine), false, fine);
});
test('Someone on the do-not-contact list gets no answer, no reminder, no follow-up and no private message', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: noon });
  const listed = [{ id: 'l1', name: 'Ana', handle: '@Ana.Lifts', do_not_contact: true, stage: 'Dormant' }], mark = () => f.pg.query('update public.ap_marketing_workspaces set payload=jsonb_set(payload,\'{leads}\',$1::jsonb)', [JSON.stringify(listed)]);
  const b = await f.reset({ leads: listed }); await b.they(ASK); assert.deepEqual(await go(b), { answered: 0, left: 1 });
  let p = await b.person(); assert.deepEqual([p.stage, p.mode], ['stopped', 'stopped']); assert.match(p.note, /do-not-contact list/); assert.deepEqual(await b.events(), ['stopped']);
  // Four hours later a reminder would be due. She did not write again, and nothing goes out.
  t.mock.timers.setTime(noon + 4 * HOUR); await go(b); assert.equal(b.sent.length + b.reads + b.writes + b.emails.length, 0);
  await assert.rejects(autopilot.change({ participant_id: THEM, change: 'start' }, b.deps), { code: 'DO_NOT_CONTACT' });
  // A similar name is somebody else.
  const other = await f.reset({ leads: [{ ...listed[0], handle: '@ana_lifts' }] }); await other.they(ASK); await go(other); assert.equal(other.sent.length, 1);
  // Marked after the chat began, with a follow-up waiting for the owner to send: the follow-up goes, and so does the chat.
  t.mock.timers.setTime(noon); const c = await f.reset(); await c.they(ASK); await go(c); assert.equal(c.sent.length, 1);
  t.mock.timers.setTime(noon + 3 * DAY + HOUR); c.message = 'A lab manager who reorders keeps paying 10% to you. Worth a look?'; await go(c); assert.match((await c.person()).draft, /keeps paying/);
  await mark(); t.mock.timers.setTime(noon + 3 * DAY + HOUR + 3 * MINUTE); assert.deepEqual(await go(c), { answered: 0, left: 1 });
  p = await c.person(); assert.deepEqual([p.stage, p.mode, p.draft], ['stopped', 'stopped', '']); assert.equal(c.sent.length, 1); assert.equal((await autopilot.summary(c.deps)).waiting.length, 0);
  // A reminder that is due for someone marked in the meantime is not sent either.
  t.mock.timers.setTime(noon); const d = await f.reset(); await d.they(ASK); await go(d); await mark(); t.mock.timers.setTime(noon + 4 * HOUR); d.message = 'Still curious? Tell me who follows you.'; await go(d);
  assert.equal(d.sent.length, 1); assert.equal(d.writes, 1); assert.equal((await d.person()).mode, 'stopped');
  const e = await f.reset({ outreach: { start_comments: true }, leads: [{ id: 'l2', name: 'Kim', handle: 'KIM', do_not_contact: true }] });
  await f.pg.query('insert into public.ap_marketing_ig_comments(comment_id,ig_user_id,participant_id,username,body,commented_at) values($1,$2,$3,$4,$5,now())', ['90001', IG, '4444444', 'kim', 'PARTNER please']);
  await go(e); assert.equal(e.privately.length, 0); assert.equal((await f.pg.query('select state from public.ap_marketing_ig_comments')).rows[0].state, 'skipped'); assert.equal(await e.person('4444444'), undefined);
});
test('Disconnecting Instagram keeps the people and their notes, and they show again when the same account is connected again', async () => {
  const b = await f.reset(), count = async table => Number((await f.pg.query('select count(*) from public.' + table)).rows[0].count); await b.they(ASK); await go(b);
  assert.equal((await autopilot.board(b.deps)).people.length, 1); // The saved messages are left out here: the live table deletes them with the sign-in, and this test copy of it does not.
  const before = [await count('ap_marketing_dm_people'), await count('ap_marketing_dm_events')];
  // The test database client has no delete, so this one statement is passed on as it is.
  const db = { from: table => Object.assign(b.deps.db.from(table), { delete: () => ({ eq: (column, value) => f.pg.query('delete from public.' + table + ' where ' + column + '=$1', [value]).then(() => ({ data: [], error: null }), error => ({ data: null, error })) }) }) };
  assert.deepEqual(await require('../lib/admin-marketing-platform').disconnect(db), { disconnected: true });
  const off = await autopilot.board(b.deps); assert.deepEqual([off.connected, off.people.length], [false, 0]); assert.equal(await go(b), null); assert.equal(b.sent.length, 1);
  assert.deepEqual([await count('ap_marketing_ig_auth'), await count('ap_marketing_dm_people'), await count('ap_marketing_dm_events')], [0, ...before]);
  await f.pg.query('insert into public.ap_marketing_ig_auth(ig_user_id,username,ciphertext,webhook_subscribed) values($1,$2,$3,true)', [IG, 'dept', 'x']);
  const again = await autopilot.board(b.deps); assert.deepEqual([again.connected, again.people.map(row => row.username)], [true, ['ana.lifts']]);
});
test('The owner cannot answer by hand someone who was stopped or is on the do-not-contact list', async () => {
  const b = await f.reset(); await b.they(ASK); await go(b);
  await autopilot.byHand({ recipient_id: THEM, message: 'Hello' }, b.deps); await autopilot.byHand({ recipient_id: '7777777', message: 'Hello' }, b.deps);
  await autopilot.change({ participant_id: THEM, change: 'stop' }, b.deps);
  await assert.rejects(autopilot.byHand({ recipient_id: THEM, message: 'Hello' }, b.deps), { status: 409, code: 'DO_NOT_CONTACT', message: 'This person asked us to stop writing.' });
  // The assistant is off, so nothing sweeps the list. The owner's answer is still refused, and the chat is closed for good.
  const off = await f.reset({ outreach: { autopilot: false }, leads: [{ id: 'l1', name: 'Ana', handle: '@Ana.Lifts', do_not_contact: true, stage: 'Dormant' }] });
  await off.they(ASK); await f.pg.query('insert into public.ap_marketing_dm_people(ig_user_id,participant_id,source,username,link_token) values($1,$2,$3,$4,$5)', [IG, THEM, 'owner', 'ana.lifts', 'tokentoken']);
  await assert.rejects(autopilot.byHand({ recipient_id: THEM, message: 'Hello' }, off.deps), { code: 'DO_NOT_CONTACT' });
  const p = await off.person(); assert.deepEqual([p.mode, p.stage], ['stopped', 'stopped']); assert.match(p.note, /do-not-contact list/); assert.deepEqual(await off.events(), ['stopped']); assert.equal(off.sent.length, 0);
  // The route asks before it sends.
  const route = fs.readFileSync(path.join(__dirname, '../lib/admin-marketing.js'), 'utf8');
  assert.ok(route.indexOf("if(body.action==='instagram_send')await assistant().byHand(body,context);") > 0 && route.indexOf('assistant().byHand(body,context)') < route.indexOf('platform.sendReply('));
});
test('A wrong answer is rewritten, and one that stays wrong goes to the owner', async () => {
  const bad = ['We can do 60% for you. Who follows you?', 'You earn 40%. Who follows you? Where do you post?', 'See https://evil.example.org. Who follows you?', 'Join at {link}. Who follows you?', 'You earn 40%.', 'I am a real person. Who follows you?', 'It helps fat loss. Who follows you?', ''];
  for (const text of bad) {
    const b = await f.reset(); await b.they(ASK); let tries = 0; b.message = () => (++tries === 1 ? text : 'You earn 40% of a first order. Who follows you?'); await go(b);
    assert.equal(b.writes, 2, text); assert.ok(b.prompts.filter(row => row.input.fix_these)[0].input.fix_these.length); assert.equal(b.sent.length, 1);
  }
  const b = await f.reset(); await b.they(ASK); b.verdict = { ok: false, problems: ['FACTS do not say that payouts are weekly'] }; await go(b);
  assert.equal(b.writes, 3); assert.ok(b.sent[0].message.endsWith(brain.SAY.unsure)); const p = await b.person(); assert.equal(p.stage, 'needs_you'); assert.match(p.note, /weekly/); assert.match(p.draft, /40%/); assert.match(b.emails[0].subject, /@ana\.lifts needs you/);
  assert.equal(brain.repeats('You earn 40% of a first order and more later', ['Hi. You earn 40% of a first order and more later on.']), true); assert.equal(brain.repeats('Where would you share it?', ['Who follows you?']), false);
});
test('A question about a product is answered from the catalogue, and never with a price, a product or a page that is not ours', async () => {
  const [bpc, tb] = ['bpc-157', 'tb-500'].map(id => knowledge.products.find(row => row.id === id)), usd = size => '$' + size.price.toFixed(2), other = tb.sizes.find(size => !bpc.sizes.some(row => row.price === size.price));
  const Q = 'Do you have BPC-157 and what does it cost?', then = ' Which platform do you post on most?', good = 'Yes, we carry BPC-157 for approved US laboratories, for research only: ' + bpc.sizes.map(size => size.size + ' is ' + usd(size)).join(' and ') + '.' + then;
  const chat = async (text = Q, reading = {}) => { const b = await f.reset(); await b.they(ASK); await go(b); await b.wait(3 * MINUTE); await b.they(text, 2.5 * MINUTE); b.reading = read({ about_program: false, about_store: true, questions: [text], ...reading }); return b; };
  const b = await chat(); b.message = good; await go(b);
  assert.equal(b.sent[1].message, good); assert.deepEqual([b.writes, b.checks, (await b.person()).stage], [2, 2, 'qualifying']);
  const [reader, writer, checker] = ['You read', 'You write', 'You check'].map(start => b.prompts.findLast(row => row.system.startsWith(start)));
  assert.match(reader.system, /about_store is true when LATEST asks what we sell, whether we carry a product, what something costs/); assert.ok(writer.system.includes(outreach.STORE_RULE)); assert.match(writer.system, /using only FACTS and STORE/);
  assert.match(checker.system, /names a product, a size, a price or a page that STORE and PAGES do not list/); assert.deepEqual(writer.input.PLAN.answer, [Q]);
  for (const given of [writer.input, checker.input]) { assert.deepEqual(given.STORE, knowledge.lines); assert.ok(given.STORE.includes('BPC-157: ' + bpc.sizes.map(size => size.size + ' ' + usd(size)).join(', ') + '.')); assert.deepEqual(given.PAGES, knowledge.pages.filter(page => page.url !== JOIN)); }
  // Each of these is refused once and written again: a made-up price, another product’s price, the price of another size, a product, a page and an address that are not ours, and a health claim.
  const bad = [['Yes, BPC-157 5 mg is $19.99.', /“\$19\.99” is not part of the offer/], ['Yes, BPC-157 5 mg is ' + usd(other) + '.', /not the price of the product named with it/], ['Yes, BPC-157 ' + bpc.sizes[1].size + ' is ' + usd(bpc.sizes[0]) + '.', /not the price of the size named with it/],
    ['Yes, we have BPC-157 and Ipamorelin.', /“Ipamorelin” is not a product we sell/], ['Yes, we have Ipamorelin. We do not sell it for personal use.', /“Ipamorelin” is not a product we sell/],
    ['Prices are on https://example.org/bpc-157.', /not in PAGES/], ['Prices are on https://www.moleculedept.com/product/bpc-158.', /not in PAGES/], ['See ' + bpc.url + ' and ' + knowledge.pages[1].url + '.', /more than one page/],
    ['Write to sales@example.org for prices.', /email address that is not ours/], ['BPC-157 5 mg is ' + usd(bpc.sizes[0]) + ' and it helps healing.', /“healing” reads as a health or sales claim/]];
  for (const [text, fault] of bad) {
    const c = await chat(); let tries = 0; c.message = () => (++tries === 1 ? text + then : good); await go(c);
    assert.equal(c.writes, 3, text); assert.match(c.prompts.find(row => row.input.fix_these).input.fix_these.join(' '), fault, text); assert.equal(c.sent[1].message, good, text);
  }
  // What we do not carry is said plainly, and one page of ours may be written out.
  const none = 'We do not carry Ipamorelin. We do carry BPC-157 for approved US laboratories, for research only, and its sizes and prices are on ' + bpc.url + '.' + then, c = await chat('Do you have Ipamorelin or BPC-157?'); c.message = none; await go(c);
  assert.equal(c.sent[1].message, none); assert.equal(c.writes, 2);
  // A question about use still gets the fixed answer, with or without the AI noticing, and nothing is written for it.
  for (const [text, reading] of [['What dose of BPC-157 should I take?', {}], ['And what is BPC-157 good for?', { use: 'asks' }]]) { const d = await chat(text, reading); await go(d); assert.equal(d.writes, 1, text); assert.equal(d.sent[1].message, brain.SAY.use, text); }
  // Their own order stays with the owner, and so does anything the AI did not clearly mark as a question about the store.
  for (const reading of [{ about_store: false }, { about_store: 'yes' }]) { const d = await chat('Where is my order?', reading); await go(d); const p = await d.person(); assert.deepEqual([d.writes, d.sent.length, p.stage, p.mode], [1, 1, 'needs_you', 'paused']); }
  // A question about a product does not open a chat, with or without a start word in it.
  const cold = await f.reset(); await cold.they(Q); await go(cold); assert.equal(cold.reads + cold.sent.length, 0);
  const word = await f.reset(); await word.they('My partner asks: ' + Q); word.reading = read({ about_program: false, about_store: true, questions: [Q] }); await go(word); assert.deepEqual([word.reads, word.writes, word.sent.length, (await word.person()).stage], [1, 0, 0, 'new']);
  const plan = stage => brain.decide({ questions: [Q], answers: {}, use: 'none', fit: 'unclear', summary: '', intent: 'question', about_program: false, about_store: true }, { rows: [{ from: 'them', text: Q }], person: { facts: {}, stage }, set: outreach.settings({}) }).action;
  assert.deepEqual(Object.keys(brain.STAGES).filter(stage => plan(stage) === 'say'), ['qualifying', 'qualified', 'link_sent', 'joined']);
});
test('A question the facts do not cover stays on the owner’s list while the chat goes on', async () => {
  const b = await f.reset(); await b.they(ASK); b.extra = { cannot_answer: ['Do you ship samples to Guam?'] }; await go(b);
  let p = await b.person(); assert.equal(p.stage, 'needs_you'); assert.equal(p.mode, 'auto'); assert.match(p.note, /Guam/); assert.equal(b.emails.length, 1);
  b.extra = {}; await b.wait(3 * MINUTE); await b.they('ok, mostly lifters', 2.5 * MINUTE); b.reading = read({ questions: [], answers: [{ id: WHO, answer: 'Lifters' }] }); b.message = 'Good to know. Open {link} and pick a code.'; await go(b);
  p = await b.person(); assert.equal(b.sent.length, 2); assert.equal(p.stage, 'needs_you'); assert.match(p.note, /Guam/); assert.equal(b.emails.length, 1);
  await b.wait(MINUTE); await b.owner('Guam works'); await go(b); await b.wait(3 * MINUTE); await go(b); assert.equal((await b.person()).stage, 'link_sent');
});
test('The link goes out at once to someone who asks, and nobody is asked a third time', () => {
  const set = outreach.settings({}), rows = [{ from: 'them', text: 'affiliate link please' }], plan = (reading, person = {}) => brain.decide({ questions: [], answers: {}, about_program: true, use: 'none', fit: 'unclear', summary: '', intent: 'interested', ...reading }, { rows, person: { facts: {}, stage: 'qualifying', ...person }, set });
  assert.deepEqual([plan({ intent: 'ready' }).link, plan({ intent: 'ready' }).ask], [true, null]); assert.equal(plan({}).ask.id, WHO); assert.equal(plan({}).link, false);
  assert.equal(plan({}, { facts: { asked: { [WHO]: 1 } } }).ask.id, PLATFORM); assert.equal(plan({}, { facts: { asked: { [WHO]: 2, [PLATFORM]: 2, [WHERE]: 1 } } }).ask.id, WHERE);
  const tired = plan({}, { facts: { asked: { [WHO]: 2, [PLATFORM]: 2, [WHERE]: 2 } } }); assert.deepEqual([tired.ask, tired.link], [null, true]);
  const again = plan({ answers: { [WHO]: 'x' } }, { stage: 'link_sent', link_sent_at: 'x' }); assert.equal(again.link, false); assert.equal(plan({ intent: 'ready' }, { stage: 'joined' }).stage, 'joined');
  const careful = brain.decide({ questions: [], answers: { [WHO]: 'x' }, about_program: true, use: 'none', intent: 'interested' }, { rows, person: { facts: {}, stage: 'qualifying' }, set: { ...set, link_after: 2 } }); assert.equal(careful.link, false); assert.equal(careful.ask.id, PLATFORM);
});
test('When the AI is down it tries three times, then hands over', async () => {
  const b = await f.reset(); await b.they(ASK); b.reading = Error('down');
  for (const wait of [1, 3, 5]) { await go(b); await b.wait(wait * MINUTE); } await go(b);
  const p = await b.person(); assert.equal(p.stage, 'needs_you'); assert.match(p.note, /did not answer/); assert.equal(b.reads, 3); assert.equal(b.sent.length, 0); assert.equal(b.emails.length, 1);
  const c = await f.reset(); await c.they(ASK); c.reading = Error('down'); await go(c); assert.equal(await go(c), null); await c.wait(3 * MINUTE); c.reading = read(); await go(c); assert.equal(c.sent.length, 1); assert.equal((await c.person()).tries, 0);
});
test('A refused, lost or limited send is never repeated blindly', async () => {
  const fail = (more, status = 502) => Object.assign(Error('no'), { status, ...more });
  for (const [error, note] of [[fail({ upstream: 400, meta_code: 190 }), /signed us out/], [fail({ upstream: 400, meta_code: 10 }), /no longer allows/], [fail({}), /did not confirm/], [Error('timeout'), /did not confirm/]]) {
    const b = await f.reset(); await b.they(ASK); b.refuse = error; await go(b); const p = await b.person(); assert.match(p.note, note); assert.equal(p.stage, 'needs_you'); b.refuse = null; await b.wait(20 * MINUTE); await go(b); assert.equal(b.sent.length, 0);
  }
  const b = await f.reset(); await b.they(ASK); b.refuse = fail({ upstream: 400, meta_code: 613 }); await go(b); b.refuse = null; assert.equal(await go(b), null); assert.match((await autopilot.board(b.deps)).health.error, /slow down/);
  const row = await f.store.recordGet({ namespace: 'job', key: 'ig-assistant' }); await f.store.recordPut({ namespace: 'job', key: 'ig-assistant', version: row.version, value: { ...row.value, retry_at: ago(MINUTE) } }); await go(b); assert.equal(b.sent.length, 1);
  const c = await f.reset(); await c.they(ASK); c.onSync = () => { throw Object.assign(Error('x'), { meta_code: 190 }); }; assert.equal((await go(c)).error, 'INSTAGRAM_UNAVAILABLE'); assert.equal(await go(c), null); assert.equal(c.syncs, 1); assert.match((await autopilot.board(c.deps)).health.error, /signed us out/);
  // The code Meta gives when the person behind the connection may no longer use the app. Only a new sign-in helps.
  const refused = await f.reset(); await refused.they(ASK); refused.onSync = () => { throw Object.assign(Error('x'), { meta_code: 200 }); }; await go(refused); const { health } = await autopilot.board(refused.deps); assert.equal(health.reconnect, true); assert.match(health.error, /its code is 200\). Choose “Connect again”/);
  // A refused sync has to say what Instagram answered, or nobody can fix it.
  const d = await f.reset(); await d.they(ASK); d.onSync = () => { throw Object.assign(Error('x'), { upstream: 400, meta_code: 100, meta_message: 'Tried accessing nonexisting field' }); };
  await go(d); assert.match((await autopilot.board(d.deps)).health.error, /HTTP 400, code 100\). Tried accessing nonexisting field/);
  const e = await f.reset(); await e.they(ASK); e.onSync = () => { throw Object.assign(Error('Stored Instagram connection is invalid.'), { status: 503 }); };
  await go(e); assert.match((await autopilot.board(e.deps)).health.error, /could not be reached\. Stored Instagram connection is invalid\./);
});
test('Two workers at once send one message', async () => {
  const b = await f.reset(); await b.they(ASK); b.message = async () => { await new Promise(done => setTimeout(done, 60)); return 'You earn 40%. Who follows you?'; };
  await Promise.all([go(b), go(b)]); assert.equal(b.sent.length, 1);
});
test('Reminders go out twice, in the daytime, inside the window Instagram allows', async t => {
  const set = outreach.settings({}), them = age => ({ from: 'them', id: 'x', text: 'ok', at: noon - age, context: {} }), us = age => ({ from: 'us', id: 'o', text: 'q', at: noon - age, context: { by: 'assistant' } }), person = { mode: 'auto', stage: 'qualifying', facts: {}, seen_mid: 'x', nudges: 0, followups: 0, draft: '' };
  const at = (age, more, now = noon) => autopilot.due([them(age), us(age - 60000)], { ...person, ...more }, set, now)?.kind;
  assert.equal(at(2 * HOUR), undefined); assert.equal(at(3.1 * HOUR), 'nudge'); assert.equal(at(4 * HOUR, { nudges: 1 }), undefined); assert.equal(at(20.5 * HOUR, { nudges: 1 }), 'nudge'); assert.equal(at(23.5 * HOUR, { nudges: 1 }), undefined);
  for (const no of [{ stage: 'needs_you' }, { stage: 'joined' }, { mode: 'paused' }, { facts: { quiet: true } }]) assert.equal(at(3.1 * HOUR, no), undefined);
  assert.equal(autopilot.awake(Date.parse('2026-12-23T08:00:00Z')), false); assert.equal(at(3 * DAY + HOUR, { nudges: 2 }), 'followup'); assert.equal(at(4 * DAY, { followups: 1 }), undefined); assert.equal(at(7 * DAY, { followups: 1 }), 'followup'); assert.equal(at(8 * DAY, { followups: 2 }), undefined);

  t.mock.timers.enable({ apis: ['Date'], now: noon }); const b = await f.reset(); await b.they(ASK); await go(b); t.mock.timers.setTime(noon + 4 * HOUR);
  b.message = 'Most people start with one link in their bio. Would that fit how you post?'; await go(b); assert.equal(b.sent.length, 2); assert.equal((await b.person()).nudges, 1); assert.equal(b.reads, 1); assert.match(b.prompts.at(-2).input.PLAN.then, /did not answer our last question/);
  await go(b); assert.equal(b.sent.length, 2);
  // After the window closes the owner sends it, so the assistant only writes it.
  t.mock.timers.setTime(noon + 3 * DAY + HOUR); b.message = 'A lab manager who reorders keeps paying 10% to you. Worth a look?'; assert.deepEqual(await go(b), { answered: 0, left: 0, drafted: 1 }); assert.equal(b.sent.length, 2);
  let p = await b.person(); assert.match(p.draft, /keeps paying 10%/); assert.equal((await autopilot.summary(b.deps)).waiting.length, 1);
  await b.owner(p.draft); await go(b); assert.equal((await b.person()).mode, 'auto'); await autopilot.change({ participant_id: THEM, change: 'followed' }, b.deps); p = await b.person(); assert.deepEqual([p.followups, p.draft, p.mode], [1, '', 'auto']);
});
test('A start word in a comment gets one private message, and only that', async () => {
  const b = await f.reset({ outreach: { start_comments: true } }), comment = (id, who, body, username) => f.pg.query('insert into public.ap_marketing_ig_comments(comment_id,ig_user_id,participant_id,username,body,commented_at) values($1,$2,$3,$4,$5,now())', [id, IG, who, username, body]);
  await comment('90001', '4444444', 'PARTNER please', 'kim'); await comment('90002', '4444444', 'partner?', 'kim'); await comment('90003', '5555555', 'nice post', 'leo');
  assert.equal((await go(b)).answered, 1); assert.equal(b.privately.length, 1); assert.match(b.privately[0].message, /You commented “partner”/); assert.ok(b.privately[0].message.startsWith(outreach.ASSISTANT)); assert.deepEqual(outreach.faults(b.privately[0].message), []);
  const states = (await f.pg.query('select state,body from public.ap_marketing_ig_comments order by comment_id')).rows; assert.deepEqual(states.map(row => row.state), ['sent', 'skipped', 'skipped']); assert.equal(states[2].body, '');
  assert.equal((await b.person('4444444')).stage, 'qualifying'); await b.wait(3 * MINUTE); await b.they('lab people', 2.5 * MINUTE, { who: '4444444' }); await go(b); assert.equal(b.sent.length, 1); assert.equal(b.sent[0].message.includes(outreach.ASSISTANT), false);
  const off = await f.reset(); await comment('90009', '4444444', 'partner', 'kim'); await go(off); assert.equal(off.privately.length, 0);
});
test('It sends a file from the owner’s list once, when the moment fits', async () => {
  const files = [{ id: 'voice-1', name: 'How payouts work', when: 'They ask about pay', url: 'https://files.example.org/pay.m4a' }, { id: 'bad-1', name: 'x', when: 'y', url: 'http://files.example.org/x.exe' }];
  const b = await f.reset({ outreach: { files } }); await b.they(ASK); b.extra = { file_id: 'voice-1' }; await go(b);
  assert.deepEqual(b.files, [{ recipient_id: THEM, type: 'audio', url: files[0].url, name: 'How payouts work' }]); assert.deepEqual((await b.person()).facts.files, ['voice-1']);
  await b.wait(3 * MINUTE); await b.they('and?', 2.5 * MINUTE); b.message = 'Payouts are monthly. Where do you post?'; await go(b); assert.equal(b.files.length, 1); assert.equal(b.prompts.at(-2).input.FILES, undefined);
});
test('The owner can read, pause, move and rehearse a chat without anything going out', async () => {
  const b = await f.reset(); await b.they(ASK); await go(b); const move = (change, more) => autopilot.change({ participant_id: THEM, change, ...more }, b.deps);
  const chat = await autopilot.chat({ participant_id: THEM }, b.deps); assert.deepEqual(chat.messages.map(row => [row.from, row.assistant]), [['them', false], ['us', true]]); assert.ok(Date.parse(chat.can_reply_until) > Date.now());
  assert.equal((await move('pause')).person.mode, 'paused'); await b.wait(3 * MINUTE); await b.they('hello?', 2.5 * MINUTE); await go(b); assert.equal(b.sent.length, 1);
  assert.equal((await move('stage', { stage: 'joined' })).person.stage, 'joined'); await assert.rejects(move('stage', { stage: 'nonsense' })); await assert.rejects(move('explode')); await assert.rejects(autopilot.change({ participant_id: '9999999', change: 'pause' }, b.deps), { status: 404 });
  const before = b.sent.length, first = await autopilot.rehearse({ messages: [{ from: 'them', text: ASK }] }, b.deps); assert.ok(first.message.startsWith(outreach.ASSISTANT)); assert.equal(first.stage, 'qualifying');
  b.reading = read({ intent: 'ready', questions: [] }); b.message = 'Open {link} and choose “Join free”.'; const second = await autopilot.rehearse({ messages: [{ from: 'them', text: ASK }, { from: 'us', text: first.message }, { from: 'them', text: 'send me the link' }], person: first.person }, b.deps);
  assert.ok(second.message.includes(JOIN)); assert.equal(second.stage, 'link_sent'); assert.equal(b.sent.length, before); await assert.rejects(autopilot.rehearse({ messages: [{ from: 'us', text: 'x' }] }, b.deps));
  const other = await autopilot.change({ participant_id: '7777777', change: 'start', username: 'new.one' }, b.deps); assert.equal(other.person.stage, 'qualifying');
});
test('The webhook keeps story replies, ads, comments and what the owner types on the phone', async () => {
  const { transformSync } = require('esbuild'), { createHmac } = require('node:crypto'), code = transformSync(fs.readFileSync(path.join(__dirname, '../supabase/functions/alta-instagram-webhook/index.ts'), 'utf8'), { loader: 'ts' }).code;
  let serve; const calls = [], values = { INSTAGRAM_APP_SECRET: 's3cret', INSTAGRAM_WEBHOOK_VERIFY_TOKEN: 'v', SUPABASE_URL: 'https://db.example.org', SUPABASE_SERVICE_ROLE_KEY: 'k' };
  new Function('Deno', 'fetch', code)({ env: { get: name => values[name] }, serve: handler => { serve = handler; } }, async (url, options) => { calls.push({ table: new URL(url).pathname.split('/').pop(), method: options.method, body: JSON.parse(options.body) }); return new Response('', { status: 201 }); });
  const post = (payload, secret = 's3cret') => { const body = JSON.stringify(payload); return serve(new Request('https://db.example.org/f', { method: 'POST', body, headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(body).digest('hex') } })); };
  const from = (message, sender = THEM) => ({ sender: { id: sender }, recipient: { id: sender === IG ? THEM : IG }, timestamp: Date.now(), message: { mid: 'mid-' + Math.random(), text: 'hi', ...message } });
  const payload = { object: 'instagram', entry: [{ id: IG, messaging: [from({ reply_to: { story: { id: '1', url: 'https://x' } } }), from({ referral: { source: 'ADS', ad_id: '77', ref: 'affiliate' } }), from({ is_echo: true, text: 'typed by hand' }, IG), from({ is_deleted: true })],
    changes: [{ field: 'comments', value: { id: '90001', text: 'PARTNER', from: { id: THEM, username: 'ana.lifts' }, media: { id: '5' } } }, { field: 'comments', value: { id: '90002', text: 'thanks', from: { id: IG, username: 'dept' } } }] }] };
  assert.equal((await post(payload, 'wrong')).status, 403); assert.equal(calls.length, 0); assert.equal((await post(payload)).status, 200);
  const stored = calls.find(call => call.table === 'ap_marketing_ig_messages' && call.method === 'POST').body; assert.deepEqual(stored.map(row => [row.direction, row.context]), [['incoming', { story: true }], ['incoming', { ad: '77', ref: 'affiliate' }], ['outgoing', { echo: true }]]);
  assert.deepEqual(calls.find(call => call.table === 'ap_marketing_ig_comments').body.map(row => row.comment_id), ['90001']); assert.equal(calls.some(call => call.method === 'PATCH' && call.body.context?.echo), false);
});
test('The same name on X, TikTok, YouTube or Reddit is somebody else on Instagram', async () => {
  const mark = extra => [{ id: 'l1', name: 'Ana', handle: '@ana.lifts', do_not_contact: true, stage: 'Dormant', fit_notes: 'Notes about the other Ana', ...extra }];
  // An older record of an X profile was saved as Other. Its link says where it belongs.
  for (const extra of [{ platform: 'X' }, { platform: 'TikTok' }, { platform: 'YouTube' }, { platform: 'Reddit' }, { platform: 'Other', profile_url: 'https://x.com/ana.lifts' }]) {
    const b = await f.reset({ leads: mark(extra) }); await b.they(ASK); await go(b); assert.equal(b.sent.length, 1, JSON.stringify(extra)); assert.equal((await b.person()).mode, 'auto');
    assert.equal(JSON.stringify(b.prompts).includes('the other Ana'), false, 'their notes stay out of this chat'); await autopilot.byHand({ recipient_id: THEM, message: 'Hello' }, b.deps); assert.equal((await b.person()).mode, 'auto');
  }
  for (const extra of [{ platform: 'Instagram' }, { platform: 'Other' }, {}, { platform: 'Instagram', profile_url: 'https://linktr.ee/ana' }]) { const b = await f.reset({ leads: mark(extra) }); await b.they(ASK); await go(b); assert.equal(b.sent.length, 0, JSON.stringify(extra)); assert.equal((await b.person()).mode, 'stopped'); }
});
test('The Instagram assistant never sends an address that is not ours, also when the second check says yes', async () => {
  for (const link of ['moleculedept.com.evil.example/affiliates', 'evil.de', 'moleculedept dot com']) {
    const b = await f.reset(); await b.they(ASK); b.message = 'Read ' + link + ' first. Who follows you?'; await go(b);
    assert.equal(b.sent.length, 1); assert.ok(b.sent[0].message.endsWith(brain.SAY.unsure), link); assert.equal(b.checks, 0); assert.equal((await b.person()).stage, 'needs_you');
  }
});
test('The owner can take back a do-not-contact mark, and only the person can take back their own', async () => {
  const contacts = require('../lib/outreach-contacts'), THEIRS = { status: 409, code: 'THEIR_CHOICE', message: 'This person asked us to stop. Only they can start again, by writing to us.' }, email = 'ana@bench.example.org';
  const saved = async () => (await f.pg.query('select revision,payload from public.ap_marketing_workspaces')).rows[0], who = extra => ({ id: 'l1', name: 'Ana', email, handle: '@ana.lifts', platform: 'X', do_not_contact: true, stage: 'Dormant', updated: 'then', ...extra });
  const ready = async (extra, { reason, messages = [], more = [] } = {}) => { const b = await f.reset({ outreach: { autopilot: false }, leads: [who(extra), ...more], messages }); await b.gmail(); if (reason !== undefined) await contacts.block(f.store, email, reason); return b; };
  const off = (b, body = { email, lead_id: 'l1' }) => outreach.unstop(body, b.deps);
  // Set by the owner, or by the AI after a plain no: it goes, for the email address and on the saved list.
  for (const [extra, set] of [[{ stopped_by: 'owner' }, { reason: 'Set by the owner' }], [{ stopped_by: 'no', reply_intent: 'not_interested' }, { reason: 'Said no in a reply' }], [{ reply_intent: 'not_interested' }, {}], [{}, { reason: 'Set by the owner' }], [{ email: '', stopped_by: 'owner' }, {}]]) {
    const b = await ready(extra, set), before = await saved(); assert.deepEqual(await off(b, { lead_id: 'l1' }), { ok: true }, JSON.stringify(extra)); const after = await saved();
    assert.equal(await contacts.blocked(f.store, email), false); assert.equal('do_not_contact' in after.payload.leads[0], false); assert.equal('stopped_by' in after.payload.leads[0], false); assert.ok(after.payload.leads[0].unstopped_at); assert.equal(String(after.revision), String(before.revision)); assert.equal(after.payload.leads[0].updated, 'then');
    assert.deepEqual(await off(b), { ok: true }, 'a second time changes nothing');
  }
  // Their own request, wherever it is recorded, and a mark nobody can explain.
  const cases = [[{ stopped_by: 'them' }, {}], [{ stopped_by: 'owner' }, { reason: 'Asked us to stop in a reply' }], [{ stopped_by: 'owner' }, { reason: '' }], [{}, {}], [{ stopped_by: 'owner', reply_intent: 'unsubscribe' }, {}],
    [{ stopped_by: 'no', reply_thread: 't1', reply_snippet: 'Please stop emailing me. On Mon, Dec 21, 2026 Molecule Dept. wrote: Hi' }, {}], [{ stopped_by: 'no', reply_thread: 't1', reply_snippet: 'No thanks' }, { reason: 'Said no in a reply' }],
    [{ stopped_by: 'no' }, { messages: [{ id: 'm1', lead_id: 'l1', type: 'inbound', channel: 'dm', text: 'not for me, don’t message me again' }] }], [{ stopped_by: 'owner' }, { more: [who({ id: 'l2', platform: 'Instagram', handle: '@other', stopped_by: 'them' })] }]];
  for (const [extra, set] of cases) { const b = await ready(extra, set); await assert.rejects(off(b), THEIRS, JSON.stringify([extra, set])); assert.equal((await saved()).payload.leads[0].do_not_contact, true); if (set.reason !== undefined) assert.equal(await contacts.blocked(f.store, email), true); }
  // Linked through a third record: the same profile, and that one has the address of somebody who asked.
  const chain = await ready({ stopped_by: 'owner', email: '' }, { more: [who({ id: 'l2', stopped_by: 'owner' }), who({ id: 'l3', platform: 'Other', handle: '', stopped_by: 'them' })] }); await assert.rejects(off(chain, { lead_id: 'l1' }), THEIRS);
  // A polite no in a direct message, and our own words under their email, are no request to stop.
  for (const [extra, set] of [[{ stopped_by: 'no', channel: 'dm', reply_snippet: 'No thanks, not for me' }, {}], [{ stopped_by: 'no', reply_thread: 't1', reply_snippet: 'It is not for us. On Mon, Dec 21, 2026 Molecule Dept. wrote: Reply “no thanks” and we will not email you again.' }, {}]]) assert.deepEqual(await off(await ready(extra, set)), { ok: true });
  // The same name on another platform is somebody else, so what they asked for does not count here.
  const twin = await ready({ stopped_by: 'owner' }, { more: [who({ id: 'l2', platform: 'TikTok', email: '', stopped_by: 'them' })] }); await off(twin); assert.deepEqual((await saved()).payload.leads.map(row => row.do_not_contact === true), [false, true]);
  await assert.rejects(off(twin, { lead_id: 'gone' }), { status: 409, code: 'OUTREACH_INPUT' }); await assert.rejects(off(twin, {}), { status: 400 });
});
test('Taking somebody off the list opens their Instagram chat again, paused, unless they asked us there to stop', async () => {
  const listed = [{ id: 'l1', name: 'Ana', handle: '@Ana.Lifts', platform: 'Instagram', do_not_contact: true, stopped_by: 'owner', stage: 'Dormant' }], off = b => outreach.unstop({ lead_id: 'l1' }, b.deps);
  const b = await f.reset({ leads: listed }); await b.they(ASK); await go(b); assert.equal((await b.person()).mode, 'stopped');
  assert.deepEqual(await off(b), { ok: true }); let p = await b.person(); assert.deepEqual([p.mode, p.stage], ['paused', 'qualifying']); assert.deepEqual(await b.events(), ['stopped', 'resumed']);
  await go(b); assert.equal(b.sent.length, 0, 'nothing goes out by itself'); assert.equal((await b.person()).mode, 'paused'); await autopilot.byHand({ recipient_id: THEM, message: 'Hello' }, b.deps);
  // Stopped with the owner's own button in the chat.
  const c = await f.reset(); await c.they(ASK); await go(c); await autopilot.change({ participant_id: THEM, change: 'stop' }, c.deps); await f.pg.query('update public.ap_marketing_workspaces set payload=jsonb_set(payload,\'{leads}\',$1::jsonb)', [JSON.stringify(listed)]); assert.equal((await autopilot.summary(c.deps)).contacts[0].by, 'owner'); assert.deepEqual(await off(c), { ok: true }); assert.equal((await c.person()).mode, 'paused');
  // The page took that mark over from the chat without saying who set it. The chat still knows.
  const g = await f.reset({ leads: [{ ...listed[0], stopped_by: undefined }] }); await g.they(ASK); await f.pg.query('insert into public.ap_marketing_dm_people(ig_user_id,participant_id,username,link_token) values($1,$2,$3,$4)', [IG, THEM, 'ana.lifts', 'tokentoken']); await autopilot.change({ participant_id: THEM, change: 'stop' }, g.deps); assert.deepEqual(await off(g), { ok: true });
  // They wrote “stop”, to the assistant or into a chat that was already closed.
  const refused = { status: 409, code: 'THEIR_CHOICE' }, d = await f.reset({ leads: [{ ...listed[0], do_not_contact: undefined }] }); await d.they(ASK); await go(d); await d.wait(3 * MINUTE); await d.they('stop', 2.5 * MINUTE); await go(d); assert.equal('by' in (await autopilot.summary(d.deps)).contacts[0], false); await assert.rejects(off(d), refused); assert.equal((await d.person()).mode, 'stopped');
  const e = await f.reset({ leads: listed }); await e.they(ASK); await go(e); await e.they('Please leave me alone', 0); await assert.rejects(off(e), refused); assert.equal((await e.person()).mode, 'stopped');
  // A stopped chat whose record does not say why.
  await f.reset({ leads: listed }); await f.pg.query('insert into public.ap_marketing_dm_people(ig_user_id,participant_id,username,mode,stage,link_token) values($1,$2,$3,$4,$4,$5)', [IG, THEM, 'ana.lifts', 'stopped', 'tokentoken']); await assert.rejects(off(e), refused);
});
// How people ask to be left alone, by email, in a pasted message and in a chat.
const LEAVE = ['Remove us from your list.', 'Please remove my email from your list.', 'Take us off your list.', 'Leave us alone.', 'Do not reach out again.', 'Please do not write again.', 'I do not want to receive any more of these.', 'I do not wish to be contacted.', 'Delete my details.', 'Please stop.', 'Stop this.', 'Lose my number', 'Don’t message again', 'Do not DM again', 'I asked you to stop. Bye', 'Please stop', 'Not interested, do not reach out again', 'I do not want any messages from you', 'I do not want to hear from you again', 'Please remove us from your list', 'Please don&#39;t email me again.', 'Please don&amp;#39;t email me again.', 'Bitte keine weiteren E-Mails.', 'No me escriban más.', 'STOP', 'No more emails please.'];
const OURS = ' On Mon, Dec 21, 2026 at 3:00 PM Molecule Dept. <p@moleculedept.com> wrote: Hi. Reply “no thanks” and we will not email you again.';
test('Plain requests to be left alone are seen by code, and an ordinary “on” in them hides nothing', () => {
  for (const text of LEAVE) { assert.equal(outreach.asked(text + OURS, true), true, text); assert.equal(outreach.asked(text, false), true, text); }
  for (const text of ['I am on vacation, please stop emailing me.', 'Not on my list of priorities. Please do not contact me again.', 'On second thought, please unsubscribe me.', 'Based on your last email: stop writing to me.', 'On Monday you wrote: join us. Please stop emailing me.', 'On Dec 2 I said no. Stop writing to me.', 'No. Thanks.', 'no thanks'])
    for (const under of [OURS, OURS.replaceAll('<', '&lt;').replaceAll('>', '&gt;'), '\n\nOn Mon, Dec 21, 2026 at 3:00 PM Molecule Dept.\n<p@moleculedept.com> wrote:\n> Hi', '\n\nFrom: Molecule Dept. <p@moleculedept.com>\nHi']) assert.equal(outreach.asked(text + under, true), true, text + under);
  assert.equal(outreach.asked('On Mon, Dec 21, 2026 at 3:00 PM Molecule Dept. <p@moleculedept.com> wrote:\n> Hi\n\nPlease stop emailing me.', true), true, 'written under our email');
  // What people write when they do not ask for that. Our own line about “no thanks” is not theirs either.
  for (const text of ['It is not for us.', 'Not interested right now.', 'I am on vacation until Monday.', 'Sounds good. Please stop by our booth.', 'Do you write to labs in Canada?', 'I do not want to promote this on Instagram.', 'Can you take 10 minutes off your day?', 'We never contact our followers by email.', 'Yes, on Monday. Is that a no? Thanks.'])
    assert.equal(outreach.asked(text + OURS, true), false, text);
  assert.equal(outreach.asked('No thanks', false), false);
});
test('Before a mark goes, the mailbox is asked what they wrote since, and the AI reads what code does not know', async () => {
  const contacts = require('../lib/outreach-contacts'), email = 'ana@bench.example.org', theirs = { status: 409, code: 'THEIR_CHOICE' }, open = { status: 409, code: 'NOT_CHECKED' };
  const marked = async (extra, ...mails) => { const b = await f.reset({ outreach: { autopilot: false }, leads: [{ id: 'l1', name: 'Ana', email, handle: '@ana', platform: 'X', step: 1, channel: 'email', last_sent_at: ago(3 * DAY), do_not_contact: true, stopped_by: 'owner', stage: 'Dormant', ...extra }], messages: [{ id: 'm0', lead_id: 'l1', type: 'outbound', channel: 'email', text: 'Hello', at: ago(3 * DAY) }] }); await b.gmail(['us', 'Hello', 3 * DAY], ...mails); await contacts.block(f.store, email, 'Set by the owner'); return b; };
  const off = b => outreach.unstop({ email, lead_id: 'l1' }, b.deps), listed = async () => (await b0()).do_not_contact === true && await contacts.blocked(f.store, email), b0 = async () => (await f.pg.query('select payload from public.ap_marketing_workspaces')).rows[0].payload.leads[0];
  // They asked after the mark was set, and nobody pressed anything.
  for (const text of ['Please stop emailing me.' + OURS, 'No thanks', 'A long note. '.repeat(60) + 'Do not write to me again.']) { const b = await marked({}, [email, text, HOUR]); await assert.rejects(off(b), theirs, text.slice(-40)); assert.equal(await listed(), true); assert.match(b.queries[0], /^in:anywhere from:ana@bench\.example\.org after:\d+$/); }
  // Harmless, by the code and by the AI: it goes. Nothing about the question stays behind.
  const fine = await marked({ reply_snippet: 'It is not for us.' }, [email, 'I am travelling this week.' + OURS, HOUR], ['other@example.net', 'Stop writing to me.', HOUR, 't2']); assert.deepEqual(await off(fine), { ok: true }); assert.equal(await listed(), false);
  assert.equal(fine.checks, 1); assert.ok(fine.prompts[0].system.startsWith('You check what one person wrote')); assert.equal(fine.prompts[0].input.THEIRS.length, 2); assert.equal((await f.store.recordList({ namespace: 'job', prefix: 'marketing-mail:', limit: 10 })).length, 0);
  // Words no list knows. The AI says what they are, and without a clear yes nobody goes.
  for (const [verdict, error] of [[{ ok: false, problems: ['Asks for no more emails'] }, theirs], [{ ok: true, problems: ['Not sure'] }, open], [{}, open], [Error('Down'), open]]) { const b = await marked({}, [email, 'Lascia perdere, basta scrivermi.', HOUR]); b.verdict = verdict; await assert.rejects(off(b), error); assert.equal(await listed(), true); }
  // A mailbox that cannot be read keeps the mark, and says so.
  for (const [change, why] of [[b => { b.offline = true; }, /mailbox could not be read.*stay on your do-not-contact list/], [b => { b.asks = true; }, /wants a confirmation/], [async b => { for (const row of await f.store.recordList({ namespace: 'connection', prefix: '', limit: 10 })) await f.store.recordDelete({ namespace: 'connection', key: row.key, version: row.version }); }, /Gmail is not connected/]]) {
    const b = await marked({}); await change(b); await assert.rejects(off(b), error => error.code === 'NOT_CHECKED' && why.test(error.message)); assert.equal(await listed(), true);
  }
  // Somebody we never emailed is not looked up. A pasted message is read by the AI in the same way.
  const dm = await f.reset({ leads: [{ id: 'l1', name: 'Ana', email, handle: '@ana', platform: 'X', step: 1, channel: 'dm', do_not_contact: true, stopped_by: 'owner' }], messages: [{ id: 'm1', lead_id: 'l1', type: 'inbound', channel: 'dm', text: 'Basta.' }] }); dm.verdict = { ok: false, problems: [] }; await assert.rejects(off(dm), theirs); dm.verdict = { ok: true, problems: [] }; assert.deepEqual(await off(dm), { ok: true, unseen: ['X'] });
  // The page found a new email from somebody the owner stopped. Only a request of their own changes who set the mark.
  for (const [text, asks] of [['Remove us from your list.', true], ['We may look again in spring.', false]]) { const b = await marked({}, [email, text, HOUR]); assert.deepEqual(await outreach.stop({ email, lead_id: 'l1', reason: 'Set by the owner', wrote: true }, b.deps), { do_not_contact: true, theirs: asks }); assert.equal(await contacts.mark(f.store, email), asks ? 'them' : 'owner'); }
});
test('Taking somebody off the list reads the words in a closed Instagram chat, and says when there is no chat to read', async () => {
  const listed = [{ id: 'l1', name: 'Ana', handle: '@Ana.Lifts', platform: 'Instagram', do_not_contact: true, stopped_by: 'owner', stage: 'Dormant' }], off = b => outreach.unstop({ lead_id: 'l1' }, b.deps);
  for (const text of ['Please remove us from your list', 'I do not want to hear from you again', 'Do not reach out again', 'Basta scrivermi']) { const b = await f.reset({ leads: listed }); await b.they(ASK); await go(b); await b.they(text, 0); b.verdict = { ok: false, problems: [] }; await assert.rejects(off(b), { code: 'THEIR_CHOICE' }, text); assert.equal((await b.person()).mode, 'stopped'); }
  const none = await f.reset({ leads: listed }); assert.deepEqual(await off(none), { ok: true, unseen: ['Instagram'] });
});
