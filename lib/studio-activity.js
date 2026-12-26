'use strict';

// Activity is a display category, never an instruction or a claim of success.
// Only exact known tool/operation names are mapped. Never derive labels from
// prompts, shell commands, paths, URLs, selectors, or returned source content.
const ACTIVITIES = Object.freeze([
  'read_files', 'edit_file', 'run_commands', 'inspect_page', 'browser_action',
  'search', 'connections', 'tools', 'create_file', 'generate_image', 'inspect_image',
  'analyze', 'read_records', 'update_records', 'query_database', 'inspect_deployment', 'update_deployment', 'schedule', 'memory', 'computer', 'tool'
]);
const allowed = new Set(ACTIVITIES);
const APPS = Object.freeze(['github', 'vercel', 'supabase', 'gmail', 'stripe', 'tavily', 'chrome', 'chromium', 'venice', 'openai',
  'google-drive','google-calendar','figma','framer','shopify','typefully']);
const allowedApps = new Set(APPS);
const appHosts = new Map([
  ['api.githubcopilot.com', 'github'], ['api.github.com', 'github'], ['mcp.vercel.com', 'vercel'],
  ['mcp.supabase.com', 'supabase'], ['gmailmcp.googleapis.com', 'gmail'], ['mcp.stripe.com', 'stripe'],
  ['mcp.tavily.com', 'tavily'], ['api.venice.ai', 'venice'], ['api.openai.com', 'openai'],
  ['drivemcp.googleapis.com','google-drive'], ['calendarmcp.googleapis.com','google-calendar'],
  ['mcp.figma.com','figma'], ['api.figma.com','figma'], ['mcp.framer.com','framer'], ['mcp.typefully.com','typefully']
]);
const groups = {
  read_files: ['workspace_files', 'search_files', 'read_file', 'project_reference', 'read_text_file', 'read_multiple_files', 'list_files', 'list_directory', 'directory_tree', 'get_file_contents', 'figma_file', 'figma_node'],
  edit_file: ['edit_file', 'write_file', 'apply_patch', 'create_or_update_file', 'push_files'],
  run_commands: ['run_command', 'run_commands', 'exec_command', 'execute_command', 'run_shell_command'],
  inspect_page: ['web_fetch', 'browser_snapshot', 'browser_screenshot', 'tavily-extract', 'tavily_extract', 'tavily-crawl', 'tavily_crawl'],
  browser_action: ['browser_open', 'browser_navigate', 'browser_click', 'browser_fill', 'browser_type', 'browser_key', 'browser_press_key', 'browser_tabs', 'browser_select', 'browser_back', 'browser_scroll', 'browser_upload', 'browser_download'],
  search: ['capability_search', 'research_sources', 'knowledge_search', 'reference_search', 'web_search', 'search', 'tavily-search', 'tavily_search', 'past_conversations', 'search_code', 'search_repositories', 'search_issues', 'search_pull_requests', 'search_users'],
  connections: ['list_connections', 'figma_account'],
  tools: ['find_connection_tools','capability_inspect','capability_draft','compute_catalog'],
  create_file: ['create_artifact'],
  generate_image: ['generate_image', 'generate_image_paid'],
  inspect_image: ['inspect_image'],
  analyze: ['calculate', 'delegate_analysis', 'delegate_work','compute_run','compute_run_paid'],
  read_records: ['business_overview', 'list_orders', 'order_details', 'list_inventory', 'customer_requests', 'marketing_workspace', 'list_scheduled_tasks', 'stripe_account', 'stripe_balance', 'stripe_list', 'stripe_retrieve', 'list_commits', 'get_commit', 'list_branches', 'list_issues', 'issue_read', 'list_pull_requests', 'pull_request_read', 'list_projects', 'get_project', 'list_tables', 'list_migrations', 'get_logs', 'get_advisors', 'list_deployments', 'get_deployment', 'get_deployment_build_logs', 'list_available_accounts_or_orgs', 'list_labels', 'get_label', 'get_profile', 'list_messages', 'get_message', 'list_threads', 'get_thread', 'list_drafts', 'get_draft', 'list_customers', 'retrieve_customer', 'list_invoices', 'retrieve_invoice', 'retrieve_balance', 'list_payment_intents', 'retrieve_payment_intent'],
  update_records: ['inventory_command', 'update_request', 'create_label', 'update_label', 'update_labels', 'delete_label', 'modify_message', 'modify_thread', 'create_draft', 'update_draft', 'delete_draft', 'create_customer', 'update_customer', 'create_invoice', 'update_invoice', 'create_refund'],
  query_database: ['execute_sql'],
  inspect_deployment: ['list_deployments', 'get_deployment', 'get_deployment_build_logs', 'get_deployment_events'],
  update_deployment: ['create_deployment', 'request_promote', 'request_rollback'],
  schedule: ['schedule_task', 'cancel_scheduled_task'],
  memory: ['remember', 'task_notes'],
  computer: ['list_computers']
};
const names = new Map(Object.entries(groups).flatMap(([activity, tools]) => tools.map(name => [name, activity])));
const operations = new Map([
  ['list_files', 'read_files'], ['read_file', 'read_files'], ['write_file', 'edit_file'], ['run_command', 'run_commands'],
  ['command_start', 'run_commands'], ['command_check', 'run_commands'], ['command_stop', 'run_commands'],
  ['ssh_exec', 'run_commands'], ['edit_file', 'edit_file'], ['grep_files', 'read_files'], ['glob_files', 'read_files'], ['read_lines', 'read_files'],
  ...['git_status', 'git_diff', 'checkpoint_list', 'read_image', 'code_batch'].map(name => [name, 'read_files']),
  ...['git_branch', 'git_commit', 'git_push', 'run_tests', 'run_lint'].map(name => [name, 'run_commands']), ['checkpoint_rollback', 'edit_file'],
  // Read from the paired computer, not through a browser: no browser is named for these.
  ['web_fetch', 'search'], ['web_search', 'search'], ['mcp_tools', 'tools'],
  // What a local MCP tool does is not known here; the category says where it ran.
  ['mcp_call', 'computer'],
  // Suite operations run on the paired computer; the category says where, never what was claimed.
  ...['suite_catalog','suite_read','suite_audit_start','suite_audit_cancel','suite_discover','suite_search','suite_invoke'].map(name => [name, 'computer']),
  ['browser_accessibility','inspect_page'],['browser_snapshot', 'inspect_page'], ['browser_screenshot', 'inspect_page'],
  ...['browser_close','browser_choose','browser_open', 'browser_click', 'browser_fill', 'browser_key', 'browser_tabs', 'browser_select', 'browser_back', 'browser_scroll', 'browser_upload', 'browser_download'].map(name => [name, 'browser_action'])
]);
function ownString(args, key) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return null;
  const descriptor = Object.getOwnPropertyDescriptor(args, key);
  return typeof descriptor?.value === 'string' ? descriptor.value : null;
}
function activityFor(name, args) {
  if (name === 'computer_action' || name === 'browser_action') return operations.get(ownString(args, 'operation')) || (name === 'browser_action' ? 'browser_action' : 'tool');
  if (name === 'call_connection_tool') return names.get(ownString(args, 'tool_name')) || 'tool';
  return names.get(name) || 'tool';
}
function publicActivity(value, name) { return allowed.has(value) ? value : activityFor(name); }
function publicApp(value) { return allowedApps.has(value) ? value : undefined; }
function appForEndpoint(endpoint) {
  if (typeof endpoint !== 'string') return undefined;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return undefined;
    if (/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(url.hostname) && /^\/api\/mcp\/?$/.test(url.pathname)) return 'shopify';
    return appHosts.get(url.hostname);
  } catch { return undefined; }
}
async function appFor(name, args, ctx = {}) {
  if (name === 'browser_action') return 'chromium';
  if (['stripe_account', 'stripe_balance', 'stripe_list', 'stripe_retrieve'].includes(name)) return 'stripe';
  if (['generate_image', 'generate_image_paid', 'inspect_image', 'delegate_analysis'].includes(name)) return 'venice';
  // The bundled companion launches Playwright Chromium, not branded Chrome.
  if (name === 'computer_action' && ['inspect_page', 'browser_action'].includes(operations.get(ownString(args, 'operation')))) {const id=ownString(args,'device_id');if(id&&ctx.db&&ctx.actor?.owner_hash){try{const device=await require('./studio-store').createStudioStore({db:ctx.db,ownerHash:ctx.actor.owner_hash}).recordGet({namespace:'device',key:id});if(device?.value?.platform==='Chrome MV3')return 'chrome';}catch{}}return 'chromium';}
  if (!['call_connection_tool', 'find_connection_tools'].includes(name)) return undefined;
  const id = ownString(args, 'connection_id');
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id || '') ||
    !Array.isArray(ctx.enabled_connection_ids) || !ctx.enabled_connection_ids.includes(id) ||
    !/^[a-f0-9]{64}$/.test(ctx.actor?.owner_hash || '') || !ctx.db || ctx.signal?.aborted) return undefined;
  let timer;
  try {
    const store = require('./studio-store').createStudioStore({ db: ctx.db, ownerHash: ctx.actor.owner_hash });
    // Logo attribution is optional and cannot hold up tool execution. Only the
    // enabled owner's stored endpoint is read; connection labels are ignored.
    const record = await Promise.race([
      store.recordGet({ namespace: 'connection', key: id }),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), 750); })
    ]);
    return record?.key === id ? appForEndpoint(record.value?.endpoint) : undefined;
  } catch { return undefined; }
  finally { clearTimeout(timer); }
}

// These are explicit failure envelopes from the existing tool contracts. Only
// a fixed message is exposed as activity metadata; raw provider errors stay in
// their existing tool-result channel. Ledger/effect handling remains unchanged.
function activityError(name, result) {
  let content = result?.content;
  const nativeMutations = ['inventory_command', 'update_request', 'schedule_task', 'cancel_scheduled_task'];
  if (['computer_action', ...nativeMutations, 'generate_image', 'generate_image_paid'].includes(name) && typeof content === 'string' && content.length <= 65536) {
    try { content = JSON.parse(content); } catch { content = null; }
  }
  const failed = Boolean(result?.error) || result?.isError === true ||
    (name === 'call_connection_tool' && (result?.receipt?.is_error === true || content?.isError === true)) ||
    (name === 'computer_action' && ['failed', 'cancelled'].includes(content?.status) && Boolean(content.error)) ||
    (name === 'computer_action' && (content?.stopped === true || Number.isInteger(content?.exit_code) && content.exit_code !== 0)) ||
    // An MCP server on the paired computer reports a failed tool call this way (mcp_call).
    (name === 'computer_action' && (content?.is_error === true || content?.isError === true)) ||
    (nativeMutations.includes(name) && content?.changed === false && Boolean(content.error)) ||
    (['generate_image', 'generate_image_paid'].includes(name) && content?.request_sent === false && Boolean(content.error));
  return failed ? { code: 'TOOL_REPORTED_ERROR', message: 'The tool reported that this action did not complete successfully.', retryable: false } : null;
}

module.exports = { ACTIVITIES, APPS, activityFor, publicActivity, appFor, appForEndpoint, publicApp, activityError };
