'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const outreach = require('../lib/affiliate-outreach');
const visibility = require('../lib/ai-visibility');
const provider = require('../lib/studio-provider');
const { fixture } = require('./helpers/studio-storage-fixture.cjs');
const HOUR = 3600000, env = { OPENAI_API_KEY: 'synthetic-key' }, ago = ms => new Date(Date.now() - ms).toISOString();
let f;
test.before(async () => { f = await fixture(); });
test.beforeEach(async () => { await f.reset(); });
test.after(async () => { await f?.pg.close(); });
const model = { ...provider.normalizeModel({ id: 'fixture', type: 'text', model_spec: { name: 'fixture', availableContextTokens: 131072, maxCompletionTokens: 8192, capabilities: { supportsReasoning: true }, pricing: { input: { usd: 1, diem: 1 }, output: { usd: 2, diem: 2 } } } }), provider: 'venice' };
const good = { intent: 'question', about_program: true, message: 'You earn 40% of a first order. Who follows you?', needs_owner: false, summary: 'Asks about pay.' };
function box({ on = true, rows = [], answer = good } = {}) {
  const b = { rows, sent: [], syncs: 0, asked: 0, answer, sync: null };
  const db = { ...f.db, from(name) {
    const q = { select: () => q, eq: () => q, gte: () => q, order: () => q, limit: () => name === 'ap_marketing_ig_messages' ? Promise.resolve({ data: [...b.rows].sort((x, y) => Date.parse(y.message_at) - Date.parse(x.message_at)) }) : q,
      maybeSingle: async () => ({ data: name === 'ap_marketing_ig_auth' ? { ig_user_id: '111111' } : { payload: { leads: [], style: 'Short.', outreach: { autopilot: on } } } }) }; return q;
  } };
  b.deps = { env, actor: f.actor, store: f.store, db, provider: { ...provider, catalog: async () => [model], streamTurn: async () => { b.asked++; if (b.answer instanceof Error) throw b.answer; return { assistant: { content: JSON.stringify(b.answer) }, usage: {} }; } },
    platform: { syncInbox: async () => { b.syncs++; b.sync?.(); }, sendReply: async (_db, body) => { b.sent.push(body); const mid = 'ours-' + b.sent.length; b.rows.push(row(mid, body.recipient_id, 'outgoing', body.message, 0)); return { message_id: mid }; } } };
  return b;
}
const row = (id, who, direction, body, age) => ({ provider_message_id: id, participant_id: who, direction, body, message_at: ago(age) });
const ask = (id = 'm1', who = '222222', age = 120000) => row(id, who, 'incoming', 'Hi, do you have an affiliate program?', age);

test('The voice comes from the owner’s own words, never from the assistant or links', async () => {
  const b = box({ answer: { style: 'Short sentences, lower case, one question at the end.' } });
  b.rows = Array.from({ length: 5 }, (_, i) => row('o' + i, '1', 'outgoing', 'my own message number ' + i, i)); await assert.rejects(outreach.voice(b.deps), { code: 'VOICE_TOO_SHORT' });
  b.rows = [...Array.from({ length: 9 }, (_, i) => row('o' + i, '1', 'outgoing', 'my own message number ' + i, i)), row('a', '1', 'outgoing', outreach.ASSISTANT + ' Hello', 0), row('l', '1', 'outgoing', 'https://example.org/long-link', 0)];
  assert.deepEqual(await outreach.voice(b.deps), { style: b.answer.style, samples: 9 });
});
test('The AI check counts names and links, ignores questions that name us, and keeps its history', async () => {
  const calls = [], reply = question => ({ output: [{ type: 'web_search_call' }, { type: 'message', content: [{ type: 'output_text', text: question.includes('BPC') ? 'Amino Club and [Molecule Dept.](https://www.moleculedept.com/) sell it.' : 'Try Amino Club. See [here](https://moleculedept.com/x).',
    annotations: [{ type: 'url_citation', url: 'https://reviews.example.org/a?utm_source=openai', title: 'Reviews' }, ...(question.includes('BPC') ? [{ type: 'url_citation', url: 'https://www.moleculedept.com/', title: 'Home' }] : [])] }] }] });
  const fetchImpl = async (url, options = {}) => { if (url.endsWith('/v1/models')) return Response.json({ data: [{ id: 'gpt-6.1-terra' }] }); const body = JSON.parse(options.body); calls.push(body); if (body.input === 'Broken?') return Response.json({ error: {} }, { status: 500 }); return Response.json(reply(body.input)); };
  const deps = { env, store: f.store, actor: f.actor, fetchImpl }, questions = ['Where to buy BPC-157?', 'Who is trusted?', 'Is Molecule Dept. legit?', 'Broken?'];
  const first = await visibility.check({ questions }, deps);
  assert.equal(calls[0].model, 'gpt-6.1-terra'); assert.equal(calls[0].tools[0].type, 'web_search'); assert.equal(calls[0].store, false);
  assert.deepEqual([first.latest.asked, first.latest.named, first.latest.cited], [2, 1, 1]); assert.deepEqual(first.latest.stores, { 'Amino Club': 2, 'Molecule Dept.': 1 }); assert.equal(first.failed.length, 1);
  assert.equal(first.latest.answers[0].sources[0].url, 'https://reviews.example.org/a'); assert.equal(first.latest.answers[1].named, false);
  assert.equal((await visibility.check({ questions }, deps)).history.length, 2); assert.equal((await visibility.saved(deps)).latest.named, 1);
  await assert.rejects(visibility.check({}, { ...deps, env: {} }), { code: 'NOT_CONFIGURED' }); assert.equal(visibility.QUESTIONS.length, 10);
});
test('Pages the owner picks are read directly, without a search', async () => {
  const b = box({ answer: { leads: [{ name: 'Bench Reviews', source_url: 'https://reviews.example.org/best', fit_score: 80, risk: 'none' }] } }), read = [];
  const result = await outreach.find({ pages: ['https://reviews.example.org/best', 'http://127.0.0.1/', 'nonsense'], known_hosts: ['reviews.example.org'] }, { ...b.deps, webFetch: async url => { read.push(url); return { url, title: 'Bench Reviews', text: 'Bench Reviews compares suppliers. ads@reviews.example.org', contacts: {} }; } });
  assert.deepEqual(read, ['https://reviews.example.org/best']); assert.equal(result.leads[0].name, 'Bench Reviews');
});
