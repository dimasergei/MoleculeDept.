'use strict';
const { randomUUID } = require('node:crypto');
const network = require('./studio-network');
const elicitation = require('./studio-elicitation');
const PROTOCOL = '2025-11-25';
const SUPPORTED = new Set([PROTOCOL, '2025-06-18', '2025-03-26', '2026-07-28']);
const NAME = /^[A-Za-z0-9_.:/-]{1,160}$/;

function messages(text, type) {
  if (/text\/event-stream/i.test(type || '')) {
    return text.replace(/\r\n/g, '\n').split('\n\n').filter(Boolean).flatMap(frame => {
      const data = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
      if (!data || data === '[DONE]') return [];
      try { return [JSON.parse(data)]; } catch { return []; }
    });
  }
  try { return [JSON.parse(text)]; } catch { return []; }
}
function safeTool(row, config) {
  if (!row || typeof row.name !== 'string' || !NAME.test(row.name) || !row.inputSchema || row.inputSchema.type !== 'object') return null;
  const schema = JSON.stringify(row.inputSchema);
  if (schema.length > 20000) return null;
  // Shopify omits hints on its public Storefront policy search. Do not
  // infer access from a display name, a custom domain or any other tool.
  const policySearch = row.name === 'search_shop_policies_and_faqs' &&
    typeof config?.endpoint === 'string' &&
    /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com\/api\/mcp$/.test(config.endpoint) &&
    Object.keys(config).every(key => key === 'endpoint' || (key === 'auth_type' && config.auth_type === 'none'));
  const readOnly = policySearch
    ? [undefined, true].includes(row.annotations?.readOnlyHint) && [undefined, false].includes(row.annotations?.destructiveHint)
    : row.annotations?.readOnlyHint === true;
  return { name: row.name, title: String(row.title || row.name).slice(0, 160),
    description: String(row.description || '').slice(0, 1600), input_schema: JSON.parse(schema),
    read_only: readOnly, destructive: policySearch ? !readOnly : row.annotations?.destructiveHint !== false,
    idempotent: row.annotations?.idempotentHint === true };
}
function errorFor(response) {
  if ([401, 403].includes(response.status)) {
    const error = network.problem('CONNECTION_AUTH_REQUIRED', 'Reconnect or authorize this account.', 409);
    error.authenticate = String(response.headers['www-authenticate'] || '').slice(0, 4096); throw error;
  }
  if (response.status < 200 || response.status >= 300) throw network.problem('MCP_UNAVAILABLE', 'The tool service could not complete this request.', 502);
}
// Semrush's API keys use a vendor-specific Authorization scheme. Only an
// explicitly saved API-key connection to its exact documented URL may use it.
function semrushEndpoint(endpoint) {
  const url = new URL(endpoint);
  return url.href === 'https://mcp.semrush.com/v2/mcp';
}
function authorization(config) {
  if (config.authorization_scheme === 'apikey' && !semrushEndpoint(config.endpoint)) {
    throw network.problem('CONNECTION_AUTH_REQUIRED', 'The Semrush API key requires its official MCP endpoint.', 409);
  }
  return config.access_token
    ? { Authorization: (config.authorization_scheme === 'apikey' ? 'Apikey ' : 'Bearer ') + config.access_token }
    : {};
}
function fullGmail(endpoint) { return elicitation.workspaceProvider(endpoint) === 'Gmail'; }
async function googleSession(config, task, deps) {
  const request = deps.request || network.request, protocol = '2026-07-28';
  const meta = { 'io.modelcontextprotocol/protocolVersion': protocol, 'io.modelcontextprotocol/clientInfo': { name: 'PURE Studio', version: '1.1.0' }, 'io.modelcontextprotocol/clientCapabilities': { elicitation: { form: {} } } };
  async function rpc(method, params = {}) {
    const id = randomUUID(), response = await request(config.endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'MCP-Protocol-Version': protocol, 'Accept-Language': 'en-US',
        'Mcp-Method': method, ...(method === 'tools/call' ? { 'Mcp-Name': params.name } : {}),
        ...(config.access_token ? { Authorization: 'Bearer ' + config.access_token } : {}) },
      accept: 'application/json, text/event-stream', body: JSON.stringify({ jsonrpc: '2.0', id, method, params: { ...params, _meta: meta } }),
      signal: deps.signal, timeoutMs: method === 'tools/call' ? 90000 : 20000, maxBytes: 2097152,
      completeWhen: (text, headers) => messages(text, headers['content-type']).some(row => row?.id === id && (Object.hasOwn(row, 'result') || row.error))
    }, deps);
    errorFor(response);
    if (!/(?:application\/json|text\/event-stream)/i.test(response.headers['content-type'] || '')) throw network.problem('MCP_INVALID_RESPONSE', 'The tool service returned an unsupported response format.', 502);
    const value = messages(response.text, response.headers['content-type']).find(row => row?.id === id);
    if (!value || value.jsonrpc !== '2.0') throw network.problem('MCP_INVALID_RESPONSE', 'The tool service returned an invalid response.', 502);
    if (value.error) throw network.problem('MCP_TOOL_ERROR', 'Google could not complete this request. Check the selected account permissions or request a fresh confirmation.', 409);
    return value.result;
  }
  const discovered = await rpc('server/discover');
  return task(rpc, { serverInfo: discovered?._meta?.['io.modelcontextprotocol/serverInfo'] || discovered?.serverInfo || {} });
}
async function session(config, task, deps = {}) {
  network.publicUrl(config.endpoint);
  if (config.access_token !== undefined && (typeof config.access_token !== 'string' || !/^[\x21-\x7e]{1,16000}$/.test(config.access_token))) throw network.problem('CONNECTION_AUTH_REQUIRED', 'Reconnect this account with a valid token.', 409);
  const auth = authorization(config);
  if (elicitation.workspaceProvider(config.endpoint)) return googleSession(config, task, deps);
  let sessionId = null, protocol = PROTOCOL;
  const request = deps.request || network.request;
  const headers = () => ({ 'Content-Type': 'application/json',
    ...auth,
    ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}), 'MCP-Protocol-Version': protocol });
  async function rpc(method, params, notification = false) {
    const id = notification ? undefined : randomUUID();
    const body = JSON.stringify({ jsonrpc: '2.0', ...(id ? { id } : {}), method, ...(params ? { params } : {}) });
    const response = await request(config.endpoint, {
      method: 'POST', headers: headers(), accept: 'application/json, text/event-stream', body,
      signal: deps.signal, timeoutMs: method === 'tools/call' ? 90000 : 20000,
      // Only Klaviyo catalog discovery needs a larger response budget.
      maxBytes: method === 'tools/list' && config.endpoint === 'https://mcp.klaviyo.com/mcp' ? 16777216 : 2097152,
      completeWhen: (text, responseHeaders) => id && messages(text, responseHeaders['content-type']).some(row => row?.id === id && (Object.hasOwn(row, 'result') || row.error))
    }, deps);
    errorFor(response);
    const nextSession = response.headers['mcp-session-id'];
    if (typeof nextSession === 'string' && /^[\x21-\x7e]{1,512}$/.test(nextSession)) sessionId = nextSession;
    if (notification) return null;
    if (!/(?:application\/json|text\/event-stream)/i.test(response.headers['content-type'] || '')) throw network.problem('MCP_INVALID_RESPONSE', 'The tool service returned an unsupported response format.', 502);
    const value = messages(response.text, response.headers['content-type']).find(row => row?.id === id);
    if (!value || value.jsonrpc !== '2.0') throw network.problem('MCP_INVALID_RESPONSE', 'The tool service returned an invalid response.', 502);
    if (value.error) throw network.problem('MCP_TOOL_ERROR', 'The tool service rejected the request. Check the tool arguments or account permissions.', 502);
    return value.result;
  }
  try {
    const initialized = await rpc('initialize', { protocolVersion: PROTOCOL,
      capabilities: {}, clientInfo: { name: 'PURE Studio', version: '1.0.0' } });
    if (!SUPPORTED.has(initialized?.protocolVersion)) throw network.problem('MCP_VERSION_UNSUPPORTED', 'This service uses an unsupported MCP version.', 409);
    protocol = initialized.protocolVersion;
    await rpc('notifications/initialized', undefined, true);
    return await task(rpc, initialized);
  } finally {
    if (sessionId && !deps.signal?.aborted) {
      await request(config.endpoint, { method: 'DELETE', headers: headers(), timeoutMs: 5000, maxBytes: 65536, signal: deps.signal }, deps).catch(() => {});
    }
  }
}
async function listTools(config, deps = {}) {
  return session(config, async (rpc, initialized) => {
    const tools = [], seen = new Set(); let cursor;
    for (let page = 0; page < 10; page++) {
      const response = await rpc('tools/list', cursor ? { cursor } : {});
      if (!Array.isArray(response?.tools)) throw network.problem('MCP_INVALID_RESPONSE', 'This service did not return a tool list.', 502);
      for (const row of response.tools) { const tool = safeTool(row, config); if (tool && !seen.has(tool.name)) { seen.add(tool.name); tools.push(tool); } }
      if (tools.length > 500) throw network.problem('MCP_TOOL_LIMIT', 'This connection exposes more than 500 tools. Use a narrower endpoint.', 409);
      if (!response.nextCursor) return { tools, server: { name: String(initialized.serverInfo?.name || '').slice(0, 120), version: String(initialized.serverInfo?.version || '').slice(0, 80) } };
      if (typeof response.nextCursor !== 'string' || response.nextCursor === cursor) break;
      cursor = response.nextCursor;
    }
    throw network.problem('MCP_TOOL_LIMIT', 'The tool list could not be fully loaded.', 409);
  }, deps);
}
async function callTool(config, name, args, deps = {}) {
  const workspace = elicitation.workspaceProvider(config.endpoint);
  if (deps.provider_response && (!workspace || deps.localWork)) {
    throw network.problem('TOOL_NOT_ALLOWED', 'This tool cannot submit a provider confirmation.', 403);
  }
  if (typeof name !== 'string' || !NAME.test(name) || !args || typeof args !== 'object' || Array.isArray(args) || JSON.stringify(args).length > 65536) {
    throw network.problem('INVALID_TOOL_ARGUMENTS', 'Provide a valid tool name and arguments.');
  }
  return session(config, async rpc => {
    const result = await rpc('tools/call', { name, arguments: args, ...(deps.provider_response ? { requestState: deps.provider_response.request_state, inputResponses: deps.provider_response.input_responses } : {}) });
    const confirmation = workspace ? elicitation.parse(result) : null;
    if (confirmation) return { input_required: true, ...confirmation };
    if (!result || (!Array.isArray(result.content) && !Object.hasOwn(result, 'structuredContent'))) throw network.problem('MCP_INVALID_RESPONSE', 'The tool returned an invalid result.', 502);
    const content = (result.content || []).slice(0, 40).map(block => {
      if (block?.type === 'text') return { type: 'text', text: String(block.text || '').slice(0, 48000) };
      if (block?.type === 'resource_link') return { type: 'resource_link', name: String(block.name || '').slice(0, 200), uri: String(block.uri || '').slice(0, 4096), mimeType: String(block.mimeType || '').slice(0, 160) };
      // Binary content is explicitly reported, never silently sent to a text model.
      return { type: 'text', text: '[The service returned ' + String(block?.type || 'unsupported').slice(0, 40) + ' content. Use its download or text tool to inspect it.]' };
    });
    const structured = JSON.stringify(result.structuredContent ?? null);
    return { content, ...(structured.length <= 60000 ? { structuredContent: result.structuredContent ?? null } : { structured_truncated: true }), isError: result.isError === true, ...(elicitation.providerDenied(result) ? { denied: true } : {}) };
  }, deps);
}
module.exports = { PROTOCOL, messages, safeTool, listTools, callTool, session, fullGmail, semrushEndpoint };
