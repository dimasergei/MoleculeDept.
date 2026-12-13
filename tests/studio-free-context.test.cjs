'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { pairs, fit } = require('../lib/studio-free-context');
const { normalizeRouting, estimateContextTokens } = require('../lib/studio-provider');

const model = 'free/groq/openai/gpt-oss-20b';
const enabled = { mode: 'fixed_free', model_id: model, allow_paid: false, budget_usd: 0, free_context: true };
const current = { id: 'now', thread_id: 'a', routing: enabled, text: 'What did I ask for?', last_message_seq: 3 };
const previous = { ...current, id: 'past', status: 'completed', selected_model: model, text: 'A blue logo', last_message_seq: 2,
  spent_usd: 0, attachment_ids: [], connection_ids: [] };
const messages = [
  { role: 'user', content: previous.text },
  { role: 'assistant', content: 'A blue circle.', model, provider: 'free', reasoning_content: 'PRIVATE', usage: { cost: 0 } },
  { role: 'user', content: current.text }
];

test('Free context requires explicit boolean consent on a hosted Free selection', () => {
  for (const model_id of [model, 'free/auto/all', 'free/auto/standard', 'free/auto/modified']) {
    for (const free_context of [true, false]) {
      const route = { ...enabled, model_id, free_context };
      assert.deepEqual(normalizeRouting(route), route);
    }
  }
  for (const change of [{ free_context: 'true' }, { free_context: 1 }, { free_context: null }, { mode: 'auto_free' },
    { mode: 'fixed_paid', model_id: 'openai/paid', allow_paid: true }, { model_id: 'legacy:free' }]) {
    assert.throws(() => normalizeRouting({ ...enabled, ...change }), { code: 'INVALID_ROUTING' });
  }
  for (const free_context of [undefined, false, 'true', 1]) {
    assert.deepEqual(pairs({ ...current, routing: { ...enabled, free_context } }, messages, 2, [previous]), []);
  }
});

test('Free context verifies thread, message boundary, run status and model provenance before sharing any text', () => {
  const extract = (row = previous, transcript = messages, start = 2, run = current) => pairs(run, transcript, start, [row]);
  assert.deepEqual(extract(), [['A blue logo', 'A blue circle.']]);
  for (const start of [0, 1, 3, 1.5, -1]) assert.deepEqual(extract(previous, messages, start), []);
  for (const change of [{ last_message_seq: 4 }, { text: 'Different task' }, { thread_id: '' }]) {
    assert.deepEqual(extract(previous, messages, 2, { ...current, ...change }), []);
  }
  for (const change of [{ id: current.id }, { thread_id: 'b' }, { status: 'failed' }, { status: 'cancelled' },
    { status: 'waiting' }, { spent_usd: 0.01 }, { attachment_ids: ['file'] }, { connection_ids: ['mail'] },
    { selected_model: 'free/other/model' }, { selected_model: 'openai/paid' }, { last_message_seq: 4 }, { text: ' ' }]) {
    assert.deepEqual(extract({ ...previous, ...change }), []);
  }
  for (const change of [{ mode: 'fixed_paid' }, { model_id: 'openai/paid' }, { free_context: false },
    { free_context: 'true' }, { allow_paid: true }, { budget_usd: 1 }]) {
    assert.deepEqual(extract({ ...previous, routing: { ...enabled, ...change } }), []);
  }
  for (const change of [{ role: 'tool' }, { provider: 'venice' }, { model: 'free/another/model' }, { status: 'stopped' },
    { tool_calls: [{ id: 'call' }] }, { content: [{ type: 'text', text: 'PRIVATE' }] }, { content: ' ' }]) {
    assert.deepEqual(extract(previous, [messages[0], { ...messages[1], ...change }, messages[2]]), []);
  }
});

test('Free context keeps the twelve newest approved turns in chronological order and strips metadata', () => {
  const rows = Array.from({ length: 15 }, (_, i) => ({ ...previous, id: 'run' + i, text: 'prompt' + i, last_message_seq: 2 * i + 2 }));
  const transcript = rows.flatMap((row, i) => [{ role: 'user', content: row.text }, { ...messages[1], content: 'reply' + i }]);
  transcript.push(messages[2]);
  const history = pairs({ ...current, last_message_seq: transcript.length }, transcript, transcript.length - 1, rows);
  const result = fit(history, 10, { context_length: 8192 }, 1024);
  assert.deepEqual(result, transcript.slice(6, -1).map(({ role, content }) => ({ role, content })));
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|provider|reasoning_content|usage/);
});

test('Free context fits UTF-8 safely around the current task, model input ceiling and reply allowance', () => {
  const previous = [['start 🌊'.concat('🌊é'.repeat(15000), ' end'), 'first '.concat('你好🚀'.repeat(12000), ' last')], ['old', 'older']];
  const task = [{ role: 'user', content: 'continue' }], input = estimateContextTokens(task, [], 0);
  for (const capacity of [128, 129, 130, 133, 2048, 64000]) {
    for (const model of [{ context_length: input + capacity + 1024 }, { context_length: 100000, max_input_tokens: input + capacity }]) {
      const result = fit(previous, input, model, 1024);
      assert.equal(result.length, 2);
      assert.match(result[0].content, /^start .*\n\[…\]\n.* end$/u);
      assert.match(result[1].content, /^first .*\n\[…\]\n.* last$/u);
      assert.doesNotMatch(JSON.stringify(result), /\uFFFD/u);
      assert.ok(estimateContextTokens([...result, ...task], [], 0) <= input + Math.min(capacity, 16000));
    }
  }
  assert.deepEqual(fit(previous, input, { context_length: input + 1024 }, 1024), []);
  assert.deepEqual(fit([['new', 'reply'], ...previous], input, { context_length: input + 2048 }, 1024),
    [{ role: 'user', content: 'new' }, { role: 'assistant', content: 'reply' }]);
});
