'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'admin-studio-runs.js'), 'utf8');
const id = '11111111-1111-4111-8111-111111111111';
async function setup(t, terminal = false, replayed = []) {
  const window = {}, calls = [], finished = [], errors = [];
  vm.runInNewContext(source, { window, document: { visibilityState: 'visible' }, crypto: { randomUUID }, setTimeout, clearTimeout, AbortController, TextDecoder });
  const approval = { kind: 'provider', step_key: 'tool:0:0', provider: 'Gmail', forms: [] };
  let status = 'waiting'; const run = () => ({ id, thread_id: id, status, last_seq: 1 });
  const runs = window.PureStudioModules.runs({ allowed: () => true, thread: () => ({ id }), onFinished: r => finished.push(r.status), onError: e => errors.push(e),
    async api(action, body) {
      calls.push({ action, body: body && JSON.parse(JSON.stringify(body)) });
      if (action.startsWith('run&')) return { run: run(), events: [{ run_id: id, seq: 1, type: 'waiting', payload: { reason: 'approval_required', retryable: false, approval } }, ...replayed] };
      if (action.startsWith('run_events&')) return { run: run(), events: [] };
      if (action === 'run_approve') { status = terminal ? 'cancelled' : 'queued'; return { run: run() }; }
      if (action === 'run_continue') { status = 'completed'; return new Response(JSON.stringify({ run: run(), events: [] }), { headers: { 'content-type': 'application/json' } }); }
      throw new Error(action);
    }
  });
  t.after(() => runs.reset()); await runs.load(id); await new Promise(resolve => setImmediate(resolve));
  return { runs, calls, finished, errors };
}
test('provider choices are explicit, bound to the pending step, and submitted without continuation secrets', async t => {
  const h = await setup(t), responses = { choice: { action: 'accept', content: { choice: 'ALLOW_ONCE' } } };
  await h.runs.approve('approve'); await h.runs.approve('deny');
  assert.equal(h.calls.filter(c => c.action === 'run_approve').length, 0);
  await h.runs.approve('respond', responses);
  const sent = h.calls.find(c => c.action === 'run_approve').body;
  assert.equal(sent.step_key, 'tool:0:0'); assert.equal(sent.decision, 'respond'); assert.deepEqual(sent.input_responses, responses);
  assert.deepEqual(Object.keys(sent).sort(), ['decision', 'input_responses', 'request_id', 'run_id', 'step_key']);
  assert.equal(h.calls.filter(c => c.action === 'run_continue').length, 1); assert.equal(h.runs.snapshot().approval, null); assert.deepEqual(h.errors, []);
});
test('a terminal provider decision never starts another task slice', async t => {
  const h = await setup(t, true); await h.runs.approve('respond', { choice: { action: 'decline' } });
  assert.equal(h.calls.filter(c => c.action === 'run_continue').length, 0); assert.equal(h.runs.snapshot().approval, null);
  assert.deepEqual(h.finished, ['cancelled']); assert.deepEqual(h.errors, []);
});
test('replaying resolved or cancelled approvals cannot restore an actionable form', async t => {
  for (const type of ['tool_approval', 'run_cancelled']) {
    const h = await setup(t, false, [{ run_id: id, seq: 2, type, payload: type === 'tool_approval' ? { step_key: 'tool:0:0', decision: 'respond' } : { run: { id, status: 'cancelled' } } }]);
    assert.equal(h.runs.snapshot().approval, null);
    await h.runs.approve('respond', { choice: { action: 'accept', content: { choice: 'ALLOW_ONCE' } } });
    assert.equal(h.calls.filter(c => c.action === 'run_approve').length, 0);
  }
});

// A step on the owner's computer waits for a yes until a time limit, and the
// server looks at that limit only when it is asked. The clock and the timers
// below move by hand, so no test waits for a real limit.
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)); };
const stepKey = 'tool:0:0:' + 'c'.repeat(32), start = Date.parse('2026-12-26T12:00:00.000Z'), limit = start + 300000;
const computerApproval = (extra = {}) => ({ kind: 'computer', step_key: stepKey, name: 'computer_action', args: { device_id: id, operation: 'git_push', args: {} },
  expires_at: new Date(limit).toISOString(), review: { operation: 'git_push', gate: 'git_push', device: 'MacBook Air', commands: [{ argv: ['git', 'push'] }] }, ...extra });
async function computer(t, options = {}) {
  let now = start, timerId = 0, status = 'waiting', seq = 0, release = null;
  const timers = new Map(), calls = [], errors = [], late = [], events = [], window = {}, approval = options.approval || computerApproval();
  const append = (type, payload) => events.push({ run_id: id, seq: ++seq, type, payload });
  const run = () => ({ id, thread_id: id, status, last_seq: seq });
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
  vm.runInNewContext(source, { window, document: { visibilityState: 'visible' }, crypto: { randomUUID }, AbortController, TextDecoder, Date: Clock,
    setTimeout(fn, delay = 0) { timers.set(++timerId, { fn, delay, at: now + Math.max(0, delay) }); return timerId; }, clearTimeout(key) { timers.delete(key); } });
  append('waiting', { reason: 'approval_required', retryable: false, approval });
  // A saved refusal has put the task back in the queue.
  for (const [type, payload] of options.replayed || []) { append(type, payload); status = 'queued'; }
  const runs = window.PureStudioModules.runs({ allowed: () => true, thread: () => ({ id }), onError: error => errors.push(error), onExpired: () => late.push(now),
    async api(action, body) {
      calls.push({ action, body: body && JSON.parse(JSON.stringify(body)) });
      if (action.startsWith('run&')) return { run: run(), events: [...events] };
      if (action.startsWith('run_events&')) { const after = Number(/after_seq=(\d+)/.exec(action)[1]); return { run: run(), events: events.filter(item => item.seq > after) }; }
      if (action === 'run_approve') {
        if (options.hold) await new Promise(resolve => { release = resolve; });
        status = 'queued'; return { run: run(), approved: !options.expired && body.decision === 'approve', ...(options.expired ? { expired: true } : {}) };
      }
      if (action === 'run_continue') {
        const before = seq;
        // Only this request makes the server look at the time, by its own clock.
        if (status !== 'waiting') status = 'completed';
        else if (now >= limit + (options.serverBehind || 0)) {
          append('tool_approval', { step_key: stepKey, decision: 'timeout', name: 'computer_action' });
          append('tool_result', { step_id: 'push', name: 'computer_action', error: { code: 'APPROVAL_TIMEOUT' } });
          status = 'completed'; append('run_completed', { run: run() });
        } else append('waiting', { reason: 'approval_required', retryable: false, approval });
        return new Response(JSON.stringify({ run: run(), events: events.filter(item => item.seq > before) }), { headers: { 'content-type': 'application/json' } });
      }
      throw new Error(action);
    }
  });
  // Moves the clock and runs each timer that falls due on the way, oldest first.
  async function advance(ms) {
    const end = now + ms;
    for (let turns = 0; ; turns++) {
      const due = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!due) break;
      assert.ok(turns < 5000, 'a timer keeps setting itself again');
      timers.delete(due[0]); now = Math.max(now, due[1].at); due[1].fn(); await settle();
    }
    now = end; await settle();
  }
  t.after(() => runs.reset()); await runs.load(id); await settle();
  return { runs, calls, errors, late, timers, advance, expiry: window.PureStudioModules.approvalExpiry, release: () => release(),
    delays: () => [...timers.values()].map(timer => timer.delay).sort((a, b) => a - b),
    sent: action => calls.filter(call => call.action === action).map(call => call.body) };
}
const keys = body => Object.keys(body).sort();
test('approving a computer step for the rest of the task adds one key, for that kind and that answer only', async t => {
  const granted = await computer(t); await granted.runs.approve('approve', { grant: 'run' });
  const [body] = granted.sent('run_approve');
  assert.deepEqual(keys(body), ['decision', 'grant', 'request_id', 'run_id', 'step_key']);
  assert.deepEqual([body.run_id, body.step_key, body.decision, body.grant], [id, stepKey, 'approve', 'run']);
  for (const [decision, extra] of [['approve', undefined], ['approve', { grant: 'all' }], ['approve', { grant: true }], ['deny', { grant: 'run' }]]) {
    const h = await computer(t); await h.runs.approve(decision, extra);
    assert.deepEqual(keys(h.sent('run_approve')[0]), ['decision', 'request_id', 'run_id', 'step_key']); assert.equal(h.sent('run_approve')[0].decision, decision);
  }
  // 'respond' stays the answer of an account form alone.
  const form = await computer(t); await form.runs.approve('respond', { grant: 'run' }); assert.equal(form.sent('run_approve').length, 0);
  const plain = await computer(t, { approval: { step_key: 'tool:0:0', name: 'write_file', args: { path: 'plan.md' } } }); await plain.runs.approve('approve', { grant: 'run' });
  assert.deepEqual(keys(plain.sent('run_approve')[0]), ['decision', 'request_id', 'run_id', 'step_key']);
  const compute = await computer(t, { approval: { kind: 'compute', step_key: 'tool:0:0', name: 'compute_run', args: {}, route: { requires_voice_consent: true } } });
  await compute.runs.approve('approve', { voice_consent: true, grant: 'run' });
  assert.deepEqual(keys(compute.sent('run_approve')[0]), ['decision', 'request_id', 'run_id', 'step_key', 'voice_consent']);
});
test('an answer that reaches the server after the time limit is an answered card, and only a late yes is reported', async t => {
  for (const [decision, reported] of [['approve', 1], ['deny', 0]]) {
    const h = await computer(t, { expired: true }); await h.runs.approve(decision, decision === 'approve' ? { grant: 'run' } : undefined);
    assert.equal(h.runs.snapshot().approval, null); assert.equal(h.runs.snapshot().status, 'completed');
    assert.equal(h.sent('run_continue').length, 1); assert.equal(h.late.length, reported); assert.deepEqual(h.errors, []);
  }
});
test('a step the server refused by itself, or the owner refused, leaves no card to answer when it is replayed', async t => {
  for (const decision of ['timeout', 'deny']) {
    const h = await computer(t, { replayed: [['tool_approval', { step_key: stepKey, decision, name: 'computer_action' }], ['tool_result', { step_id: 'push', name: 'computer_action', error: { code: 'APPROVAL_TIMEOUT' } }]] });
    assert.equal(h.runs.snapshot().approval, null); assert.equal(h.runs.snapshot().status, 'queued');
    await h.runs.approve('approve', { grant: 'run' }); assert.equal(h.sent('run_approve').length, 0);
  }
});
test('when the time to answer is over the page asks the server to go on once, not before and not again', async t => {
  const h = await computer(t);
  assert.equal(h.expiry(h.runs.snapshot().approval), limit);
  await h.advance(299000); assert.equal(h.sent('run_continue').length, 0); assert.ok(h.runs.snapshot().approval);
  // The limit itself has passed, the short allowance for two different clocks has not.
  await h.advance(2400); assert.equal(h.sent('run_continue').length, 0);
  await h.advance(200);
  assert.deepEqual(h.sent('run_continue').map(body => [body.run_id, typeof body.request_id, body.after_seq]), [[id, 'string', 1]]);
  assert.equal(h.runs.snapshot().approval, null); assert.equal(h.runs.snapshot().status, 'completed'); assert.equal(h.sent('run_approve').length, 0);
  await h.advance(3600000); assert.equal(h.sent('run_continue').length, 1); assert.equal(h.timers.size, 0); assert.deepEqual(h.errors, []);
});
test('a server whose clock runs behind keeps the card and is still asked only once', async t => {
  const h = await computer(t, { serverBehind: 60000 });
  await h.advance(301600); assert.equal(h.sent('run_continue').length, 1);
  assert.equal(h.runs.snapshot().approval.step_key, stepKey); assert.equal(h.runs.snapshot().status, 'waiting');
  // The waiting poll goes on reading; the owner can still answer.
  const polls = h.calls.filter(call => call.action.startsWith('run_events&')).length;
  await h.advance(3600000); assert.equal(h.sent('run_continue').length, 1); assert.ok(h.calls.filter(call => call.action.startsWith('run_events&')).length > polls);
  await h.runs.approve('approve'); assert.equal(h.sent('run_approve').length, 1); assert.equal(h.runs.snapshot().approval, null);
});
test('an answer already on its way is not doubled by a request at the time limit', async t => {
  const h = await computer(t, { hold: true, expired: true });
  await h.advance(299000); const answering = h.runs.approve('approve'); await settle();
  await h.advance(60000); assert.equal(h.sent('run_approve').length, 1); assert.equal(h.sent('run_continue').length, 0);
  h.release(); await answering; await settle();
  assert.equal(h.sent('run_continue').length, 1); assert.equal(h.runs.snapshot().approval, null); assert.equal(h.late.length, 1);
  await h.advance(3600000); assert.equal(h.sent('run_continue').length, 1); assert.equal(h.timers.size, 0);
});
test('leaving the conversation or answering in time leaves no timer behind and nothing is asked later', async t => {
  // An open card holds the waiting poll and one look at the time, half a minute away at most.
  const left = await computer(t); assert.deepEqual(left.delays(), [5000, 30000]);
  left.runs.detach(); assert.equal(left.timers.size, 0);
  await left.advance(3600000); assert.equal(left.sent('run_continue').length, 0);
  const answered = await computer(t); assert.deepEqual(answered.delays(), [5000, 30000]);
  await answered.runs.approve('deny'); await settle();
  // The look at the time went with the card. The poll that was already set finds a finished task and ends there.
  assert.deepEqual(answered.delays(), [5000]);
  await answered.advance(3600000); assert.equal(answered.sent('run_continue').length, 1); assert.equal(answered.timers.size, 0);
});
test('only a computer step with a readable time limit is ever asked about', async t => {
  // The server's own form, and the form a database column gives the same moment.
  const readable = await computer(t);
  for (const text of ['2026-12-26T12:05:00.000Z', '2026-12-26T12:05:00Z', '2026-12-26T12:05:00.000000+00:00', '2026-12-26T14:05:00.000999+02:00', '2026-12-26T07:05:00-05:00'])
    assert.equal(readable.expiry(computerApproval({ expires_at: text })), limit, text);
  for (const text of ['2026-12-26', '2026-12-26 12:05:00Z', '2026-12-26T12:05:00', '2026-12-26T12:05:005Z', '2026-13-45T12:05:00Z', '12:05', '1798286700000', ''])
    assert.ok(Number.isNaN(readable.expiry(computerApproval({ expires_at: text }))), text);
  for (const approval of [computerApproval({ expires_at: undefined }), computerApproval({ expires_at: 'in five minutes' }), computerApproval({ expires_at: limit }),
    { ...computerApproval(), kind: 'compute', route: {} }, { step_key: 'tool:0:0', name: 'write_file', args: {}, expires_at: new Date(limit).toISOString() }]) {
    const h = await computer(t, { approval });
    assert.ok(Number.isNaN(h.expiry(approval)));
    await h.advance(900000); assert.equal(h.sent('run_continue').length, 0); assert.ok(h.runs.snapshot().approval);
  }
});
