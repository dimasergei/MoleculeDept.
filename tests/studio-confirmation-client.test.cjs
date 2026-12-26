'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
const { JSDOM } = require('jsdom');
const source = fs.readFileSync(require.resolve('../admin-studio-confirmation'), 'utf8');
function approval(overrides = {}) {
  return { kind: 'provider', step_key: 'step-a', name: 'call_connection_tool', provider: 'Gmail', tool_name: 'send_message', expires_at: new Date(Date.now() + 600000).toISOString(), forms: [{ id: 'approval_choice', message: '**Send this message?**\nTo: recipient@example.test\nSubject: Requested message', schema: { type: 'object', properties: { approval_choice: { type: 'string', title: 'Allow this message?', enum: ['ALLOW_ONCE', 'DENY'], enumNames: ['Allow once', 'Do not allow'], default: 'ALLOW_ONCE' } }, required: ['approval_choice'], additionalProperties: false } }], ...overrides };
}
function setup(t) {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'https://getpurelabs.com/admin-studio.html' });
  dom.window.eval(source); const { document } = dom.window, module = dom.window.PureStudioModules.confirmation;
  t.after(() => { module.clear(); dom.window.close(); });
  let responses = [], pending = null;
  const render = (value = approval(), opts = {}) => {
    const root = module.render({ document, approval: value, onDecision: async response => { responses.push(JSON.parse(JSON.stringify(response))); if (pending) await pending; }, ...opts });
    document.body.replaceChildren(root); return root;
  };
  const input = (control, value) => { control.value = value; control.dispatchEvent(new dom.window.Event('input', { bubbles: true })); control.dispatchEvent(new dom.window.Event('change', { bubbles: true })); };
  const submit = form => form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  return { window: dom.window, document, module, render, responses, input, submit, delay: value => { pending = value; } };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('Gmail preview uses inert plain text and requires an explicit choice before submission', async t => {
  const h = setup(t), form = h.render(), select = form.querySelector('select');
  assert.match(form.textContent, /Gmail needs your confirmation/); assert.match(form.textContent, /Send this message\?/); assert.match(form.textContent, /recipient@example.test/);
  assert.doesNotMatch(form.textContent, /\*\*|call_connection_tool|send_message|ALLOW_ONCE|"properties"/);
  assert.equal(select.value, '', 'provider defaults cannot pre-approve an action');
  h.submit(form); await settle(); assert.equal(h.responses.length, 0); assert.equal(h.document.activeElement, select);
  h.input(select, '0'); h.submit(form); await settle();
  assert.deepEqual(h.responses, [{ approval_choice: { action: 'accept', content: { approval_choice: 'ALLOW_ONCE' } } }]);
  assert.equal(h.window.localStorage.length, 0);
});

test('decline and cancel do not send field values or require a positive selection', async t => {
  const h = setup(t);
  for (const [text, action] of [['Decline', 'decline'], ['Cancel', 'cancel']]) {
    const form = h.render(approval({ step_key: action })); [...form.querySelectorAll('button')].find(button => button.textContent === text).click(); await settle();
    assert.deepEqual(h.responses.at(-1), { approval_choice: { action } });
  }
});

test('selection survives busy and failed renders for the same request without leaking to another request', async t => {
  const h = setup(t), request = approval(); let form = h.render(request); h.input(form.querySelector('select'), '0');
  form = h.render(request, { busy: true }); assert.equal(form.querySelector('select').value, '0'); assert.equal(form.querySelector('button[type="submit"]').disabled, true);
  form = h.render(request, { onDecision: async () => { throw Error('private backend credentials'); } });
  assert.equal(form.querySelector('select').value, '0'); h.submit(form); await settle();
  assert.match(form.textContent, /could not be submitted/); assert.doesNotMatch(form.textContent, /private backend credentials/); assert.equal(form.querySelector('select').value, '0');
  const old = form; form = h.render(approval({ step_key: 'step-b' })); assert.equal(form.querySelector('select').value, '');
  h.submit(old); await settle(); assert.equal(h.responses.length, 0, 'stale forms cannot submit after another request replaces them');
  h.input(form.querySelector('select'), '1'); h.module.clear(); form = h.render(approval({ step_key: 'step-b' })); assert.equal(form.querySelector('select').value, '');
});

test('repeated submissions are blocked while the decision is in flight', async t => {
  const h = setup(t), form = h.render(); let finish; h.delay(new Promise(resolve => { finish = resolve; }));
  h.input(form.querySelector('select'), '0'); h.submit(form); h.submit(form); await settle();
  assert.equal(h.responses.length, 1); assert.equal(form.getAttribute('aria-busy'), 'true'); assert.ok([...form.querySelectorAll('button,input,select,textarea')].every(node => node.disabled));
  finish(); await settle(); assert.equal(form.getAttribute('aria-busy'), 'false');
});

test('unsupported, sensitive, malformed and expired schemas never become an approval', async t => {
  const h = setup(t);
  const shapes = [{ type: 'object', properties: { nested: { type: 'object' } } }, { type: 'object', properties: { secret: { type: 'string', format: 'password' } } }, { type: 'object', properties: { choice: { type: 'string', enum: [] } } }, { type: 'object', properties: { choice: { type: 'string' } }, required: ['absent'] }, JSON.parse('{"type":"object","properties":{"__proto__":{"type":"string"}}}')];
  for (const schema of shapes) {
    const form = h.render(approval({ step_key: JSON.stringify(schema), forms: [{ id: 'choice', message: 'Review', schema }] }));
    assert.equal(form.querySelector('button[type="submit"]').disabled, true); assert.match(form.textContent, /cannot display/); h.submit(form);
  }
  const expired = h.render(approval({ expires_at: new Date(Date.now() - 1).toISOString() }));
  assert.match(expired.textContent, /expired/); assert.ok([...expired.querySelectorAll('button')].every(node => node.disabled)); h.submit(expired);
  await settle(); assert.equal(h.responses.length, 0);
});

test('primitive fields validate required values and numeric bounds and preserve explicit false', async t => {
  const h = setup(t), request = approval({ forms: [{ id: 'details', message: 'Review the requested details.', schema: { type: 'object', properties: { note: { type: 'string', title: 'Note', minLength: 3, maxLength: 20 }, quantity: { type: 'integer', minimum: 1, maximum: 5 }, allowed: { type: 'boolean' }, optional: { type: 'string' } }, required: ['note', 'quantity', 'allowed'], additionalProperties: false } }] });
  const form = h.render(request), [note, quantity, allowed] = form.querySelectorAll('input,select,textarea');
  h.input(note, 'ok'); h.input(quantity, '8'); h.input(allowed, '1'); h.submit(form); await settle(); assert.equal(h.responses.length, 0);
  h.input(note, 'Review complete'); h.input(quantity, '3'); h.submit(form); await settle();
  assert.deepEqual(h.responses, [{ details: { action: 'accept', content: { note: 'Review complete', quantity: 3, allowed: false } } }]);
});

test('HTML and linked previews remain non-executable and named enums remain readable', async t => {
  const h = setup(t), form = h.render(approval({ forms: [{ id: 'choice', message: '<img src=x onerror=alert(1)>\n[Review](https://example.test/action)', schema: { type: 'object', properties: { answer: { type: 'string', oneOf: [{ const: 'ALLOW_ONCE', title: 'Allow once' }, { const: 'DENY', title: 'Do not allow' }] } }, required: ['answer'] } }] }));
  assert.equal(form.querySelectorAll('img,a,script').length, 0); assert.match(form.textContent, /<img src=x onerror=alert\(1\)>/); assert.match(form.textContent, /Review \(https:\/\/example.test\/action\)/);
  h.input(form.querySelector('select'), '1'); h.submit(form); await settle(); assert.deepEqual(h.responses, [{ choice: { action: 'accept', content: { answer: 'DENY' } } }]);
});

test('the exact public Google schema produced by the backend renders every permitted choice', async t => {
  const h = setup(t), elicitation = require('../lib/studio-elicitation');
  const forms = elicitation.formsFrom({ approval_choice: { method: 'elicitation/create', params: { mode: 'form', message: '**Requested email**\nTo: recipient@example.test', requestedSchema: { type: 'object', properties: { approval_choice: { type: 'string', title: 'Allow this specific action? '.repeat(8).trim(), enum: ['ALLOW_ONCE', 'ALLOW_AUDIENCE_ALWAYS', 'ALLOW_TOOL_ALWAYS', 'DENY_ONCE'], enumNames: ['Allow once', 'Always allow for these recipients', 'Always allow this tool', "Don't allow"] } }, required: ['approval_choice'] } } } });
  const form = h.render(approval({ forms }));
  assert.equal(form.querySelector('button[type="submit"]').disabled, false);
  assert.equal(form.querySelectorAll('option').length, 5);
  h.input(form.querySelector('select'), '3'); h.submit(form); await settle();
  const validated = elicitation.validateResponses(forms, h.responses[0]);
  assert.equal(validated.denied, true); assert.equal(validated.responses.approval_choice.content.approval_choice, 'DENY_ONCE');
});

test('two mailboxes give two different cards, and a name is only text', async t => {
  const h = setup(t), text = account => h.render(approval({ account })).textContent; assert.match(text('Private mailbox'), /Connection: Private mailbox/); assert.notEqual(text('Private mailbox'), text('moleculedept.partners@gmail.com'));
  h.render(approval({ account: '<img src=x>' })); assert.equal(h.document.querySelector('img'), null); assert.doesNotMatch(text(undefined), /Connection:/);
});
