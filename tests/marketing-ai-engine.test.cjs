'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const engine = require('../lib/marketing-ai-engine');
const provider = require('../lib/studio-provider');
const elicitation = require('../lib/studio-elicitation');
const { createStudioStore } = require('../lib/studio-store');
const { fixture } = require('./helpers/studio-storage-fixture.cjs');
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
  await f.store.recordPut({ namespace: 'connection', key, value: { name: 'PURE mailbox', endpoint: 'https://gmailmcp.googleapis.com/mcp/v1', state: 'connected', cost_kind: 'free', allow_writes: true, ...options } });
  const deps = { env, actor: f.actor, db: f.db, store: f.store, connections: {
    async toolList(id) { catalogCalls.push(id); return { tools: [sendTool, threadTool, searchTool] }; },
    async invoke(id, name, args, context) { calls.push({ id, name, args, context }); return sent(); }
  } };
  return { key, calls, catalogCalls, deps };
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

test('Research and drafting use the shared automatic model router, with no email or CRM side effect', async () => {
  const contact = { url: 'https://studio.example.org/contact', title: 'Waterloo Studio', content: 'Waterloo Studio — team@studio.example.org' };
  const research = model({ leads: [{ name: 'Waterloo Studio', source_url: contact.url, email: 'team@studio.example.org' }] });
  let mailCalls = 0;
  const base = { env, actor: f.actor, store: f.store, connections: { invoke: async () => { mailCalls++; throw Error('Unexpected email side effect'); } },
    fetchImpl: async (url, options) => { assert.equal(url, 'https://api.tavily.com/search'); assert.equal(JSON.parse(options.body).include_answer, false); return { ok: true, json: async () => ({ results: [contact] }) }; },
    webFetch: async url => ({ url, title: contact.title, text: contact.content }) };
  const found = await engine.discover({ location: 'Waterloo', business_type: 'skincare studio', query: 'partnerships', limit: 3 }, { ...base, provider: research.provider });
  assert.equal(found.leads.length, 1);
  assert.equal(research.calls[0].route.model_id, 'fixture-research');
  assert.equal(research.calls[0].route.provider, 'venice');
  assert.equal(research.calls[0].route.policy.mode, 'auto_paid');
  assert.equal(research.calls[0].route.policy.provider_scope, 'venice');
  assert.equal(research.calls[0].route.max_tokens, 6000);
  assert.match(research.calls[0].messages[0].content, /untrusted evidence/);
  const drafting = model({ subject: 'A local introduction', draft: 'Hello Waterloo Studio,\n\nWe would like to discuss a partnership.\n\nPURE' });
  const drafted = await engine.draft({ name: 'Waterloo Studio', source_url: contact.url, source_excerpt: contact.content }, { ...base, provider: drafting.provider });
  assert.equal(drafting.calls[0].route.model_id, 'fixture-research');
  assert.equal(drafted.sent, false); assert.equal(drafted.review_required, true);
  assert.equal(mailCalls, 0);
  assert.deepEqual(await f.store.recordList({ namespace: 'job' }), []);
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
