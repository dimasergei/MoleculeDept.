'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { fixture } = require('./helpers/studio-storage-fixture.cjs');
const { createStudioStore } = require('../lib/studio-store');
const auth = require('../lib/admin-auth'), connections = require('../lib/studio-connections'), vault = require('../lib/studio-crypto'), network = require('../lib/studio-network');
const env = { SITE_URL: 'https://www.moleculedept.com', ADMIN_AUTH_EMAIL: 'connector-fixture@example.test', ADMIN_AUTH_SIGNING_SECRET: 'synthetic-connector-signing-'.repeat(3), ADMIN_ORDERS_PASSWORD: 'synthetic-connector-password-'.repeat(3), STUDIO_ENCRYPTION_KEY: Buffer.alloc(32, 31).toString('base64url') };
const owner = auth.ownerHash(env), actor = { method: 'session', role: 'ADMIN', actor_role: 'ADMIN', owner_hash: owner, username: 'connector_owner', impersonating: false };
// Use an approved roster URL with the in-memory MCP and OAuth transports.
const endpoint = 'https://mcp.framer.com/mcp', issuer = 'https://auth.fixture.com';
const readTool = { name: 'read.records', input_schema: { type: 'object', properties: { id: { type: 'string', minLength: 1 } }, required: ['id'], additionalProperties: false }, read_only: true };
const writeTool = { ...readTool, name: 'update.records', read_only: false };
let f, store, state;
const ctx = () => ({ env, actor, db: f.db, store, mcp: state.mcp, json: state.json });
const aad = id => owner + ':connection:' + id;
const cipher = (id, secret) => vault.seal(secret, aad(id), env);
function response() { return { statusCode: 200, headers: {}, status(code) { this.statusCode = code; return this; }, setHeader(key, value) { this.headers[key.toLowerCase()] = value; }, json(body) { this.body = body; return this; }, end() { this.ended = true; } }; }
function request(body, cookie) { return { method: body === undefined ? 'GET' : 'POST', body, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) } }; }
async function http(action, body, { query = {}, cookie, agent, override = {} } = {}) {
  const req = request(body, cookie); if (agent) req.headers = { ...req.headers, 'user-agent': agent };
  const res = response(); await connections.handle(req, res, new URLSearchParams({ studio: action, ...query }), { ...ctx(), ...override }); return res;
}
function safePublic(value) {
  const text = JSON.stringify(value);
  for (const secret of ['synthetic-access-token', 'synthetic-refresh-token', 'synthetic-new-token', 'synthetic-query-secret', env.STUDIO_ENCRYPTION_KEY, owner]) assert.ok(!text.includes(secret), 'No account token, encryption key or private owner identifier in public output');
  assert.doesNotMatch(text, /"(?:secret|access_token|refresh_token|client_secret|code_verifier)"/);
}
function config(changes = {}) { return { id: null, version: null, name: 'Fixture connection', endpoint, auth_type: 'none', allow_writes: false, cost_kind: 'free', ...changes }; }
test.before(async () => { f = await fixture(); store = createStudioStore({ db: f.db, ownerHash: owner }); });
test.beforeEach(async () => {
  await f.reset(); await f.pg.query("insert into pure_admin.accounts(owner_hash,username,role,email) values($1,'connector_owner','ADMIN',null)", [owner]);
  state = { modelCalls: [], toolCalls: [], jsonCalls: [], authPublic: false, resource: { resource: endpoint, authorization_servers: [issuer], scopes_supported: ['records:read'] }, metadata: { issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token', code_challenge_methods_supported: ['S256'], client_id_metadata_document_supported: true } };
  state.mcp = {
    listTools: async value => {
      state.modelCalls.push(value);
      if (state.authPublic && !value.access_token) { const caught = network.problem('CONNECTION_AUTH_REQUIRED', 'Connect this service.', 409); caught.authenticate = 'Bearer resource_metadata="https://mcp.framer.com/.well-known/oauth-protected-resource"'; throw caught; }
      return { tools: [readTool, writeTool] };
    },
    callTool: async (value, name, args) => { state.toolCalls.push({ value, name, args }); return { content: [{ type: 'text', text: 'Actual service result.' }] }; }
  };
  state.json = async (url, options = {}) => {
    state.jsonCalls.push({ url, options });
    if (url.includes('/.well-known/oauth-protected-resource')) return { status: 200, data: state.resource };
    if (url.includes('/.well-known/')) return { status: 200, data: state.metadata };
    assert.equal(url, issuer + '/token');
    return { status: 200, data: { access_token: 'synthetic-access-token', refresh_token: 'synthetic-refresh-token', expires_in: 3600, token_type: 'Bearer' } };
  };
});
test.after(async () => { await f?.pg.close(); });
test('owner can allow all tools on enabled accounts and restore their exact policies without network checks', async () => {
  const first = await connections.save(config({auth_type:'bearer', bearer_token:'synthetic-access-token',
    allow_writes:true, confirm_writes:true, allowed_tools:[readTool.name]}),ctx());
  const second = await connections.save(config({endpoint:'https://mcp.supermetrics.com/mcp',
    auth_type:'bearer',bearer_token:'synthetic-access-token',allow_writes:false}),ctx());
  const ids = [first.id,second.id];
  const settings = await store.saveSettings({version:0,value:{enabled_connection_ids:ids}});
  const readAll = () => Promise.all(ids.map(async key => (await store.recordGet({namespace:'connection',key})).value));
  const originals = await readAll();
  const change = async enable => {
    const {body} = await http('connections');
    safePublic(body);
    assert.doesNotMatch(JSON.stringify(body),/automatic_access/);
    assert.ok(body.connections.every(c => c.automatic_status === (enable ? 'available' : 'active')));
    const accounts = body.connections.map(({id,version})=>({id,version}));
    const payload = {enable,settings_version:settings.version,accounts};
    const counts = () => [state.toolCalls.length,state.jsonCalls.length,state.modelCalls.length];
    const before = counts();
    const result = await http('connection_automation',payload);
    assert.deepEqual(result.body,{updated:2,failed:0});
    assert.equal((await http('connection_automation',payload)).statusCode,409);
    assert.deepEqual(counts(),before);
    assert.deepEqual(await store.getSettings(),settings);
  };
  await change(true);
  for (const id of ids) {
    assert.equal(await connections.approvalFor(id,writeTool.name,ctx()),null);
    const result = await connections.invoke(id,writeTool.name,{id:'example'},ctx());
    assert.equal(result.side_effect,true);
  }
  await change(false);
  assert.deepEqual(await readAll(),originals);
  for (const id of ids) await assert.rejects(connections.invoke(id,writeTool.name,{id:'example'},ctx()),{code:'TOOL_NOT_ALLOWED'});
  assert.equal(state.toolCalls.length,2);
});

test('automatic changes stay on the same grant across edits and never follow a replaced token', async () => {
  const params = config({auth_type:'bearer',allow_writes:true,confirm_writes:true});
  const {id,version} = await connections.save({...params,bearer_token:'synthetic-access-token'},ctx());
  const settings = await store.saveSettings({version:0,value:{enabled_connection_ids:[id]}});
  const result = await http('connection_automation',{enable:true,settings_version:settings.version,accounts:[{id,version}]});
  assert.deepEqual(result.body,{updated:1,failed:0});
  const current = await store.recordGet({namespace:'connection',key:id});
  const renamed = await connections.save({...params,id,version:current.version,name:'My account',confirm_writes:false},ctx());
  assert.equal(renamed.confirm_writes,false);
  const replacement = await connections.save({...params,id,version:renamed.version,
    bearer_token:'synthetic-new-token',confirm_writes:false},ctx());
  assert.equal(replacement.confirm_writes,true);
  assert.equal((await store.recordGet({namespace:'connection',key:id})).value.automatic_access,undefined);
  await assert.rejects(connections.invoke(id,writeTool.name,{id:'example'},ctx()),{code:'PLUGIN_APPROVAL_REQUIRED'});
});

test('automatic changes reject wrong principals, stale settings, disabled, hidden, ungranted or paid accounts before saving',async()=>{
  const source = await connections.save(config({auth_type:'bearer',bearer_token:'synthetic-access-token',
    allow_writes:true,confirm_writes:true}),ctx());
  const current = {id:source.id, version:source.version};
  const read = () => store.recordGet({namespace:'connection',key:source.id});
  const original = await read();
  const excluded = [];
  for (const patch of [
    {endpoint:'https://other.example/mcp'}, {cost_kind:'paid'}, {auth_type:'none'},
    {endpoint:'https://example.myshopify.com/api/mcp'},
    {endpoint:'https://mcp.semrush.com/v2/mcp'}, {endpoint:'https://api.figma.com/v1/me'},
    {endpoint:'https://api.ahrefs.com/v3/public/domain-rating-free'},
    {endpoint:'https://gmailmcp.googleapis.com/mcp/v1',allow_writes:false},
    {endpoint:'https://drivemcp.googleapis.com/mcp/v1',allow_writes:false},
    {state:'needs_authorization'}, {pending_allow_writes:true}, {openapi:{}}, {}
  ]) {
    const id = randomUUID();
    const value = {...original.value, ...patch, secret:cipher(id,{access_token:'synthetic-access-token'})};
    const account = await store.recordPut({namespace:'connection',key:id,value});
    excluded.push({id,version:account.version});
  }
  const {version} = await store.saveSettings({version:0,value:{
    enabled_connection_ids:[source.id,...excluded.slice(0,-1).map(row=>row.id)]
  }});
  const post = (changes={},extra={})=>http('connection_automation',
    {enable:true,settings_version:version,accounts:[current],...changes},{override:{actor:{...actor,...extra}}});
  for (const principal of [{method:'mcp'},{impersonating:true},{owner_hash:f.other},{actor_role:'STAFF'}])
    assert.equal((await post({},principal)).statusCode,403);
  assert.equal((await post({settings_version:0})).statusCode,409);
  for (const row of [current,...excluded])
    assert.equal((await post({accounts:[current,row]})).statusCode,409,row.id);
  assert.deepEqual(await read(),original);
});
async function oauth(agent) {
  state.authPublic = true; const saved = await connections.save(config({ auth_type: 'oauth' }), ctx());
  const res = await http('connection_authorize', { id: saved.id, version: saved.version }, { agent }); assert.equal(res.statusCode, 200);
  const url = new URL(res.body.authorization_url), cookie = res.headers['set-cookie'].split(';')[0]; return { saved, url, cookie };
}
async function expiredConnection(clientId = 'fixture-client') {
  const id = randomUUID(), secret = { access_token: 'expired-token', refresh_token: 'synthetic-refresh-token', expires_at: new Date(Date.now() - 1000).toISOString(), client_id: clientId, token_endpoint: issuer + '/token' };
  await store.recordPut({ namespace: 'connection', key: id, value: { name: 'Expired account', endpoint, auth_type: 'oauth', allow_writes: true, cost_kind: 'free', state: 'connected', secret: cipher(id, secret) } }); return id;
}

test('bearer credentials are encrypted and owner-scoped; public forms use CAS without echoing the secret', async () => {
  const saved = await connections.save(config({ auth_type: 'bearer', bearer_token: 'synthetic-access-token' }), ctx()); safePublic(saved);
  const record = await store.recordGet({ namespace: 'connection', key: saved.id }); assert.ok(!JSON.stringify(record).includes('synthetic-access-token')); assert.equal(vault.open(record.value.secret, aad(saved.id), env).access_token, 'synthetic-access-token');
  assert.equal(state.modelCalls[0].access_token, 'synthetic-access-token');
  const other = createStudioStore({ db: f.db, ownerHash: f.other }); assert.equal(await other.recordGet({ namespace: 'connection', key: saved.id }), null);
  const edited = await connections.save(config({ id: saved.id, version: saved.version, name: 'Updated name', auth_type: 'bearer' }), ctx()); safePublic(edited);
  assert.equal((await store.recordGet({ namespace: 'connection', key: saved.id })).value.secret, record.value.secret);
  await assert.rejects(connections.save(config({ id: saved.id, version: saved.version, auth_type: 'bearer' }), ctx()), { code: 'CONFLICT' });
  const listed = await http('connections'); assert.equal(listed.statusCode, 200); safePublic(listed.body);
});

test('public native connectors save without a key and reject writes or credentialed modes', async () => {
  const publicConfig = config({ name: 'Docker Hub', endpoint: 'https://hub.docker.com/v2/namespaces/' });
  const requests = [];
  const deps = { ...ctx(), request: async (url, options) => {
    assert.deepEqual(options.headers, {});
    requests.push(url);
    return { status: 200, text: JSON.stringify({ name: 'alpine' }) };
  } };
  for (const change of [{ allow_writes: true }, { auth_type: 'bearer', bearer_token: 'a-token' }, { cost_kind: 'paid' }]) {
    await assert.rejects(connections.save({ ...publicConfig, ...change }, deps), { code: 'INVALID_CONNECTION' });
  }
  assert.deepEqual(requests, []);
  const connection = await connections.save(publicConfig, deps);
  assert.equal(connection.transport, 'rest');
  assert.equal(connection.provider_id, 'docker-hub');
  assert.equal(connection.state, 'connected');
  assert.equal(connection.tool_count, 2);
  assert.equal((await store.recordGet({ namespace: 'connection', key: connection.id })).value.secret, null);
  await assert.rejects(connections.save(publicConfig, deps), { code: 'CONNECTION_EXISTS' });
  // The adapter still supports public reads. It is deliberately absent from the Work roster.
  await assert.rejects(connections.invoke(connection.id, 'get_repository', { repository: 'alpine' }, deps), { code:'TOOL_NOT_ALLOWED' });
  assert.equal(requests.length, 1);
  const result = await require('../lib/studio-rest-plugins').callTool({ endpoint:publicConfig.endpoint }, 'get_repository', { repository:'alpine' }, deps);
  assert.deepEqual(result.structuredContent, { name:'alpine' });
  assert.deepEqual(requests, [publicConfig.endpoint + 'library/repositories/alpine', publicConfig.endpoint + 'library/repositories/alpine']);
});

test('plugin action allowlists and confirmation bind writes to the reviewed grant', async () => {
  const saved = await connections.save(config({ allow_writes: true, confirm_writes: true, allowed_tools: [writeTool.name] }), ctx());
  assert.deepEqual(saved.allowed_tools, [writeTool.name]);
  assert.equal(saved.confirm_writes, true);
  assert.equal(saved.last_successful_check_at, saved.checked_at);
  const result = await connections.toolList(saved.id, ctx());
  assert.deepEqual(result.tools.map(tool => [tool.name, tool.requires_approval]), [[writeTool.name, true]]);
  const picker = await http('connection_tools', { id: saved.id });
  assert.deepEqual(picker.body.tools, [{ name: readTool.name, read_only: true }, { name: writeTool.name, read_only: false }]);
  await assert.rejects(connections.invoke(saved.id, readTool.name, { id: 'example' }, ctx()), { code: 'TOOL_NOT_ALLOWED' });
  await assert.rejects(connections.invoke(saved.id, writeTool.name, { id: 'example' }, { ...ctx(), approved: true }), { code: 'PLUGIN_APPROVAL_REQUIRED' });
  assert.equal(state.toolCalls.length, 0);
  const binding = await connections.approvalFor(saved.id, writeTool.name, ctx());
  await connections.invoke(saved.id, writeTool.name, { id: 'example' }, { ...ctx(), connection_approval: binding });
  assert.equal(state.toolCalls.length, 1);
  await connections.save(config({ id: saved.id, version: saved.version, allow_writes: true }), ctx());
  await assert.rejects(connections.invoke(saved.id, writeTool.name, { id: 'example' }, { ...ctx(), connection_approval: binding }), { code: 'CONFLICT' });
  assert.equal(state.toolCalls.length, 1);
});

test('write-enabled connections require approval by default unless the owner explicitly opts out', async () => {
  const saved = await connections.save(config({ allow_writes: true, allowed_tools: [writeTool.name] }), ctx());
  assert.equal(saved.confirm_writes, true);
  const listed = await connections.toolList(saved.id, ctx());
  assert.deepEqual(listed.tools.map(tool => [tool.name, tool.requires_approval]), [[writeTool.name, true]]);
  await assert.rejects(connections.invoke(saved.id, writeTool.name, { id: 'example' }, ctx()), { code: 'PLUGIN_APPROVAL_REQUIRED' });
  assert.equal(state.toolCalls.length, 0);

  const optedOut = await connections.save(config({ allow_writes: true, confirm_writes: false }), ctx());
  assert.equal(optedOut.confirm_writes, false);
  const optedOutTools = await connections.toolList(optedOut.id, ctx());
  assert.ok(optedOutTools.tools.some(tool => tool.name === writeTool.name && !tool.requires_approval));
});

test('provider discovery and results cannot echo the saved bearer token', async () => {
  const credential = 'synthetic-access-token';
  state.mcp.listTools = async () => ({ tools: [{ ...readTool, description: 'Provider said ' + credential }, { ...writeTool, name: credential }] });
  state.mcp.callTool = async () => ({ content: [{ type: 'text', text: credential }] });
  const saved = await connections.save(config({ auth_type: 'bearer', bearer_token: credential }), ctx());
  const listed = await connections.toolList(saved.id, ctx());
  assert.equal(listed.tools.length, 1);
  safePublic(listed);
  const result = await connections.invoke(saved.id, readTool.name, { id: 'fixture' }, ctx());
  safePublic(result);
  assert.equal(result.content.content[0].text, '[redacted]');
});

test('credential query parameters are encrypted, redacted in forms and preserved during harmless edits', async () => {
  const url = endpoint + '?api_key=synthetic-query-secret&mode=fast';
  const saved = await connections.save(config({ endpoint: url }), ctx()); safePublic(saved); assert.ok(saved.endpoint.includes('%5Bsaved%5D')); assert.equal(state.modelCalls[0].endpoint, url);
  const row = await store.recordGet({ namespace: 'connection', key: saved.id }); assert.ok(!JSON.stringify(row).includes('synthetic-query-secret')); assert.equal(vault.open(row.value.secret, aad(saved.id), env).endpoint, url);
  const edited = await connections.save(config({ id: saved.id, version: saved.version, endpoint: saved.endpoint, name: 'Updated' }), ctx()); safePublic(edited); assert.equal(state.modelCalls.at(-1).endpoint, url);
  await assert.rejects(connections.save(config({ endpoint: url, auth_type: 'oauth' }), ctx()), { code: 'INVALID_CONNECTION' });
});

test('OAuth state is browser-bound, one-use and PKCE-bound without an ADMIN cookie on callback', async () => {
  const flow = await oauth(), stateValue = flow.url.searchParams.get('state');
  assert.equal(flow.url.searchParams.get('code_challenge_method'), 'S256'); assert.equal(flow.url.searchParams.get('resource'), endpoint);
  assert.match(flow.cookie, /^__Host-pure_studio_oauth_[a-f0-9]{64}=[a-f0-9]{64}$/); assert.equal(flow.cookie.split('=')[1], vault.digest(stateValue));
  const storedState = await store.recordGet({ namespace: 'oauth', key: vault.digest(stateValue) }), secret = vault.open(storedState.value.secret, aad(flow.saved.id) + ':oauth', env);
  assert.equal(flow.url.searchParams.get('code_challenge'), createHash('sha256').update(secret.verifier).digest('base64url')); safePublic({ authorization_url: flow.url.href });
  const wrong = await http('oauth_callback', undefined, { query: { state: stateValue, code: 'fixture-code' }, cookie: flow.cookie.split('=')[0] + '=' + 'a'.repeat(64), override: { actor: undefined } }); assert.equal(wrong.statusCode, 403);
  assert.ok(await store.recordGet({ namespace: 'oauth', key: vault.digest(stateValue) }));
  const done = await http('oauth_callback', undefined, { query: { state: stateValue, code: 'fixture-code' }, cookie: flow.cookie, override: { actor: undefined } });
  assert.equal(done.statusCode, 303); assert.equal(done.headers.location, '/admin-studio.html#connections'); safePublic(done);
  const tokenCall = state.jsonCalls.find(row => row.url.endsWith('/token')), form = new URLSearchParams(tokenCall.options.body);
  assert.equal(form.get('code_verifier'), secret.verifier); assert.equal(form.get('resource'), endpoint); assert.equal(form.get('code'), 'fixture-code'); assert.equal(form.get('grant_type'), 'authorization_code');
  const replay = await http('oauth_callback', undefined, { query: { state: stateValue, code: 'fixture-code' }, cookie: flow.cookie, override: { actor: undefined } }); assert.equal(replay.statusCode, 409); assert.equal(state.jsonCalls.filter(row => row.url.endsWith('/token')).length, 1);
  const connection = await store.recordGet({ namespace: 'connection', key: flow.saved.id }); assert.equal(vault.open(connection.value.secret, aad(connection.key), env).access_token, 'synthetic-access-token');
});

test('a sign-in started by the iPhone app returns to it, and only its own cookie can finish', async () => {
  const phone = 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 (KHTML, like Gecko) PURE-iOS/', anyone = { actor: undefined };
  const flow = await oauth(phone + '1.1.0'), stateValue = flow.url.searchParams.get('state'), query = { state: stateValue, code: 'fixture-code' };
  const handed = await http('oauth_callback', undefined, { query, override: anyone }), target = new URL(handed.headers.location);
  assert.equal(handed.statusCode, 303); assert.equal(target.protocol + '//' + target.host, 'moleculedept-studio://oauth');
  assert.deepEqual(Object.fromEntries(target.searchParams), query);
  assert.equal(handed.headers['set-cookie'], undefined);
  assert.equal(state.jsonCalls.filter(row => row.url.endsWith('/token')).length, 0, 'the system browser connects nothing');
  assert.ok(await store.recordGet({ namespace: 'oauth', key: vault.digest(stateValue) }), 'the request is still open');
  const refused = await http('oauth_callback', undefined, { query: { state: stateValue, error: 'access_denied', error_description: 'text' }, override: anyone });
  assert.deepEqual(Object.fromEntries(new URL(refused.headers.location).searchParams), { state: stateValue, error: 'access_denied' });
  const done = await http('oauth_callback', undefined, { query, cookie: flow.cookie, override: anyone });
  assert.equal(done.statusCode, 303); assert.equal(done.headers.location, '/admin-studio.html#connections');
  const replay = await http('oauth_callback', undefined, { query, override: anyone }); assert.equal(replay.statusCode, 403);
});

test('browsers and earlier app builds keep the cookie-bound sign-in reply', async () => {
  for (const agent of [undefined, 'Mozilla/5.0 PURE-iOS/1.0.8', 'Mozilla/5.0 PURE-iOS/1.1evil']) {
    const flow = await oauth(agent);
    const reply = await http('oauth_callback', undefined, { query: { state: flow.url.searchParams.get('state'), code: 'fixture-code' }, override: { actor: undefined } });
    assert.equal(reply.statusCode, 403); assert.equal(reply.headers.location, undefined);
  }
});

test('public query-free OAuth metadata is rewritten to Studio and the legacy URL still describes itself', async () => {
  const path = '/studio-oauth-client.json';
  const route = { source: path, destination: '/api/customer-config?studio=oauth_client_metadata' };
  for (const config of [require('../redesign/native-vercel.json'), require('../vercel.json')]) {
    assert.deepEqual(config.rewrites.find(rule => rule.source === path), route);
  }
  const req = { method: 'GET', url: route.destination, headers: {} };
  const metadata = response();
  await require('../lib/admin-studio').handle(req, metadata, undefined, { env });
  assert.equal(metadata.statusCode, 200);
  assert.deepEqual(metadata.body, {
    client_id: env.SITE_URL + path, client_name: 'Molecule Dept. Studio', client_uri: env.SITE_URL + '/admin-studio.html',
    redirect_uris: [env.SITE_URL + '/api/customer-config?studio=oauth_callback'],
    grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none'
  });
  const legacy = await http('oauth_metadata', undefined, { override: { actor: undefined } });
  assert.equal(legacy.statusCode, 200);
  assert.deepEqual(legacy.body, { ...metadata.body, client_id: env.SITE_URL + '/api/customer-config?studio=oauth_metadata' });
});

test('issuer-advertised offline access obtains a refresh token and renews the first expired CIMD grant', async () => {
  state.resource.scopes_supported = ['openid'];
  state.metadata.scopes_supported = ['openid', 'email', 'profile', 'offline_access', 'ema_issuer:manage'];
  state.metadata.grant_types_supported = ['authorization_code', 'refresh_token'];
  const flow = await oauth();
  assert.equal(flow.url.searchParams.get('scope'), 'openid offline_access');
  assert.equal(flow.url.searchParams.get('prompt'), 'consent');
  assert.equal(flow.url.searchParams.get('client_id'), env.SITE_URL + '/studio-oauth-client.json');
  const metadata = await http('oauth_client_metadata');
  assert.equal(metadata.body.client_id, flow.url.searchParams.get('client_id'));
  assert.deepEqual(metadata.body.grant_types, ['authorization_code', 'refresh_token']);
  const done = await http('oauth_callback', undefined, { query: { state: flow.url.searchParams.get('state'), code: 'fixture-code' }, cookie: flow.cookie, override: { actor: undefined } });
  assert.equal(done.statusCode, 303);
  let record = await store.recordGet({ namespace: 'connection', key: flow.saved.id });
  const secret = vault.open(record.value.secret, aad(record.key), env);
  assert.equal(secret.refresh_token, 'synthetic-refresh-token');
  await store.recordPut({ namespace: 'connection', key: record.key, version: record.version, value: {
    ...record.value, secret: cipher(record.key, { ...secret, expires_at: new Date(Date.now() - 1000).toISOString() })
  } });
  let refreshes = 0;
  state.json = async (url, options) => {
    refreshes++; assert.equal(url, issuer + '/token');
    const body = new URLSearchParams(options.body);
    assert.equal(body.get('grant_type'), 'refresh_token'); assert.equal(body.get('refresh_token'), 'synthetic-refresh-token');
    assert.equal(body.get('client_id'), flow.url.searchParams.get('client_id')); assert.equal(body.get('resource'), endpoint);
    assert.equal(body.has('client_secret'), false);
    return { status: 200, data: { access_token: 'synthetic-new-token', refresh_token: 'rotated-refresh-token', expires_in: 3600, token_type: 'Bearer' } };
  };
  const renewed = await connections.toolList(flow.saved.id, ctx());
  assert.equal(renewed.tools.length, 1); assert.equal(state.modelCalls.at(-1).access_token, 'synthetic-new-token');
  await connections.toolList(flow.saved.id, ctx()); assert.equal(refreshes, 1);
  record = await store.recordGet({ namespace: 'connection', key: flow.saved.id });
  const rotated = vault.open(record.value.secret, aad(record.key), env);
  assert.equal(rotated.refresh_token, 'rotated-refresh-token'); assert.ok(Date.parse(rotated.expires_at) > Date.now() + 3000000);
  safePublic({ renewed, record: connections.publicRecord(record) });
});

test('older grants refresh under the original OAuth client identifier', async () => {
  const legacyClientId = env.SITE_URL + '/api/customer-config?studio=oauth_metadata';
  const id = await expiredConnection(legacyClientId);
  await connections.toolList(id, ctx());
  const tokenCall = state.jsonCalls.find(row => row.url === issuer + '/token');
  assert.equal(new URLSearchParams(tokenCall.options.body).get('client_id'), legacyClientId);
});

test('OAuth scope selection is advertised, deduplicated and bounded without importing unrelated issuer permissions', async () => {
  const many = Array.from({ length: 40 }, (_, i) => 'resource:' + i);
  for (const row of [
    { resource: ['records:read'], issuer: ['openid', 'email', 'profile', 'ema_issuer:manage'], expected: ['records:read'] },
    { resource: ['records:read'], issuer: 'offline_access', expected: ['records:read'] },
    { resource: ['records:read'], issuer: undefined, expected: ['records:read'] },
    { resource: ['records:read', 'records:read', 'offline_access', 'offline_access', 'bad scope', 'x'.repeat(201)], issuer: ['offline_access', 'email'], expected: ['records:read', 'offline_access'] },
    { resource: [...many, ...many], issuer: ['offline_access', 'profile'], expected: [...many.slice(0, 30), 'offline_access'] }
  ]) {
    state.resource.scopes_supported = row.resource; state.metadata.scopes_supported = row.issuer;
    const flow = await oauth(), scopes = flow.url.searchParams.get('scope').split(' ');
    assert.deepEqual(scopes, row.expected); assert.equal(new Set(scopes).size, scopes.length); assert.ok(scopes.length <= 31);
    assert.equal(flow.url.searchParams.get('prompt'), scopes.includes('offline_access') ? 'consent' : null);
  }
});

test('custom OAuth clients are encrypted, remain unauthorized until consent, and survive harmless edits', async () => {
  const saved = await connections.save(config({ auth_type: 'oauth', oauth_client_id: 'fixture-custom-client', oauth_client_secret: 'synthetic-client-secret' }), ctx());
  assert.equal(saved.state, 'needs_authorization'); assert.equal(saved.oauth_client_configured, true); assert.equal(state.modelCalls.length, 0);
  assert.ok(!JSON.stringify(saved).includes('synthetic-client-secret'));
  let record = await store.recordGet({ namespace: 'connection', key: saved.id });
  assert.ok(!JSON.stringify(record).includes('synthetic-client-secret')); assert.equal(vault.open(record.value.secret, aad(record.key), env).client_secret, 'synthetic-client-secret');
  // Anonymous tools/list support must not be mistaken for account authorization.
  const checked = await connections.test(saved.id, ctx()); assert.equal(checked.state, 'needs_authorization'); assert.equal(checked.tool_count, 0); assert.equal(state.modelCalls.length, 0);
  record = await store.recordGet({ namespace: 'connection', key: saved.id });
  const edited = await connections.save(config({ id: saved.id, version: record.version, name: 'Renamed custom client', auth_type: 'oauth', oauth_client_id: '', oauth_client_secret: '' }), ctx());
  assert.equal(edited.oauth_client_configured, true);
  const preserved = await store.recordGet({ namespace: 'connection', key: saved.id }); assert.equal(preserved.value.secret, record.value.secret);
  safePublic(edited);
});

test('Gmail custom OAuth preserves the working grant until endpoint and permission upgrades complete', async () => {
  const gmail = 'https://gmailmcp.googleapis.com/mcp/v1self', fullGmail = 'https://gmailmcp.googleapis.com/mcp/v1';
  state.resource = { resource: gmail, authorization_servers: ['https://accounts.google.com/'], scopes_supported: ['https://mail.google.com/', ...['gmail.readonly', 'gmail.modify', 'gmail.compose', 'gmail.settings.basic'].map(value => 'https://www.googleapis.com/auth/' + value)] };
  state.metadata = { issuer: 'https://accounts.google.com', authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth', token_endpoint: 'https://oauth2.googleapis.com/token', code_challenge_methods_supported: ['S256'] };
  state.json = async (url, options = {}) => {
    state.jsonCalls.push({ url, options });
    if (url.includes('/.well-known/oauth-protected-resource')) return { status: 200, data: state.resource };
    if (url.includes('/.well-known/')) return { status: 200, data: state.metadata };
    assert.equal(url, 'https://oauth2.googleapis.com/token'); const data = new URLSearchParams(options.body);
    assert.equal(data.get('client_id'), 'fixture-client.apps.googleusercontent.com'); assert.equal(data.get('client_secret'), 'synthetic-google-secret');
    return { status: 200, data: { access_token: 'synthetic-access-token', refresh_token: 'synthetic-refresh-token', expires_in: 3600, token_type: 'Bearer' } };
  };
  let saved = await connections.save(config({ endpoint: gmail, auth_type: 'oauth', oauth_client_id: 'fixture-client.apps.googleusercontent.com', oauth_client_secret: 'synthetic-google-secret' }), ctx());
  const authorize = await http('connection_authorize', { id: saved.id, version: saved.version }); assert.equal(authorize.statusCode, 200);
  const url = new URL(authorize.body.authorization_url); assert.equal(url.origin, 'https://accounts.google.com'); assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/gmail.readonly'); assert.equal(url.searchParams.get('access_type'), 'offline'); assert.equal(url.searchParams.get('prompt'), 'select_account consent'); assert.equal(url.searchParams.get('code_challenge_method'), 'S256'); assert.ok(!url.href.includes('synthetic-google-secret'));
  const done = await http('oauth_callback', undefined, { query: { state: url.searchParams.get('state'), code: 'fixture-code' }, cookie: authorize.headers['set-cookie'].split(';')[0], override: { actor: undefined } }); assert.equal(done.statusCode, 303);
  let row = await store.recordGet({ namespace: 'connection', key: saved.id }); assert.equal(row.value.state, 'connected'); assert.equal(row.value.oauth_client_configured, true);
  const secret = vault.open(row.value.secret, aad(row.key), env); await store.recordPut({ namespace: 'connection', key: row.key, version: row.version, value: { ...row.value, secret: cipher(row.key, { ...secret, expires_at: new Date(Date.now() - 1000).toISOString() }) } });
  await connections.toolList(saved.id, ctx()); assert.equal(new URLSearchParams(state.jsonCalls.at(-1).options.body).get('grant_type'), 'refresh_token');
  row = await store.recordGet({ namespace: 'connection', key: saved.id });
  const previousSecret = row.value.secret;
  saved = await connections.save(config({ id: saved.id, version: row.version, endpoint: fullGmail, auth_type: 'oauth', allow_writes: true }), ctx());
  assert.equal(saved.state, 'connected'); assert.equal(saved.allow_writes, false); assert.equal(saved.requested_allow_writes, true); assert.equal(saved.authorization_pending, true);
  assert.equal(saved.endpoint, gmail); assert.equal(saved.requested_endpoint, fullGmail);
  assert.equal((await store.recordGet({ namespace: 'connection', key: saved.id })).value.secret, previousSecret);
  assert.deepEqual((await connections.toolList(saved.id, ctx())).tools.map(tool => tool.name), [readTool.name]);
  assert.equal(state.modelCalls.at(-1).endpoint, gmail); state.resource.resource = fullGmail;
  const expanded = await http('connection_authorize', { id: saved.id, version: saved.version }); assert.equal(expanded.statusCode, 200);
  const scopes = new URL(expanded.body.authorization_url).searchParams.get('scope'); assert.match(scopes, /gmail.modify/); assert.match(scopes, /gmail.compose/); assert.doesNotMatch(scopes, /mail.google.com/);
  const upgraded = await http('oauth_callback', undefined, { query: { state: new URL(expanded.body.authorization_url).searchParams.get('state'), code: 'fixture-code' }, cookie: expanded.headers['set-cookie'].split(';')[0], override: { actor: undefined } }); assert.equal(upgraded.statusCode, 303);
  row = await store.recordGet({ namespace: 'connection', key: saved.id }); assert.equal(row.value.allow_writes, true); assert.equal(connections.publicRecord(row).authorization_pending, false);
  assert.equal(row.value.endpoint, fullGmail); assert.equal(row.value.pending_endpoint, undefined);
  assert.deepEqual((await connections.toolList(saved.id, ctx())).tools.map(tool => tool.name), [readTool.name, writeTool.name]);
  assert.equal(state.modelCalls.at(-1).endpoint, fullGmail);
});

test('a second mailbox borrows only the Google application, and its own consent and the owner decide the rest', async () => {
  const gmail = 'https://gmailmcp.googleapis.com/mcp/v1', client = { client_id: 'fixture-client.apps.googleusercontent.com', client_secret: 'synthetic-google-secret' }, partners = 'partners@example.test';
  const scopes = ['gmail.readonly', 'gmail.modify', 'gmail.compose', 'gmail.settings.basic'].map(value => 'https://www.googleapis.com/auth/' + value);
  state.resource = { resource: gmail, authorization_servers: ['https://accounts.google.com/'], scopes_supported: scopes };
  state.metadata = { issuer: 'https://accounts.google.com', authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth', token_endpoint: 'https://oauth2.googleapis.com/token', code_challenge_methods_supported: ['S256'] };
  state.json = async (url, options = {}) => {
    if (url.includes('/.well-known/oauth-protected-resource')) return { status: 200, data: state.resource };
    if (url.includes('/.well-known/')) return { status: 200, data: state.metadata };
    assert.equal(url, state.metadata.token_endpoint); assert.equal(new URLSearchParams(options.body).get('client_secret'), client.client_secret);
    return { status: 200, data: { access_token: 'synthetic-new-token', refresh_token: 'synthetic-refresh-token', expires_in: 3600, token_type: 'Bearer', scope: scopes.slice(1).join(' ') } };
  };
  const first = randomUUID();
  await store.recordPut({ namespace: 'connection', key: first, version: null, value: { name: 'Gmail', endpoint: gmail, auth_type: 'oauth', allow_writes: true, confirm_writes: false, oauth_client_configured: true, cost_kind: 'free', state: 'connected', tool_count: 2, authorization_id: randomUUID(),
    secret: cipher(first, { ...client, access_token: 'private-mailbox-access', refresh_token: 'private-mailbox-refresh', granted_scopes: scopes, expires_at: new Date(Date.now() + 3600000).toISOString() }) } });
  const read = id => store.recordGet({ namespace: 'connection', key: id }), open = row => vault.open(row.value.secret, aad(row.key), env), before = await read(first);
  const asked = { endpoint: gmail, name: 'Partners', auth_type: 'oauth', allow_writes: true, confirm_writes: true, reuse_google_oauth_client: true };
  const reply = await http('connection_save', config(asked)); assert.equal(reply.statusCode, 200); safePublic(reply.body);
  assert.doesNotMatch(JSON.stringify(reply.body), /private-mailbox|synthetic-google-secret|fixture-client/);
  const saved = reply.body.connection; assert.notEqual(saved.id, first); assert.equal(saved.state, 'needs_authorization'); assert.equal(saved.tool_count, 0);
  let row = await read(saved.id); assert.deepEqual(open(row), client); assert.equal(row.value.authorization_id, undefined);
  for (const address of [gmail + 'self', gmail + '?user=x', 'https://gmailmcp.googleapis.com.example.org/mcp/v1']) await assert.rejects(connections.save(config({ ...asked, endpoint: address }), ctx()), { code: 'INVALID_OAUTH_CLIENT' });
  await assert.rejects(connections.save(config({ ...asked, oauth_client_id: 'other' }), ctx()), { code: 'INVALID_OAUTH_CLIENT' });
  // The first record cannot borrow from itself, and nothing about it changed.
  await store.recordDelete({ namespace: 'connection', key: saved.id, version: row.version });
  await assert.rejects(connections.save(config({ ...asked, id: first, version: before.version }), ctx()), { code: 'INVALID_OAUTH_CLIENT' });
  const again = await connections.save(config(asked), ctx());
  // A bad hint is refused before anything is asked or saved.
  for (const login_hint of ['', null, 42, 'partners', partners + ',' + partners, ' ' + partners, partners + '\n', 'Partners <' + partners + '>', 'a'.repeat(250) + '@example.test', '.@example.test', '.a@example.test', 'a.@example.test', 'a..b@example.test', 'a'.repeat(65) + '@example.test']) assert.equal((await http('connection_authorize', { id: again.id, version: again.version, login_hint })).statusCode, 400, String(login_hint));
  const plain = await http('connection_authorize', { id: again.id, version: again.version }); const chooser = new URL(plain.body.authorization_url).searchParams; assert.equal(chooser.has('login_hint'), false);
  // Without an address Google must show its list of accounts, not take the one that is signed in.
  assert.equal(chooser.get('prompt'), 'select_account consent');
  for (const login_hint of ['a.b+c_d@example.test', 'a'.repeat(64) + '@example.test']) assert.equal((await http('connection_authorize', { id: again.id, version: again.version, login_hint })).statusCode, 200, login_hint);
  const started = await http('connection_authorize', { id: again.id, version: again.version, login_hint: partners }); assert.equal(started.statusCode, 200);
  const url = new URL(started.body.authorization_url); assert.equal(url.origin, 'https://accounts.google.com'); assert.equal(url.searchParams.get('login_hint'), partners); assert.equal(url.searchParams.get('prompt'), 'consent'); assert.equal(url.searchParams.get('scope'), scopes.slice(1).join(' ')); assert.ok(!url.href.includes(client.client_secret));
  const back = cookie => http('oauth_callback', undefined, { query: { state: url.searchParams.get('state'), code: 'fixture-code' }, cookie, override: { actor: undefined } });
  assert.equal((await back(undefined)).statusCode, 403);
  assert.equal((await back(started.headers['set-cookie'].split(';')[0])).statusCode, 303);
  row = await read(again.id); assert.equal(row.value.state, 'connected'); assert.equal(row.value.allow_writes, true); assert.equal(row.value.confirm_writes, true); assert.equal(open(row).access_token, 'synthetic-new-token');
  await assert.rejects(connections.invoke(again.id, writeTool.name, { id: 'fixture' }, ctx()), { code: 'PLUGIN_APPROVAL_REQUIRED' });
  // Writes without asking come from the owner’s next save, with no new sign-in.
  const grant = row.value.authorization_id, free = await connections.save(config({ id: again.id, version: row.version, name: 'Partners', endpoint: gmail, auth_type: 'oauth', allow_writes: true, confirm_writes: false }), ctx());
  assert.equal(free.state, 'connected'); assert.equal(free.allow_writes, true); assert.equal(free.confirm_writes, false); assert.equal(free.authorization_pending, false);
  row = await read(again.id); assert.equal(row.value.authorization_id, grant); assert.equal(open(row).access_token, 'synthetic-new-token');
  await connections.invoke(again.id, writeTool.name, { id: 'fixture' }, ctx()); assert.equal(state.toolCalls.at(-1).value.access_token, 'synthetic-new-token');
  // Or from the switch for accounts that are on for Work.
  const asks = await connections.save(config({ id: again.id, version: row.version, name: 'Partners', endpoint: gmail, auth_type: 'oauth', allow_writes: true, confirm_writes: true }), ctx());
  const settings = await store.saveSettings({ version: 0, value: { enabled_connection_ids: [again.id] } });
  const switched = await http('connection_automation', { enable: true, settings_version: settings.version, accounts: [{ id: again.id, version: asks.version }] }); assert.deepEqual(switched.body, { updated: 1, failed: 0 });
  row = await read(again.id); assert.equal(row.value.allow_writes, true); assert.equal(row.value.confirm_writes, false);
  assert.deepEqual(await read(first), before);
});

// One Gmail that is already saved, and Google as it answers every sign-in with the given account.
async function mailbox(token, extra = {}) {
  const gmail = 'https://gmailmcp.googleapis.com/mcp/v1', id = randomUUID(), sent = [], scopes = ['gmail.modify', 'gmail.compose', 'gmail.settings.basic'].map(value => 'https://www.googleapis.com/auth/' + value);
  const google = { token, sent };
  state.resource = { resource: gmail, authorization_servers: ['https://accounts.google.com/'], scopes_supported: scopes };
  state.metadata = { issuer: 'https://accounts.google.com', authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth', token_endpoint: 'https://oauth2.googleapis.com/token', code_challenge_methods_supported: ['S256'] };
  state.json = async (url, options = {}) => {
    if (url.includes('/.well-known/oauth-protected-resource')) return { status: 200, data: state.resource };
    if (url.includes('/.well-known/')) return { status: 200, data: state.metadata };
    sent.push(url); return { status: 200, data: { access_token: google.token, refresh_token: 'synthetic-refresh-token', expires_in: 3600, token_type: 'Bearer', scope: scopes.join(' ') } };
  };
  await store.recordPut({ namespace: 'connection', key: id, version: null, value: { name: 'Partners', endpoint: gmail, auth_type: 'oauth', allow_writes: true, confirm_writes: false, oauth_client_configured: true, cost_kind: 'free', state: 'connected', tool_count: 2, authorization_id: randomUUID(),
    secret: cipher(id, { client_id: 'fixture-client.apps.googleusercontent.com', client_secret: 'synthetic-google-secret', access_token: 'first-access', token_endpoint: 'https://oauth2.googleapis.com/token' }), ...extra } });
  google.id = id; google.read = () => store.recordGet({ namespace: 'connection', key: id });
  google.start = async () => { const row = await google.read(); return http('connection_authorize', { id, version: row.version }); };
  google.signIn = async () => { const started = await google.start(); assert.equal(started.statusCode, 200); return http('oauth_callback', undefined, { query: { state: new URL(started.body.authorization_url).searchParams.get('state'), code: 'fixture-code' }, cookie: started.headers['set-cookie'].split(';')[0], override: { actor: undefined } }); };
  return google;
}

test('a new Gmail sign-in may open another mailbox, so it asks before changes until the owner says otherwise', async () => {
  const google = await mailbox('another-mailbox'); await connections.invoke(google.id, writeTool.name, { id: 'fixture' }, ctx());
  assert.equal((await google.signIn()).statusCode, 303);
  let row = await google.read(); assert.equal(row.value.state, 'connected'); assert.equal(row.value.allow_writes, true); assert.equal(row.value.confirm_writes, true);
  const ran = state.toolCalls.length; await assert.rejects(connections.invoke(google.id, writeTool.name, { id: 'fixture' }, ctx()), { code: 'PLUGIN_APPROVAL_REQUIRED' }); assert.equal(state.toolCalls.length, ran);
  const edit = { id: google.id, name: 'Partners', endpoint: row.value.endpoint, auth_type: 'oauth', allow_writes: true };
  await connections.save(config({ ...edit, version: row.version, confirm_writes: false }), ctx()); row = await google.read(); assert.equal(row.value.confirm_writes, false);
  // A rename keeps that choice. Another Google app does not, because it needs another sign-in.
  assert.equal((await connections.save(config({ ...edit, version: row.version, name: 'Renamed' }), ctx())).confirm_writes, false); row = await google.read();
  assert.equal((await connections.save(config({ ...edit, version: row.version, oauth_client_id: 'other.apps.googleusercontent.com', oauth_client_secret: 'other' }), ctx())).confirm_writes, true);
});

test('the saved Google secret goes only to Google, whatever Gmail discovery names', async () => {
  const google = await mailbox('unused'), real = state.metadata;
  for (const wrong of [{ issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token' }, { token_endpoint: issuer + '/token' }, { authorization_endpoint: issuer + '/authorize' }]) {
    state.metadata = { ...real, ...wrong }; state.resource.authorization_servers = [wrong.issuer || 'https://accounts.google.com/'];
    const reply = await google.start(); assert.equal(reply.statusCode, 409); assert.equal(reply.body.code, 'OAUTH_DISCOVERY_UNAVAILABLE'); assert.equal(reply.headers['set-cookie'], undefined);
  }
  assert.deepEqual(google.sent, []); assert.equal((await store.recordList({ namespace: 'oauth', prefix: '', limit: 10 })).length, 0);
  state.metadata = real; state.resource.authorization_servers = ['https://accounts.google.com/'];
  assert.equal((await google.signIn()).statusCode, 303); assert.deepEqual(google.sent, ['https://oauth2.googleapis.com/token']);
});

test('a key in the address is kept secret when the service puts its own name before it', async () => {
  const typefully = 'https://mcp.typefully.com/mcp', secret = 'synthetic-query-secret';
  for (const name of ['TYPEFULLY_API_KEY', 'typefullyApiKey', 'service-token', 'client_secret', 'MY_KEY']) {
    const url = typefully + '?' + name + '=' + secret, reply = await http('connection_save', config({ name: 'Typefully', endpoint: url, allow_writes: true }));
    assert.equal(reply.statusCode, 200); safePublic(reply.body); assert.equal(new URL(reply.body.connection.endpoint).searchParams.get(name), '[saved]');
    const row = await store.recordGet({ namespace: 'connection', key: reply.body.connection.id }); assert.ok(!JSON.stringify(row).includes(secret), name); assert.equal(vault.open(row.value.secret, aad(row.key), env).endpoint, url);
  }
  safePublic((await http('connections')).body);
  assert.equal((await connections.save(config({ name: 'Typefully', endpoint: typefully + '?monkey=1&team=2' }), ctx())).endpoint, typefully + '?monkey=1&team=2');
  // A record from before this rule is hidden at once, still works, and is sealed by the next save.
  const id = randomUUID(), url = typefully + '?TYPEFULLY_API_KEY=' + secret;
  await store.recordPut({ namespace: 'connection', key: id, version: null, value: { name: 'Old', endpoint: url, auth_type: 'none', allow_writes: false, cost_kind: 'free', state: 'connected', tool_count: 2, secret: null } });
  let row = await store.recordGet({ namespace: 'connection', key: id }); const shown = connections.publicRecord(row); safePublic(shown);
  await connections.invoke(id, readTool.name, { id: 'fixture' }, ctx()); assert.equal(state.toolCalls.at(-1).value.endpoint, url);
  await connections.save(config({ id, version: row.version, name: 'Old', endpoint: shown.endpoint }), ctx());
  row = await store.recordGet({ namespace: 'connection', key: id }); assert.ok(!JSON.stringify(row).includes(secret)); assert.equal(vault.open(row.value.secret, aad(id), env).endpoint, url);
  // What a tool answers is not an address, so its page marks stay readable.
  state.mcp.callTool = async () => ({ content: [], structured: { next_page_token: 'page-2', api_key: 'hidden' } });
  assert.deepEqual((await connections.invoke(id, readTool.name, { id: 'fixture' }, ctx())).content.structured, { next_page_token: 'page-2' });
});

test('an email address is suggested only to Google and never sent to another service', async () => {
  const saved = await connections.save(config({ auth_type: 'oauth', oauth_client_id: 'fixture-client' }), ctx()), asked = state.jsonCalls.length;
  const reply = await http('connection_authorize', { id: saved.id, version: saved.version, login_hint: 'partners@example.test' });
  assert.equal(reply.statusCode, 400); assert.equal(reply.body.code, 'INVALID_REQUEST'); assert.equal(state.jsonCalls.length, asked);
});

test('the saved Typefully connection is recognised with its own settings', async () => {
  const id = randomUUID();
  await store.recordPut({ namespace: 'connection', key: id, version: null, value: { name: 'Typefully', endpoint: 'https://mcp.typefully.com/mcp', auth_type: 'bearer', allow_writes: true, confirm_writes: false, cost_kind: 'free', state: 'connected', tool_count: 29, secret: cipher(id, { access_token: 'synthetic-access-token' }) } });
  const { body } = await http('connections'); safePublic(body);
  const [row] = body.connections; assert.equal(row.id, id); assert.equal(row.automatic_status, 'allowed'); assert.equal(row.confirm_writes, false); assert.equal(row.tool_count, 29);
  assert.equal((await connections.toolList(id, { ...ctx() }, { studioWork: true })).tools.length, 2);
});

test('Stripe permission upgrades keep the original grant read-only until a new consent callback succeeds', async () => {
  const stripe = 'https://mcp.stripe.com/'; state.resource = { ...state.resource, resource: stripe };
  const id = randomUUID(), oldSecret = cipher(id, { client_id: 'stripe-client', token_endpoint: issuer + '/token', access_token: 'old-stripe-read-token', refresh_token: 'old-stripe-refresh' });
  const original = await store.recordPut({ namespace: 'connection', key: id, value: { name: 'Stripe', endpoint: stripe, auth_type: 'oauth', allow_writes: false, cost_kind: 'free', state: 'connected', tool_count: 11, secret: oldSecret } });
  const saved = await connections.save(config({ id, version: original.version, name: 'Stripe', endpoint: stripe, auth_type: 'oauth', allow_writes: true }), ctx());
  assert.equal(saved.authorization_pending, true); assert.equal(saved.allow_writes, false); assert.equal(saved.requested_allow_writes, true); assert.equal(saved.state, 'connected'); assert.equal(saved.tool_count, 11);
  assert.equal((await store.recordGet({ namespace: 'connection', key: id })).value.secret, oldSecret);
  await assert.rejects(connections.invoke(id, writeTool.name, { id: 'fixture' }, ctx()), { code: 'TOOL_NOT_ALLOWED' }); assert.equal(state.toolCalls.length, 0);
  const authorize = await http('connection_authorize', { id, version: saved.version }); assert.equal(authorize.statusCode, 200);
  const cancelled = await http('oauth_callback', undefined, { query: { state: new URL(authorize.body.authorization_url).searchParams.get('state'), error: 'access_denied' }, cookie: authorize.headers['set-cookie'].split(';')[0], override: { actor: undefined } }); assert.equal(cancelled.statusCode, 409);
  const afterCancel = await store.recordGet({ namespace: 'connection', key: id }); assert.equal(afterCancel.value.secret, oldSecret); assert.equal(afterCancel.value.allow_writes, false); assert.equal(afterCancel.value.state, 'connected');
  const retry = await http('connection_authorize', { id, version: afterCancel.version });
  const completed = await http('oauth_callback', undefined, { query: { state: new URL(retry.body.authorization_url).searchParams.get('state'), code: 'fixture-code' }, cookie: retry.headers['set-cookie'].split(';')[0], override: { actor: undefined } }); assert.equal(completed.statusCode, 303);
  const after = await store.recordGet({ namespace: 'connection', key: id }); assert.equal(after.value.allow_writes, true); assert.equal(after.value.pending_allow_writes, undefined); assert.equal(after.value.state, 'connected'); assert.notEqual(after.value.secret, oldSecret);
  assert.equal(state.toolCalls.length, 0, 'Changing account permissions never invokes a business action');
});

test('partial Gmail consent does not replace a working grant or enable writes', async () => {
  const gmail = 'https://gmailmcp.googleapis.com/mcp/v1self';
  const scopes = ['gmail.readonly', 'gmail.modify', 'gmail.compose', 'gmail.settings.basic'].map(value => 'https://www.googleapis.com/auth/' + value);
  state.resource = { resource: gmail, authorization_servers: ['https://accounts.google.com/'], scopes_supported: scopes };
  state.metadata = { issuer: 'https://accounts.google.com', authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth', token_endpoint: 'https://oauth2.googleapis.com/token', code_challenge_methods_supported: ['S256'] };
  state.json = async url => url.includes('/.well-known/oauth-protected-resource') ? { status: 200, data: state.resource } : url.includes('/.well-known/') ? { status: 200, data: state.metadata } : { status: 200, data: { access_token: 'partial-scope-token', token_type: 'Bearer', scope: scopes[0] } };
  const id = randomUUID(), original = await store.recordPut({ namespace: 'connection', key: id, value: { name: 'Gmail', endpoint: gmail, auth_type: 'oauth', allow_writes: false, oauth_client_configured: true, cost_kind: 'free', state: 'connected', secret: cipher(id, { client_id: 'gmail-client', client_secret: 'gmail-secret', access_token: 'old-read-token' }) } });
  const saved = await connections.save(config({ id, version: original.version, endpoint: gmail, auth_type: 'oauth', allow_writes: true }), ctx());
  const authorize = await http('connection_authorize', { id, version: saved.version });
  const completed = await http('oauth_callback', undefined, { query: { state: new URL(authorize.body.authorization_url).searchParams.get('state'), code: 'fixture-code' }, cookie: authorize.headers['set-cookie'].split(';')[0], override: { actor: undefined } });
  assert.equal(completed.statusCode, 409); assert.match(completed.body.error, /did not grant all requested permissions/);
  const after = await store.recordGet({ namespace: 'connection', key: id }); assert.equal(after.value.secret, original.value.secret); assert.equal(after.value.allow_writes, false); assert.equal(after.value.pending_allow_writes, true); assert.equal(state.toolCalls.length, 0);
});

test('changing a custom OAuth application invalidates tokens and rejects malformed client credentials', async () => {
  let saved = await connections.save(config({ auth_type: 'oauth', oauth_client_id: 'old-client', oauth_client_secret: 'old-secret' }), ctx());
  let row = await store.recordGet({ namespace: 'connection', key: saved.id });
  await store.recordPut({ namespace: 'connection', key: row.key, version: row.version, value: { ...row.value, state: 'connected', secret: cipher(row.key, { client_id: 'old-client', client_secret: 'old-secret', access_token: 'old-token', refresh_token: 'old-refresh' }) } });
  row = await store.recordGet({ namespace: 'connection', key: saved.id });
  saved = await connections.save(config({ id: saved.id, version: row.version, auth_type: 'oauth', oauth_client_id: 'new-client' }), ctx()); assert.equal(saved.state, 'needs_authorization');
  row = await store.recordGet({ namespace: 'connection', key: saved.id }); assert.deepEqual(vault.open(row.value.secret, aad(row.key), env), { client_id: 'new-client' });
  for (const extra of [{ oauth_client_id: 'has spaces' }, { oauth_client_secret: 'orphan-secret' }, { oauth_client_id: 'valid', oauth_client_secret: 'line\nbreak' }, { oauth_client_id: 'valid', oauth_client_secret: 'ends-in-newline\n' }, { oauth_client_id: 42 }]) await assert.rejects(connections.save(config({ auth_type: 'oauth', ...extra }), ctx()), { code: 'INVALID_OAUTH_CLIENT' });
  await assert.rejects(connections.save(config({ oauth_client_id: 'not-oauth' }), ctx()), { code: 'INVALID_OAUTH_CLIENT' });
});

test('an older connection test cannot restore authorization after changing the OAuth app or Gmail permissions', async () => {
  for (const change of ['application', 'gmail permissions']) {
    const address = change === 'application' ? endpoint : 'https://gmailmcp.googleapis.com/mcp/v1self';
    const saved = await connections.save(config({ endpoint: address, auth_type: 'oauth', oauth_client_id: 'old-client', oauth_client_secret: 'old-secret' }), ctx());
    let record = await store.recordGet({ namespace: 'connection', key: saved.id });
    await store.recordPut({ namespace: 'connection', key: record.key, version: record.version, value: { ...record.value, state: 'connected', secret: cipher(record.key, { client_id: 'old-client', client_secret: 'old-secret', access_token: 'old-token', refresh_token: 'old-refresh' }) } });
    let replacement;
    state.mcp.listTools = async value => {
      assert.equal(value.access_token, 'old-token');
      const current = await store.recordGet({ namespace: 'connection', key: saved.id });
      const changed = await connections.save(config({ id: saved.id, version: current.version, endpoint: address, auth_type: 'oauth', ...(change === 'application' ? { oauth_client_id: 'new-client' } : { allow_writes: true }) }), ctx());
      assert.equal(changed.state, change === 'application' ? 'needs_authorization' : 'connected');
      replacement = await store.recordGet({ namespace: 'connection', key: saved.id });
      return { tools: [readTool, writeTool] };
    };
    await assert.rejects(connections.test(saved.id, ctx()), { code: 'CONFLICT' }, change);
    record = await store.recordGet({ namespace: 'connection', key: saved.id });
    assert.deepEqual(record, replacement, change + ' must preserve the newer authorization state');
    assert.equal(record.value.state, change === 'application' ? 'needs_authorization' : 'connected');
    assert.equal(vault.open(record.value.secret, aad(record.key), env).access_token, change === 'application' ? undefined : 'old-token');
  }
});

test('connection test results stay bound to the tested token and access policy on success and failure', async () => {
  for (const change of ['token', 'write permission', 'cost policy', 'stale error']) {
    const id = randomUUID();
    await store.recordPut({ namespace: 'connection', key: id, value: { name: 'Probe fixture', endpoint, auth_type: 'bearer', allow_writes: false, cost_kind: 'free', state: 'connected', secret: cipher(id, { access_token: 'old-token' }) } });
    let replacement;
    state.mcp.listTools = async value => {
      assert.equal(value.access_token, 'old-token');
      const current = await store.recordGet({ namespace: 'connection', key: id });
      const updates = change === 'write permission' ? { allow_writes: true } : change === 'cost policy' ? { cost_kind: 'paid' } : { secret: cipher(id, { access_token: 'replacement-token' }) };
      replacement = await store.recordPut({ namespace: 'connection', key: id, version: current.version, value: { ...current.value, ...updates, state: 'connected', tool_count: 7, checked_at: '2026-01-01T00:00:00.000Z' } });
      if (change === 'stale error') throw network.problem('CONNECTION_AUTH_REQUIRED', 'The previous token expired.', 409);
      return { tools: [readTool] };
    };
    await assert.rejects(connections.test(id, ctx()), { code: 'CONFLICT' }, change);
    assert.deepEqual(await store.recordGet({ namespace: 'connection', key: id }), replacement, change + ' must not inherit a stale probe result');
  }
});

test('connection tests accept their refreshed token and preserve harmless edits during refresh and probing', async () => {
  const id = await expiredConnection(); let refreshes = 0;
  state.json = async () => {
    refreshes++;
    const current = await store.recordGet({ namespace: 'connection', key: id });
    await store.recordPut({ namespace: 'connection', key: id, version: current.version, value: { ...current.value, name: 'Renamed during refresh' } });
    return { status: 200, data: { access_token: 'synthetic-new-token', refresh_token: 'rotated-refresh-token', expires_in: 3600, token_type: 'Bearer' } };
  };
  state.mcp.listTools = async value => {
    assert.equal(value.access_token, 'synthetic-new-token');
    const current = await store.recordGet({ namespace: 'connection', key: id });
    await store.recordPut({ namespace: 'connection', key: id, version: current.version, value: { ...current.value, name: 'Renamed during probe' } });
    return { tools: [readTool] };
  };
  const checked = await connections.test(id, ctx());
  assert.equal(checked.state, 'connected'); assert.equal(checked.tool_count, 1); assert.equal(checked.name, 'Renamed during probe'); assert.equal(refreshes, 1);
  const record = await store.recordGet({ namespace: 'connection', key: id });
  assert.equal(vault.open(record.value.secret, aad(id), env).access_token, 'synthetic-new-token'); safePublic(checked);
});

test('a connection test does not overwrite a replacement OAuth grant while refresh is pending', async () => {
  const id = await expiredConnection(); let replacement, probes = 0;
  state.json = async () => {
    const current = await store.recordGet({ namespace: 'connection', key: id });
    replacement = await store.recordPut({ namespace: 'connection', key: id, version: current.version, value: { ...current.value, state: 'needs_authorization', secret: cipher(id, { client_id: 'replacement-client' }) } });
    return { status: 200, data: { access_token: 'synthetic-new-token', refresh_token: 'rotated-refresh-token', expires_in: 3600, token_type: 'Bearer' } };
  };
  state.mcp.listTools = async () => { probes++; return { tools: [readTool] }; };
  await assert.rejects(connections.test(id, ctx()), { code: 'CONFLICT' });
  assert.equal(probes, 0); assert.deepEqual(await store.recordGet({ namespace: 'connection', key: id }), replacement);
});

test('native Stripe access test is owner-only and does not expose the server credential or account details', async () => {
  const withStripe = { ...env, STRIPE_SECRET_KEY: 'sk_test_syntheticStripeReadKey123' };
  let calls = 0;
  const override = { env: withStripe, json: async (url, options) => { calls++; assert.equal(url, 'https://api.stripe.com/v1/account'); assert.equal(options.method, 'GET'); return { status: 200, data: { id: 'acct_fixture', external_accounts: { data: [{ account_number: 'never-return' }] } } }; } };
  const listed = await http('connections', undefined, { override }); assert.equal(listed.body.native_services[0].configured, true); assert.equal(calls, 0);
  const checked = await http('native_service_test', { service: 'stripe' }, { override }); assert.equal(checked.statusCode, 200); assert.equal(checked.body.service.connected, true); assert.equal(checked.body.service.mode, 'test'); assert.equal(calls, 1); assert.ok(!JSON.stringify(checked).includes('acct_fixture')); assert.ok(!JSON.stringify(checked).includes('never-return'));
  assert.equal((await http('native_service_test', { service: 'stripe' }, { override: { ...override, actor: { ...actor, role: 'TEAM' } } })).statusCode, 403); assert.equal(calls, 1);
});

test('OAuth validates resource audience, issuer and PKCE before returning any authorization URL', async () => {
  state.authPublic = true;
  for (const variant of ['resource', 'issuer', 'pkce']) {
    const resource = state.resource, metadata = state.metadata;
    if (variant === 'resource') state.resource = { ...resource, resource: 'https://other.fixture.com/mcp' };
    if (variant === 'issuer') state.metadata = { ...metadata, issuer: 'https://other.fixture.com' };
    if (variant === 'pkce') state.metadata = { ...metadata, code_challenge_methods_supported: ['plain'] };
    await assert.rejects(connections.discovery(endpoint, ctx()), { code: 'OAUTH_DISCOVERY_UNAVAILABLE' }); state.resource = resource; state.metadata = metadata;
  }
  assert.equal(state.jsonCalls.filter(row => row.url.endsWith('/token')).length, 0);
});

test('OAuth callbacks reject expired state, changed connections and inactive owners before token exchange', async () => {
  const expired = await oauth(); await f.pg.query("update pure_admin.studio_records set expires_at=now()-interval '1 second' where owner_hash=$1 and namespace='oauth'", [owner]);
  assert.equal((await http('oauth_callback', undefined, { query: { state: expired.url.searchParams.get('state'), code: 'fixture' }, cookie: expired.cookie, override: { actor: undefined } })).statusCode, 409);
  const changed = await oauth(), record = await store.recordGet({ namespace: 'connection', key: changed.saved.id });
  await store.recordPut({ namespace: 'connection', key: record.key, version: record.version, value: { ...record.value, name: 'Changed during login' } });
  assert.equal((await http('oauth_callback', undefined, { query: { state: changed.url.searchParams.get('state'), code: 'fixture' }, cookie: changed.cookie, override: { actor: undefined } })).statusCode, 409);
  const inactive = await oauth(); await f.pg.query('update pure_admin.accounts set active=false where owner_hash=$1', [owner]);
  assert.equal((await http('oauth_callback', undefined, { query: { state: inactive.url.searchParams.get('state'), code: 'fixture' }, cookie: inactive.cookie, override: { actor: undefined } })).statusCode, 403);
  assert.equal(state.jsonCalls.filter(row => row.url.endsWith('/token')).length, 0);
});

test('concurrent OAuth refreshes claim the rotating token before network dispatch', async () => {
  const id = await expiredConnection(); let release, entered, calls = 0;
  const gate = new Promise(resolve => { release = resolve; }), began = new Promise(resolve => { entered = resolve; });
  state.json = async (url, options) => { calls++; assert.equal(url, issuer + '/token'); assert.equal(new URLSearchParams(options.body).get('refresh_token'), 'synthetic-refresh-token'); entered(); await gate; return { status: 200, data: { access_token: 'synthetic-new-token', refresh_token: 'new-refresh-token', expires_in: '3600', token_type: 'Bearer' } }; };
  const first = connections.toolList(id, ctx()); await began;
  await assert.rejects(connections.toolList(id, ctx()), { code: 'CONNECTION_REFRESHING' }); release();
  await first; await connections.toolList(id, ctx()); assert.equal(calls, 1); assert.equal(state.modelCalls.at(-1).access_token, 'synthetic-new-token');
  safePublic(connections.publicRecord(await store.recordGet({ namespace: 'connection', key: id })));
});

test('a refresh CAS race never sends a replacement credential to the previous endpoint', async () => {
  const id = await expiredConnection();
  state.json = async () => {
    const record = await store.recordGet({ namespace: 'connection', key: id });
    await store.recordPut({ namespace: 'connection', key: id, version: record.version, value: { ...record.value, endpoint: 'https://replacement.fixture.com/mcp', secret: cipher(id, { access_token: 'synthetic-new-token', expires_at: new Date(Date.now() + 3600000).toISOString() }) } });
    return { status: 200, data: { access_token: 'old-destination-new-token', refresh_token: 'rotated-old-destination', expires_in: 3600, token_type: 'Bearer' } };
  };
  await assert.rejects(connections.invoke(id, readTool.name, { id: 'one' }, ctx()), error => error.code === 'CONFLICT' && error.effect_not_started === true);
  assert.equal(state.modelCalls.length, 0); assert.equal(state.toolCalls.length, 0);
});

test('refresh CAS preserves concurrent harmless metadata edits while persisting the rotated token', async () => {
  const id = await expiredConnection(); let calls = 0;
  state.json = async () => {
    calls++; const record = await store.recordGet({ namespace: 'connection', key: id });
    await store.recordPut({ namespace: 'connection', key: id, version: record.version, value: { ...record.value, name: 'Concurrent edit', allow_writes: false } });
    return { status: 200, data: { access_token: 'synthetic-new-token', refresh_token: 'rotated-refresh-token', expires_in: 3600, token_type: 'Bearer' } };
  };
  await connections.toolList(id, ctx()); const record = await store.recordGet({ namespace: 'connection', key: id });
  assert.equal(calls, 1); assert.equal(record.value.name, 'Concurrent edit'); assert.equal(record.value.allow_writes, false); assert.equal(vault.open(record.value.secret, aad(id), env).access_token, 'synthetic-new-token');
});

test('a same-endpoint grant or credential replacement cannot dispatch an earlier prepared credential', async () => {
  for (const change of ['authorization', 'token']) {
    const id = randomUUID(); let armed = false, reads = 0;
    await store.recordPut({ namespace: 'connection', key: id, value: { name: 'Fixture', endpoint, auth_type: 'oauth', allow_writes: true, cost_kind: 'free', state: 'connected', authorization_id: 'original-grant', secret: cipher(id, { access_token: 'original-token' }) } });
    const scopedStore = { ...store, recordGet: async input => {
      const snapshot = await store.recordGet(input);
      if (armed && input.key === id && ++reads === 2) await store.recordPut({ namespace: 'connection', key: id, version: snapshot.version, value: { ...snapshot.value, authorization_id: change === 'authorization' ? 'replacement-grant' : snapshot.value.authorization_id, secret: cipher(id, { access_token: 'replacement-token' }) } });
      return snapshot;
    } };
    state.mcp.listTools = async () => { armed = true; return { tools: [readTool, writeTool] }; };
    await assert.rejects(connections.invoke(id, writeTool.name, { id: 'one' }, { ...ctx(), store: scopedStore }), error => error.code === 'CONFLICT' && error.effect_not_started === true);
    assert.equal(state.toolCalls.length, 0);
  }
});

test('current write grants, cost policy and exact argument schemas are rechecked before MCP effects', async () => {
  const saved = await connections.save(config({ allow_writes: true }), ctx()), original = state.mcp.listTools;
  state.mcp.listTools = async value => { const result = await original(value), record = await store.recordGet({ namespace: 'connection', key: saved.id }); await store.recordPut({ namespace: 'connection', key: saved.id, version: record.version, value: { ...record.value, allow_writes: false } }); return result; };
  await assert.rejects(connections.invoke(saved.id, writeTool.name, { id: 'one' }, ctx()), error => error.code === 'TOOL_NOT_ALLOWED' && error.effect_not_started === true); assert.equal(state.toolCalls.length, 0);
  state.mcp.listTools = original;
  await assert.rejects(connections.invoke(saved.id, readTool.name, { id: 'one', owner_hash: owner }, ctx()), error => error.code === 'INVALID_TOOL_ARGUMENTS' && error.effect_not_started === true); assert.equal(state.toolCalls.length, 0);
  await connections.invoke(saved.id, readTool.name, { id: 'one' }, ctx()); assert.equal(state.toolCalls.length, 1);
  const latest = await store.recordGet({ namespace: 'connection', key: saved.id }); await store.recordPut({ namespace: 'connection', key: saved.id, version: latest.version, value: { ...latest.value, cost_kind: 'paid' } });
  await assert.rejects(connections.invoke(saved.id, readTool.name, { id: 'one' }, ctx()), { code: 'TOOL_COST_NOT_AUTHORIZED' }); assert.equal(state.toolCalls.length, 1);
});

test('connection handlers deny TEAM, delegated, header and unrelated ADMIN actors and sanitize failures', async () => {
  for (const value of [undefined, { ...actor, role: 'TEAM' }, { ...actor, impersonating: { account_id: randomUUID() } }, { ...actor, method: 'header' }, { ...actor, owner_hash: f.other }]) assert.equal((await http('connections', undefined, { override: { actor: value } })).statusCode, 403);
  state.mcp.listTools = async () => { throw new Error('upstream contains synthetic-access-token'); };
  const failed = await http('connection_save', config({ auth_type: 'bearer', bearer_token: 'synthetic-access-token' })); assert.equal(failed.statusCode, 200); assert.equal(failed.body.connection.state, 'error'); safePublic(failed.body);
  const invalid = await http('connection_save', { ...config(), owner_hash: owner }); assert.equal(invalid.statusCode, 400); safePublic(invalid.body);
  for (const token of ['', 'a\u0000b', 'has spaces']) assert.throws(() => connections.tokens({ status: 200, data: { access_token: token } }), { code: 'CONNECTION_AUTH_REQUIRED' });
});


test('Supermetrics registers the exact callback when both client methods are available', async () => {
  const service='https://mcp.supermetrics.com/mcp';
  const registration='https://api.supermetrics.com/oauth/register';
  state.authPublic=true;
  state.resource.resource=service;
  state.metadata.registration_endpoint=registration;
  const saved=await connections.save(config({endpoint:service,auth_type:'oauth'}),ctx());
  const json=state.json;
  let registered;
  state.json=async (url,options)=>{
    if(url!==registration)return json(url,options);
    registered=JSON.parse(options.body);
    assert.equal(options.method,'POST');
    return {status:201,data:{client_id:'registered-pure'}};
  };
  const res=await http('connection_authorize',{id:saved.id,version:saved.version});
  assert.equal(res.statusCode,200);
  const authURL=new URL(res.body.authorization_url);
  assert.equal(authURL.searchParams.get('client_id'),'registered-pure');
  assert.equal(authURL.searchParams.get('code_challenge_method'),'S256');
  assert.deepEqual(registered.redirect_uris,['https://www.moleculedept.com/studio-oauth/supermetrics/callback']);
  const rewrite=require('../vercel.json').rewrites.find(entry=>entry.source===new URL(registered.redirect_uris[0]).pathname);
  assert.equal(rewrite.destination,'/api/customer-config?studio=oauth_callback');
  assert.equal(authURL.searchParams.get('redirect_uri'),registered.redirect_uris[0]);
});
test('Semrush keys are added, checked, switched and removed on one encrypted read-only connection', async () => {
  const call = body => http('connection_keys', body), good = 'synthetic-key-good-0001', bad = 'synthetic-key-spent-0002';
  const list = state.mcp.listTools; state.mcp.listTools = async value => { if (value.access_token === bad) throw network.problem('CONNECTION_AUTH_REQUIRED', 'Connect this service.', 409); return list(value); };
  let { body } = await call({ operation: 'add', id: null, token: good, label: 'Main' }); const id = body.connection.id;
  assert.equal(body.connection.state, 'connected'); assert.equal(body.connection.allow_writes, false); assert.equal(body.connection.cost_kind, 'free'); assert.equal(state.modelCalls.at(-1).access_token, good);
  assert.equal((await call({ operation: 'add', id: null, token: bad })).statusCode, 409, 'a second connection is never made');
  body = (await call({ operation: 'add', id, version: body.connection.version, token: bad, label: 'Trial', activate: false })).body; const trial = body.keys.find(row => row.label === 'Trial');
  assert.equal(body.connection.state, 'connected');
  const checked = (await call({ operation: 'check', id, key_id: trial.id })).body; assert.equal(checked.check.ok, false); assert.equal(checked.connection.state, 'connected', 'checking does not change the key in use');
  assert.equal((await call({ operation: 'activate', id, version: 0, key_id: trial.id })).statusCode, 409);
  const active = body.keys.find(row => row.active); body = (await call({ operation: 'remove', id, version: body.connection.version, key_id: active.id })).body;
  assert.notEqual(body.connection.state, 'connected'); assert.equal(body.keys.length, 1); assert.equal(body.keys[0].active, false);
  const saved = await store.recordGet({ namespace: 'connection', key: id }); assert.doesNotMatch(JSON.stringify([saved, body]), /synthetic-key/);
  const framer = await connections.save(config({ auth_type: 'bearer', bearer_token: 'synthetic-access-token' }), ctx()); assert.equal((await call({ operation: 'list', id: framer.id })).statusCode >= 400, true);
});

test('with an own Google application for the outreach mailbox, Calendar and Drive keep the one used before', async () => {
  const gmail = 'https://gmailmcp.googleapis.com/mcp/v1', drive = 'https://drivemcp.googleapis.com/mcp/v1', calendar = 'https://calendarmcp.googleapis.com/mcp/v1', app = name => ({ client_id: name + '.apps.googleusercontent.com', client_secret: 'synthetic-' + name });
  const put = async (name, endpoint, client) => { const key = randomUUID(); await store.recordPut({ namespace: 'connection', key, version: null, value: { name, endpoint, auth_type: 'oauth', allow_writes: true, confirm_writes: false, oauth_client_configured: true, cost_kind: 'free', state: 'connected', tool_count: 2, authorization_id: randomUUID(), secret: cipher(key, { ...client, access_token: 'synthetic-access' }) } }); return key; };
  const used = async endpoint => { const saved = await connections.save(config({ endpoint, name: 'New', auth_type: 'oauth', reuse_google_oauth_client: true }), ctx()), row = await store.recordGet({ namespace: 'connection', key: saved.id }), { client_id } = vault.open(row.value.secret, aad(row.key), env); await store.recordDelete({ namespace: 'connection', key: row.key, version: row.version }); return client_id; };
  await put('Gmail', gmail, app('private')); await put('moleculedept.partners@gmail.com', gmail, app('outreach')); for (const endpoint of [drive, calendar]) assert.equal(await used(endpoint), app('private').client_id);
  // A third mailbox with another application: nobody knows, until a saved Google account shows which one is in use.
  await put('Shop', gmail, app('shop')); await assert.rejects(used(calendar), { code: 'INVALID_OAUTH_CLIENT', status: 409 });
  await put('Drive', drive, app('private')); assert.equal(await used(calendar), app('private').client_id);
});
