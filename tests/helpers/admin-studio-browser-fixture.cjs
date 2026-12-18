'use strict';

// Synthetic browser service for app integration and rendering reviews only.
// It never connects to a provider, loads a remote page, or verifies a real code.
const assert = require('node:assert/strict');
const { id } = require('./admin-studio-work-fixture.cjs');
const emptyImage = { mime: 'image/png', base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aISsAAAAASUVORK5CYII=', width: 1280, height: 800 };
const clone = value => JSON.parse(JSON.stringify(value));
const json = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
function browserFixture(api, frames = { challenge: emptyImage, verified: emptyImage }) {
  const fetch = api.fetch;
  const state = { enabled: false, session: null, run: null, verified: false, typed: false, inputs: [], revision: 0 };
  const event = (type, payload) => {
    const run = state.run, item = { run_id: run.id, seq: ++run.last_seq, type, payload: clone(payload) };
    run.events.push(item); run.emit?.(item); return item;
  };
  const frame = () => ({ session: clone(state.session), image: frames[state.verified ? 'verified' : 'challenge'], url: state.selected_tab === 1 ? 'https://supplier.example.test/orders/4821/invoice' : 'https://supplier.example.test/orders/4821', title: state.selected_tab === 1 ? 'Northline · Invoice #4821' : 'Northline · Order #4821', controls: state.verified ? [] : [{ ref: 'field-security-code', role: 'textbox', type: 'password', label: 'Security code', sensitive: true }], tabs: [{ index: 0, url: 'https://supplier.example.test/orders/4821', title: 'Northline · Order #4821', active: state.selected_tab !== 1 }, { index: 1, url: 'https://supplier.example.test/orders/4821/invoice', title: 'Northline · Invoice #4821', active: state.selected_tab === 1 }], snapshot_id: 'fixture-snapshot-' + state.revision });
  state.start = run => {
    state.run = run; state.verified = state.typed = false; state.revision++;
    state.session = { id: id(800 + api.runs.length), thread_id: run.thread_id, run_id: run.id, state: 'active', resumable: false, provider: 'Browserbase', created_at: '2026-12-01T00:00:00Z', expires_at: '2099-01-01T00:00:00Z', last_active_at: '2026-12-01T00:00:00Z', url: 'https://supplier.example.test/orders/4821', title: 'Northline · Order #4821', mobile_input: true };
    event('tool_started', { step_id: id(900 + api.runs.length), name: 'browser_action', activity: 'browser_action', app: 'chromium', summary: 'Checking the supplier order in the browser' });
  };
  state.handoff = () => {
    state.session.state = 'human'; state.session.resumable = true;
    if (state.run.status !== 'waiting') {
      state.run.status = 'waiting'; state.run.wait_reason = 'browser_handoff'; state.run.retryable = false;
      event('waiting', { reason: 'browser_handoff', retryable: false, message: 'The supplier website needs your security code.' });
      state.run.controller?.close(); state.run.controller = null; state.run.emit = null;
    }
  };
  state.approval = () => api.wait(state.run, { kind: 'browser', name: 'browser_action', step_key: 'browser:fixture:confirmation', review: { label: 'Submit the supplier confirmation?', url: state.session.url }, args: { operation: 'click', ref: 'confirm-order' } });
  api.fetch = async (input, options = {}) => {
    const url = new URL(input, 'https://getpurelabs.com'), action = url.searchParams.get('studio');
    if (!action?.startsWith('browser_')) {
      const response = await fetch(input, options);
      if (action === 'run_start' && state.enabled && response.ok) state.start(api.runs.at(-1));
      return response;
    }
    const body = options.body ? JSON.parse(options.body) : null;
    api.calls.push({ action, body, signal: options.signal });
    assert.ok(api.session.authenticated && api.session.role === 'ADMIN');
    const read = ['browser_status', 'browser_frame'].includes(action);
    assert.equal(options.method || 'GET', read ? 'GET' : 'POST');
    if (!read) assert.equal(new Headers(options.headers).get('x-pure-admin-csrf'), 'fixture');
    const thread = body?.thread_id || url.searchParams.get('thread_id');
    if (action === 'browser_status') return json({ configured: true, session: state.session?.thread_id === thread ? state.session : null });
    assert.equal(thread, state.session?.thread_id, 'Browser requests must stay in their conversation.');
    if (action === 'browser_frame') return json(frame());
    if (action === 'browser_takeover') { state.handoff(); return json(frame()); }
    if (action === 'browser_input') {
      assert.equal(state.session.state, 'human', 'Watching cannot send browser input.');
      assert.match(body.request_id, /^[a-f0-9-]{36}$/i); assert.ok(!state.inputs.some(value => value.request_id === body.request_id));
      state.inputs.push(clone(body)); state.revision++;
      if (body.operation === 'tab') { assert.equal(body.args.index, 1); state.selected_tab = 1; }
      if (body.operation === 'type') { assert.equal(body.args.text, '246810'); assert.equal(body.args.ref, 'field-security-code'); state.typed = true; }
      if (body.operation === 'key' && body.args.key === 'Enter' || body.operation === 'click') { assert.ok(state.typed, 'Enter the synthetic security code first.'); state.verified = true; }
      return json(frame());
    }
    if (action === 'browser_resume') {
      assert.equal(state.session.state, 'human'); assert.ok(state.verified, 'Finish the mock handoff before resuming.');
      state.session.state = 'active'; state.session.resumable = false;
      return json({ session: state.session, snapshot: { title: 'Verification complete', url: state.session.url, text: 'The supplier order is ready to ship.' }, queued: true });
    }
    if (action === 'browser_close') { state.session.state = 'closed'; return json({ closed: true, session: state.session }); }
    throw new Error('Unexpected synthetic browser action: ' + action);
  };
  return state;
}
module.exports = { browserFixture };
