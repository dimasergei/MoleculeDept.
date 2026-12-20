'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {ownerHash} = require('../lib/admin-auth');
const connections = require('../lib/studio-connections');
const vault = require('../lib/studio-crypto');
const drive = 'https://drivemcp.googleapis.com/mcp/v1';
const calendar = 'https://calendarmcp.googleapis.com/mcp/v1';
const prefix = 'https://www.googleapis.com/auth/';
const client = {client_id:'fixture.apps.googleusercontent.com', client_secret:'synthetic-client-secret'};

function fixture() {
  const env = {SITE_URL:'https://getpurelabs.com', ADMIN_AUTH_EMAIL:'connector@example.test',
    ADMIN_AUTH_SIGNING_SECRET:'synthetic-signing-'.repeat(4), ADMIN_ORDERS_PASSWORD:'synthetic-password-'.repeat(4),
    STUDIO_ENCRYPTION_KEY:Buffer.alloc(32, 19).toString('base64url')};
  const actor = {method:'session', role:'ADMIN', actor_role:'ADMIN', owner_hash:ownerHash(env)};
  const aad = id => actor.owner_hash + ':connection:' + id;
  const rows = new Map();
  const store = {
    async recordGet({namespace,key}) { return rows.get(namespace + key); },
    async recordList({namespace}) { return [...rows.values()].filter(r => r.namespace === namespace); },
    async recordPut({namespace,key,value,version}) {
      assert.equal(rows.get(namespace + key)?.version ?? null, version);
      const row = {namespace,key,value,version:randomUUID()};
      rows.set(namespace + key, row);
      return row;
    },
    async recordTake({namespace,key}) {
      const row = rows.get(namespace + key);
      rows.delete(namespace + key);
      return row;
    }
  };
  const gmailId = randomUUID();
  const gmailSecret = vault.seal({...client,access_token:'private-gmail-access',refresh_token:'private-gmail-refresh'}, aad(gmailId), env);
  rows.set('connection' + gmailId, {namespace:'connection',key:gmailId,value:{
    endpoint:'https://gmailmcp.googleapis.com/mcp/v1',auth_type:'oauth',oauth_client_configured:true,secret:gmailSecret
  }});
  const deps = {env, actor, store,
    mcp:{listTools: async config => {
      assert.equal(config.access_token,'separate-service-access');
      return {tools:[{name:'read', read_only:true}, {name:'write', read_only:false}]};
    }},
    json:async (url, options) => {
      assert.equal(url,'https://oauth2.googleapis.com/token');
      const form = new URLSearchParams(options.body);
      assert.equal(form.get('client_secret'),client.client_secret);
      assert.equal(form.has('resource'),false);
      assert.ok(form.get('code_verifier'));
      return {status:200, data:{access_token:'separate-service-access',scope:deps.scope}};
    }
  };
  const save = (endpoint, fields={}) => connections.save({name:'Google Workspace', endpoint, auth_type:'oauth',
    cost_kind:'free',allow_writes:true,confirm_writes:true,reuse_google_oauth_client:true,...fields}, deps);
  const row = id => rows.get('connection' + id).value;
  const secret = id => vault.open(row(id).secret,aad(id),env);
  async function http(action, body, query={}, cookie='') {
    const req = {method:body?'POST':'GET', headers:{'content-type':'application/json',cookie},body};
    const res = {headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},
      json(v){this.body=v;},end(){}};
    await connections.handle(req,res,new URLSearchParams({studio:action,...query}),deps);
    return res;
  }
  async function authorize({id,version}) {
    const res = await http('connection_authorize',{id,version});
    assert.equal(res.code,200);
    const url = new URL(res.body.authorization_url);
    assert.equal(url.origin+url.pathname,'https://accounts.google.com/o/oauth2/v2/auth');
    assert.equal(url.searchParams.get('client_id'),client.client_id);
    assert.equal(url.searchParams.get('include_granted_scopes'),'false');
    assert.equal(url.searchParams.get('access_type'),'offline');
    assert.equal(url.searchParams.get('prompt'),'consent');
    assert.equal(url.searchParams.get('code_challenge_method'),'S256');
    assert.equal(url.searchParams.has('resource'),false);
    assert.doesNotMatch(url.href,/private-gmail|synthetic-client-secret/);
    const scope = url.searchParams.get('scope');
    return {scope, finish: async (granted=scope) => {
      deps.scope = granted;
      return http('oauth_callback',undefined,{state:url.searchParams.get('state'),code:'code'},res.headers['Set-Cookie'].split(';')[0]);
    }};
  }
  return {save, row, secret, authorize, deps, gmailId, http};
}

for (const [endpoint,read,write] of [
  [drive,['drive.readonly'],'drive.file'],
  [calendar,['calendar.calendarlist.readonly','calendar.events.freebusy','calendar.events.readonly'],'calendar.events']
]) {
  test(new URL(endpoint).hostname + ' allows automatic changes only on the saved, scoped grant', async () => {
    const {save,authorize,row,secret,deps,http} = fixture();
    const saved = await save(endpoint);
    assert.equal((await (await authorize(saved)).finish()).code,303);
    const token = secret(saved.id);
    deps.store.getSettings = async () => ({version:5,value:{enabled_connection_ids:[saved.id]}});
    const tools = () => connections.toolList(saved.id,deps);
    const change = async enable => {
      const {id,version} = (await tools()).connection;
      const result = await http('connection_automation',{enable,settings_version:5,accounts:[{id,version}]});
      assert.deepEqual(result.body,{updated:1,failed:0});
      assert.deepEqual(secret(saved.id),token);
      const tool = (await tools()).tools.find(t=>t.name==='write');
      assert.ok(tool);
      assert.equal(Boolean(tool.requires_approval),!enable);
    };
    await change(true);
    await change(false);
    await change(true);
    const fresh = await authorize((await tools()).connection);
    assert.equal((await fresh.finish()).code,303);
    assert.equal(row(saved.id).automatic_access,undefined);
    assert.ok((await tools()).tools.find(t=>t.name==='write').requires_approval);
  });

  test(new URL(endpoint).hostname + ' reuses only the registration and requires separate consent for changes',async () => {
    const {save,secret,authorize,row,deps,gmailId} = fixture();
    const saved = await save(endpoint,{allow_writes:false});
    assert.equal(saved.state,'needs_authorization');
    assert.deepEqual(secret(saved.id),client);
    const first = await authorize(saved);
    assert.equal(first.scope,read.map(s=>prefix+s).join(' '));
    assert.equal((await first.finish()).code,303);
    assert.equal(row(saved.id).state,'connected');
    const current = await connections.toolList(saved.id,deps);
    assert.deepEqual(current.tools.map(t=>t.name),['read']);
    const pending = await save(endpoint,{id:saved.id,version:current.connection.version,reuse_google_oauth_client:undefined});
    assert.equal(pending.allow_writes,false);
    assert.equal(pending.authorization_pending,true);
    const upgrade = await authorize(pending);
    assert.equal(upgrade.scope,[...read,write].map(s=>prefix+s).join(' '));
    assert.equal((await upgrade.finish(first.scope)).code,409);
    assert.equal(row(saved.id).allow_writes,false);
    assert.equal((await (await authorize(pending)).finish()).code,303);
    const result = await connections.toolList(saved.id,deps);
    assert.ok(result.tools.find(tool=>tool.name==='write').requires_approval);
    assert.equal(secret(gmailId).access_token,'private-gmail-access');
    assert.equal(secret(saved.id).access_token,'separate-service-access');
    assert.equal(secret(saved.id).refresh_token,undefined);
    const reduced = await save(endpoint,{id:saved.id,version:result.connection.version,allow_writes:false,reuse_google_oauth_client:undefined});
    assert.equal(reduced.state,'needs_authorization');
    assert.deepEqual(secret(saved.id),client);
  });
}

test('registration reuse is opt-in and limited to exact endpoints with owner approval',async () => {
  const {save,row}=fixture();
  const saved=await save(drive,{reuse_google_oauth_client:undefined});
  assert.equal(row(saved.id).secret,null);
  for (const url of [drive+'?resource=other', calendar+'/other', 'https://other.example.com/mcp/v1']) {
    await assert.rejects(save(url),{code:'INVALID_OAUTH_CLIENT'});
  }
  await assert.rejects(save(drive,{confirm_writes:false}),{code:'INVALID_CONNECTION'});
  await assert.rejects(save(calendar,{oauth_client_id:'other'}),{code:'INVALID_OAUTH_CLIENT'});
});
