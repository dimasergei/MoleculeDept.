'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const autopilot = require('../lib/affiliate-autopilot');
const brain = require('../lib/affiliate-brain');
const outreach = require('../lib/affiliate-outreach');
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
