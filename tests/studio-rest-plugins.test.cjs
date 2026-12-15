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
const dockerHub = { endpoint: 'https://hub.docker.com/v2/namespaces/' };
const packages = { endpoint: 'https://registry.npmjs.org/-/v1/search' };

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

test('public Docker Hub uses fixed anonymous reads and ignores provider pagination URLs', async () => {
  const calls = [];
  const deps = { request: async (url, options) => {
    calls.push(url);
    assert.equal(options.method, 'GET');
    assert.deepEqual(options.headers, {});
    const data = url.includes('/tags?') ? {
      results: [{ name: 'latest', digest: 'sha256:fixture', id: 10, images: [{ architecture: 'amd64' }] }],
      next: 'https://other.example/ignored'
    } : { name: 'alpine', namespace: 'library', description: 'Alpine Linux', affiliation: 'discarded' };
    return { status: 200, text: JSON.stringify(data) };
  } };
  const descriptor = plugins.byEndpoint(dockerHub.endpoint);
  assert.deepEqual([descriptor.auth_type, descriptor.cost_kind, descriptor.allow_writes], ['none', 'free', false]);
  assert.ok((await plugins.test(dockerHub, deps)).tools.every(tool => tool.read_only));
  const result = await plugins.callTool(dockerHub, 'list_tags', { namespace: 'library', repository: 'alpine', limit: 1, page: 2 }, deps);
  assert.deepEqual(result.structuredContent, { tags: [{ name: 'latest', digest: 'sha256:fixture' }], has_next_page: true });
  assert.deepEqual(calls, [dockerHub.endpoint + 'library/repositories/alpine', dockerHub.endpoint + 'library/repositories/alpine/tags?page_size=1&page=2']);
  await assert.rejects(plugins.callTool(dockerHub, 'get_repository', { repository: '../../bad' }, { request: assert.fail }), { code: 'INVALID_TOOL_ARGUMENTS' });
  await assert.rejects(plugins.callTool(dockerHub, 'list_tags', { repository: 'alpine', next: 'https://other.example' }, { request: assert.fail }), { code: 'INVALID_TOOL_ARGUMENTS' });
});

test('public npm and PyPI both pass setup checks and provide sanitized release metadata', async () => {
  const calls = [];
  const deps = { request: async (url, options) => {
    calls.push(url);
    assert.equal(options.method, 'GET');
    assert.deepEqual(options.headers, {});
    const data = url.startsWith(packages.endpoint) ? { objects: [{ package: { name: 'react', version: '19.0.0' } }] }
      : url.startsWith('https://pypi.org/') ? { info: { name: 'packaging', version: '25.0', author_email: 'ignored' } }
      : { name: '@types/node', version: '24.0.0', scripts: { postinstall: 'ignored' } };
    return { status: 200, text: JSON.stringify(data) };
  } };
  assert.deepEqual((await plugins.test(packages, deps)).tools.map(tool => tool.name), ['search_npm', 'get_npm_package', 'get_pypi_project']);
  const npm = await plugins.callTool(packages, 'get_npm_package', { package: '@types/node', version: '24.0.0' }, deps);
  const pypi = await plugins.callTool(packages, 'get_pypi_project', { project: 'Some_Package', version: '1.0+cpu' }, deps);
  assert.deepEqual(npm.structuredContent, { name: '@types/node', version: '24.0.0' });
  assert.deepEqual(pypi.structuredContent, { name: 'packaging', version: '25.0' });
  assert.deepEqual(calls, [packages.endpoint + '?text=react&size=1', 'https://pypi.org/pypi/packaging/json',
    'https://registry.npmjs.org/%40types%2Fnode/24.0.0', 'https://pypi.org/pypi/some-package/1.0%2Bcpu/json']);
  for (const name of ['..', 'other/path', '@scope/../another', 'https://example.com']) {
    await assert.rejects(plugins.callTool(packages, 'get_npm_package', { package: name }, { request: assert.fail }), { code: 'INVALID_TOOL_ARGUMENTS' });
  }
  await assert.rejects(plugins.test(packages, { request: async (...args) => args[0].startsWith('https://pypi.org/')
    ? { status: 503, text: 'down' } : deps.request(...args) }), { code: 'PLUGIN_UNAVAILABLE' });
});

test('fixed API plugins expose only static read-only tools and bind bearer keys to exact endpoints', async () => {
  for (const config of [groq, cerebras, braintrust, fireworks, openRouter, babyLoveGrowth, manyChat, printful]) {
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
