'use strict';

const network = require('./studio-network');
const TOKEN = /^[\x21-\x7e]{1,16000}$/;
const UUID = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
const ACCOUNT = '^[a-zA-Z0-9_-]{1,120}$';
const LIMIT = { type: 'integer', minimum: 1, maximum: 50 };
const OFFSET = { type: 'integer', minimum: 0, maximum: 1000000 };
const POSITIVE_ID = { type: 'integer', minimum: 1 };

function invalidResponse() {
  return network.problem('PLUGIN_INVALID_RESPONSE', 'The provider returned an unexpected read response.', 502);
}
function pick(row, fields, token) {
  const result = {};
  for (const field of fields) {
    const value = row?.[field];
    if (typeof value === 'string') result[field] = value.replaceAll(token, '[redacted]').slice(0, 240);
    else if (value === null || typeof value === 'boolean' || Number.isFinite(value)) result[field] = value;
  }
  return result;
}
function hasId(value) {
  return typeof value === 'string' ? value.length > 0 : Number.isSafeInteger(value) && value > 0;
}
function rows(data, idKey, fields, limit, token) {
  if (!Array.isArray(data)) throw invalidResponse();
  const values = data.slice(0, limit);
  if (values.some(row => !hasId(row?.[idKey]))) throw invalidResponse();
  return values.map(row => pick(row, [idKey, ...fields], token));
}
function byQuery(endpoint, parameters) {
  const url = new URL(endpoint);
  for (const [key, value] of Object.entries(parameters)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  return url.href;
}
function read(name, title, description, properties, required, url, select, headers) {
  return { name, title, description, input_schema: { type: 'object', properties, required, additionalProperties: false },
    read_only: true, destructive: false, idempotent: true, url, select, headers };
}
function modelProvider(id, name, endpoint) {
  return { id, name, endpoint, testArgs: { limit: 1 }, tools: [
    read('list_models', 'List ' + name + ' models', 'Read model IDs and context metadata available to this account.', { limit: LIMIT }, [],
      () => endpoint, (data, args, token) => {
        const models = rows(data?.data, 'id', ['owned_by', 'context_window', 'max_completion_tokens', 'active'], args.limit ?? 25, token);
        return { models, total_returned_by_provider: data.data.length };
      })
  ] };
}

const braintrustEndpoint = 'https://api.braintrust.dev/v1/project';
const fireworksEndpoint = 'https://api.fireworks.ai/v1/accounts';
const openRouterEndpoint = 'https://openrouter.ai/api/v1/key';
const articlesEndpoint = 'https://api.babylovegrowth.ai/api/integrations/v1/articles';
const manyChatEndpoint = 'https://api.manychat.com/fb/page/getInfo';
const printfulEndpoint = 'https://api.printful.com/stores';
const openHandsEndpoint = 'https://app.all-hands.dev/api/v1';
const inngestEndpoint = 'https://api.inngest.com/v2';
const articleFields = ['title', 'slug', 'meta_description', 'languageCode', 'published_at', 'published', 'published_url'];
// Fixed, documented metadata operations. Neither setup nor tool calls can
// choose an origin, purchase usage, start inference, or specify a credential.
const providers = [
  modelProvider('groq', 'Groq', 'https://api.groq.com/openai/v1/models'),
  modelProvider('cerebras', 'Cerebras', 'https://api.cerebras.ai/v1/models'),
  { id: 'braintrust', name: 'Braintrust', endpoint: braintrustEndpoint, testArgs: { limit: 1 }, tools: [
    read('list_projects', 'List Braintrust projects', 'Read project IDs and names available to the connected account.',
      { limit: LIMIT, starting_after: { type: 'string', pattern: UUID } }, [],
      args => byQuery(braintrustEndpoint, { limit: args.limit ?? 25, starting_after: args.starting_after }),
      (data, args, token) => {
        const limit = args.limit ?? 25;
        const projects = rows(data?.objects, 'id', ['name', 'created'], limit, token);
        const last = projects.at(-1)?.id;
        return { projects, next_starting_after: projects.length === limit && new RegExp(UUID).test(last) ? last : null };
      })
  ] },
  { id: 'fireworks-ai', name: 'Fireworks AI', endpoint: fireworksEndpoint, testArgs: { limit: 1 }, tools: [
    read('list_accounts', 'List Fireworks accounts', 'Read account IDs and names for the connected API key.',
      { limit: LIMIT }, [], args => byQuery(fireworksEndpoint, { pageSize: args.limit ?? 25 }),
      (data, args, token) => ({
        accounts: rows(data?.accounts, 'name', ['displayName', 'state'], args.limit ?? 25, token),
        more_available: Boolean(data.nextPageToken)
      })),
    read('list_models', 'List Fireworks account models', 'Read model metadata for an account returned by List Fireworks accounts. Supply its ID without the accounts/ prefix.',
      { account_id: { type: 'string', pattern: ACCOUNT }, limit: LIMIT }, ['account_id'],
      args => byQuery(fireworksEndpoint + '/' + args.account_id + '/models', { pageSize: args.limit ?? 25 }),
      (data, args, token) => ({
        models: rows(data?.models, 'name', ['displayName', 'contextLength', 'supportsTools', 'supportsImageInput', 'state'], args.limit ?? 25, token),
        more_available: Boolean(data.nextPageToken)
      }))
  ] },
  { id: 'openrouter-usage', name: 'OpenRouter API Key Usage', endpoint: openRouterEndpoint, testArgs: {}, tools: [
    read('read_key_usage', 'Read OpenRouter usage and limits', 'Read usage and spending limits for the connected OpenRouter key, without retrieving the key or running a model.',
      {}, [], () => openRouterEndpoint, (data, _args, token) => {
        if (typeof data?.data?.is_free_tier !== 'boolean' || !Number.isFinite(data.data.usage)) throw invalidResponse();
        return pick(data.data, ['is_free_tier', 'usage', 'usage_daily', 'usage_weekly', 'usage_monthly', 'limit', 'limit_remaining', 'limit_reset', 'expires_at'], token);
      })
  ] },
  { id: 'babylovegrowth', name: 'BabyLoveGrowth', endpoint: articlesEndpoint, testArgs: { limit: 1 },
    authorize: token => ({ 'X-API-Key': token, 'User-Agent': 'PURE-Studio/1.0' }), tools: [
      read('list_articles', 'List BabyLoveGrowth articles', 'Read released article summaries from the connected website.',
        { limit: LIMIT, offset: OFFSET }, [],
        args => byQuery(articlesEndpoint, { limit: args.limit ?? 25, offset: args.offset ?? 0 }),
        (data, args, token) => {
          const limit = args.limit ?? 25;
          const articles = rows(data, 'id', articleFields, limit, token);
          return { articles, next_offset: articles.length === limit ? (args.offset ?? 0) + limit : null };
        }),
      read('read_article', 'Read a BabyLoveGrowth article', 'Read released article Markdown using the ID from List BabyLoveGrowth articles.',
        { id: POSITIVE_ID }, ['id'], args => articlesEndpoint + '/' + args.id, (data, args, token) => {
          if (data?.id !== args.id || typeof data.content_markdown !== 'string') throw invalidResponse();
          const markdown = data.content_markdown.replaceAll(token, '[redacted]');
          return {
            ...pick(data, ['id', ...articleFields], token),
            content_markdown: markdown.slice(0, 12000),
            content_truncated: markdown.length > 12000
          };
        })
    ] },
  { id: 'manychat', name: 'ManyChat', endpoint: manyChatEndpoint, testArgs: {}, tools: [
    read('read_page', 'Read the connected ManyChat page', 'Read page identity, timezone and plan metadata for this ManyChat account.',
      {}, [], () => manyChatEndpoint, (data, _args, token) => {
        if (data?.status !== 'success' || !hasId(data.data?.id)) throw invalidResponse();
        return pick(data.data, ['id', 'name', 'category', 'username', 'is_pro', 'timezone'], token);
      }),
    read('list_automations', 'List ManyChat automations', 'Read automation names and IDs from the connected page.',
      { limit: LIMIT }, [], () => 'https://api.manychat.com/fb/page/getFlows', (data, args, token) => {
        if (data?.status !== 'success') throw invalidResponse();
        return {
          automations: rows(data.data?.flows, 'ns', ['name', 'folder_id'], args.limit ?? 25, token),
          folders: rows(data.data?.folders, 'id', ['name', 'parent_id'], args.limit ?? 25, token),
          total_automations_returned_by_provider: data.data.flows.length
        };
      })
  ] },
  { id: 'inngest', name: 'Inngest', endpoint: inngestEndpoint, testArgs: {}, tools: [
    read('get_account', 'Get Inngest account', 'Read the authenticated Inngest account identity.', {}, [], () => inngestEndpoint + '/account',
      (data, args, token) => {
        if (!data?.data || typeof data.data.id !== 'string') throw invalidResponse();
        return { account: pick(data.data, ['id', 'name', 'email', 'createdAt', 'updatedAt'], token) };
      }),
    read('list_apps', 'List Inngest apps', 'List active Inngest apps in the authenticated environment.', {
      limit: LIMIT, cursor: { type: 'string', minLength: 1, maxLength: 500 }
    }, [], args => byQuery(inngestEndpoint + '/apps', { limit: args.limit ?? 20, cursor: args.cursor }),
      (data, args, token) => {
        if (!Array.isArray(data?.data) || !data?.page || typeof data.page.hasMore !== 'boolean') throw invalidResponse();
        return { apps: data.data.slice(0, args.limit ?? 20).map(row => {
          if (typeof row?.id !== 'string') throw invalidResponse();
          return pick(row, ['id', 'name', 'isArchived', 'method', 'functionCount', 'createdAt'], token);
        }), page: pick(data.page, ['cursor', 'hasMore', 'limit'], token) };
      }),
    read('list_runs', 'List Inngest function runs', 'Read recent function-run status in the authenticated environment. This does not invoke, cancel, replay, or modify a run.', {
      limit: LIMIT, cursor: { type: 'string', minLength: 1, maxLength: 500 },
      from: { type: 'string', format: 'date-time', maxLength: 64 },
      until: { type: 'string', format: 'date-time', maxLength: 64 },
      time_field: { type: 'string', enum: ['queuedAt', 'startedAt', 'endedAt'] },
      order: { type: 'string', enum: ['ASC', 'DESC'] }
    }, [], args => byQuery(inngestEndpoint + '/runs', {
      limit: args.limit ?? 20, cursor: args.cursor, from: args.from, until: args.until,
      timeField: args.time_field, order: args.order
    }), (data, args, token) => {
      if (!Array.isArray(data?.data) || !data?.page || typeof data.page.hasMore !== 'boolean') throw invalidResponse();
      const runs = data.data.slice(0, args.limit ?? 20).map(row => {
        if (typeof row?.id !== 'string' || typeof row?.status !== 'string') throw invalidResponse();
        const app = row.app && typeof row.app === 'object' ? pick(row.app, ['id', 'name'], token) : undefined;
        const fn = row.function && typeof row.function === 'object' ? pick(row.function, ['id', 'name', 'slug'], token) : undefined;
        return {
          ...pick(row, ['id', 'status', 'queuedAt', 'startedAt', 'endedAt', 'durationMs', 'isDeferred'], token),
          ...(app ? { app } : {}), ...(fn ? { function: fn } : {})
        };
      });
      return { runs, page: pick(data.page, ['cursor', 'hasMore', 'limit'], token) };
    }),
    read('list_functions', 'List Inngest functions', 'List function configuration and status for one Inngest app.', {
      app_id: { type: 'string', minLength: 1, maxLength: 200, pattern: '^[A-Za-z0-9_.-]{1,200}
      limit: LIMIT, cursor: { type: 'string', minLength: 1, maxLength: 500 }
    }, ['app_id'], args => byQuery(inngestEndpoint + '/apps/' + encodeURIComponent(args.app_id) + '/functions', { limit: args.limit ?? 20, cursor: args.cursor }),
      (data, args, token) => {
        if (!Array.isArray(data?.data) || !data?.page || typeof data.page.hasMore !== 'boolean') throw invalidResponse();
        return { functions: data.data.slice(0, args.limit ?? 20).map(row => {
          if (typeof row?.id !== 'string') throw invalidResponse();
          return pick(row, ['id', 'name', 'slug', 'isArchived', 'isPaused', 'triggers', 'configuration'], token);
        }), page: pick(data.page, ['cursor', 'hasMore', 'limit'], token) };
      })
  ] },
  { id: 'openhands', name: 'OpenHands', endpoint: openHandsEndpoint, cost_kind: 'free', testArgs: { limit: 1 }, tools: [
    read('list_conversations', 'List OpenHands conversations', 'Read recent OpenHands Cloud conversations and their execution states. This does not start or modify an agent run.', {
      limit: LIMIT, page_id: { type: 'string', minLength: 1, maxLength: 200 }
    }, [], args => byQuery(openHandsEndpoint + '/app-conversations/search', { limit: args.limit ?? 20, page_id: args.page_id }),
    (data, args, token) => {
      if (!Array.isArray(data?.items) || (data.next_page_id != null && typeof data.next_page_id !== 'string')) throw invalidResponse();
      const conversations = data.items.slice(0, args.limit ?? 20).map(row => {
        if (typeof row?.id !== 'string' || !new RegExp(UUID).test(row.id)) throw invalidResponse();
        return pick(row, ['id', 'title', 'sandbox_status', 'execution_status', 'selected_repository', 'created_at', 'updated_at'], token);
      });
      const next = typeof data.next_page_id === 'string' ? data.next_page_id.replaceAll(token, '[redacted]').slice(0, 200) : null;
      return { conversations, next_page_id: next };
    }),
    read('get_conversation', 'Get OpenHands conversation status', 'Read the sandbox and execution status for an existing OpenHands Cloud conversation.', {
      conversation_id: { type: 'string', pattern: UUID }
    }, ['conversation_id'], args => byQuery(openHandsEndpoint + '/app-conversations', { ids: args.conversation_id }),
    (data, args, token) => {
      if (!Array.isArray(data)) throw invalidResponse();
      const row = data.find(item => item?.id === args.conversation_id);
      if (!row) throw network.problem('PLUGIN_RECORD_NOT_FOUND', 'The OpenHands conversation was not found.', 404);
      return { conversation: pick(row, ['id', 'title', 'sandbox_status', 'execution_status', 'selected_repository', 'created_at', 'updated_at'], token) };
    }),
    read('get_start_task_status', 'Get OpenHands startup status', 'Read the status of an OpenHands Cloud conversation startup task.', {
      task_id: { type: 'string', pattern: UUID }
    }, ['task_id'], args => byQuery(openHandsEndpoint + '/app-conversations/start-tasks', { ids: args.task_id }),
    (data, args, token) => {
      const row = Array.isArray(data) ? data.find(item => item?.id === args.task_id) : data;
      if (!row) throw network.problem('PLUGIN_RECORD_NOT_FOUND', 'The OpenHands startup task was not found.', 404);
      if (row.id !== args.task_id || typeof row.status !== 'string') throw invalidResponse();
      return { task: pick(row, ['id', 'status', 'app_conversation_id', 'created_at'], token) };
    })
  ] },
  { id: 'printful', name: 'Printful', endpoint: printfulEndpoint, testArgs: { limit: 1 }, tools: [
    read('list_stores', 'List Printful stores', 'Read store IDs and names available to the connected access token.',
      { limit: LIMIT }, [], () => printfulEndpoint,
      (data, args, token) => ({ stores: rows(data?.result, 'id', ['name', 'type'], args.limit ?? 25, token) })),
    read('list_products', 'List Printful synchronized products', 'Read synchronized products for a token’s store. Supply its store ID when using an account-level token.',
      { store_id: POSITIVE_ID, limit: LIMIT, offset: OFFSET }, [],
      args => byQuery('https://api.printful.com/store/products', { limit: args.limit ?? 25, offset: args.offset ?? 0 }),
      (data, args, token) => {
        const limit = args.limit ?? 25;
        const products = rows(data?.result, 'id', ['external_id', 'name', 'variants', 'synced', 'is_ignored'], limit, token);
        return { products, next_offset: products.length === limit ? (args.offset ?? 0) + limit : null };
      },
      args => args.store_id === undefined ? {} : { 'X-PF-Store-Id': String(args.store_id) })
  ] }
];
const registry = new Map(providers.map(({ id, name, endpoint, testArgs, tools, authorize, cost_kind = 'free' }) => [endpoint, {
  descriptor: Object.freeze({ id, name, endpoint, auth_type: 'bearer', cost_kind, allow_writes: false }),
  testArgs,
  authorize: authorize || (token => ({ Authorization: 'Bearer ' + token })),
  tools
}]));

function byEndpoint(endpoint) {
  return registry.get(endpoint)?.descriptor;
}
function connection(config) {
  const provider = registry.get(config?.endpoint);
  if (!provider) throw network.problem('INVALID_CONNECTION', 'Choose a supported provider endpoint.');
  if (typeof config.access_token !== 'string' || !TOKEN.test(config.access_token)) {
    throw network.problem('CONNECTION_AUTH_REQUIRED', 'Enter a valid API key in Plugins.', 409);
  }
  return provider;
}
function catalogue(provider) {
  return { server: { name: provider.descriptor.name },
    tools: provider.tools.map(({ url, select, headers, ...tool }) => structuredClone(tool)) };
}
function listTools(config) {
  return catalogue(connection(config));
}
async function readProvider(config, provider, operation, args, deps) {
  const response = await (deps.request || network.request)(operation.url(args), {
    method: 'GET', headers: { ...provider.authorize(config.access_token), ...operation.headers?.(args) },
    accept: 'application/json', maxBytes: 1048576, timeoutMs: 15000, signal: deps.signal
  }, deps);
  if ([401, 403].includes(response.status)) {
    throw network.problem('CONNECTION_AUTH_REQUIRED', 'The provider rejected the API key or its read permissions. Reconnect in Plugins.', 409);
  }
  if (response.status === 404) throw network.problem('PLUGIN_RECORD_NOT_FOUND', 'The provider could not find that resource in the connected account.', 404);
  if (response.status === 429) throw network.problem('PLUGIN_RATE_LIMITED', 'The provider is rate limited. Try again shortly.', 429);
  if (response.status !== 200) throw network.problem('PLUGIN_UNAVAILABLE', 'The provider could not complete this read.', 502);
  let data;
  try { data = JSON.parse(response.text); } catch { throw invalidResponse(); }
  return operation.select(data, args, config.access_token);
}
async function test(config, deps = {}) {
  const provider = connection(config);
  await readProvider(config, provider, provider.tools[0], provider.testArgs, deps);
  return catalogue(provider);
}
async function callTool(config, name, args, deps = {}) {
  const provider = connection(config), operation = provider.tools.find(tool => tool.name === name);
  if (!operation) throw network.problem('TOOL_NOT_ALLOWED', 'This provider does not offer the requested read tool.', 403);
  require('./studio-agent').validateArgs(args, operation.input_schema);
  const structuredContent = await readProvider(config, provider, operation, args, deps);
  return { content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent, isError: false };
}

module.exports = { byEndpoint, listTools, test, callTool };
 },
      limit: LIMIT, cursor: { type: 'string', minLength: 1, maxLength: 500 }
    }, ['app_id'], args => byQuery(inngestEndpoint + '/apps/' + encodeURIComponent(args.app_id) + '/functions', { limit: args.limit ?? 20, cursor: args.cursor }),
      (data, args, token) => {
        if (!Array.isArray(data?.data) || !data?.page || typeof data.page.hasMore !== 'boolean') throw invalidResponse();
        return { functions: data.data.slice(0, args.limit ?? 20).map(row => {
          if (typeof row?.id !== 'string') throw invalidResponse();
          return pick(row, ['id', 'name', 'slug', 'isArchived', 'isPaused', 'triggers', 'configuration'], token);
        }), page: pick(data.page, ['cursor', 'hasMore', 'limit'], token) };
      })
  ] },
  { id: 'openhands', name: 'OpenHands', endpoint: openHandsEndpoint, cost_kind: 'free', testArgs: { limit: 1 }, tools: [
    read('list_conversations', 'List OpenHands conversations', 'Read recent OpenHands Cloud conversations and their execution states. This does not start or modify an agent run.', {
      limit: LIMIT, page_id: { type: 'string', minLength: 1, maxLength: 200 }
    }, [], args => byQuery(openHandsEndpoint + '/app-conversations/search', { limit: args.limit ?? 20, page_id: args.page_id }),
    (data, args, token) => {
      if (!Array.isArray(data?.items) || (data.next_page_id != null && typeof data.next_page_id !== 'string')) throw invalidResponse();
      const conversations = data.items.slice(0, args.limit ?? 20).map(row => {
        if (typeof row?.id !== 'string' || !new RegExp(UUID).test(row.id)) throw invalidResponse();
        return pick(row, ['id', 'title', 'sandbox_status', 'execution_status', 'selected_repository', 'created_at', 'updated_at'], token);
      });
      const next = typeof data.next_page_id === 'string' ? data.next_page_id.replaceAll(token, '[redacted]').slice(0, 200) : null;
      return { conversations, next_page_id: next };
    }),
    read('get_conversation', 'Get OpenHands conversation status', 'Read the sandbox and execution status for an existing OpenHands Cloud conversation.', {
      conversation_id: { type: 'string', pattern: UUID }
    }, ['conversation_id'], args => byQuery(openHandsEndpoint + '/app-conversations', { ids: args.conversation_id }),
    (data, args, token) => {
      if (!Array.isArray(data)) throw invalidResponse();
      const row = data.find(item => item?.id === args.conversation_id);
      if (!row) throw network.problem('PLUGIN_RECORD_NOT_FOUND', 'The OpenHands conversation was not found.', 404);
      return { conversation: pick(row, ['id', 'title', 'sandbox_status', 'execution_status', 'selected_repository', 'created_at', 'updated_at'], token) };
    }),
    read('get_start_task_status', 'Get OpenHands startup status', 'Read the status of an OpenHands Cloud conversation startup task.', {
      task_id: { type: 'string', pattern: UUID }
    }, ['task_id'], args => byQuery(openHandsEndpoint + '/app-conversations/start-tasks', { ids: args.task_id }),
    (data, args, token) => {
      const row = Array.isArray(data) ? data.find(item => item?.id === args.task_id) : data;
      if (!row) throw network.problem('PLUGIN_RECORD_NOT_FOUND', 'The OpenHands startup task was not found.', 404);
      if (row.id !== args.task_id || typeof row.status !== 'string') throw invalidResponse();
      return { task: pick(row, ['id', 'status', 'app_conversation_id', 'created_at'], token) };
    })
  ] },
  { id: 'printful', name: 'Printful', endpoint: printfulEndpoint, testArgs: { limit: 1 }, tools: [
    read('list_stores', 'List Printful stores', 'Read store IDs and names available to the connected access token.',
      { limit: LIMIT }, [], () => printfulEndpoint,
      (data, args, token) => ({ stores: rows(data?.result, 'id', ['name', 'type'], args.limit ?? 25, token) })),
    read('list_products', 'List Printful synchronized products', 'Read synchronized products for a token’s store. Supply its store ID when using an account-level token.',
      { store_id: POSITIVE_ID, limit: LIMIT, offset: OFFSET }, [],
      args => byQuery('https://api.printful.com/store/products', { limit: args.limit ?? 25, offset: args.offset ?? 0 }),
      (data, args, token) => {
        const limit = args.limit ?? 25;
        const products = rows(data?.result, 'id', ['external_id', 'name', 'variants', 'synced', 'is_ignored'], limit, token);
        return { products, next_offset: products.length === limit ? (args.offset ?? 0) + limit : null };
      },
      args => args.store_id === undefined ? {} : { 'X-PF-Store-Id': String(args.store_id) })
  ] }
];
const registry = new Map(providers.map(({ id, name, endpoint, testArgs, tools, authorize, cost_kind = 'free' }) => [endpoint, {
  descriptor: Object.freeze({ id, name, endpoint, auth_type: 'bearer', cost_kind, allow_writes: false }),
  testArgs,
  authorize: authorize || (token => ({ Authorization: 'Bearer ' + token })),
  tools
}]));

function byEndpoint(endpoint) {
  return registry.get(endpoint)?.descriptor;
}
function connection(config) {
  const provider = registry.get(config?.endpoint);
  if (!provider) throw network.problem('INVALID_CONNECTION', 'Choose a supported provider endpoint.');
  if (typeof config.access_token !== 'string' || !TOKEN.test(config.access_token)) {
    throw network.problem('CONNECTION_AUTH_REQUIRED', 'Enter a valid API key in Plugins.', 409);
  }
  return provider;
}
function catalogue(provider) {
  return { server: { name: provider.descriptor.name },
    tools: provider.tools.map(({ url, select, headers, ...tool }) => structuredClone(tool)) };
}
function listTools(config) {
  return catalogue(connection(config));
}
async function readProvider(config, provider, operation, args, deps) {
  const response = await (deps.request || network.request)(operation.url(args), {
    method: 'GET', headers: { ...provider.authorize(config.access_token), ...operation.headers?.(args) },
    accept: 'application/json', maxBytes: 1048576, timeoutMs: 15000, signal: deps.signal
  }, deps);
  if ([401, 403].includes(response.status)) {
    throw network.problem('CONNECTION_AUTH_REQUIRED', 'The provider rejected the API key or its read permissions. Reconnect in Plugins.', 409);
  }
  if (response.status === 404) throw network.problem('PLUGIN_RECORD_NOT_FOUND', 'The provider could not find that resource in the connected account.', 404);
  if (response.status === 429) throw network.problem('PLUGIN_RATE_LIMITED', 'The provider is rate limited. Try again shortly.', 429);
  if (response.status !== 200) throw network.problem('PLUGIN_UNAVAILABLE', 'The provider could not complete this read.', 502);
  let data;
  try { data = JSON.parse(response.text); } catch { throw invalidResponse(); }
  return operation.select(data, args, config.access_token);
}
async function test(config, deps = {}) {
  const provider = connection(config);
  await readProvider(config, provider, provider.tools[0], provider.testArgs, deps);
  return catalogue(provider);
}
async function callTool(config, name, args, deps = {}) {
  const provider = connection(config), operation = provider.tools.find(tool => tool.name === name);
  if (!operation) throw network.problem('TOOL_NOT_ALLOWED', 'This provider does not offer the requested read tool.', 403);
  require('./studio-agent').validateArgs(args, operation.input_schema);
  const structuredContent = await readProvider(config, provider, operation, args, deps);
  return { content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent, isError: false };
}

module.exports = { byEndpoint, listTools, test, callTool };
