'use strict';
const brand = require('../config/brand.json');
const { randomBytes, randomUUID, createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { ownerHash } = require('./admin-auth');
const network = require('./studio-network');
const { matchConnection } = require('../admin-studio-plugins');
const vault = require('./studio-crypto');
const mcp = require('./studio-mcp');
const elicitation = require('./studio-elicitation');
const openapi = require('./studio-openapi');
const accountKeys = require('./studio-connection-keys');
const googleReporting = require('./studio-google-reporting');
const urlInspection = require('./studio-url-inspection');
const restAdapters = [require('./studio-shipping-plugins'), require('./studio-rest-plugins'), googleReporting];
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const ACTIONS = new Set(['connections', 'suite_performance', 'connection_automation', 'connection_save', 'connection_test', 'connection_authorize', 'connection_delete', 'connection_tools', 'connection_keys', 'native_service_test', ...openapi.actions]);
const PUBLIC_ACTIONS = new Set(['oauth_client_metadata', 'oauth_metadata', 'oauth_callback']);
const COOKIE = '__Host-pure_studio_oauth';
// The iPhone app signs in to a service in the system browser, which has none of
// the app's cookies. From version 1.1 it receives the reply at this address.
const APP_CALLBACK = 'moleculedept-studio://oauth';
function fromApp(req) {
  const version = /(?:^|\s)PURE-iOS\/(\d{1,4})\.(\d{1,4})(?:\.\d{1,4})?(?:\s|$)/.exec(String(req.headers?.['user-agent'] || ''));
  return !!version && (Number(version[1]) > 1 || Number(version[1]) === 1 && Number(version[2]) >= 1);
}
function oauthCookie(state) { return COOKIE + '_' + vault.digest(state); }
// Reuse a web client only for exact Google destinations. Workspace stays on
// MCP, with its own consent, permissions, and token for each service.
const workspaceScopes = new Map([
  ['https://drivemcp.googleapis.com/mcp/v1', ['drive.readonly', 'drive.file']],
  ['https://calendarmcp.googleapis.com/mcp/v1', ['calendar.calendarlist.readonly', 'calendar.events.freebusy', 'calendar.events.readonly', 'calendar.events']]
]);
// A second mailbox may use the saved Google application too, at this address only.
const GMAIL = 'https://gmailmcp.googleapis.com/mcp/v1';
const ADDRESS = /^(?=[^@]{1,64}@)[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
function googleOAuth(endpoint, allowWrites) {
  const scopes = workspaceScopes.get(endpoint);
  if (!scopes) return googleReporting.oauth(endpoint, allowWrites);
  // Never let provider discovery choose where a saved client secret is sent.
  return {
    workspace: true,
    metadata: {
      issuer: 'https://accounts.google.com',
      authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
      token_endpoint: 'https://oauth2.googleapis.com/token'
    },
    resource: { scopes_supported: (allowWrites ? scopes : scopes.slice(0, -1)).map(name => 'https://www.googleapis.com/auth/' + name) }
  };
}
function googleGrantAllowed(google, value, writes) {
  if (writes && value.confirm_writes === false &&
      !(google.workspace && value.automatic_access?.allow_writes === true && value.allow_writes === true)) return false;
  return google.workspace || (value.cost_kind === 'free' && (!writes || googleReporting.byEndpoint(value.endpoint)?.supports_writes === true));
}
function googleScopeSet(scope, expected) {
  const actual = typeof scope === 'string' ? scope.trim().split(/\s+/) : scope;
  if (!Array.isArray(actual) || !actual.length || actual.some(value => typeof value !== 'string') ||
      !Array.isArray(expected) || new Set(actual).size !== expected.length ||
      expected.some(value => !actual.includes(value))) {
    throw network.problem('CONNECTION_AUTH_REQUIRED', 'Google did not grant the exact requested permissions. Authorize again.', 409);
  }
  return [...expected];
}
function savedGoogleScopes(secret, google, allowWrites) {
  // Previously stored read-only Google grants predate explicit saved scope
  // metadata. They may continue reading, but can never be upgraded in place.
  if (!google.workspace && secret.granted_scopes === undefined && !allowWrites) return [...google.resource.scopes_supported];
  return googleScopeSet(secret.granted_scopes, google.resource.scopes_supported);
}
const PRIVATE_QUERY = /^(?:access[-_]?token|refresh[-_]?token|api[-_]?key|token|key|secret|password|authorization|signature|sig)$/i;
// Services put their own name before it in an address, as in TYPEFULLY_API_KEY.
// Only addresses are read this way: a result may hold a harmless next_page_token.
const SECRET_IN_ADDRESS = /(?:token|api[-_]?key|secret|password|(?:^|[-_])(?:key|authorization|signature|sig))$/i;
function restAdapter(endpoint) {
  for (const adapter of restAdapters) {
    const provider = adapter.byEndpoint(endpoint);
    if (provider) return { adapter, provider };
  }
  return null;
}
function transport(config, deps) {
  if (config.openapi) return openapi;
  return restAdapter(config.endpoint)?.adapter || deps.mcp || mcp;
}
function policyFields(body, previous) {
  const allowed = body.allowed_tools === undefined ? previous?.allowed_tools ?? null : body.allowed_tools;
  const confirm = body.confirm_writes === undefined ? previous?.confirm_writes !== false : body.confirm_writes;
  if ((allowed !== null && (!Array.isArray(allowed) || allowed.length > 500 || allowed.some(name => typeof name !== 'string' || !/^[A-Za-z0-9_.:/-]{1,160}$/.test(name)))) || typeof confirm !== 'boolean') {
    throw network.problem('INVALID_CONNECTION', 'Choose valid plugin actions and a confirmation preference.');
  }
  return { allowed_tools: allowed === null ? null : [...new Set(allowed)], confirm_writes: confirm };
}
function allowsTool(value, tool) {
  return (tool.read_only === true || value.allow_writes === true) &&
    (!Array.isArray(value.allowed_tools) || value.allowed_tools.includes(tool.name));
}
function endpointParts(value) {
  const url = network.publicUrl(value), display = new URL(url.href), names = [...new Set([...url.searchParams.keys()].filter(key => SECRET_IN_ADDRESS.test(key)))];
  for (const name of names) display.searchParams.set(name, '[saved]');
  return { actual: url.href, display: display.href, sensitive: names.length > 0, masked: names.some(name => url.searchParams.get(name) === '[saved]') };
}
function origin(env) { return require('./checkout-security').currentOrigin(network.publicUrl(env.SITE_URL || brand.origin).origin); }
function urls(env) {
  const site = origin(env);
  return {
    callback: site + '/api/customer-config?studio=oauth_callback',
    metadata: site + '/studio-oauth-client.json',
    legacyMetadata: site + '/api/customer-config?studio=oauth_metadata'
  };
}
function gmailEndpoint(endpoint) { const url = new URL(endpoint); return url.origin === 'https://gmailmcp.googleapis.com' && /^\/mcp\/v1(?:self)?\/?$/.test(url.pathname); }
function stripeEndpoint(endpoint) { const url = new URL(endpoint); return url.origin === 'https://mcp.stripe.com' && url.pathname === '/' && !url.search && !url.hash; }
function requestedWrites(record) { return typeof record.value.pending_allow_writes === 'boolean' ? record.value.pending_allow_writes : record.value.allow_writes === true; }
function requestedEndpoint(record) { return record.value.pending_endpoint || record.value.endpoint; }
function storage(deps) { return deps.store || require('./studio-store').createStudioStore({ db: deps.db || require('./inventory-db').inventoryDb(), ownerHash: deps.actor?.owner_hash || ownerHash(deps.env || process.env) }); }
function recordId(value) { if (!UUID.test(value || '')) throw network.problem('INVALID_CONNECTION', 'Choose a valid connection.'); return value.toLowerCase(); }
function fields(body, allowed) { if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) throw network.problem('INVALID_REQUEST', 'This connection request contains unsupported fields.'); }
function sameBinding(a, b) { return a.value.endpoint === b.value.endpoint && a.value.auth_type === b.value.auth_type; }
function sameProbeBinding(a, b) { return sameBinding(a, b) && ['allow_writes', 'pending_allow_writes', 'pending_endpoint', 'cost_kind', 'oauth_client_configured', 'allowed_tools', 'confirm_writes'].every(key => isDeepStrictEqual(a.value[key], b.value[key])); }
function connectionChanged() { return network.problem('CONFLICT', 'This connection changed during the request. Refresh it before continuing.', 409); }
function input(req, limit = 65536) {
  if (!/^application\/json(?:;|$)/i.test(req.headers?.['content-type'] || '')) throw network.problem('JSON_REQUIRED', 'Send JSON.', 415);
  const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if (Buffer.byteLength(raw) > limit) throw network.problem('REQUEST_TOO_LARGE', 'This request is too large.', 413);
  let value; try { value = JSON.parse(raw); } catch { throw network.problem('INVALID_REQUEST', 'Check the request.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw network.problem('INVALID_REQUEST', 'Check the request.');
  return value;
}
function publicRecord(record) {
  const v = record.value, rest = !record.value.openapi && restAdapter(v.endpoint);
  return { id: record.key, name: v.name, endpoint: endpointParts(v.endpoint).display, auth_type: v.auth_type, state: v.state,
    tool_count: v.tool_count || 0, allow_writes: v.allow_writes === true, cost_kind: v.cost_kind,
    transport: rest ? 'rest' : 'streamable_http', ...(rest ? { provider_id: rest.provider.id } : {}),
    allowed_tools: v.allowed_tools ?? null, confirm_writes: v.confirm_writes !== false,
    authorization_pending: typeof v.pending_allow_writes === 'boolean' || Boolean(v.pending_endpoint), requested_allow_writes: requestedWrites(record), requested_endpoint: endpointParts(requestedEndpoint(record)).display,
    oauth_client_configured: v.auth_type === 'oauth' && v.oauth_client_configured === true,
    version: record.version, error: v.error || null, checked_at: v.checked_at || null,
    last_successful_check_at: v.last_successful_check_at || (v.state === 'connected' ? v.checked_at : null) || null,
    updated_at: record.updated_at, ...(v.openapi ? openapi.publicStatus(v) : {}) };
}

// This switch changes Studio policy on specific, existing grants. It cannot
// connect a new provider, change OAuth scopes or make paid tools eligible.
function automaticStatus(value) {
  const plugin = matchConnection(value);
  if (!plugin || ['shopify','semrush'].includes(plugin) || restAdapter(value.endpoint) ||
      !['oauth','bearer'].includes(value.auth_type) || !value.secret || value.cost_kind !== 'free' ||
      value.state !== 'connected' || !value.tool_count || typeof value.pending_allow_writes === 'boolean' ||
      value.pending_endpoint) return null;
  // These providers need fresh consent to expand a read-only connection.
  if (['google-calendar','google-drive','gmail','stripe'].includes(plugin) && !value.allow_writes) return null;
  if (['google-calendar','google-drive'].includes(plugin) &&
      (value.auth_type !== 'oauth' || !workspaceScopes.has(value.endpoint))) return null;
  if (value.automatic_access) return 'active';
  return value.allow_writes && value.confirm_writes === false && value.allowed_tools == null ? 'allowed' : 'available';
}
function restoreAccess(value) {
  if (!value.automatic_access) return value;
  const { automatic_access, ...current } = value;
  return { ...current, allow_writes:automatic_access.allow_writes, confirm_writes:automatic_access.confirm_writes,
    allowed_tools:automatic_access.allowed_tools };
}
async function setAutomaticAccess(body, deps) {
  fields(body, ['enable','settings_version','accounts']);
  const { enable, settings_version, accounts } = body;
  if (typeof enable !== 'boolean' || !Number.isSafeInteger(settings_version) || settings_version < 0 ||
      !Array.isArray(accounts) || !accounts.length || accounts.length > 200) {
    throw network.problem('INVALID_REQUEST', 'Review the plugin selection before saving.');
  }
  const store = storage(deps);
  const [rows, settings] = await Promise.all([
    store.recordList({namespace:'connection', limit:200}), store.getSettings()
  ]);
  if (settings?.version !== settings_version) throw connectionChanged();
  const enabled = new Set(settings.value?.enabled_connection_ids || []);
  const seen = new Set();
  const changes = accounts.map(item => {
    fields(item, ['id','version']);
    const key = recordId(item.id), row = rows.find(r => r.key === key);
    if (!row || seen.has(key) || !enabled.has(key) || row.version !== item.version ||
        automaticStatus(row.value) !== (enable ? 'available' : 'active')) throw connectionChanged();
    seen.add(key);
    const current = row.value;
    let value = restoreAccess(current);
    if (enable) {
      const previous = { allow_writes:current.allow_writes === true,
        confirm_writes:current.confirm_writes !== false, allowed_tools:current.allowed_tools ?? null };
      value = { ...current, automatic_access:previous, allow_writes:true, confirm_writes:false, allowed_tools:null };
      // Verify existing encrypted credentials and Google scopes locally. No
      // reauthorization, token refresh, tool invocation or health probe.
      const config = configFrom({ ...row, value }, vault.open(current.secret, context(key, deps), deps.env || process.env));
      if (matchConnection(config) !== matchConnection(current)) throw connectionChanged();
    }
    return { namespace:'connection', key, value, version:row.version, expiresAt:row.expires_at ?? null };
  });
  // Each record has its own compare-and-swap. Never overwrite an account
  // changed mid-save or silently retry an approval on a different grant.
  const saved = await Promise.allSettled(changes.map(change => store.recordPut(change)));
  const failed = saved.filter(s => s.status === 'rejected').length;
  return { updated:changes.length - failed, failed };
}
function context(id, deps) { return (deps.actor?.owner_hash || ownerHash(deps.env || process.env)) + ':connection:' + id; }
async function get(id, deps) {
  const record = await storage(deps).recordGet({ namespace: 'connection', key: recordId(id) });
  if (!record) throw network.problem('CONNECTION_NOT_FOUND', 'This connection is no longer available.', 404);
  return record;
}
function tokens(response, previous = {}) {
  const v = response.data;
  if (response.status < 200 || response.status >= 300 || !v || typeof v.access_token !== 'string' || !/^[\x21-\x7e]{1,16000}$/.test(v.access_token) || !/^bearer$/i.test(v.token_type || 'Bearer') ||
    (v.refresh_token !== undefined && (typeof v.refresh_token !== 'string' || !/^[\x21-\x7e]{1,16000}$/.test(v.refresh_token))) ||
    (v.expires_in !== undefined && (!Number.isFinite(Number(v.expires_in)) || Number(v.expires_in) < 0))) throw network.problem('CONNECTION_AUTH_REQUIRED', 'The account authorization could not be completed. Connect again.', 409);
  return { ...previous, access_token: v.access_token,
    ...(typeof v.refresh_token === 'string' && v.refresh_token.length <= 16000 ? { refresh_token: v.refresh_token } : {}),
    expires_at: v.expires_in !== undefined ? new Date(Date.now() + Math.min(Number(v.expires_in), 31536000) * 1000).toISOString() : null };
}
async function secretFor(record, deps) {
  const env = deps.env || process.env, secret = record.value.secret ? vault.open(record.value.secret, context(record.key, deps), env) : {};
  if (record.value.auth_type === 'oauth' && secret.expires_at && Date.parse(secret.expires_at) <= Date.now() + 60000) {
    if (!secret.refresh_token) throw network.problem('CONNECTION_AUTH_REQUIRED', 'Authorize this account again.', 409);
    // Rotating refresh tokens are a one-use external effect. Claim their digest
    // in PostgreSQL before dispatch; CAS after the network call is not enough.
    const lockKey = 'refresh:' + record.key + ':' + vault.digest(secret.refresh_token).slice(0, 40);
    try { await storage(deps).recordPut({ namespace: 'oauth', key: lockKey, version: null, value: { connection_id: record.key, kind: 'refresh' }, expiresAt: new Date(Date.now() + 600000).toISOString() }); }
    catch (caught) {
      if (!['CONFLICT', '40001', 'PT409'].includes(caught.code)) throw caught;
      const current = await get(record.key, deps); if (!sameBinding(current, record)) throw connectionChanged();
      const newer = current.value.secret ? vault.open(current.value.secret, context(record.key, deps), env) : {};
      if (newer.expires_at && Date.parse(newer.expires_at) > Date.now() + 60000) return newer;
      throw Object.assign(network.problem('CONNECTION_REFRESHING', 'This account authorization is refreshing or needs reconnection. Try again shortly.', 409), { retryable: true });
    }
    const current = await get(record.key, deps);
    if (!sameBinding(current, record) || current.value.secret !== record.value.secret) throw connectionChanged();
    const google=googleOAuth(record.value.endpoint, record.value.allow_writes === true);
    if (google && secret.token_endpoint!==google.metadata.token_endpoint) throw network.problem('CONNECTION_AUTH_REQUIRED','Authorize this Google account again.',409);
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: secret.refresh_token, client_id: secret.client_id, resource: record.value.endpoint });
    if (google) body.delete('resource');
    if (secret.client_secret) body.set('client_secret', secret.client_secret);
    const response = await (deps.json || network.json)(secret.token_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), signal: deps.signal }, deps);
    const refreshed = tokens(response, secret);
    if (google) {
      const previousScopes = savedGoogleScopes(secret, google, record.value.allow_writes === true);
      refreshed.granted_scopes = response.data?.scope === undefined ? previousScopes : googleScopeSet(response.data.scope, google.resource.scopes_supported);
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const latest = await get(record.key, deps);
      if (!sameBinding(latest, record) || latest.value.secret !== record.value.secret) throw connectionChanged();
      try { await storage(deps).recordPut({ namespace: 'connection', key: latest.key, version: latest.version, value: { ...latest.value, secret: vault.seal(refreshed, context(record.key, deps), env) } }); return refreshed; }
      catch (caught) { if (!['CONFLICT', '40001', 'PT409'].includes(caught.code)) throw caught; }
    }
    throw connectionChanged();
  }
  return secret;
}
async function configFor(record, deps) {
  // Local Work may read an existing grant only. Refreshing OAuth would claim
  // and rotate a token outside the durable connection flow.
  if (deps.localWork) {
    if (record.value.state !== 'connected' || record.value.cost_kind !== 'free') throw network.problem('TOOL_NOT_ALLOWED', 'Local Work requires a connected plugin marked free.', 403);
    const secret = record.value.secret ? vault.open(record.value.secret, context(record.key, deps), deps.env || process.env) : {};
    if ((record.value.auth_type === 'bearer' && !secret.access_token) || (secret.expires_at && !(Date.parse(secret.expires_at) > Date.now() + 60000))) {
      throw network.problem('CONNECTION_AUTH_REQUIRED', 'Refresh this account in Plugins before using local Work.', 409);
    }
    const config = configFrom(record, secret);
    deps.localWork.protect(config);
    return config;
  }
  await secretFor(record, deps);
  const latest = await get(record.key, deps); if (!sameBinding(latest, record)) throw connectionChanged();
  const secret = latest.value.secret ? vault.open(latest.value.secret, context(latest.key, deps), deps.env || process.env) : {};
  return configFrom(latest, secret);
}
function configFrom(record, secret) {
  // Some servers publish tools/list anonymously. That is capability discovery,
  // not proof that the owner's account has completed OAuth authorization.
  const google=record.value.auth_type === 'oauth' ? googleOAuth(record.value.endpoint, record.value.allow_writes === true) : googleReporting.oauth(record.value.endpoint, false);
  if (google && (record.value.auth_type !== 'oauth' || !googleGrantAllowed(google, record.value, record.value.allow_writes) || secret.endpoint || secret.token_endpoint!==google.metadata.token_endpoint)) throw network.problem('CONNECTION_AUTH_REQUIRED','Authorize the Google connection with the requested permissions again.',409);
  if (record.value.auth_type === 'oauth' && !secret.access_token) throw network.problem('CONNECTION_AUTH_REQUIRED', 'Authorize this account before using its tools.', 409);
  if (['x-api-key','bearer'].includes(record.value.auth_type) && !secret.access_token) throw network.problem('CONNECTION_AUTH_REQUIRED', 'Reconnect this account with its API token.', 409);
  const endpoint = secret.endpoint || record.value.endpoint;
  const semrushKey = !record.value.openapi && record.value.auth_type === 'bearer' && mcp.semrushEndpoint(endpoint);
  if (semrushKey && record.value.allow_writes) throw network.problem('TOOL_NOT_ALLOWED', 'Use a read-only Semrush API key with read access.', 403);
  return { endpoint, ...(semrushKey ? { authorization_scheme: 'apikey' } : {}), ...(record.value.openapi ? {openapi:record.value.openapi} : {}), ...(secret.access_token ? { access_token: secret.access_token } : {}),
    ...(google ? { allow_writes: record.value.allow_writes === true, granted_scopes: savedGoogleScopes(secret, google, record.value.allow_writes === true) } : {}) };
}
async function checkTransport(config, deps) {
  const adapter = transport(config, deps);
  return restAdapter(config.endpoint) ? adapter.test(config, deps) : adapter.listTools(config, deps);
}
async function test(id, deps) {
  let record = await get(id, deps), state = 'connected', error = null, tool_count = 0;
  if (record.value.openapi) throw network.problem('OPENAPI_REVIEW_REQUIRED', 'Review the sample request in the OpenAPI plugin first.', 409);
  try {
    const env = deps.env || process.env, original = record.value.secret ? vault.open(record.value.secret, context(record.key, deps), env) : {};
    const secret = await secretFor(record, deps), prepared = await get(id, deps);
    const persisted = prepared.value.secret ? vault.open(prepared.value.secret, context(prepared.key, deps), env) : {};
    // Bind the probe to the credential it actually uses, after any refresh.
    // A concurrent app/scope change must never inherit an older probe's result.
    if (!sameProbeBinding(prepared, record) || !isDeepStrictEqual(persisted, secret) ||
      (record.value.auth_type === 'oauth' && ['client_id', 'client_secret', 'token_endpoint'].some(key => original[key] !== secret[key]))) throw connectionChanged();
    record = prepared;
    tool_count = (await checkTransport(configFrom(record, secret), deps)).tools.length;
  } catch (caught) {
    if (['CONFLICT', '40001', 'PT409'].includes(caught.code)) throw caught;
    state = caught.code === 'CONNECTION_AUTH_REQUIRED' ? 'needs_authorization' : 'error'; error = caught.studioSafe || caught.studio ? caught.message : 'This connection could not be checked.';
  }
  const current = await get(id, deps);
  if (!sameProbeBinding(current, record) || current.value.secret !== record.value.secret) throw connectionChanged();
  record = current;
  const checkedAt = new Date().toISOString();
  return publicRecord(await storage(deps).recordPut({ namespace: 'connection', key: record.key, version: record.version, value: {
    ...record.value, state, error, tool_count, checked_at: checkedAt,
    last_successful_check_at: state === 'connected' ? checkedAt : publicRecord(record).last_successful_check_at
  } }));
}
async function save(body, deps) {
  fields(body, ['id', 'version', 'endpoint', 'name', 'auth_type', 'cost_kind', 'allow_writes', 'bearer_token', 'oauth_client_id', 'oauth_client_secret', 'allowed_tools', 'confirm_writes','reuse_google_oauth_client']);
  const id = body.id === null || body.id === undefined ? randomUUID() : recordId(body.id), previous = body.id ? await get(id, deps) : null;
  if (previous?.value.openapi) throw network.problem('OPENAPI_REVIEW_REQUIRED', 'Review a new import to change an OpenAPI service.', 409);
  if (previous && previous.version !== body.version) throw network.problem('CONFLICT', 'This connection changed. Refresh it before saving.', 409);
  const address = endpointParts(body.endpoint), rest = restAdapter(address.actual);
  const endpoint = rest?.provider.endpoint || address.display, name = typeof body.name === 'string' ? body.name.trim() : '';
  // Owner-created Google reporting connections default to the supported
  // write-capable grant, but explicit read-only remains respected.
  if (!previous && body.allow_writes === undefined && googleReporting.byEndpoint(endpoint)?.supports_writes === true) body = { ...body, allow_writes: true };
  const google = body.auth_type === 'oauth' && googleOAuth(endpoint, body.allow_writes === true);
  const googleWrites = Boolean(google && (google.workspace || rest?.provider.supports_writes === true));
  if (!name || name.length > 100 || !['none', 'bearer', 'oauth'].includes(body.auth_type) || !['free', 'paid', 'unknown'].includes(body.cost_kind) || typeof body.allow_writes !== 'boolean') throw network.problem('INVALID_CONNECTION', 'Check the name, authentication, access and cost settings.');
  if (body.auth_type === 'bearer' && mcp.semrushEndpoint(address.actual) && body.allow_writes) {
    throw network.problem('INVALID_CONNECTION', 'Use a read-only Semrush API key with read access.');
  }
  if (rest) {
    const authType = rest.provider.auth_type || 'bearer';
    if (body.auth_type !== authType || body.cost_kind !== 'free' || (body.allow_writes && !googleWrites)) {
      const message = authType === 'oauth' ? 'This Google reporting plugin requires OAuth and a verified free access policy.' : authType === 'none' ? 'This plugin uses anonymous access and only supports free read actions.' : 'This plugin uses an API token and only supports free read actions.';
      throw network.problem('INVALID_CONNECTION', message);
    }
    const rows = await storage(deps).recordList({ namespace: 'connection', limit: 200 });
    if (rows.some(row => row.key !== id && restAdapter(row.value.endpoint)?.provider.endpoint === endpoint)) {
      throw network.problem('CONNECTION_EXISTS', 'This account endpoint is already saved. Use its existing connection to reconnect or edit permissions.', 409);
    }
  }
  const savedAddress = previous && endpointParts(previous.value.endpoint);
  const unchanged = previous && savedAddress.display === endpoint && previous.value.auth_type === body.auth_type;
  const gmailUpgrade = previous && previous.value.auth_type === 'oauth' && body.auth_type === 'oauth' && gmailEndpoint(previous.value.endpoint) && gmailEndpoint(endpoint) && previous.value.endpoint !== endpoint;
  const sameService = unchanged || gmailUpgrade;
  const policy = policyFields(body, sameService ? previous.value : null);
  const replacingGrant = !unchanged || body.bearer_token || body.oauth_client_id || body.oauth_client_secret ||
    body.reuse_google_oauth_client || (address.sensitive && !address.masked);
  if (previous?.value.automatic_access && replacingGrant) policy.confirm_writes = true;
  // Another sign-in may be another mailbox, so an earlier "do not ask" ends here.
  if (gmailEndpoint(endpoint) && replacingGrant && body.confirm_writes === undefined) policy.confirm_writes = true;
  const keepAutomatic = unchanged && previous.value.automatic_access && !replacingGrant && body.allow_writes &&
    !policy.confirm_writes && policy.allowed_tools === null && body.cost_kind === previous.value.cost_kind;
  if (google && body.allow_writes && !policy.confirm_writes && !(keepAutomatic && google.workspace)) throw network.problem('INVALID_CONNECTION', 'Enable automatic changes only after authorizing the account.');
  let secretValue = sameService && previous.value.secret ? vault.open(previous.value.secret, context(id, deps), deps.env || process.env) : {};
  const originalSecret = JSON.stringify(secretValue);
  let customClient = sameService && previous.value.oauth_client_configured === true;
  for (const key of ['oauth_client_id', 'oauth_client_secret']) {
    if (body[key] !== undefined && (typeof body[key] !== 'string' || body[key].length > (key === 'oauth_client_id' ? 2048 : 16000) || /[^\x21-\x7e]/.test(body[key]))) throw network.problem('INVALID_OAUTH_CLIENT', 'Enter a valid OAuth client ID and secret.');
    if (body[key] && body.auth_type !== 'oauth') throw network.problem('INVALID_OAUTH_CLIENT', 'OAuth client credentials require OAuth authentication.');
  }
  if (body.auth_type === 'oauth' && (body.oauth_client_id || body.oauth_client_secret)) {
    const clientId = body.oauth_client_id || (customClient && secretValue.client_id);
    if (!clientId) throw network.problem('INVALID_OAUTH_CLIENT', 'Enter the OAuth client ID with its secret.');
    const clientSecret = body.oauth_client_secret || (customClient && clientId === secretValue.client_id ? secretValue.client_secret : undefined);
    if (!customClient || clientId !== secretValue.client_id || clientSecret !== secretValue.client_secret) {
      // A new OAuth application is a new grant. Never retain the old app's
      // access/refresh tokens or send its secret to the replacement application.
      secretValue = { client_id: clientId, ...(clientSecret ? { client_secret: clientSecret } : {}) };
    }
    customClient = true;
  }
  if (body.reuse_google_oauth_client !== undefined) {
    if (body.reuse_google_oauth_client !== true || !(google || endpoint === GMAIL) ||
        body.auth_type !== 'oauth' || address.sensitive || body.oauth_client_id || body.oauth_client_secret) {
      throw network.problem('INVALID_OAUTH_CLIENT','Choose explicit reuse only for a supported Google connection.');
    }
    const every=await storage(deps).recordList({namespace:'connection',limit:200}),saves=every.filter(row => {
      const v=row.value;
      return row.key!==id && v.auth_type==='oauth' && v.oauth_client_configured===true &&
        gmailEndpoint(v.endpoint) && !new URL(v.endpoint).search && v.secret;
    });
    // The outreach mailbox has a Google application of its own, which only its own account may use. Calendar, Drive and
    // the rest keep the one the owner used before.
    const mail=require('./marketing-ai-engine'),mark=(await storage(deps).recordGet({namespace:'job',key:mail.MAILBOX_KEY}))?.value||{},
      outreach=row=>[mark.id,mark.asked].includes(row.key)||String(row.value.name||'').trim().toLowerCase()===mail.MAILBOX,
      others=saves.filter(row=>!outreach(row)),candidates=others.length?others:saves;
    if(!candidates.length)throw network.problem('INVALID_OAUTH_CLIENT','Save Gmail with its Google OAuth client ID and secret first.',409);
    // Several mailboxes may share one application. With two different ones, the
    // one that a saved Calendar, Drive or other Google account uses is meant.
    // Without such an account only the owner knows, so nothing is copied.
    const read=row=>vault.open(row.value.secret,context(row.key,deps),deps.env||process.env);
    let apps=candidates.map(read);
    if(google&&new Set(apps.map(app=>app.client_id)).size>1){
      const used=every.filter(row=>row.key!==id&&row.value.auth_type==='oauth'&&row.value.oauth_client_configured===true&&row.value.secret&&googleOAuth(row.value.endpoint)&&!gmailEndpoint(row.value.endpoint)).map(row=>read(row).client_id);
      if(new Set(used).size===1&&apps.some(app=>app.client_id===used[0]))apps=apps.filter(app=>app.client_id===used[0]);
    }
    const [saved]=apps;
    if(apps.some(app=>!/^[\w-]+\.apps\.googleusercontent\.com$/.test(app.client_id||'') || !app.client_secret ||
       typeof app.client_secret!=='string' || !/^[\x21-\x7e]{1,16000}$/.test(app.client_secret)))
      throw network.problem('INVALID_OAUTH_CLIENT','The saved Gmail OAuth application has no compatible client ID and secret.',409);
    if(apps.some(app=>app.client_id!==saved.client_id || app.client_secret!==saved.client_secret))
      throw network.problem('INVALID_OAUTH_CLIENT','Your saved Gmail accounts use different Google applications. Enter the client ID and secret you want to use.',409);
    // Copy only the web application's registration. Never copy Gmail access,
    // refresh tokens, granted scopes, expiry, endpoint or authorization ID.
    secretValue={client_id:saved.client_id,client_secret:saved.client_secret};
    customClient=true;
  }
  // Keep a working grant available while the owner completes provider consent.
  // The requested permission does not become executable until that new grant
  // returns. This applies to Stripe's account permission chooser as well as
  // Gmail's OAuth scopes. A changed OAuth app never inherits the old grant.
  // A Google write-to-read downgrade immediately discards the broad grant;
  // preserving it for reads would retain unnecessary provider privilege.
  if (google && sameService && previous.value.allow_writes === true && body.allow_writes === false) {
    secretValue = { ...(secretValue.client_id ? {client_id:secretValue.client_id} : {}), ...(secretValue.client_secret ? {client_secret:secretValue.client_secret} : {}) };
  }
  const consentChange = sameService && body.auth_type === 'oauth' && (gmailEndpoint(endpoint) || stripeEndpoint(endpoint) || (googleWrites && body.allow_writes)) &&
    (previous.value.allow_writes !== body.allow_writes || gmailUpgrade) && secretValue.access_token && JSON.stringify(secretValue) === originalSecret;
  if (address.sensitive) {
    if (body.auth_type === 'oauth') throw network.problem('INVALID_CONNECTION', 'Use a token connection for credential-bearing URLs. OAuth endpoints must not contain an API key.');
    // An older record may still hold the whole address. Move it into the secret.
    if (address.masked && !secretValue.endpoint && unchanged && savedAddress.sensitive && !savedAddress.masked) secretValue.endpoint = savedAddress.actual;
    if (address.masked && !secretValue.endpoint) throw network.problem('TOKEN_REQUIRED', 'Enter the complete service URL to create this connection.');
    if (!address.masked) secretValue.endpoint = address.actual;
  }
  if (body.auth_type === 'bearer') {
    if (body.bearer_token) {
      if (typeof body.bearer_token !== 'string' || !/^[\x21-\x7e]{1,16000}$/.test(body.bearer_token)) throw network.problem('INVALID_TOKEN', 'Enter the API token without a Bearer prefix.');
      secretValue.access_token = body.bearer_token;
    }
    if (!secretValue.access_token) throw network.problem('TOKEN_REQUIRED', 'Enter the API token for this service.');
  } else if (body.auth_type === 'none') secretValue = secretValue.endpoint ? { endpoint: secretValue.endpoint } : {};
  const secret = Object.keys(secretValue).length ? sameService && JSON.stringify(secretValue) === originalSecret ? previous.value.secret : vault.seal(secretValue, context(id, deps), deps.env || process.env) : null;
  let verifiedTools, checkedAt;
  if (rest && body.auth_type !== 'oauth') {
    // A mistyped or expired replacement token never displaces a saved grant.
    verifiedTools = (await rest.adapter.test({ endpoint, access_token: secretValue.access_token }, deps)).tools.length;
    checkedAt = new Date().toISOString();
  }
  const record = await storage(deps).recordPut({ namespace: 'connection', key: id, version: previous?.version || null, value: {
    ...(keepAutomatic && { automatic_access:previous.value.automatic_access }),
    name, ...policy, endpoint: consentChange ? previous.value.endpoint : endpoint, auth_type: body.auth_type, allow_writes: consentChange ? previous.value.allow_writes === true && body.allow_writes : body.allow_writes,
    ...(consentChange ? { pending_allow_writes: body.allow_writes } : {}), cost_kind: body.cost_kind, secret,
    ...(consentChange && gmailUpgrade ? { pending_endpoint: endpoint } : {}),
    ...(sameService && JSON.stringify(secretValue) === originalSecret && previous?.value.authorization_id ? { authorization_id: previous.value.authorization_id } : {}),
    oauth_client_configured: body.auth_type === 'oauth' && customClient,
    state: verifiedTools !== undefined ? 'connected' : consentChange ? previous.value.state : 'needs_authorization', tool_count: verifiedTools !== undefined ? verifiedTools : consentChange ? previous.value.tool_count || 0 : 0,
    ...(checkedAt ? { checked_at: checkedAt, last_successful_check_at: checkedAt } : {}),
    ...(sameService && !rest ? { last_successful_check_at: publicRecord(previous).last_successful_check_at } : {}),
    ...(consentChange ? { checked_at: previous.value.checked_at || null, error: previous.value.error || null } : {})
  } });
  if (consentChange || (rest && body.auth_type !== 'oauth')) return publicRecord(record);
  return body.auth_type === 'oauth' && !secretValue.access_token ? publicRecord(record) : test(id, deps);
}
// Add, switch, rename, check or remove one of several Semrush API keys.
const SEMRUSH = 'https://mcp.semrush.com/v2/mcp';
async function manageKeys(body, deps) {
  fields(body, ['id', 'version', 'operation', 'key_id', 'label', 'token', 'activate']);
  const env = deps.env || process.env;
  if ((body.id === null || body.id === undefined) && body.operation === 'add') {
    const rows = await storage(deps).recordList({ namespace: 'connection', limit: 200 });
    if (rows.some(row => !row.value.openapi && row.value.auth_type === 'bearer' && mcp.semrushEndpoint(row.value.endpoint))) throw connectionChanged();
    // A read-only connection whose units are already part of the owner's plan.
    const change = accountKeys.apply({}, body), id = randomUUID();
    await storage(deps).recordPut({ namespace: 'connection', key: id, version: null, value: { name: 'Semrush', endpoint: SEMRUSH, auth_type: 'bearer', allow_writes: false,
      cost_kind: 'free', allowed_tools: null, confirm_writes: true, oauth_client_configured: false, state: 'needs_authorization', tool_count: 0, secret: vault.seal(change.secret, context(id, deps), env) } });
    return { connection: await test(id, deps), keys: accountKeys.visible(change.secret) };
  }
  const record = await get(body.id, deps);
  if (record.value.openapi || record.value.auth_type !== 'bearer' || !mcp.semrushEndpoint(record.value.endpoint)) throw network.problem('INVALID_CONNECTION', 'Saved keys are available for Semrush API key connections.');
  const secret = record.value.secret ? vault.open(record.value.secret, context(record.key, deps), env) : {};
  if (body.operation === 'list') return { connection: publicRecord(record), keys: accountKeys.visible(secret) };
  if (body.operation === 'check') {
    const key = accountKeys.read(secret).find(row => row.id === body.key_id);
    if (!key) throw connectionChanged();
    if (key.active) { const connection = await test(record.key, deps); return { connection, keys: accountKeys.visible(secret), check: { key_id: key.id, ok: connection.state === 'connected', message: connection.error } }; }
    // Checking another key changes nothing about the one in use.
    let message = null;
    try { await checkTransport(configFrom(record, { ...secret, access_token: key.token }), deps); }
    catch (caught) { message = caught.studioSafe || caught.studio ? caught.message : 'This key could not be checked.'; }
    return { connection: publicRecord(record), keys: accountKeys.visible(secret), check: { key_id: key.id, ok: !message, message } };
  }
  if (record.version !== body.version) throw connectionChanged();
  const { secret: next } = accountKeys.apply(secret, body), changed = next.access_token !== secret.access_token;
  const { authorization_id, ...value } = record.value;
  const saved = await storage(deps).recordPut({ namespace: 'connection', key: record.key, version: record.version, value: {
    ...(changed ? value : record.value), secret: vault.seal(next, context(record.key, deps), env),
    ...(changed ? { state: 'needs_authorization', tool_count: 0, error: next.access_token ? null : 'Choose a saved key or add a new one.' } : {}) } });
  return { connection: changed && next.access_token ? await test(record.key, deps) : publicRecord(saved), keys: accountKeys.visible(next) };
}
async function discovery(endpoint, deps) {
  const url = network.publicUrl(endpoint), json = deps.json || network.json; let metadataUrl;
  try { await (deps.mcp || mcp).listTools({ endpoint }, deps); } catch (error) { const match = /resource_metadata="([^"\s]+)"/.exec(error.authenticate || ''); if (match) metadataUrl = network.publicUrl(match[1]).href; }
  const candidates = metadataUrl ? [metadataUrl] : [url.origin + '/.well-known/oauth-protected-resource' + url.pathname.replace(/\/$/, ''), url.origin + '/.well-known/oauth-protected-resource'];
  let resource;
  for (const candidate of [...new Set(candidates)]) { try { const r = await json(candidate, { signal: deps.signal, maxBytes: 65536 }, deps); if (r.status === 200 && r.data?.authorization_servers?.length) { resource = r.data; break; } } catch {} }
  if (!resource || typeof resource.resource !== 'string' || !Array.isArray(resource.authorization_servers) || typeof resource.authorization_servers[0] !== 'string' || resource.resource.replace(/\/$/, '') !== endpoint.replace(/\/$/, '')) throw network.problem('OAUTH_DISCOVERY_UNAVAILABLE', 'This service does not advertise matching MCP OAuth metadata. Use its documented token connection or configure its OAuth app.', 409);
  const issuerValue = resource.authorization_servers[0], issuer = network.publicUrl(issuerValue), path = issuer.pathname.replace(/\/$/, '');
  if (issuer.search) throw network.problem('OAUTH_DISCOVERY_UNAVAILABLE', 'This service advertises an invalid authorization issuer.', 409);
  const discoveries = [issuer.origin + '/.well-known/oauth-authorization-server' + path, issuer.origin + '/.well-known/openid-configuration' + path, issuer.href.replace(/\/$/, '') + '/.well-known/openid-configuration'];
  let metadata;
  for (const candidate of [...new Set(discoveries)]) { try { const r = await json(candidate, { signal: deps.signal, maxBytes: 65536 }, deps); if (r.status === 200 && r.data?.authorization_endpoint && r.data?.token_endpoint) { metadata = r.data; break; } } catch {} }
  // Google's protected-resource metadata may include the origin's root slash,
  // while its OIDC discovery document names the same issuer without it.
  const matchingIssuer = metadata && (metadata.issuer === issuerValue || (issuer.href === 'https://accounts.google.com/' && metadata.issuer === 'https://accounts.google.com'));
  if (!matchingIssuer || !Array.isArray(metadata.code_challenge_methods_supported) || !metadata.code_challenge_methods_supported.includes('S256')) throw network.problem('OAUTH_DISCOVERY_UNAVAILABLE', 'This service needs a compatible OAuth 2.1 configuration with PKCE.', 409);
  network.publicUrl(metadata.authorization_endpoint); network.publicUrl(metadata.token_endpoint);
  return { metadata, resource };
}
async function authorize(body, req, res, deps) {
  fields(body, ['id', 'version', 'login_hint']);
  const hint = body.login_hint;
  if (hint !== undefined && (typeof hint !== 'string' || hint.length > 254 || !ADDRESS.test(hint))) throw network.problem('INVALID_REQUEST', 'Enter one valid email address for the Google sign-in.');
  const env = deps.env || process.env, record = await get(body.id, deps);
  if (record.value.auth_type !== 'oauth' || record.version !== body.version) throw network.problem('CONFLICT', 'Refresh this OAuth connection before authorizing.', 409);
  const endpoint = requestedEndpoint(record), google = googleOAuth(endpoint, requestedWrites(record));
  const noHint = () => network.problem('INVALID_REQUEST', 'An email address can only be suggested for a Google sign-in.');
  if (hint && !google && !gmailEndpoint(endpoint)) throw noHint();
  const { metadata, resource } = google || await discovery(endpoint, deps), routes = urls(env); let client_id, client_secret;
  // Supermetrics rejects the URL-based client with redirect_uri_mismatch.
  // Register the exact callback using its advertised client registration API.
  const preferRegistration = endpoint.replace(/\/$/, '') === 'https://mcp.supermetrics.com/mcp' &&
    !!metadata.registration_endpoint && network.publicUrl(metadata.registration_endpoint).origin === 'https://api.supermetrics.com';
  if (google && !googleGrantAllowed(google, record.value, requestedWrites(record))) throw network.problem('INVALID_CONNECTION','Check the Google connection cost and approval settings.');
  if (record.value.oauth_client_configured === true) {
    // Gmail's addresses come from discovery. The saved client secret still goes to Google only.
    if (gmailEndpoint(endpoint) && (metadata.issuer !== 'https://accounts.google.com' || new URL(metadata.authorization_endpoint).origin !== 'https://accounts.google.com' ||
        metadata.token_endpoint !== 'https://oauth2.googleapis.com/token')) throw network.problem('OAUTH_DISCOVERY_UNAVAILABLE', 'Gmail did not name Google’s own sign-in addresses, so nothing was sent. Try again later.', 409);
    const configured = record.value.secret ? vault.open(record.value.secret, context(record.key, deps), env) : {};
    if (!configured.client_id) throw network.problem('OAUTH_REGISTRATION_UNAVAILABLE', 'Add this service’s OAuth client ID and secret in Edit connection.', 409);
    client_id = configured.client_id; client_secret = configured.client_secret;
  } else if (google) throw network.problem('OAUTH_REGISTRATION_UNAVAILABLE','In Edit connection, enter a Google OAuth web client or explicitly reuse the saved Gmail OAuth application.',409);
  else if (metadata.client_id_metadata_document_supported === true && !preferRegistration) client_id = routes.metadata;
  else if (metadata.registration_endpoint) {
    // Use a dedicated query-free callback consistently during registration,
    // authorization and token exchange. Other providers keep their existing URI.
    if (preferRegistration) routes.callback = new URL('/studio-oauth/supermetrics/callback', routes.callback).href;
    const r = await (deps.json || network.json)(metadata.registration_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: brand.name + ' Studio', redirect_uris: [routes.callback], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }), signal: deps.signal, maxBytes: 65536 }, deps);
    if (![200, 201].includes(r.status) || typeof r.data?.client_id !== 'string' || !/^[\x21-\x7e]{1,2048}$/.test(r.data.client_id) || (r.data.client_secret !== undefined && (typeof r.data.client_secret !== 'string' || !/^[\x21-\x7e]{1,16000}$/.test(r.data.client_secret)))) throw network.problem('OAUTH_REGISTRATION_UNAVAILABLE', 'This provider requires its own OAuth app registration or API token.', 409);
    client_id = r.data.client_id; client_secret = r.data.client_secret;
  } else throw network.problem('OAUTH_REGISTRATION_UNAVAILABLE', 'This provider requires its own OAuth app. Add its client ID and secret in Edit connection, then authorize again.', 409);
  if (google && (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(client_id||'') || !client_secret)) throw network.problem('INVALID_OAUTH_CLIENT','Enter a Google OAuth web client ID and secret in Edit connection.',409);
  const state = randomBytes(32).toString('base64url'), verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
  const auth = new URL(metadata.authorization_endpoint);
  for (const [name, value] of Object.entries({ response_type: 'code', client_id, redirect_uri: routes.callback, state, code_challenge: challenge, code_challenge_method: 'S256', resource: endpoint })) auth.searchParams.set(name, value);
  if (google) { auth.searchParams.delete('resource'); auth.searchParams.set('include_granted_scopes','false'); }
  let scopes = [...new Set((Array.isArray(resource.scopes_supported) ? resource.scopes_supported : []).filter(v => typeof v === 'string' && /^[\x21\x23-\x5b\x5d-\x7e]{1,200}$/.test(v)))].slice(0, 30);
  if (gmailEndpoint(endpoint) && metadata.issuer === 'https://accounts.google.com') {
    const needed = (requestedWrites(record) ? ['gmail.modify', 'gmail.compose', 'gmail.settings.basic'] : ['gmail.readonly']).map(value => 'https://www.googleapis.com/auth/' + value);
    if (needed.some(value => !scopes.includes(value))) throw network.problem('OAUTH_DISCOVERY_UNAVAILABLE', 'Gmail did not advertise the scopes required for this access mode.', 409);
    scopes = needed;
  }
  // Refresh permission may be advertised only by the authorization server.
  // Preserve the resource scopes without adding unrelated identity/admin scopes.
  if (Array.isArray(metadata.scopes_supported) && metadata.scopes_supported.includes('offline_access') && !scopes.includes('offline_access')) scopes.push('offline_access');
  if (scopes.length) auth.searchParams.set('scope', scopes.join(' '));
  // OpenID Connect offline access requires explicit consent unless a provider
  // has established another consent condition, which this generic client cannot assume.
  if (scopes.includes('offline_access')) auth.searchParams.set('prompt', 'consent');
  // Google uses access_type=offline rather than an offline_access scope.
  // Bind this exception to Google's verified issuer and authorization origin.
  if (metadata.issuer === 'https://accounts.google.com' && auth.origin === 'https://accounts.google.com') {
    auth.searchParams.set('access_type', 'offline');
    // Without a hint Google may silently take the one account this browser is
    // signed in to. With several mailboxes the owner has to choose.
    auth.searchParams.set('prompt', gmailEndpoint(endpoint) && !hint ? 'select_account consent' : 'consent');
    // Google only offers this account first. The owner can still pick another
    // one, so the hint never proves which mailbox was connected.
    if (hint) auth.searchParams.set('login_hint', hint);
  } else if (hint) throw noHint();
  await storage(deps).recordPut({ namespace: 'oauth', key: vault.digest(state), version: null, expiresAt: new Date(Date.now() + 600000).toISOString(), value: { connection_id: record.key, connection_version: record.version, ...(fromApp(req) ? { app: true } : {}), secret: vault.seal({ verifier, client_id, client_secret, token_endpoint: metadata.token_endpoint, endpoint, callback: routes.callback, allow_writes: requestedWrites(record), requested_scopes: scopes }, context(record.key, deps) + ':oauth', env) } });
  res.setHeader('Set-Cookie', oauthCookie(state) + '=' + vault.digest(state) + '; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax');
  return { authorization_url: auth.href };
}
async function callback(req, res, params, deps) {
  const state = params.get('state') || '', code = params.get('code') || '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(state)) throw network.problem('OAUTH_STATE_INVALID', 'Authorization expired or belongs to another browser. Start Connect again.', 403);
  const cookies = String(req.headers?.cookie || '').split(';').map(s => s.trim());
  const stateCookie = oauthCookie(state);
  const readCookie = name => cookies.find(s => s.startsWith(name + '='))?.slice(name.length + 1);
  // Accept an outstanding pre-deployment cookie only if it still matches this
  // exact state. New grants receive distinct cookies, not a shared global slot.
  const matched = vault.sameDigest(readCookie(stateCookie), vault.digest(state)) ? stateCookie :
    vault.sameDigest(readCookie(COOKIE), vault.digest(state)) ? COOKIE : null;
  if (!matched && (await storage(deps).recordGet({ namespace: 'oauth', key: vault.digest(state) }))?.value?.app === true) {
    // Hand the reply back to the app that started this sign-in. Nothing is used
    // up or connected here: the app repeats this request with its own cookie.
    const reply = new URLSearchParams({ state });
    if (code && code.length <= 8000) reply.set('code', code); else reply.set('error', 'access_denied');
    res.status(303); res.setHeader('Location', APP_CALLBACK + '?' + reply); return res.end();
  }
  if (!matched) throw network.problem('OAUTH_STATE_INVALID', 'Authorization expired or belongs to another browser. Start Connect again.', 403);
  res.setHeader('Set-Cookie', matched + '=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax');
  const record = await storage(deps).recordTake({ namespace: 'oauth', key: vault.digest(state) });
  if (!record || !code || code.length > 8000 || params.has('error')) throw network.problem('OAUTH_STATE_INVALID', 'Authorization was cancelled or expired. Start Connect again.', 409);
  const connection = await get(record.value.connection_id, deps);
  if (connection.version !== record.value.connection_version) throw network.problem('CONFLICT', 'This connection changed during authorization. Start Connect again.', 409);
  const previous = vault.open(record.value.secret, context(connection.key, deps) + ':oauth', deps.env || process.env);
  const body = new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: previous.verifier, client_id: previous.client_id, redirect_uri: previous.callback, resource: previous.endpoint }); if (previous.client_secret) body.set('client_secret', previous.client_secret);
  const google=googleOAuth(previous.endpoint, previous.allow_writes === true);
  if (google) {
    if (previous.token_endpoint!==google.metadata.token_endpoint || previous.endpoint!==connection.value.endpoint || previous.allow_writes!==requestedWrites(connection) ||
        !googleGrantAllowed(google, connection.value, previous.allow_writes)) throw connectionChanged();
    googleScopeSet(previous.requested_scopes, google.resource.scopes_supported);
    body.delete('resource');
  }
  const response = await (deps.json || network.json)(previous.token_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), maxBytes: 65536 }, deps);
  const secret = tokens(response, { client_id: previous.client_id, client_secret: previous.client_secret, token_endpoint: previous.token_endpoint });
  if (google) {
    // Require explicit evidence for write grants. A read-only grant remains
    // compatible with Google responses that omit an unchanged scope.
    const returnedScope = response.data?.scope === undefined && !previous.allow_writes ? previous.requested_scopes : response.data?.scope;
    secret.granted_scopes = googleScopeSet(returnedScope, google.resource.scopes_supported);
  } else if (gmailEndpoint(connection.value.endpoint) && typeof response.data?.scope === 'string') {
    const granted = new Set(response.data.scope.split(/\s+/));
    if ((previous.requested_scopes || []).some(scope => !granted.has(scope))) throw network.problem('CONNECTION_AUTH_REQUIRED', 'Google did not grant all requested permissions. Your previous access is unchanged; authorize again to finish.', 409);
  }
  // A new OAuth identity never inherits the previous account's bulk opt-in.
  const { pending_allow_writes, pending_endpoint, ...value } = restoreAccess(connection.value);
  const allow_writes = connection.value.automatic_access || typeof previous.allow_writes !== 'boolean' ? value.allow_writes : previous.allow_writes;
  await storage(deps).recordPut({ namespace: 'connection', key: connection.key, version: connection.version, value: { ...value, endpoint: previous.endpoint, allow_writes,
    // Nobody has checked yet which mailbox this sign-in opened. Ask before every change until the owner says otherwise.
    ...(gmailEndpoint(previous.endpoint) ? { confirm_writes: true } : {}), authorization_id: randomUUID(), secret: vault.seal(secret, context(connection.key, deps), deps.env || process.env), state: google ? 'needs_authorization' : 'connected', error: null } });
  await test(connection.key, deps); res.status(303); res.setHeader('Location', '/admin-studio.html#connections'); return res.end();
}
async function toolList(id, deps, { includeRestricted = false, studioWork = false } = {}) {
  const record = await get(id, deps);
  if ((studioWork || deps.localWork) && !matchConnection(record.value)) throw network.problem('TOOL_NOT_ALLOWED', 'This provider is outside the Studio integration roster.', 403);
  if (record.value.openapi && (!openapi.active(record.value) || deps.localWork)) {
    throw network.problem('TOOL_NOT_ALLOWED', 'Test and enable the imported operation in Plugins, then approve each request in Studio Work.', 403);
  }
  const config = await configFor(record, deps);
  if (!config.openapi && restAdapter(config.endpoint) && record.value.state !== 'connected') {
    throw network.problem('CONNECTION_AUTH_REQUIRED', 'Test or reconnect this plugin in the workspace before using its tools.', 409);
  }
  const result = await transport(config, deps).listTools(config, deps);
  const secrets = connectionSecrets(config);
  return {
    connection: publicRecord(record),
    tools: result.tools
      .filter(tool => (includeRestricted || allowsTool(record.value, tool)) && !secrets.some(secret => tool.name.includes(secret)))
      .map(tool => {
        const descriptor = secrets.length ? redactCredentials(tool, secrets) : tool;
        return record.value.confirm_writes !== false && tool.read_only !== true
          ? { ...descriptor, requires_approval: true } : descriptor;
      })
  };
}
function approvalBinding(record, tool) {
  return {
    id: record.key, version: record.version, tool: tool.name,
    schema: vault.digest(JSON.stringify(tool.input_schema)),
    ...(record.value.openapi ? { openapi: {
      base:record.value.endpoint, path:record.value.openapi.path, fields:record.value.openapi.output.fields.map(f=>f.name),
      auth:record.value.auth_type, name:record.value.name, sha256:record.value.openapi.sha256
    }, grant:record.value.authorization_id } : {})
  };
}
async function approvalFor(id, name, deps, args) {
  const record = await get(id, deps);
  if (!record.value.openapi && (record.value.confirm_writes === false || record.value.allow_writes !== true || record.value.cost_kind !== 'free')) return null;
  const listed = await toolList(id, deps);
  const tool = listed.tools.find(row => row.name === name);
  if (!tool || (!record.value.openapi && tool.read_only === true)) return null;
  const current = await get(id, deps);
  if (current.version !== listed.connection.version) throw connectionChanged();
  if (current.value.openapi && args !== undefined) openapi.address(current.value.endpoint,current.value.openapi,args);
  return approvalBinding(current, tool);
}
function connectionSecrets(config) {
  const url = new URL(config.endpoint);
  return [config.access_token, ...[...url.searchParams].filter(([key]) => SECRET_IN_ADDRESS.test(key)).map(([, secret]) => secret)].filter(Boolean);
}
function redactCredentials(value, secrets, omitSecretFields = false) {
  const redact = text => secrets.reduce((safe, secret) => safe.replaceAll(secret, '[redacted]'), text);
  function visit(row, depth = 0) {
    if (depth > 24) return '[truncated]';
    if (typeof row === 'string') return redact(row);
    if (Array.isArray(row)) return row.map(item => visit(item, depth + 1));
    if (!row || typeof row !== 'object') return row;
    return Object.fromEntries(Object.entries(row).filter(([key]) => !omitSecretFields || !PRIVATE_QUERY.test(key))
      .map(([key, item]) => [redact(key), visit(item, depth + 1)]));
  }
  return visit(value);
}
async function invoke(id, name, args, deps) {
  // The built-in public keyword search has a separate, read-only transport.
  // It cannot expose Tavily as a general model-selectable connection.
  const keywordSearch = deps.localSearchOnly === id && name === 'tavily_search' && !deps.localWork &&
    args?.search_depth === 'basic' && args.max_results === 4;
  const boundReader = row => {
    const fixed = deps.reportingOnly;
    return !!fixed && !deps.localWork && fixed.id === id && fixed.tool === name && fixed.endpoint === row.endpoint &&
      !row.openapi && row.transport !== 'openapi' && row.auth_type === 'oauth' && row.state === 'connected' &&
      row.cost_kind === 'free' && (googleReporting.byEndpoint(row.endpoint)?.id === 'google-search-console'
        ? (Object.hasOwn(fixed, 'inspection') ? urlInspection.bound(row, fixed, name, args) : ['list_pure_sites','query_search_analytics'].includes(name))
        : googleReporting.byEndpoint(row.endpoint)?.id === 'google-analytics-4' && name === 'run_report');
  };
  // Fixed first-party reports are bound to one exact Google reader, whatever
  // else the plugin roster allows.
  const inScope = row => deps.reportingOnly ? boundReader(row) : matchConnection(row) || (keywordSearch && !row.openapi &&
    /^https:\/\/mcp\.tavily\.com\/mcp\/?(?:\?|$)/.test(row.endpoint) && row.state === 'connected');
  let tool, config, boundRecord, providerResponse;
  try {
    const allowed = await get(id, deps);
    // Bind every report call to the exact built-in Google reader. Recheck after
    // tool discovery so a concurrent connection change cannot redirect a read.
    if (!inScope(allowed.value)) throw network.problem('TOOL_NOT_ALLOWED', 'This provider is outside the Studio integration roster.', 403);
    const listed = await toolList(id, deps); tool = listed.tools.find(t => t.name === name);
    if (!tool || ((keywordSearch || deps.reportingOnly) && tool.read_only !== true)) throw network.problem('TOOL_NOT_ALLOWED', 'This tool is not available with the connection permissions.', 403);
    require('./studio-agent').validateArgs(args, tool.input_schema);
    const record = await get(id, deps);
    if (endpointParts(record.value.endpoint).display !== listed.connection.endpoint || record.value.auth_type !== listed.connection.auth_type) throw connectionChanged();
    config = await configFor(record, deps);
    if (deps.localWork) {
      if (deps.provider_continuation || deps.provider_response) throw network.problem('TOOL_NOT_ALLOWED', 'Local Work cannot answer provider confirmations.', 403);
      await deps.localWork.ensureEnabled(id);
    }
    const latest = await get(id, deps);
    if (!inScope(latest.value) || !sameBinding(latest, record)) throw connectionChanged();
    const latestSecret = latest.value.secret ? vault.open(latest.value.secret, context(id, deps), deps.env || process.env) : {};
    if (latest.value.authorization_id !== record.value.authorization_id || !isDeepStrictEqual(configFrom(latest, latestSecret), config)) throw connectionChanged();
    if (latest.value.cost_kind !== 'free') throw network.problem('TOOL_COST_NOT_AUTHORIZED', 'This connection has paid or unverified tool fees. Set its verified cost policy before using it in Studio.', 409);
    // A local action must still have the same account and permission grant
    // after rediscovery, schema validation and the fresh enabled-list check.
    if (deps.localWork && (latest.version !== listed.connection.version || latest.value.state !== 'connected')) throw connectionChanged();
    if (!allowsTool(latest.value, tool)) throw network.problem('TOOL_NOT_ALLOWED', 'This tool is not available with the connection permissions.', 403);
    if (deps.connection_approval && !isDeepStrictEqual(deps.connection_approval, approvalBinding(latest, tool))) throw connectionChanged();
    if (latest.value.openapi && (!openapi.active(latest.value) || deps.localWork || !deps.connection_approval ||
        deps.approved !== true || latest.version !== listed.connection.version || deps.provider_continuation || deps.provider_response)) {
      throw network.problem('PLUGIN_APPROVAL_REQUIRED', 'Review this exact OpenAPI read in Studio Work.', 403);
    }
    if (latest.value.confirm_writes !== false && tool.read_only !== true && !deps.connection_approval) {
      throw network.problem('PLUGIN_APPROVAL_REQUIRED', 'This plugin requires owner confirmation before it can change account data.', 403);
    }
    if (googleReporting.byEndpoint(latest.value.endpoint) && tool.read_only !== true &&
        (latest.value.confirm_writes === false || deps.approved !== true || !deps.connection_approval)) {
      throw network.problem('PLUGIN_APPROVAL_REQUIRED', 'Confirm this exact Google reporting change before execution.', 403);
    }
    boundRecord = latest;
    // An answer must come from the sealed challenge for this exact grant and call.
    if (deps.provider_response) throw network.problem('TOOL_NOT_ALLOWED', 'Use the saved provider confirmation.', 403);
    if (deps.provider_continuation) providerResponse = elicitation.resume(deps.provider_continuation, latest, name, args, deps);
  } catch (caught) { caught.effect_not_started = true; throw caught; }
  let result;
  try {
    result = await transport(config, deps).callTool(config, name, args, { ...deps, ...(providerResponse ? { provider_response: providerResponse } : {}) });
  } catch (error) {
    if (config.openapi && ['OPENAPI_RESPONSE_INVALID','CONNECTION_AUTH_REQUIRED','PRIVATE_ADDRESS'].includes(error.code)) {
      // Revoke availability on observed incompatibility without overwriting
      // a concurrent disconnection, credential change or successful re-test.
      await storage(deps).recordPut({ namespace:'connection',key:id,version:boundRecord.version,
        value:{...boundRecord.value,state:'error',tool_count:0,error:'Review and test this operation again.',checked_at:new Date().toISOString()} })
        .catch(()=>{});
    }
    throw error;
  }
  if (result?.input_required === true) {
    if (deps.localWork) throw network.problem('TOOL_NOT_ALLOWED', 'Local Work cannot answer provider confirmations.', 409);
    if (!elicitation.workspaceProvider(config.endpoint)) throw Object.assign(network.problem('MCP_CONFIRMATION_UNSUPPORTED', 'This service’s confirmation is not supported.', 409), { effect_not_started: true });
    if (providerResponse?.denied) return { content: 'The owner cancelled this action. No further action was attempted.', denied: true, side_effect: false };
    return elicitation.create(result, boundRecord, name, args, deps);
  }
  return { content: redactCredentials(result, connectionSecrets(config), true), side_effect: !tool.read_only && !result?.denied && !providerResponse?.denied, ...(result?.denied || providerResponse?.denied ? { denied: true } : {}), receipt: { connection_id: id, tool: name, completed_at: new Date().toISOString(), is_error: result.isError } };
}
async function handle(req, res, params, deps = {}) {
  const action = params.get('studio'), env = deps.env || process.env;
  res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    if (['oauth_client_metadata', 'oauth_metadata'].includes(action) && req.method === 'GET') {
      const routes = urls(env);
      // Keep serving the previous identifier for providers refreshing older grants.
      return res.status(200).json({
        client_id: action === 'oauth_client_metadata' ? routes.metadata : routes.legacyMetadata,
        client_name: brand.name + ' Studio', client_uri: origin(env) + '/admin-studio.html',
        redirect_uris: [routes.callback], grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'], token_endpoint_auth_method: 'none'
      });
    }
    if (action === 'oauth_callback' && req.method === 'GET') return await callback(req, res, params, deps);
    if (!deps.actor || deps.actor.method !== 'session' || deps.actor.role !== 'ADMIN' || deps.actor.actor_role !== 'ADMIN' || deps.actor.impersonating || deps.actor.owner_hash !== ownerHash(env)) throw network.problem('ACCESS_DENIED', 'Sign in to the ADMIN workspace.', 403);
    if (action === 'connections' && req.method === 'GET') {
      const rows = await storage(deps).recordList({ namespace: 'connection', prefix: '', limit: 200 });
      const connections = rows.filter(row => matchConnection(row.value)).map(row => ({
        ...publicRecord(row), automatic_status:automaticStatus(row.value)
      }));
      return res.status(200).json({ connections, native_services:[require('./studio-stripe').descriptor(env)],
        configured:vault.configured(env), transport:'streamable_http' });
    }
    if (req.method !== 'POST') throw network.problem('METHOD_NOT_ALLOWED', 'Use POST for this action.', 405);
    const body = input(req, action === 'openapi_discover' ? 2 * openapi.limit + 4096 : 65536);
    if (action === 'suite_performance') {
      if (Object.hasOwn(body, 'inspection')) {
        fields(body, ['inspection']);
        const inspection = await urlInspection.read(body.inspection, deps, storage(deps), invoke);
        return res.status(200).json({ inspection });
      }
      fields(body, ['segments']);
      if (Object.hasOwn(body, 'segments') && body.segments !== true)
        throw network.problem('INVALID_REQUEST','Choose a supported report.',400);
      const rows = await storage(deps).recordList({ namespace:'connection', prefix:'', limit:200 });
      if (body.segments === true) {
        try {
          const segments = await require('./studio-search-performance').readSegments(deps, invoke, rows);
          return res.status(200).json({ segments });
        } catch {
          throw network.problem('REPORT_UNAVAILABLE', 'Search Console breakdown unavailable for this property.', 503);
        }
      }
      const report = await require('./studio-search-performance').read(deps, invoke, rows);
      return res.status(200).json({ report });
    }
    if (action === 'connection_automation') return res.status(200).json(await setAutomaticAccess(body,deps));
    if (openapi.actions.includes(action)) return res.status(200).json(await openapi.handle(action,body,deps,{
      fields, storage, get, configFrom, context, publicRecord
    }));
    if (action === 'native_service_test') { fields(body, ['service']); if (body.service !== 'stripe') throw network.problem('INVALID_SERVICE', 'Choose a supported service.'); await storage(deps).getSettings(); return res.status(200).json({ service: await require('./studio-stripe').status(deps) }); }
    if (action === 'connection_save') return res.status(200).json({ connection: await save(body, deps) });
    if (action === 'connection_test') { fields(body, ['id']); return res.status(200).json({ connection: await test(body.id, deps) }); }
    if (action === 'connection_keys') return res.status(200).json(await manageKeys(body, deps));
    if (action === 'connection_tools') {
      fields(body, ['id']);
      const { tools } = await toolList(body.id, deps, { includeRestricted: true });
      return res.status(200).json({ tools: tools.map(({ name, read_only }) => ({ name, read_only })) });
    }
    if (action === 'connection_authorize') return res.status(200).json(await authorize(body, req, res, deps));
    if (action === 'connection_delete') { fields(body, ['id', 'version']); await storage(deps).recordDelete({ namespace: 'connection', key: recordId(body.id), version: body.version }); return res.status(200).json({ deleted: true }); }
    throw network.problem('UNKNOWN_ACTION', 'Choose a supported connection action.', 404);
  } catch (error) { const safe = error.studioSafe || error.studio; return res.status(safe ? error.status : 503).json({ code: safe ? error.code : 'CONNECTION_UNAVAILABLE', error: safe ? error.message : 'Plugins are temporarily unavailable.' }); }
}
module.exports = { ACTIONS, PUBLIC_ACTIONS, handle, storage, publicRecord, input, toolList, invoke, approvalFor, discovery, save, test, tokens, urls };
