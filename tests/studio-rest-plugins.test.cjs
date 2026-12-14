'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const plugins = require('../lib/studio-rest-plugins');

const access_token = 'sample-provider-key-for-test';
const groq = { endpoint: 'https://api.groq.com/openai/v1/models', access_token };
const cerebras = { endpoint: 'https://api.cerebras.ai/v1/models', access_token };
const braintrust = { endpoint: 'https://api.braintrust.dev/v1/project', access_token };
const fireworks = { endpoint: 'https://api.fireworks.ai/v1/accounts', access_token };
const openRouter = { endpoint: 'https://openrouter.ai/api/v1/key', access_token };
const babyLoveGrowth = { endpoint: 'https://api.babylovegrowth.ai/api/integrations/v1/articles', access_token };
const manyChat = { endpoint: 'https://api.manychat.com/fb/page/getInfo', access_token };
const printful = { endpoint: 'https://api.printful.com/stores', access_token };
const openHands = { endpoint: 'https://app.all-hands.dev/api/v1', access_token };
const inngest = { endpoint: 'https://api.inngest.com/v2', access_token };

function transport(data, { status = 200, text = JSON.stringify(data) } = {}) {
  const calls = [];
  const deps = { request: async (url, options) => {
    calls.push(url);
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer ' + access_token);
    assert.equal(options.body, undefined);
    return { status, text };
  } };
  return { calls, deps };
}

test('fixed API plugins expose only static read-only tools and bind bearer keys to exact endpoints', async () => {
  for (const config of [groq, cerebras, braintrust, fireworks, openRouter, babyLoveGrowth, manyChat, printful, openHands, inngest]) {
    const descriptor = plugins.byEndpoint(config.endpoint);
    assert.equal(descriptor.auth_type, 'bearer');
    assert.equal(descriptor.cost_kind, 'free');
    assert.equal(descriptor.allow_writes, false);
    for (const suffix of ['/', '?api_key=secret', '#fragment']) {
      assert.equal(plugins.byEndpoint(config.endpoint + suffix), undefined);
    }
    const listed = await plugins.listTools(config, { request: assert.fail });
    assert.ok(listed.tools.length > 0);
    assert.ok(listed.tools.every(tool => tool.read_only && !tool.destructive && tool.input_schema.additionalProperties === false));
    assert.doesNotMatch(JSON.stringify(listed), new RegExp(access_token));
    assert.throws(() => plugins.listTools({ endpoint: config.endpoint }), { code: 'CONNECTION_AUTH_REQUIRED' });
    await assert.rejects(plugins.callTool(config, 'run_inference', {}, { request: assert.fail }), { code: 'TOOL_NOT_ALLOWED' });
  }
});

test('Groq and Cerebras validate live model metadata and redact reflected key material', async () => {
  for (const config of [groq, cerebras]) {
    const { deps, calls } = transport({ data: [{ id: 'model-a', context_window: 8192, owned_by: access_token, api_key: access_token }, { id: 'model-b' }] });
    assert.ok((await plugins.test(config, deps)).tools.some(tool => tool.name === 'list_models'));
    const result = await plugins.callTool(config, 'list_models', { limit: 1 }, deps);
    assert.deepEqual(calls, [config.endpoint, config.endpoint]);
    assert.deepEqual(result.structuredContent, {
      models: [{ id: 'model-a', context_window: 8192, owned_by: '[redacted]' }], total_returned_by_provider: 2
    });
    assert.doesNotMatch(JSON.stringify(result), new RegExp(access_token));
  }
});

test('Braintrust authenticates with a single metadata record and discards settings', async () => {
  const projectId = 'e9b7ef78-fdbc-4002-b363-db957b760363';
  const { deps, calls } = transport({ objects: [{ id: projectId, name: 'Eval project', settings: { secret: access_token } }] });
  await plugins.test(braintrust, deps);
  const result = await plugins.callTool(braintrust, 'list_projects', { limit: 1, starting_after: projectId }, deps);
  assert.deepEqual(calls, [braintrust.endpoint + '?limit=1', braintrust.endpoint + '?limit=1&starting_after=' + projectId]);
  assert.deepEqual(result.structuredContent, { projects: [{ id: projectId, name: 'Eval project' }], next_starting_after: projectId });
});

test('Fireworks reports account and model metadata through distinct, fixed-origin operations', async () => {
  const accounts = transport({ accounts: [{ name: 'accounts/example', displayName: 'Example', email: 'personal@provider.example' }] });
  await plugins.test(fireworks, accounts.deps);
  assert.deepEqual((await plugins.callTool(fireworks, 'list_accounts', {}, accounts.deps)).structuredContent.accounts,
    [{ name: 'accounts/example', displayName: 'Example' }]);
  assert.deepEqual(accounts.calls, [fireworks.endpoint + '?pageSize=1', fireworks.endpoint + '?pageSize=25']);
  const models = transport({ models: [{ name: 'accounts/example/models/test', supportsTools: true, conversationConfig: { system: 'private prompt' } }] });
  const result = await plugins.callTool(fireworks, 'list_models', { account_id: 'example', limit: 5 }, models.deps);
  assert.deepEqual(models.calls, [fireworks.endpoint + '/example/models?pageSize=5']);
  assert.deepEqual(result.structuredContent.models, [{ name: 'accounts/example/models/test', supportsTools: true }]);
  for (const account_id of ['../secret', 'sample?token=secret', 'accounts/sample', 'test\n']) {
    await assert.rejects(plugins.callTool(fireworks, 'list_models', { account_id }, { request: assert.fail }), { code: 'INVALID_TOOL_ARGUMENTS' });
  }
});

test('OpenRouter returns usage and limits without exposing key identity or provider diagnostics', async () => {
  const { deps, calls } = transport({ data: { usage: 1.75, is_free_tier: true, limit: null, label: access_token, creator_user_id: 'private-user-id' } });
  await plugins.test(openRouter, deps);
  const result = await plugins.callTool(openRouter, 'read_key_usage', {}, deps);
  assert.deepEqual(calls, [openRouter.endpoint, openRouter.endpoint]);
  assert.deepEqual(result.structuredContent, { usage: 1.75, is_free_tier: true, limit: null });
  await assert.rejects(plugins.callTool(openRouter, 'read_key_usage', { api_key: 'another-key' }, { request: assert.fail }), { code: 'INVALID_TOOL_ARGUMENTS' });
  for (const [status, code] of [[301, 'PLUGIN_UNAVAILABLE'], [401, 'CONNECTION_AUTH_REQUIRED'], [403, 'CONNECTION_AUTH_REQUIRED'], [429, 'PLUGIN_RATE_LIMITED']]) {
    const blocked = transport(null, { status, text: access_token });
    await assert.rejects(plugins.test(openRouter, blocked.deps), error => error.code === code && !error.message.includes(access_token));
    assert.equal(blocked.calls.length, 1);
  }
  await assert.rejects(plugins.test(openRouter, transport({ data: { usage: 'invalid' } }).deps), { code: 'PLUGIN_INVALID_RESPONSE' });
});

test('BabyLoveGrowth uses the documented key header and reads sanitized article summaries and Markdown', async () => {
  const requests = [];
  const deps = { request: async (url, options) => {
    requests.push(url);
    assert.equal(options.headers['X-API-Key'], access_token);
    assert.equal(options.headers['User-Agent'], 'PURE-Studio/1.0');
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.method, 'GET');
    const article = { id: 123, title: 'Site update', published: false };
    const data = url.endsWith('/123')
      ? { ...article, content_markdown: 'Private token ' + access_token, content_html: '<script>ignored</script>' }
      : [article];
    return { status: 200, text: JSON.stringify(data) };
  } };
  assert.ok((await plugins.test(babyLoveGrowth, deps)).tools.some(tool => tool.name === 'read_article'));
  const listed = await plugins.callTool(babyLoveGrowth, 'list_articles', { offset: 20, limit: 1 }, deps);
  assert.deepEqual(listed.structuredContent, { articles: [{ id: 123, title: 'Site update', published: false }], next_offset: 21 });
  const article = await plugins.callTool(babyLoveGrowth, 'read_article', { id: 123 }, deps);
  assert.equal(article.structuredContent.content_markdown, 'Private token [redacted]');
  assert.doesNotMatch(JSON.stringify(article), /content_html|sample-provider-key/);
  assert.deepEqual(requests, [babyLoveGrowth.endpoint + '?limit=1&offset=0', babyLoveGrowth.endpoint + '?limit=1&offset=20', babyLoveGrowth.endpoint + '/123']);
});

test('ManyChat reads page metadata and lists automations through documented GET operations', async () => {
  const page = transport({ status: 'success', data: { id: 123, name: 'Test workspace', is_pro: true } });
  await plugins.test(manyChat, page.deps);
  const listed = await plugins.callTool(manyChat, 'read_page', {}, page.deps);
  assert.deepEqual(page.calls, [manyChat.endpoint, manyChat.endpoint]);
  assert.deepEqual(listed.structuredContent, { id: 123, name: 'Test workspace', is_pro: true });
  const flows = transport({
    status: 'success',
    data: { flows: [{ ns: 'a', name: 'Sample flow', folder_id: 42 }], folders: [{ id: 42, name: 'Test' }] }
  });
  const result = await plugins.callTool(manyChat, 'list_automations', {}, flows.deps);
  assert.deepEqual(flows.calls, ['https://api.manychat.com/fb/page/getFlows']);
  assert.equal(result.structuredContent.total_automations_returned_by_provider, 1);
  await assert.rejects(plugins.callTool(manyChat, 'send_flow', {}, { request: assert.fail }), { code: 'TOOL_NOT_ALLOWED' });
});

test('Inngest lists recent function runs without invoking, cancelling or replaying workflows', async () => {
  const runs = transport({ data: [{ id: '01KTCTWT8XDEGWDMVX3Q9M69ND', status: 'COMPLETED', queuedAt: '2026-12-14T00:00:00Z',
    durationMs: '124', isDeferred: false, app: { id: 'pure-app', name: 'PURE' },
    function: { id: 'send-email', name: 'Send email', slug: 'send-email' }, output: { secret: access_token } }],
    page: { cursor: 'next-run', hasMore: true, limit: 1 } });
  const discovered = await plugins.test(inngest, transport({ data: { id: 'acct-1', name: 'PURE' } }).deps);
  assert.ok(discovered.tools.some(tool => tool.name === 'list_runs' && tool.read_only && !tool.destructive));
  const result = await plugins.callTool(inngest, 'list_runs', { limit: 1, order: 'DESC', time_field: 'queuedAt' }, runs.deps);
  assert.deepEqual(runs.calls, [inngest.endpoint + '/runs?limit=1&timeField=queuedAt&order=DESC']);
  assert.deepEqual(result.structuredContent.runs, [{ id: '01KTCTWT8XDEGWDMVX3Q9M69ND', status: 'COMPLETED',
    queuedAt: '2026-12-14T00:00:00Z', durationMs: '124', isDeferred: false,
    app: { id: 'pure-app', name: 'PURE' }, function: { id: 'send-email', name: 'Send email', slug: 'send-email' } }]);
  assert.deepEqual(result.structuredContent.page, { cursor: 'next-run', hasMore: true, limit: 1 });
  await assert.rejects(plugins.callTool(inngest, 'cancel_run', {}, { request: assert.fail }), { code: 'TOOL_NOT_ALLOWED' });
  assert.doesNotMatch(JSON.stringify(result), /secret|sample-provider-key/);
});

test('Inngest exposes documented read-only v2 account, app and function metadata', async () => {
  const listed = transport({ data: { id: 'acct-1', name: 'PURE', email: 'owner@example.test' } });
  const descriptor = plugins.byEndpoint(inngest.endpoint);
  assert.equal(descriptor.id, 'inngest');
  assert.equal(descriptor.cost_kind, 'free');
  assert.equal(descriptor.allow_writes, false);
  const discovered = await plugins.test(inngest, listed.deps);
  assert.deepEqual(discovered.tools.map(tool => tool.name), ['get_account', 'list_apps', 'list_runs', 'list_functions']);
  assert.ok(discovered.tools.every(tool => tool.read_only && !tool.destructive && tool.idempotent));
  const appList = transport({ data: [{ id: 'app-1', name: 'PURE production', isArchived: false, method: 'SERVE', functionCount: 2 }],
    page: { cursor: null, hasMore: false, limit: 20 } });
  const apps = await plugins.callTool(inngest, 'list_apps', { limit: 20 }, appList.deps);
  assert.deepEqual(appList.calls, [inngest.endpoint + '/apps?limit=20']);
  assert.deepEqual(apps.structuredContent.apps, [{ id: 'app-1', name: 'PURE production', isArchived: false, method: 'SERVE', functionCount: 2 }]);
  const functions = transport({ data: [{ id: 'send-email', name: 'Send email', slug: 'send-email', isArchived: false, isPaused: false,
    triggers: [{ type: 'EVENT', value: 'user.created' }] }], page: { cursor: null, hasMore: false, limit: 20 } });
  const result = await plugins.callTool(inngest, 'list_functions', { app_id: 'app-1' }, functions.deps);
  assert.deepEqual(functions.calls, [inngest.endpoint + '/apps/app-1/functions?limit=20']);
  assert.deepEqual(result.structuredContent.functions, [{ id: 'send-email', name: 'Send email', slug: 'send-email', isArchived: false,
    isPaused: false, triggers: [{ type: 'EVENT', value: 'user.created' }] }]);
  const account = transport({ data: { id: 'acct-1', name: 'PURE', email: 'owner@example.test' } });
  const identity = await plugins.callTool(inngest, 'get_account', {}, account.deps);
  assert.deepEqual(account.calls, [inngest.endpoint + '/account']);
  assert.deepEqual(identity.structuredContent.account, { id: 'acct-1', name: 'PURE', email: 'owner@example.test' });
  await assert.rejects(plugins.callTool(inngest, 'send_event', {}, { request: assert.fail }), { code: 'TOOL_NOT_ALLOWED' });
  await assert.rejects(plugins.callTool(inngest, 'list_functions', { app_id: '../bad' }, { request: assert.fail }), { code: 'INVALID_TOOL_ARGUMENTS' });
});

test('OpenHands exposes documented read-only Cloud conversation and startup-status operations', async () => {
  const conversationId = '660e8400-e29b-41d4-a716-446655440001';
  const taskId = '550e8400-e29b-41d4-a716-446655440000';
  const listed = transport({
    items: [{ id: conversationId, title: 'Review repository', sandbox_status: 'RUNNING', execution_status: 'running',
      selected_repository: 'owner/repo', session_api_key: access_token, private_notes: 'do not expose' }],
    next_page_id: 'page-2'
  });
  const descriptor = plugins.byEndpoint(openHands.endpoint);
  assert.equal(descriptor.id, 'openhands');
  assert.equal(descriptor.cost_kind, 'free');
  assert.equal(descriptor.allow_writes, false);
  const discovered = await plugins.test(openHands, listed.deps);
  assert.deepEqual(discovered.tools.map(tool => tool.name), ['list_conversations', 'get_conversation', 'get_start_task_status']);
  assert.ok(discovered.tools.every(tool => tool.read_only && !tool.destructive && tool.idempotent));
  const result = await plugins.callTool(openHands, 'list_conversations', { limit: 1, page_id: 'page-2' }, listed.deps);
  assert.deepEqual(listed.calls, [
    openHands.endpoint + '/app-conversations/search?limit=1',
    openHands.endpoint + '/app-conversations/search?limit=1&page_id=page-2'
  ]);
  assert.deepEqual(result.structuredContent, {
    conversations: [{ id: conversationId, title: 'Review repository', sandbox_status: 'RUNNING',
      execution_status: 'running', selected_repository: 'owner/repo' }],
    next_page_id: 'page-2'
  });
  assert.doesNotMatch(JSON.stringify(result), /session_api_key|private_notes|sample-provider-key/);

  const conversation = transport([{ id: conversationId, title: 'Review repository', sandbox_status: 'RUNNING',
    execution_status: 'finished', selected_repository: 'owner/repo', session_api_key: access_token }]);
  const detail = await plugins.callTool(openHands, 'get_conversation', { conversation_id: conversationId }, conversation.deps);
  assert.deepEqual(conversation.calls, [openHands.endpoint + '/app-conversations?ids=' + conversationId]);
  assert.deepEqual(detail.structuredContent.conversation, { id: conversationId, title: 'Review repository',
    sandbox_status: 'RUNNING', execution_status: 'finished', selected_repository: 'owner/repo' });

  const startup = transport([{ id: taskId, status: 'READY', app_conversation_id: conversationId, created_at: '2026-12-14T00:00:00Z',
    session_api_key: access_token }]);
  const status = await plugins.callTool(openHands, 'get_start_task_status', { task_id: taskId }, startup.deps);
  assert.deepEqual(startup.calls, [openHands.endpoint + '/app-conversations/start-tasks?ids=' + taskId]);
  assert.deepEqual(status.structuredContent.task, { id: taskId, status: 'READY',
    app_conversation_id: conversationId, created_at: '2026-12-14T00:00:00Z' });

  await assert.rejects(plugins.callTool(openHands, 'start_conversation', {}, { request: assert.fail }), { code: 'TOOL_NOT_ALLOWED' });
  await assert.rejects(plugins.callTool(openHands, 'get_conversation', { conversation_id: '../private' }, { request: assert.fail }),
    { code: 'INVALID_TOOL_ARGUMENTS' });
  await assert.rejects(plugins.callTool(openHands, 'get_start_task_status', { task_id: 'not-a-uuid' }, { request: assert.fail }),
    { code: 'INVALID_TOOL_ARGUMENTS' });
});

test('OpenHands sanitizes missing records and provider authorization failures', async () => {
  const conversationId = '660e8400-e29b-41d4-a716-446655440001';
  await assert.rejects(plugins.callTool(openHands, 'get_conversation', { conversation_id: conversationId },
    transport([]).deps), { code: 'PLUGIN_RECORD_NOT_FOUND' });
  for (const [status, code] of [[401, 'CONNECTION_AUTH_REQUIRED'], [403, 'CONNECTION_AUTH_REQUIRED'], [429, 'PLUGIN_RATE_LIMITED']]) {
    const blocked = transport(null, { status, text: access_token });
    await assert.rejects(plugins.test(openHands, blocked.deps), error => error.code === code && !error.message.includes(access_token));
    assert.equal(blocked.calls.length, 1);
  }
  await assert.rejects(plugins.test(openHands, transport({ items: 'invalid' }).deps), { code: 'PLUGIN_INVALID_RESPONSE' });
});

test('Printful tests the token with store metadata and uses the validated store ID request header', async () => {
  const stores = transport({ code: 200, result: [{ id: 123, name: 'Test workspace' }] });
  assert.ok((await plugins.test(printful, stores.deps)).tools.some(tool => tool.name === 'list_products'));
  assert.deepEqual(stores.calls, [printful.endpoint]);
  const deps = { request: async (url, options) => {
    assert.equal(url, 'https://api.printful.com/store/products?limit=1&offset=3');
    assert.deepEqual(options.headers, { Authorization: 'Bearer ' + access_token, 'X-PF-Store-Id': '123' });
    return { status: 200, text: JSON.stringify({ result: [{ id: 456, name: 'Sample product', variants: 3 }] }) };
  } };
  const result = await plugins.callTool(printful, 'list_products', { store_id: 123, limit: 1, offset: 3 }, deps);
  assert.deepEqual(result.structuredContent, { products: [{ id: 456, name: 'Sample product', variants: 3 }], next_offset: 4 });
  await assert.rejects(plugins.callTool(printful, 'list_products', { store_id: '123\r\nX-Other: 1' }, { request: assert.fail }), { code: 'INVALID_TOOL_ARGUMENTS' });
});
