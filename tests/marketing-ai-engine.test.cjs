'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const engine = require('../lib/marketing-ai-engine');
const provider = require('../lib/studio-provider');
const elicitation = require('../lib/studio-elicitation');
const { createStudioStore } = require('../lib/studio-store');
const { fixture } = require('./helpers/studio-storage-fixture.cjs');
const { verified } = require('./helpers/assistant-fixture.cjs');
const env = { VENICE_API_KEY: 'synthetic-marketing-venice-key', TAVILY_API_KEY: 'synthetic-marketing-search-key' };
let f;
test.before(async () => { f = await fixture(); });
test.beforeEach(async () => { await f.reset(); });
test.after(async () => { await f?.pg.close(); });
function pricedModel(id, { reasoning = false, price = 1 } = {}) {
  return { ...provider.normalizeModel({ id, type: 'text', model_spec: { name: id, availableContextTokens: 131072, maxCompletionTokens: 8192,
    capabilities: { supportsReasoning: reasoning }, pricing: { input: { usd: price, diem: price }, output: { usd: price * 2, diem: price * 2 } } } }), provider: 'venice' };
}
function model(value) {
  const calls = [], models = [pricedModel('fixture-low-cost', { price: .1 }), pricedModel('fixture-research', { reasoning: true })];
  return { calls, provider: { ...provider, catalog: async () => models, streamTurn: async input => {
    calls.push(input); return { assistant: { content: JSON.stringify(value) }, usage: { prompt_tokens: 10, completion_tokens: 20 } };
  } } };
}
const sendTool = { name: 'send_message', read_only: false, input_schema: { type: 'object', properties: {
  to: { type: 'array', items: { type: 'string' }, minItems: 1 }, subject: { type: 'string' }, body: { type: 'string' }, includeSignature: { type: 'boolean' }, replyThreadId: { type: 'string' }
}, required: ['to', 'subject', 'body', 'includeSignature'], additionalProperties: false } };
const threadTool = { name: 'get_thread', read_only: true, input_schema: { type: 'object', properties: { threadId: { type: 'string' }, messageFormat: { type: 'string', enum: ['PLAIN_TEXT'] } }, required: ['threadId', 'messageFormat'], additionalProperties: false } };
const searchTool = { name: 'search_threads', read_only: true, input_schema: { type: 'object', properties: { query: { type: 'string' }, pageSize: { type: 'integer' }, view: { type: 'string', enum: ['THREAD_VIEW_SUMMARY'] }, pageToken: { type: 'string' } }, required: ['query', 'pageSize', 'view'], additionalProperties: false } };
function mailBody(overrides = {}) { return { request_id: randomUUID(), to: 'Recipient@example.test', subject: 'PURE partnership', body: 'Hello,\n\nHere is the reviewed proposal.\n\nPURE', reviewed: true, ...overrides }; }
function sent(id = 'gmail-message-1') { return { content: { structuredContent: { id, threadId: 'gmail-thread-1', viewUrl: 'https://mail.google.com/mail/u/0/#sent/' + id } } }; }
async function mailbox(options = {}) {
  const key = randomUUID(), calls = [], catalogCalls = [];
  await f.store.recordPut({ namespace: 'connection', key, value: { name: 'PURE mailbox', endpoint: 'https://gmailmcp.googleapis.com/mcp/v1', state: 'connected', cost_kind: 'free', allow_writes: true, ...options } }); await verified(f.store, key);
  // The saved list, which is asked before an email that waited may go out.
  const list = { leads: [] }, from = () => { const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { workspace_id: 'main', revision: 1, payload: list } }) }; return query; };
  const deps = { env, actor: f.actor, db: { ...f.db, from }, store: f.store, connections: {
    async toolList(id) { catalogCalls.push(id); return { tools: [sendTool, threadTool, searchTool] }; },
    async invoke(id, name, args, context) { calls.push({ id, name, args, context }); return sent(); }
  } };
  return { key, calls, catalogCalls, deps, list };
}
function confirmation() {
  const forms = elicitation.formsFrom({ approval_choice: { method: 'elicitation/create', params: { mode: 'form', message: 'Send the reviewed message to recipient@example.test?',
    requestedSchema: { type: 'object', properties: { decision: { type: 'string', enum: ['ALLOW_ONCE', 'DENY_ONCE'], enumNames: ['Allow once', 'Deny once'] } }, required: ['decision'], additionalProperties: false } } } });
  return { provider_confirmation: { kind: 'provider', provider: 'Gmail', tool_name: 'send_message', forms, expires_at: new Date(Date.now() + 600000).toISOString() },
    provider_continuation: { sealed: 'synthetic-provider-continuation', expires_at: new Date(Date.now() + 600000).toISOString() } };
}
const allow = { approval_choice: { action: 'accept', content: { decision: 'ALLOW_ONCE' } } };
const deny = { approval_choice: { action: 'accept', content: { decision: 'DENY_ONCE' } } };

test('Prospect verification requires the same retrieved source for a name and contact address', () => {
  const sources = [{ url: 'https://studio.example.org/contact', title: 'Waterloo Studio', text: 'Waterloo Studio — partnerships: team@studio.example.org. No other contacts are listed.' },
    { url: 'https://other.example.org/contact', title: 'Other Company', text: 'Other Company, owner@other.example.org.' }];
  const leads = engine.verifiedLeads({ leads: [
    { name: 'Waterloo Studio', source_url: sources[0].url, email: 'TEAM@studio.example.org' },
    { name: 'Invented Creator', source_url: sources[0].url, email: 'team@studio.example.org' },
    { name: 'Waterloo Studio', source_url: 'https://unretrieved.example.org', email: 'team@studio.example.org' },
    { name: 'Waterloo Studio', source_url: sources[0].url, email: 'owner@other.example.org' },
    { name: 'Waterloo Studio', source_url: sources[0].url, email: 'guessed@studio.example.org' }
  ] }, sources, 10);
  assert.equal(leads.length, 2);
  assert.equal(leads[0].email, 'team@studio.example.org');
  assert.equal(leads[0].contact_verified, true);
  assert.match(leads[0].contact_verification, /permission to contact is not established/);
  assert.equal(leads[1].email, '');
  assert.equal(leads[1].contact_verified, false);
  assert.ok(leads.every(lead => lead.name === 'Waterloo Studio'));
  assert.equal(engine.normalizeSources({ results: [{ url: 'http://127.0.0.1/private' }, { url: sources[0].url }, { url: sources[0].url }] }, 10).length, 1);
});

test('A link names its platform, X and Reddit too, and a look-alike address does not', () => {
  const places = { 'https://www.instagram.com/ana.lifts/': 'Instagram', 'https://m.tiktok.com/@ana': 'TikTok', 'https://www.youtube.com/@ana': 'YouTube', 'https://x.com/ana': 'X', 'https://twitter.com/ana': 'X', 'https://mobile.twitter.com/ana': 'X', 'https://X.com/Ana': 'X',
    'https://www.reddit.com/user/ana/': 'Reddit', 'https://old.reddit.com/u/ana': 'Reddit', 'https://notx.com/ana': 'Other', 'https://netflix.com/ana': 'Other', 'https://x.com.example.org/ana': 'Other', 'https://example.org/x.com/ana': 'Other',
    'https://reddit.com.example.org/user/ana': 'Other', 'https://linktr.ee/ana': 'Other', 'x.com/ana': 'Other', '': 'Other' };
  for (const [url, place] of Object.entries(places)) assert.equal(engine.platformOf(url), place, url);
  assert.deepEqual([...new Set(Object.values(engine.PLATFORMS))], ['Instagram', 'TikTok', 'YouTube', 'X', 'Reddit']);
  const sources = ['https://x.com/ana_lab', 'https://www.reddit.com/user/ana_lab/', 'https://ana.example.org/links'].map(url => ({ url, title: 'Ana Lab', text: 'Ana Lab reviews lab suppliers.' }));
  assert.deepEqual(engine.verifiedLeads({ leads: sources.map(row => ({ name: 'Ana Lab', source_url: row.url })) }, sources, 10).map(lead => lead.platform), ['X', 'Reddit', 'Other']);
});

test('Marketing asks the preferred Venice model first, moves to the next one once when it fails, and then stops', async () => {
  const [first, second, third] = engine.MODELS, tried = [];
  const deps = reply => ({ env, provider: { ...provider, catalog: async options => { assert.equal(options.catalogProvider, 'venice'); return [third, second, first].map(id => pricedModel(id, { reasoning: true })); },
    streamTurn: async ({ route }) => { tried.push(route.model_id); assert.equal(route.policy.mode, 'fixed_paid'); return reply(tried.length); } } });
  const good = { assistant: { content: '{"ok":true}' }, usage: {} }, busy = () => { throw Object.assign(new Error('Busy'), { code: 'PROVIDER_RATE_LIMITED' }); };
  assert.equal((await engine.modelJSON('Answer.', {}, deps(() => good))).model, first); assert.deepEqual(tried.splice(0), [first]);
  assert.equal((await engine.modelJSON('Answer.', {}, deps(n => n === 1 ? busy() : good))).model, second); assert.deepEqual(tried.splice(0), [first, second]);
  await assert.rejects(engine.modelJSON('Answer.', {}, deps(busy)), { code: 'PROVIDER_RATE_LIMITED' }); assert.deepEqual(tried.splice(0), [first, second]);
  await assert.rejects(engine.modelJSON('Answer.', {}, deps(() => { throw Object.assign(new Error('No credit'), { code: 'PROVIDER_CREDITS' }); })), { code: 'PROVIDER_CREDITS' }); assert.equal(tried.length, 1);
  assert.equal(engine.MODELS.some(provider.removed), false);
});

test('Gmail receives the exact reviewed recipient, subject and body, without an added signature', async () => {
  const m = await mailbox(), body = mailBody({ thread_id: 'thread_123' });
  const result = await engine.email('email_send', body, m.deps);
  assert.equal(result.sent, true); assert.equal(result.receipt.id, 'gmail-message-1');
  assert.equal(m.calls.length, 1);
  assert.deepEqual(m.calls[0].args, { to: [body.to], subject: body.subject, body: body.body, includeSignature: false, replyThreadId: 'thread_123' });
  assert.equal(m.calls[0].context.actor.owner_hash, f.owner);
  assert.equal(m.calls[0].context.run_id, body.request_id);
  assert.equal(m.calls[0].context.step_id, 'marketing-mail');
  await assert.rejects(engine.email('email_send', mailBody({ reviewed: false }), m.deps), { code: 'EMAIL_INPUT' });
  await assert.rejects(engine.email('email_send', mailBody({ to: 'victim@example.test\r\nBcc:another@example.test' }), m.deps), { code: 'EMAIL_INPUT' });
  assert.equal(m.calls.length, 1);
});

test('Completed requests are owner-scoped, immutable and idempotent across retries', async () => {
  const m = await mailbox(), body = mailBody(), first = await engine.email('email_send', body, m.deps);
  assert.deepEqual(await engine.email('email_send', body, m.deps), first);
  assert.equal(m.calls.length, 1); assert.equal(m.catalogCalls.length, 1);
  await assert.rejects(engine.email('email_send', { ...body, body: 'Changed message' }, m.deps), { code: 'REQUEST_CHANGED' });
  const otherStore = createStudioStore({ db: f.db, ownerHash: f.other });
  assert.equal(await otherStore.recordGet({ namespace: 'job', key: 'marketing-mail:' + body.request_id }), null);
  assert.equal(await otherStore.recordGet({ namespace: 'connection', key: m.key }), null);
});

test('Reviewed body formatting is preserved and oversized messages are rejected before Gmail invocation', async () => {
  const m = await mailbox(), body = mailBody({ body: '  Hello,\n\nThis spacing was reviewed.\n\nPURE\n' });
  await engine.email('email_send', body, m.deps);
  assert.equal(m.calls[0].args.body, body.body, 'The reviewed message must not be trimmed before sending.');
  await assert.rejects(engine.email('email_send', mailBody({ body: 'x'.repeat(10001) }), m.deps), { code: 'EMAIL_INPUT' });
  assert.equal(m.calls.length, 1, 'An oversized reviewed message must not be silently truncated and sent.');
});

test('Concurrent requests with the same ID invoke Gmail at most once', async () => {
  const m = await mailbox(), body = mailBody();
  const results = await Promise.allSettled([engine.email('email_send', body, m.deps), engine.email('email_send', body, m.deps)]);
  assert.equal(m.calls.length, 1);
  assert.ok(results.some(result => result.status === 'fulfilled' && result.value.sent));
  for (const result of results.filter(result => result.status === 'rejected')) assert.ok(['CONFLICT', 'REQUEST_CONFLICT', 'REQUEST_IN_PROGRESS'].includes(result.reason.code));
  assert.equal((await f.store.recordGet({ namespace: 'job', key: 'marketing-mail:' + body.request_id })).value.status, 'completed');
});

test('Ambiguous delivery is persisted as uncertain and never automatically resent', async () => {
  const m = await mailbox(), body = mailBody();
  m.deps.connections.invoke = async (...args) => { m.calls.push(args); throw new Error('Connection lost after possible send'); };
  await assert.rejects(engine.email('email_send', body, m.deps), { code: 'SEND_UNCONFIRMED' });
  const job = await f.store.recordGet({ namespace: 'job', key: 'marketing-mail:' + body.request_id });
  assert.equal(job.value.status, 'uncertain');
  await assert.rejects(engine.email('email_send', body, m.deps), { code: 'SEND_UNCONFIRMED' });
  assert.equal(m.calls.length, 1);
});

test('Missing delivery receipt never becomes a successful send', async () => {
  const m = await mailbox(), body = mailBody();
  m.deps.connections.invoke = async () => { m.calls.push('invoke'); return { content: { structuredContent: { success: true } } }; };
  await assert.rejects(engine.email('email_send', body, m.deps), { code: 'SEND_UNCONFIRMED' });
  assert.equal((await f.store.recordGet({ namespace: 'job', key: 'marketing-mail:' + body.request_id })).value.status, 'uncertain');
  assert.equal(m.calls.length, 1);
});

test('Provider approval validates offered choices and resumes the original reviewed action once', async () => {
  const m = await mailbox(), body = mailBody(), pending = confirmation();
  m.deps.connections.invoke = async (id, name, args, context) => { m.calls.push({ id, name, args, context }); return context.provider_continuation ? sent('confirmed-message') : pending; };
  const request = await engine.email('email_send', body, m.deps);
  assert.equal(request.pending, true); assert.equal(request.request_id, body.request_id);
  assert.equal(m.calls.length, 1);
  await assert.rejects(engine.confirmEmail({ request_id: body.request_id, responses: { approval_choice: { action: 'accept', content: { decision: 'ALLOW_TOOL_ALWAYS' } } } }, m.deps), { code: 'MCP_CONFIRMATION_UNSUPPORTED' });
  assert.equal(m.calls.length, 1);
  const result = await engine.confirmEmail({ request_id: body.request_id, responses: allow }, m.deps);
  assert.equal(result.sent, true); assert.equal(result.receipt.id, 'confirmed-message');
  assert.equal(m.calls.length, 2);
  assert.deepEqual(m.calls[1].args, m.calls[0].args);
  assert.equal(m.calls[1].id, m.calls[0].id);
  assert.deepEqual(m.calls[1].context.provider_continuation.input_responses, elicitation.validateResponses(pending.provider_confirmation.forms, allow).responses);
  await assert.rejects(engine.confirmEmail({ request_id: body.request_id, responses: allow }, m.deps), { code: 'EMAIL_CONFIRMATION' });
  assert.equal(m.calls.length, 2);
});

test('Provider denial cancels without invoking Gmail again or accepting a later replay', async () => {
  const m = await mailbox(), body = mailBody();
  m.deps.connections.invoke = async () => { m.calls.push('invoke'); return confirmation(); };
  await engine.email('email_send', body, m.deps);
  assert.deepEqual(await engine.confirmEmail({ request_id: body.request_id, responses: deny }, m.deps), { cancelled: true, sent: false });
  assert.equal(m.calls.length, 1);
  assert.deepEqual(await engine.email('email_send', body, m.deps), { cancelled: true, sent: false });
  await assert.rejects(engine.confirmEmail({ request_id: body.request_id, responses: allow }, m.deps), { code: 'EMAIL_CONFIRMATION' });
  assert.equal(m.calls.length, 1);
});

test('Do-not-contact stops an answer in a conversation, and an email that was waiting for the mailbox', async () => {
  const contacts = require('../lib/outreach-contacts'), m = await mailbox(), answer = mailBody({ thread_id: 'gmail-thread-1' });
  assert.equal((await engine.email('email_send', answer, m.deps)).sent, true); assert.equal(m.calls[0].args.replyThreadId, 'gmail-thread-1');
  // Asked while the mailbox still wanted a confirmation: the email is cancelled, not sent.
  const waiting = mailBody({ thread_id: 'gmail-thread-1' }); m.deps.connections.invoke = async (id, name, args, context) => { m.calls.push({ id, name, args, context }); return context.provider_continuation ? sent('late') : confirmation(); };
  assert.equal((await engine.email('email_send', waiting, m.deps)).pending, true); await contacts.block(f.store, 'recipient@example.test', 'Asked in a reply');
  await assert.rejects(engine.confirmEmail({ request_id: waiting.request_id, responses: allow }, m.deps), { code: 'DO_NOT_CONTACT', status: 409 });
  await assert.rejects(engine.email('email_send', mailBody({ thread_id: 'gmail-thread-1' }), m.deps), { code: 'DO_NOT_CONTACT' }); await assert.rejects(engine.email('email_send', mailBody(), m.deps), { code: 'DO_NOT_CONTACT' });
  assert.equal(m.calls.length, 2); assert.equal((await f.store.recordGet({ namespace: 'job', key: 'marketing-mail:' + waiting.request_id })).value.status, 'cancelled');
  await assert.rejects(engine.confirmEmail({ request_id: waiting.request_id, responses: allow }, m.deps), { code: 'EMAIL_CONFIRMATION' });
  // The list knows it before the address is blocked: they asked on Instagram, in a second record with the same address.
  const second = await mailbox(), late = mailBody({ to: 'second@example.test' }); second.deps.connections.invoke = m.deps.connections.invoke; assert.equal((await engine.email('email_send', late, second.deps)).pending, true);
  second.list.leads = [{ id: 'l1', email: 'Second@example.test', do_not_contact: true }]; await assert.rejects(engine.confirmEmail({ request_id: late.request_id, responses: allow }, second.deps), { code: 'DO_NOT_CONTACT' }); assert.equal(m.calls.length, 3);
});

test('Read-only Gmail grants cannot send and status reflects actual sending access', async () => {
  const m = await mailbox({ allow_writes: false });
  const status = await engine.status(m.deps);
  assert.equal(status.email.connected, true); assert.equal(status.email.sending_enabled, false);
  await assert.rejects(engine.email('email_send', mailBody(), m.deps), { code: 'MAIL_READ_ONLY' });
  assert.equal(m.calls.length, 0);
  m.deps.connections.invoke = async (id, name, args) => { m.calls.push({ id, name, args }); return { content: { structuredContent: { threads: [] } } }; };
  assert.deepEqual((await engine.email('email_list', {}, m.deps)).threads, []);
  assert.equal(m.calls[0].name, 'search_threads');
  assert.deepEqual(m.calls[0].args, { query: 'in:inbox', pageSize: 25, view: 'THREAD_VIEW_SUMMARY' });
});

test('Large Gmail threads retain the latest message with explicit truncation and fit the persisted job limit', async () => {
  const m = await mailbox(), requestId = randomUUID();
  const messages = Array.from({ length: 12 }, (_, index) => ({ id: 'message-' + index, sender: 'prospect@example.test', toRecipients: ['owner@example.test'],
    subject: 'Partnership reply ' + index, plaintextBody: 'Latest context ' + index + ': ' + 'é'.repeat(29000), date: new Date(Date.UTC(2026, 11, 1, index)).toISOString(), labelIds: ['INBOX'] }));
  m.deps.connections.invoke = async () => ({ content: { structuredContent: { thread: { id: 'large_thread', messages } } } });
  const result = await engine.email('email_thread', { request_id: requestId, thread_id: 'large_thread' }, m.deps);
  assert.equal(result.thread.id, 'large_thread');
  assert.ok(result.truncated === true || result.thread.truncated === true, 'A shortened thread must declare its truncation.');
  assert.equal(result.thread.messages.at(-1).id, 'message-11');
  assert.match(result.thread.messages.at(-1).body, /Latest context 11/);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 48 * 1024, 'Public mailbox results must respect the 48 KiB byte budget.');
  const job = await f.store.recordGet({ namespace: 'job', key: 'marketing-mail:' + requestId });
  assert.equal(job.value.status, 'completed');
  assert.ok(Buffer.byteLength(JSON.stringify(job.value)) < 64 * 1024, 'The completed record must fit the Studio record storage budget.');
});

test('Large Unicode inbox results are explicitly bounded before persistence', async () => {
  const m = await mailbox(), requestId = randomUUID();
  const threads = Array.from({ length: 25 }, (_, index) => ({ id: 'thread-' + index, messages: [{ id: 'message-' + index, sender: 'É'.repeat(490),
    subject: 'Étude '.repeat(100), snippet: 'é'.repeat(1500), date: '2026-12-08T14:00:00Z', labelIds: ['INBOX'] }] }));
  m.deps.connections.invoke = async () => ({ content: { structuredContent: { threads, nextPageToken: 'next-provider-page' } } });
  const result = await engine.email('email_list', { request_id: requestId }, m.deps);
  assert.ok(result.threads.length > 0);
  assert.equal(result.truncated, true, 'Inbox capacity limits must not be silently hidden.');
  assert.equal(result.next_page_token, 'next-provider-page');
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 48 * 1024);
  const job = await f.store.recordGet({ namespace: 'job', key: 'marketing-mail:' + requestId });
  assert.equal(job.value.status, 'completed');
  assert.ok(Buffer.byteLength(JSON.stringify(job.value)) < 64 * 1024);
});

test('An empty or interrupted answer from the real Venice client moves on to the next model', async () => {
  const listed = id => ({ id, type: 'text', model_spec: { name: id, availableContextTokens: 131072, maxCompletionTokens: 8192, capabilities: {}, pricing: { input: { usd: 1, diem: 1 }, output: { usd: 2, diem: 2 } } } });
  const text = content => 'data: ' + JSON.stringify({ id: 'answer', model: 'any', choices: [{ delta: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 5 } }) + '\n\n';
  for (const [code, first] of [['EMPTY_RESPONSE', text('') + 'data: [DONE]\n\n'], ['STREAM_INTERRUPTED', text('{"ok":')]]) {
    const asked = [];
    const fetchImpl = async (url, options = {}) => {
      if (String(url).includes('/models')) return Response.json({ data: ['z-ai-glm-5-4', 'qwen-4-max', 'z-ai-glm-5-3'].map(listed) });
      if (String(url).includes('/rate_limits')) return Response.json({ data: { accessPermitted: true } });
      const model = JSON.parse(options.body).model; asked.push(model);
      return new Response(asked.length === 1 ? first : text('{"ok":true}') + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    };
    const result = await engine.modelJSON('Answer in JSON.', { question: 1 }, { env, fetchImpl });
    assert.deepEqual([result.value, asked], [{ ok: true }, ['z-ai-glm-5-4', 'qwen-4-max']], code);
  }
});

const { MAILBOX, MAILBOX_KEY } = engine;
const always = { approval_choice: { action: 'accept', content: { decision: 'ALLOW_TOOL_ALWAYS' } } };
function lasting() { const value = confirmation(), field = value.provider_confirmation.forms[0].schema.properties.decision; field.enum.push('ALLOW_TOOL_ALWAYS'); field.enumNames?.push('Always allow'); return value; }
test('Email by hand uses the verified outreach mailbox too, never the first or the only other Gmail', async () => {
  const m = await mailbox(), mark = await f.store.recordGet({ namespace: 'job', key: MAILBOX_KEY }); await f.store.recordDelete({ namespace: 'job', key: MAILBOX_KEY, version: mark.version });
  for (const [operation, body] of [['email_send', mailBody()], ['email_inbox', {}], ['email_thread', { thread_id: 'abc' }]]) await assert.rejects(engine.email(operation, body, m.deps), { code: 'MAIL_NOT_CONNECTED' }); assert.equal(m.calls.length + m.catalogCalls.length, 0);
  const { email } = await engine.status(m.deps); assert.deepEqual([email.connected, email.account, email.address], [false, null, MAILBOX]); assert.match(email.reason, /not connected/);
  // Saying it is the outreach mailbox is not enough. Here nothing in it shows an address.
  await assert.rejects(engine.chooseMailbox({ id: m.key }, m.deps), { code: 'MAIL_ADDRESS' }); await assert.rejects(engine.chooseMailbox({ id: randomUUID() }, m.deps), { code: 'MAIL_INPUT' });
  await assert.rejects(engine.email('email_send', mailBody(), m.deps), { code: 'MAIL_NOT_CONNECTED' }); assert.ok(m.calls.every(row => row.name === 'search_threads'));
});
test('A chosen connection counts once its own messages show the right address, in any spelling Gmail treats as the same', async () => {
  for (const [address, fits] of [[MAILBOX, true], ['MoleculeDept.Partners@googlemail.com', true], ['someone@gmail.com', false]]) {
    await f.reset(); const m = await mailbox(), mark = await f.store.recordGet({ namespace: 'job', key: MAILBOX_KEY }); await f.store.recordDelete({ namespace: 'job', key: MAILBOX_KEY, version: mark.version });
    m.deps.connections.invoke = async (id, name) => ({ content: { structuredContent: name === 'search_threads' ? { threads: [{ id: 't1' }] } : { thread: { messages: [{ id: 'm1', sender: 'Me <' + address + '>', toRecipients: ['x@example.test'], labelIds: ['SENT'] }] } } } });
    if (fits) assert.deepEqual(await engine.chooseMailbox({ id: m.key }, m.deps), { connected: true, address: MAILBOX }); else await assert.rejects(engine.chooseMailbox({ id: m.key }, m.deps), { code: 'MAIL_ADDRESS' });
    assert.equal((await engine.status(m.deps)).email.connected, fits);
  }
});
test('A new sign-in between the question of Google and the answer sends nothing', async () => {
  const m = await mailbox({ authorization_id: 'one' }), body = mailBody(); m.deps.connections.invoke = async (id, name, args) => { m.calls.push(args); return m.calls.length === 1 ? confirmation() : sent(); }; await engine.email('email_send', body, m.deps);
  const row = await f.store.recordGet({ namespace: 'connection', key: m.key }); await f.store.recordPut({ namespace: 'connection', key: m.key, version: row.version, value: { ...row.value, authorization_id: 'two' } });
  await assert.rejects(engine.confirmEmail({ request_id: body.request_id, responses: allow }, m.deps), { code: 'MAIL_CHANGED' }); assert.equal(m.calls.length, 1); assert.equal((await f.store.recordGet({ namespace: 'job', key: 'marketing-mail:' + body.request_id })).value.status, 'failed');
});
test('The day Google was allowed for good is kept, and forgotten when Google asks again', async () => {
  const m = await mailbox(); let asks = lasting(); m.deps.connections.invoke = async () => { const value = asks; asks = null; return value || sent(); }; const first = mailBody(), at = () => engine.outreachMailbox(m.deps).then(box => box.allowed_at);
  await engine.email('email_send', first, m.deps); assert.equal(await at(), ''); assert.equal((await engine.confirmEmail({ request_id: first.request_id, responses: always }, m.deps)).sent, true); assert.ok(Date.now() - Date.parse(await at()) < 60000);
  await engine.email('email_send', mailBody(), m.deps); assert.ok(await at()); asks = lasting(); const again = mailBody(); await engine.email('email_send', again, m.deps); assert.equal(await at(), '');
  // Allowing one email is no lasting permission.
  await engine.confirmEmail({ request_id: again.request_id, responses: allow }, m.deps); assert.equal(await at(), '');
});
test('The page can offer another Gmail as the sender only when there is more than one, and never one named after another address', async () => {
  const m = await mailbox(), mark = await f.store.recordGet({ namespace: 'job', key: MAILBOX_KEY }), names = async () => (await engine.status(m.deps)).email.choices.map(row => row.name); assert.deepEqual(await names(), [], 'the mailbox is connected');
  await f.store.recordDelete({ namespace: 'job', key: MAILBOX_KEY, version: mark.version }); assert.deepEqual(await names(), [], 'a single one may be the private one');
  await f.store.recordPut({ namespace: 'connection', key: randomUUID(), value: { name: 'owner.private@gmail.com', endpoint: 'https://gmailmcp.googleapis.com/mcp/v1', state: 'connected', cost_kind: 'free', allow_writes: true } });
  assert.deepEqual(await names(), ['PURE mailbox']); assert.equal(m.calls.length, 0, 'nothing is read for this list');
});
test('A question from Google that waits can be shown again as it is, and is not answered by that', async () => {
  const m = await mailbox(), body = mailBody(); m.deps.connections.invoke = async (id, name, args, context) => { m.calls.push(args); return context.provider_continuation ? sent() : confirmation(); };
  await assert.rejects(engine.pendingEmail({ request_id: 'x' }, m.deps), { code: 'EMAIL_CONFIRMATION' }); const asked = await engine.email('email_send', body, m.deps), again = await engine.pendingEmail({ request_id: body.request_id }, m.deps);
  assert.deepEqual(again, asked); assert.equal(m.calls.length, 1); assert.doesNotMatch(JSON.stringify(again), /synthetic-provider-continuation/);
  await engine.confirmEmail({ request_id: body.request_id, responses: allow }, m.deps); await assert.rejects(engine.pendingEmail({ request_id: body.request_id }, m.deps), { code: 'EMAIL_CONFIRMATION' });
});

test('A new token, another order of the connections or a change to the private one never moves the outreach mailbox', async () => {
  const m = await mailbox({ authorization_id: 'one', name: 'Partners' }), picked = async () => (await engine.outreachMailbox(m.deps)).row?.key, other = randomUUID();
  const change = async (key, value) => { const row = await f.store.recordGet({ namespace: 'connection', key }); await f.store.recordPut({ namespace: 'connection', key, version: row?.version || null, value: { ...row?.value, ...value } }); };
  await change(other, { name: 'Gmail', endpoint: 'https://gmailmcp.googleapis.com/mcp/v1', state: 'connected', cost_kind: 'free', allow_writes: true, authorization_id: 'private', secret: 'sealed-1' }); assert.equal(await picked(), m.key);
  // Every refresh of a token saves the connection again and makes it the newest.
  for (const key of [other, m.key, other]) { await new Promise(done => setTimeout(done, 5)); await change(key, { secret: 'sealed-' + randomUUID() }); assert.equal(await picked(), m.key); }
  await engine.email('email_send', mailBody(), m.deps); assert.deepEqual(m.calls.map(row => row.id), [m.key]);
  // When the outreach mailbox needs a new sign-in, nothing falls back to the private one.
  await change(m.key, { state: 'needs_auth' }); assert.equal(await picked(), undefined); await assert.rejects(engine.email('email_send', mailBody(), m.deps), { code: 'MAIL_NOT_CONNECTED' }); assert.equal(m.calls.length, 1);
});
test('An outreach email that waited for Google is cancelled when the person answered or joined, an answer in a conversation is not', async () => {
  const lead = { id: 'l1', email: 'recipient@example.test', stage: 'Drafted' }, now = () => new Date(Date.now() + 1000).toISOString();
  for (const [change, extra, code] of [[{ reply_pending: true }, {}, 'PERSON_ANSWERED'], [{ replied_at: now() }, {}, 'PERSON_ANSWERED'], [{ stage: 'Partner' }, {}, 'PERSON_JOINED'], [{ partner_code: 'ANA' }, { id: 'twin' }, 'PERSON_JOINED'], [{ replied_at: '2020-01-01T00:00:00Z' }, {}, ''], [{ reply_pending: true }, { answer: true }, '']]) {
    await f.reset(); const m = await mailbox(), body = mailBody(extra.answer ? { thread_id: 'gmail-thread-1', lead_id: 'l1' } : { outreach_to: 'l1' }); m.list.leads = [lead]; m.deps.connections.invoke = async (id, name, args, context) => { m.calls.push(args); return context.provider_continuation ? sent('late') : confirmation(); };
    assert.equal((await engine.email('email_send', body, m.deps)).pending, true); m.list.leads = extra.id ? [lead, { ...lead, id: extra.id, ...change }] : [{ ...lead, ...change }]; const send = engine.confirmEmail({ request_id: body.request_id, responses: allow }, m.deps);
    if (!code) { assert.equal((await send).sent, true); continue; } await assert.rejects(send, { code, status: 409 }); assert.equal(m.calls.length, 1); assert.equal((await f.store.recordGet({ namespace: 'job', key: 'marketing-mail:' + body.request_id })).value.status, 'cancelled');
  }
});
test('A search moves on to the next connected account when one has lost its sign-in or its free limit', async () => {
  const save = async (name, endpoint) => { const key = randomUUID(); await f.store.recordPut({ namespace: 'connection', key, value: { name, endpoint, state: 'connected', cost_kind: 'free' } }); return key; };
  const exa = await save('Exa', 'https://mcp.exa.ai/mcp'), fire = await save('Firecrawl', 'https://mcp.firecrawl.dev/v2/mcp'), tavily = await save('Tavily', 'https://mcp.tavily.com/mcp/'), fish = await save('TinyFish', 'https://agent.tinyfish.ai/mcp');
  const tool = (name, more) => ({ name, read_only: true, input_schema: { properties: { query: { type: 'string' }, ...more } } }), calls = [], down = new Set([tavily, fish]);
  const deps = { env: { VENICE_API_KEY: env.VENICE_API_KEY }, actor: f.actor, db: f.db, store: f.store, connections: {
    async toolList(id) { calls.push(id); if (id === tavily && down.has(id)) throw Object.assign(Error('Reconnect'), { status: 409, code: 'CONNECTION_REFRESHING' }); return { tools: [id === fire ? tool('firecrawl_search', { limit: {} }) : id === exa ? tool('web_search_exa', { numResults: {}, objective: {} }) : tool('search')] }; },
    async invoke(id, name, args) {
      if (down.has(id)) return { content: { isError: true, content: [{ type: 'text', text: 'You have hit the free limit.' }] } };
      if (id === fire) { assert.deepEqual(args, { query: 'bench notes', limit: 5 }); return { content: { structuredContent: { success: true, data: { web: [{ url: 'https://bench.example.org/', title: 'Bench', description: 'Notes' }] } } } }; }
      return { content: { structuredContent: { results: [{ url: 'https://other.example.org/', title: 'Other', snippet: 'Text' }] } } };
    } } };
  assert.deepEqual(await engine.searchSources('bench notes', 5, deps), [{ url: 'https://bench.example.org/', title: 'Bench', text: 'Notes' }]);
  assert.deepEqual(calls, [tavily, fish, fire]);
  // The two that failed rest for a while, so the next search does not wait for them.
  calls.length = 0; await engine.searchSources('bench notes', 5, deps); assert.deepEqual(calls, [fire]);
  // When every account fails, the reason is told and nothing is invented. Then all of them are asked again.
  down.add(fire); down.add(exa); await assert.rejects(engine.searchSources('bench notes', 5, deps), { code: 'SERVICE_REJECTED' });
  down.clear(); calls.length = 0; assert.equal((await engine.searchSources('bench notes', 5, deps))[0].url, 'https://other.example.org/'); assert.deepEqual(calls, [tavily]);
});

const local = require('../lib/studio-local-model'), worker = require('../companion/model-worker.cjs'), { digest: sha } = require('../lib/studio-crypto');
const mac = { key: '11111111-1111-4111-8111-111111111111', value: { platform: 'darwin arm64' } };
test('Without credit at Venice the model on the paired Mac answers, and with credit it is not asked', async () => {
  const store = createStudioStore({ db: f.db, ownerHash: f.owner }), asked = []; let slow = 0;
  const empty = { ...provider, catalog: async () => { throw Object.assign(new Error('no credit'), { status: 403, code: 'PROVIDER_ACCESS', studioSafe: true }); } };
  const deps = { env, store, provider: empty, local: () => { slow++; } };
  // The Mac sleeps: the reason is said, and no question is left behind.
  await assert.rejects(engine.modelJSON('Write.', { a: 1 }, deps), { code: 'LOCAL_MODEL_OFFLINE' });
  assert.deepEqual(await local.take(mac, { model: 'm' }, store), { job: null });
  // The worker’s own round, with the site and Ollama played by this test.
  const get = async (url, options) => { const body = JSON.parse(options.body), json = value => ({ ok: true, json: async () => value }); if (url.includes('device_model_take')) { assert.equal(options.headers.Authorization, 'Bearer pass'); return json(await local.take(mac, body, store)); } if (url.includes('device_model_answer')) return json(await local.bring(mac, body, store)); assert.equal(url, 'http://127.0.0.1:11434/api/chat'); asked.push(body); return json({ message: { content: '{"ok":true}' } }); };
  const answer = engine.modelJSON('Write.', { a: 1 }, deps), config = { site: 'https://www.example.org', device_token: 'pass' };
  for (let i = 0; i < 40 && !asked.length; i++) { await worker.round(config, get); await new Promise(resolve => setTimeout(resolve, 25)); }
  const result = await answer; assert.deepEqual([result.value, result.provider, result.model], [{ ok: true }, 'local', worker.MODEL]); assert.equal(asked[0].messages[1].content, '{"a":1}'); assert.equal(slow, 2);
  // The same question again is not asked again.
  assert.deepEqual((await engine.modelJSON('Write.', { a: 1 }, deps)).value, { ok: true }); assert.equal(asked.length, 1); slow = 2;
  // Any other trouble at Venice, and an account with credit, never reach the Mac.
  const never = { ...deps, localModel: async () => assert.fail('The Mac was asked') }, paid = model({ ok: 1 });
  assert.equal((await engine.modelJSON('Write.', {}, { ...never, provider: paid.provider })).provider, 'venice');
  await assert.rejects(engine.modelJSON('Write.', {}, { ...never, provider: { ...provider, catalog: async () => { throw Object.assign(new Error('x'), { code: 'PROVIDER_AUTH' }); } } }), { code: 'PROVIDER_AUTH' });
});
test('Out of time is not lost: the Mac finishes, and the next try takes the answer', async () => {
  const store = createStudioStore({ db: f.db, ownerHash: f.owner }), ask = [{ role: 'user', content: 'slow' }]; await local.take(mac, { model: 'm' }, store);
  await assert.rejects(local.ask(ask, { store, signal: AbortSignal.timeout(40), every: 15 }), { code: 'LOCAL_MODEL_SLOW' });
  const { job } = await local.take(mac, { model: 'm' }, store); assert.deepEqual(job.messages, ask); await local.bring(mac, { id: job.id, claim: job.claim, model: 'm', text: '{"ok":true}' }, store);
  assert.deepEqual(await local.ask(ask, { store, signal: AbortSignal.abort() }), { text: '{"ok":true}', model: 'm' });
});
test('The worker says that it is there while it works, and drops a question nobody waits for', async () => {
  const store = createStudioStore({ db: f.db, ownerHash: f.owner }), key = local.PREFIX + randomUUID(), row = await store.recordPut({ namespace: 'job', key, version: null, value: { kind: 'local_model', status: 'queued', messages: '[]', max_tokens: 9, asked_at: new Date().toISOString() } }), sent = [];
  const get = async (url, options) => { const body = JSON.parse(options.body), json = value => ({ ok: true, json: async () => value }); if (url.includes('device_model_take')) { sent.push(body.busy || ''); return json(await local.take(mac, body, store)); } if (url.includes('device_model_answer')) assert.fail('It brought an answer');
    // Ollama works on until it is stopped. Meanwhile whoever asked gives up.
    const now = await store.recordGet({ namespace: 'job', key }); setTimeout(() => void store.recordDelete({ namespace: 'job', key, version: now.version }), 60); return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason))); };
  assert.ok(row); assert.equal(await worker.round({ site: 'https://www.example.org', device_token: 'pass' }, get, 30), true); assert.ok(sent.slice(1).every(id => id === key) && sent.length > 1); await local.awake(store);
});
test('Only the Mac that took a question may answer it, and a question nobody waits for is thrown away', async () => {
  const store = createStudioStore({ db: f.db, ownerHash: f.owner }), key = local.PREFIX + randomUUID(), put = at => store.recordPut({ namespace: 'job', key, version: null, value: { kind: 'local_model', status: 'queued', messages: '[]', max_tokens: 9, asked_at: new Date(at).toISOString() } });
  await put(Date.now()); const { job } = await local.take(mac, { model: 'm' }, store); assert.equal(job.id, key); const other = { ...mac, key: '22222222-2222-4222-8222-222222222222' }; assert.deepEqual(await local.take(other, { model: 'm' }, store), { job: null });
  for (const [device, claim] of [[other, job.claim], [mac, 'wrong']]) await assert.rejects(local.bring(device, { id: key, claim, text: 'x' }, store), { code: 'DEVICE_FORBIDDEN' });
  assert.deepEqual(await local.bring(mac, { id: 'marketing-daily', claim: job.claim, text: 'x' }, store), { accepted: false });
  // Started again in between, it gets its question once more.
  const again = (await local.take(mac, { model: 'm' }, store)).job; assert.equal(again.id, key); job.claim = again.claim;
  assert.deepEqual(await local.bring(mac, { id: key, claim: job.claim, text: '{"a":' }, store), { accepted: true }); assert.equal((await store.recordGet({ namespace: 'job', key })).value.status, 'failed');
  const row = await store.recordGet({ namespace: 'job', key }); assert.equal(row.value.claim_hash, sha(job.claim)); await store.recordDelete({ namespace: 'job', key, version: row.version });
  await put(Date.now() - 40 * 60000); assert.deepEqual(await local.take(mac, { model: 'm' }, store), { job: null }); assert.equal(await store.recordGet({ namespace: 'job', key }), null);
});

test('Without credit at Venice RunPod answers first, and the Mac only when RunPod does not', async () => {
  const secret = { ...env, STUDIO_ENCRYPTION_KEY: require('node:crypto').randomBytes(32).toString('base64url') };
  const external = require('../lib/studio-external-models'), vault = require('../lib/studio-crypto'), store = createStudioStore({ db: f.db, ownerHash: f.owner }), uuid = '764a9453-d3e3-4fd1-8ca0-b98bfbb98816', id = 'external-7b7be8cf-210c-4e8f-85fa-20ed65cfef5f:chat', kimi = 'external-65b0b91b-4bb8-490b-8098-390f2dbc2b6b:chat';
  const empty = { ...provider, catalog: async () => { throw Object.assign(new Error('no credit'), { status: 403, code: 'PROVIDER_ACCESS', studioSafe: true }); } }, deps = { env: secret, actor: { owner_hash: f.owner }, store, provider: empty, localAwake: async () => {}, localModel: async () => ({ text: '{"by":"mac"}', model: 'mac' }) };
  const key = 'fixture-runpod-key', value = { kind: 'runpod', enabled: true, model_ids: [id, kimi], secret: vault.seal({ api_key: key }, f.owner + ':runpod-model-key:' + uuid, secret) }, from = async extra => (await engine.modelJSON('Write.', { a: 1 }, { ...deps, ...extra })).provider;
  // Nothing saved in Studio: the Mac is left.
  assert.equal(await engine.ready(deps), 'local'); assert.equal(await from(), 'local');
  let row = await store.recordPut({ namespace: 'job', key: 'external-model:' + uuid, version: null, value });
  const seen = [], hostedChat = answers => async (model, token) => { assert.equal(token, key); seen.push(model.model); const next = answers.shift(); if (next instanceof Error) throw next; return next; }, oops = code => Object.assign(new Error(code), { code });
  assert.equal(await engine.ready(deps), 'runpod');
  const good = await engine.modelJSON('Write.', { a: 1 }, { ...deps, hostedChat: hostedChat(['{"ok":true}']) }); assert.deepEqual([good.value, good.provider, good.model], [{ ok: true }, 'runpod', 'glm-5.3']);
  // One model fails or answers with something unusable: the other one is asked. Both fail: the Mac.
  seen.length = 0; assert.equal(await from({ hostedChat: hostedChat(['no json', '{"ok":true}']) }), 'runpod'); assert.deepEqual(seen, ['glm-5.3', 'kimi-k2.6']);
  assert.equal(await from({ hostedChat: hostedChat([oops('PROVIDER_AUTH'), oops('PROVIDER_AUTH')]) }), 'local');
  // The daily limit is a limit, not a reason to go on elsewhere.
  await assert.rejects(from({ hostedChat: hostedChat([oops('DAY_LIMIT')]) }), { code: 'DAY_LIMIT' });
  // With credit at Venice, RunPod is not asked.
  assert.equal(await from({ provider: model({ ok: 1 }).provider, hostedChat: async () => assert.fail('RunPod was asked') }), 'venice');
  // The real call: address, key and model. An account that is refused rests, so the next round knows at once.
  const { hosted, hostedChat: call } = external, all = { env: secret, store, actor: { owner_hash: f.owner }, now: () => 1000 }, { models } = await hosted(['glm-5.3', 'kimi-k2.6'], all); assert.deepEqual(models.map(row => row.model), ['glm-5.3', 'kimi-k2.6']);
  for (const row of models) await assert.rejects(call(row, key, { messages: [{ role: 'user', content: 'x' }], max_tokens: 50 }, { ...all, lookup: async () => [{ address: '93.184.216.34', family: 4 }], httpsRequest: (url, options, done) => { const { EventEmitter } = require('node:events'), req = new EventEmitter(); assert.equal(url.href, row.base_url + '/chat/completions'); assert.equal(options.headers.Authorization, 'Bearer ' + key); req.write = body => assert.equal(JSON.parse(body).model, row.model); req.destroy = () => {}; req.end = () => { const res = new EventEmitter(); Object.assign(res, { statusCode: 402, headers: {}, destroy() {} }); done(res); res.emit('data', Buffer.from('{}')); res.emit('end'); }; return req; } }), { code: 'PROVIDER_RESPONSE' });
  await assert.rejects(hosted(['glm-5.3', 'kimi-k2.6'], all), { code: 'HOSTED_UNAVAILABLE' }); assert.equal((await hosted(['glm-5.3'], { ...all, now: () => 1000 + 6 * 60000 })).models.length, 1);
  // The owner's switch in Studio holds here as well.
  await store.recordPut({ namespace: 'job', key: 'external-model:' + uuid, version: row.version, value: { ...value, enabled: false } }); assert.equal(await engine.ready(deps), 'local');
});
