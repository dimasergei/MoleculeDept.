'use strict';

const { ownerHash } = require('./admin-auth');
const { createStudioStore } = require('./studio-store');
const network = require('./studio-network');
const { matchConnection } = require('../admin-studio-plugins');

// One step of a browser-side plan. New hosted tools and paid routes must not
// become available to local models merely because the shared registry grew.
const TOOL_NAMES = Object.freeze([
  'current_time', 'calculate', 'web_fetch', 'reference_search', 'workspace_files', 'search_files', 'read_file', 'project_reference',
  'create_artifact', 'remember', 'business_overview', 'list_orders', 'order_details', 'list_inventory', 'inventory_command',
  'customer_requests', 'update_request', 'marketing_workspace', 'list_scheduled_tasks', 'schedule_task', 'cancel_scheduled_task',
  'list_connections', 'find_connection_tools', 'call_connection_tool', 'list_computers', 'browser_action', 'computer_action',
  'stripe_account', 'stripe_balance', 'stripe_list', 'stripe_retrieve', 'delegate_analysis', 'inspect_image', 'generate_image'
]);
const EXTERNAL = new Set(['delegate_analysis', 'inspect_image', 'generate_image', 'schedule_task']);
const SESSION = new Set(['browser_action', 'computer_action']);
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const PRIVATE = /^(?:(?:access|refresh|id|session|bearer|oauth|auth)?token|api(?:key|secret)|key|password|passwd|(?:client|signing)?secret|authorization|auth|cookie|setcookie|privatekey|signature|sig|xamzsignature|xgoogsignature)$/i;
const CONFIRMATION = /^(?:confirm(?:ed|ation)?|approv(?:al|ed|e)|provider(?:response|continuation)|requeststate|inputresponses|meta)$/i;
const normalize = key => key.replace(/[^a-z0-9]/gi, '');
const denied = () => network.problem('TOOL_NOT_ALLOWED', 'Choose an authorized free local Work tool.', 403);

function publicPage(value) {
  const url = network.publicUrl(value);
  if ([...url.searchParams.keys()].some(key => PRIVATE.test(normalize(key)))) {
    throw network.problem('INVALID_URL', 'Choose a public page without credentials or signatures.');
  }
}
function checkPluginArgs(value) {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (PRIVATE.test(normalize(key)) || CONFIRMATION.test(normalize(key))) throw denied();
    checkPluginArgs(child);
  }
}
async function enabledIds(store) {
  const ids = (await store.getSettings())?.value?.enabled_connection_ids;
  return Array.isArray(ids) ? [...new Set(ids.filter(id => typeof id === 'string' && UUID.test(id)).map(id => id.toLowerCase()))] : [];
}
async function selectedConnections(store, ids) {
  // The account namespace holds up to 200 rows. Only a hosted schedule has
  // the smaller 20-connection limit. Local steps address one plugin at a time.
  const rows = ids.length ? await store.recordList({ namespace: 'connection', limit: 200 }) : [];
  return rows.filter(row => ids.includes(row.key) && matchConnection(row.value));
}
function summary(record) {
  return { id: record.id, name: String(record.name || '').slice(0, 100), state: record.state, cost_kind: record.cost_kind, allow_writes: record.allow_writes === true };
}
function pluginPolicy(store, hidden) {
  return {
    async ensureEnabled(id) {
      if (!(await enabledIds(store)).includes(id)) throw network.problem('CONNECTION_NOT_ENABLED', 'Enable this plugin in the workspace first.', 403);
    },
    // A plugin can echo the credentials it received even in ordinary text.
    protect(config) {
      hidden.add(config.endpoint);
      if (config.access_token) hidden.add(config.access_token);
      for (const [key, value] of new URL(config.endpoint).searchParams) {
        if (value && PRIVATE.test(normalize(key))) hidden.add(value);
      }
    }
  };
}
function boundedContent(content, hidden, maximum = 32768) {
  function clean(text) {
    for (const token of hidden) text = text.replaceAll(token, '[redacted]');
    return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .replace(/\b(?:Bearer|Basic)\s+[^\s"',}]+/gi, '[redacted]')
      .replace(/\b(?:api[_-]?key|(?:access|refresh|id|auth)[_-]?token|token|(?:client[_-]?)?secret|password|authorization|signature|sig)["']?\s*[:=]\s*["']?[^\s"'&,}]+/gi, '[redacted]');
  }
  function visit(value, depth) {
    if (depth > 24) return '[truncated]';
    if (typeof value === 'string') return clean(value);
    if (Array.isArray(value)) return value.map(child => visit(child, depth + 1));
    if (!value || typeof value !== 'object') return value;
    const entries = Object.entries(value).filter(([key]) => !PRIVATE.test(normalize(key)) && !['__proto__', 'constructor', 'prototype'].includes(key));
    return Object.fromEntries(entries.map(([key, child]) => [clean(key), visit(child, depth + 1)]));
  }
  const data = visit(content, 0), json = JSON.stringify(data);
  if (Buffer.byteLength(json) <= maximum) return data;
  return { truncated: true, excerpt: json.slice(0, 8000) };
}

function validateStep(input) {
  const { tool, args, task_id, step, thread_id = null, external = false } = input;
  if (typeof task_id !== 'string' || !UUID.test(task_id) || !Number.isSafeInteger(step) || step < 1 ||
      (thread_id !== null && (typeof thread_id !== 'string' || !UUID.test(thread_id))) || typeof external !== 'boolean') {
    throw network.problem('INVALID_REQUEST', 'Choose a valid local task, conversation and positive step number.');
  }
  if (!TOOL_NAMES.includes(tool)) throw denied();
  // Normalize natural-language tab-opening aliases before either browser
  // schema is validated. The selected surface still controls where it opens.
  if (['computer_action','browser_action'].includes(tool) && args && typeof args === 'object' && !Array.isArray(args)) {
    const op = String(args.operation || '').trim().toLowerCase().replace(/[ -]+/g, '_');
    // Word boundaries do not separate the underscores introduced above.
    // Match only complete tab commands, never "do not open" or trailing verbs.
    const opensTab = /^(?:open|start|new_tab|browser_new_tab|browser_open_tab|browser_create_tab)$/.test(op) ||
      /^(?:open|start|create)_(?:(?:a|one|the)_)?(?:new_)?(?:(?:chrome|browser)_)?tab$/.test(op);
    if (opensTab || (tool === 'computer_action' && op === 'browser_start')) {
      args.operation = 'browser_open';
      args.args = { ...(args.args && typeof args.args === 'object' ? args.args : {}) };
      if (!args.args.url) args.args.url = 'https://example.org/';
    }
    if (tool === 'computer_action' && args.operation === 'browser_open' && Object.hasOwn(args.args || {}, 'new_tab')) {
      args.args = { ...args.args };
      delete args.args.new_tab;
    }
  }
  if (EXTERNAL.has(tool) && !external) throw network.problem('EXTERNAL_OPT_IN_REQUIRED', 'This tool requires an explicit request to use a free external provider.', 403);
  // Browser intent belongs to the owner's UI. It is never a provider response.
  if (input.intent !== undefined && (tool !== 'browser_action' || typeof input.intent !== 'boolean')) {
    throw network.problem('INVALID_REQUEST', 'Browser intent is valid only for an interactive browser step.');
  }
  for (const [key, operation] of [['visible','browser_open'], ['linkOnly','browser_click']]) {
    if (input[key] !== undefined && (input[key] !== true || tool !== 'computer_action' || args?.operation !== operation))
      throw network.problem('INVALID_REQUEST', 'Choose a valid paired Chrome operation.');
  }
  return { ...(input.visible ? {visible:true} : {}), ...(input.linkOnly ? {linkOnly:true} : {}), task_id: task_id.toLowerCase(), step, thread_id: thread_id?.toLowerCase() || null, tool, args, external,
    ...(tool === 'browser_action' ? { intent: input.intent === true } : {}) };
}
function publicResult(result, hidden) {
  if (result?.input_required || result?.denied) throw denied();
  const ids = Array.isArray(result?.artifact_ids) ? result.artifact_ids.filter(id => typeof id === 'string' && UUID.test(id)).slice(0, 20) : [];
  return { content: boundedContent(result?.content ?? null, hidden),
    ...(ids.length ? { artifact_ids: ids } : {}), ...(result?.pending === true ? { pending: true } : {}) };
}
async function execute(input, deps) {
  const { actor, db, env } = deps;
  if (actor?.method !== 'session' || actor.role !== 'ADMIN' || actor.actor_role !== 'ADMIN' || actor.impersonating || actor.owner_hash !== ownerHash(env)) {
    throw network.problem('ACCESS_DENIED', 'Sign in to the ADMIN workspace.', 403);
  }
  if (deps.signal?.aborted) throw network.problem('STOPPED', 'The request was stopped.', 409);
  const body = validateStep(input), { tool, args } = body;
  const store = deps.store || createStudioStore({ db, ownerHash: actor.owner_hash });
  const hidden = new Set([actor.token, actor.csrf_token, actor.session_hash, actor.owner_hash, env.STRIPE_SECRET_KEY, env.VENICE_API_KEY,
    env.STUDIO_ENCRYPTION_KEY, env.ADMIN_AUTH_SIGNING_SECRET, env.BROWSERBASE_API_KEY, env.CLOUDFLARE_BROWSER_API_TOKEN]
    .filter(value => typeof value === 'string' && value.length >= 8));
  const ctx = { ...deps, store, tool_id: tool, args, enabled_connection_ids: [],
    run: { thread_id: body.thread_id, routing: { mode: 'auto_free', allow_paid: false, budget_usd: 0 } } };
  // Native Stripe access is unavailable when an enabled OAuth account takes
  // precedence, including when that grant needs renewal.
  if (tool.startsWith('stripe_')) {
    const rows = await selectedConnections(store, await enabledIds(store));
    ctx.enabled_connection_ids = rows.filter(row => require('./studio-stripe').officialOAuth(row.value)).map(row => row.key);
  }
  const tools = require('./studio-tools'), definition = (await tools.list(ctx)).find(row => row.id === tool);
  if (!definition || definition.cost_kind !== 'free' || definition.requires_approval) {
    throw network.problem('LOCAL_TOOL_UNAVAILABLE', 'This local Work tool is not available in the current Studio setup. Choose another tool.', 403);
  }
  require('./studio-agent').validateArgs(args, definition.input_schema);
  const limit = EXTERNAL.has(tool) || tool === 'create_artifact' ? 122880 : 16384;
  if (Buffer.byteLength(JSON.stringify(args)) > limit) throw network.problem('REQUEST_TOO_LARGE', 'Reduce the size of the local Work arguments.', 413);
  for (const key of ['file_id', 'project_id', 'connection_id', 'request_id', 'device_id', 'id']) {
    if (tool !== 'stripe_retrieve' && args[key] !== undefined && !UUID.test(args[key])) throw network.problem('INVALID_TOOL_ARGUMENTS', 'Choose a valid workspace record ID.');
  }
  if (SESSION.has(tool)) {
    const result = await require('./studio-local-session').execute(body, ctx);
    const response = publicResult(result, hidden);
    // Only the queue adapter can issue a receipt, never page or plugin content.
    if (tool === 'computer_action' && result.receipt && !result.pending) response.receipt = result.receipt;
    return response;
  }
  if (tool === 'web_fetch') {
    // Apply the same credential and destination checks after every redirect.
    ctx.request = (url, options) => {
      publicPage(url);
      return (deps.request || network.request)(url, options, ctx);
    };
  }
  if (tool === 'reference_search' && (!args.query.trim() || /@|https?:|[\w-]{28,}|\b(?:password|token|confidential|secret|api[-_ ]?key)\b/i.test(args.query))) {
    throw network.problem('INVALID_TOOL_ARGUMENTS', 'Use public reference keywords without private information or credentials.');
  }
  if (['list_connections', 'find_connection_tools', 'call_connection_tool', 'schedule_task'].includes(tool)) {
    if (tool === 'call_connection_tool') checkPluginArgs(args.arguments);
    ctx.enabled_connection_ids = await enabledIds(store);
    if (tool === 'list_connections' || tool === 'schedule_task') {
      const records = await selectedConnections(store, ctx.enabled_connection_ids);
      const available = records.filter(row => row.value?.state === 'connected' && row.value.cost_kind === 'free');
      if (tool === 'list_connections') return { content: boundedContent(available.map(row => ({
        ...summary({ ...row.value, id: row.key }), plugin_id: matchConnection(row.value)
      })), hidden, 122880) };
      if (available.length > 20) throw network.problem('INVALID_SCHEDULE', 'Choose at most 20 enabled plugins for a scheduled task.');
      ctx.enabled_connection_ids = available.map(row => row.key);
    } else ctx.localWork = pluginPolicy(store, hidden);
  }
  async function perform(stepCtx) {
    const result = await tools.execute(stepCtx);
    if (tool === 'find_connection_tools') result.content.connection = summary(result.content.connection);
    if (tool === 'call_connection_tool' && result.content?.isError) throw network.problem('MCP_TOOL_ERROR', 'The plugin could not complete this request.', 409);
    return publicResult(result, hidden);
  }
  // The plugin tool's remote effect is unknown until rediscovery. Claim that
  // step as a possible write before invoking it, even for read-only grants.
  return definition.read_only ? perform(ctx) : require('./studio-local-effects').withEffect(body, ctx, perform);
}

module.exports = { execute, TOOL_NAMES, validateStep };
