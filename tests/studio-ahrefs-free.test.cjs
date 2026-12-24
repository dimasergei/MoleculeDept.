'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const plugins = require('../lib/studio-rest-plugins');
const connections = require('../lib/studio-connections');
const vault = require('../lib/studio-crypto');

const endpoint = 'https://api.ahrefs.com/v3/public/domain-rating-free';
const topEndpoint = 'https://api.ahrefs.com/v3/public/domain-rating-top-domains';
const config = { endpoint, access_token: 'fake-ahrefs-api-key' };
const attribution = {
  attribution: 'Domain Rating by Ahrefs',
  attribution_url: 'https://ahrefs.com/',
  license: 'https://ahrefs.com/legal/domain-rating-license'
};
function fakeRequest() {
  const calls = [], deps = { request: async (url, options) => {
    calls.push({url, options});
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer ' + config.access_token);
    assert.equal(options.accept, 'application/json');
    const parsed = new URL(url);
    assert.equal(parsed.origin, 'https://api.ahrefs.com');
    const actual = parsed.origin + parsed.pathname;
    assert.ok([endpoint, topEndpoint].includes(actual));
    assert.equal(parsed.searchParams.get('output'), 'json');
    assert.doesNotMatch(url, /fake-ahrefs-api-key/);
    if (actual === endpoint) return {status:200,text:JSON.stringify({domain_rating:{domain_rating:0.2,license:'untrusted:' + config.access_token}})};
    const from = Number(parsed.searchParams.get('from')), to = Number(parsed.searchParams.get('to'));
    assert.ok(to >= from && to - from < 50);
    return {status:200,text:JSON.stringify({domains:[{rank:from,domain:'example.org',domain_rating:95.3,private:config.access_token}]})};
  }};
  return { calls, deps };
}
test('Ahrefs Free has one fixed provider and exactly two read-only zero-unit tools', async () => {
  const {calls,deps} = fakeRequest();
  assert.deepEqual(plugins.byEndpoint(endpoint), {
    id:'ahrefs-free',name:'Ahrefs Free',endpoint,auth_type:'bearer',cost_kind:'free',allow_writes:false
  });
  assert.equal(plugins.byEndpoint(topEndpoint), undefined);
  assert.equal(plugins.byEndpoint('https://api.ahrefs.com/mcp/mcp'), undefined);
  const res = plugins.listTools(config);
  assert.deepEqual(res.tools.map(t=>t.name), ['domain_rating_free','domain_rating_top_domains']);
  assert.ok(res.tools.every(t=>t.read_only === true && t.destructive === false && t.idempotent === true));
  assert.equal(calls.length,0);
  assert.deepEqual(await plugins.test(config,deps),res);
  assert.equal(calls.length,2);
  assert.equal(new URL(calls[0].url).searchParams.get('target'),'moleculedept.com');
  assert.equal(new URL(calls[1].url).searchParams.get('to'),'1');
});
test('domain rating response carries required attribution and excludes arbitrary provider fields', async () => {
  const {calls,deps} = fakeRequest();
  const result = await plugins.callTool(config,'domain_rating_free',{target:'moleculedept.com',version:'dr4'},deps);
  assert.deepEqual(result.structuredContent,{target:'moleculedept.com',version:'dr4',domain_rating:0.2,...attribution});
  assert.doesNotMatch(JSON.stringify(result), /fake-ahrefs-api-key/);
  assert.equal(new URL(calls[0].url).searchParams.get('version'),'dr4');
  const top = await plugins.callTool(config,'domain_rating_top_domains',{from:100,limit:10},deps);
  assert.deepEqual(top.structuredContent,{from:100,to:109,domains:[{domain:'example.org',rank:100,domain_rating:95.3}],...attribution});
  assert.doesNotMatch(JSON.stringify(top), /fake-ahrefs-api-key/);
});
test('Ahrefs never sends disallowed tool arguments, targets or paid operations', async () => {
  const {calls,deps} = fakeRequest();
  const call = (tool,args) => plugins.callTool(config,tool,args,deps);
  for (const target of ['https://www.moleculedept.com/private?key=secret','foo@bar.com','moleculedept.com#secret','127.0.0.1','internal.local','-oops.com','a..com']) {
    await assert.rejects(call('domain_rating_free',{target}), /argument|domain/i);
  }
  await assert.rejects(call('domain_rating_free',{target:'moleculedept.com',version:'dr5'}));
  await assert.rejects(call('domain_rating_free',{target:'moleculedept.com',url:'https://evil.com/'}));
  await assert.rejects(call('domain_rating_top_domains',{from:999999,limit:3}));
  await assert.rejects(call('domain_rating_top_domains',{from:1,limit:51}));
  await assert.rejects(call('site_explorer_all_backlinks',{target:'moleculedept.com'}));
  await assert.rejects(plugins.callTool({endpoint:'https://api.ahrefs.com/mcp/mcp',access_token:config.access_token},'domain_rating_free',{target:'moleculedept.com'},deps));
  assert.equal(calls.length,0);
});
test('authentication, rate limits and malformed output fail closed without revealing secrets', async () => {
  assert.throws(()=>plugins.listTools({endpoint}), {code:'CONNECTION_AUTH_REQUIRED'});
  for (const [status,code] of [[401,'CONNECTION_AUTH_REQUIRED'],[403,'CONNECTION_AUTH_REQUIRED'],[429,'PLUGIN_RATE_LIMITED'],[500,'PLUGIN_UNAVAILABLE']]) {
    await assert.rejects(plugins.test(config,{request:async()=>({status,text:config.access_token})}),{code});
  }
  for (const value of [null,{},'92',101,-1]) {
    await assert.rejects(plugins.callTool(config,'domain_rating_free',{target:'moleculedept.com'},{request:async()=>({status:200,text:JSON.stringify({domain_rating:{domain_rating:value}})})}),{code:'PLUGIN_INVALID_RESPONSE'});
  }
  const rows = [{domain:'example.org',rank:1,domain_rating:99},{domain:'example.net',rank:1,domain_rating:98}];
  await assert.rejects(plugins.callTool(config,'domain_rating_top_domains',{}, {request:async()=>({status:200,text:JSON.stringify({domains:rows})})}),{code:'PLUGIN_INVALID_RESPONSE'});
});
test('existing OAuth record can migrate to free native adapter only after key check, with no inherited grant', async () => {
  const {calls,deps:readDeps} = fakeRequest();
  const env = { STUDIO_ENCRYPTION_KEY: Buffer.alloc(32,7).toString('base64url') };
  const id = '018fbda0-f188-4251-9000-1a1c7eabe2df', actor = { owner_hash: 'owner-test' };
  const oldGrant = vault.seal({access_token:'old-oauth-token',client_id:'old-client'},actor.owner_hash+':connection:'+id,env);
  let row = {key:id,version:9,value:{name:'Ahrefs',endpoint:'https://api.ahrefs.com/mcp/mcp',auth_type:'oauth',allow_writes:true,cost_kind:'free',state:'needs_authorization',secret:oldGrant}};
  const store = {
    recordGet:async()=>structuredClone(row),
    recordList:async()=>[structuredClone(row)],
    recordPut:async({version,key,value})=> {
      assert.equal(key,id); assert.equal(version,row.version);
      row={key,version:version+1,value:structuredClone(value)};
      return structuredClone(row);
    }
  };
  const deps = {...readDeps,store,actor,env};
  const migration = {id,version:9,endpoint,name:'Ahrefs Free',auth_type:'bearer',allow_writes:false,cost_kind:'free',bearer_token:config.access_token};
  await assert.rejects(connections.save({...migration,bearer_token:''},deps),{code:'TOKEN_REQUIRED'});
  await assert.rejects(connections.save({...migration,allow_writes:true},deps),{code:'INVALID_CONNECTION'});
  await assert.rejects(connections.save(migration,{...deps,request:async()=>({status:401,text:'bad key'})}),{code:'CONNECTION_AUTH_REQUIRED'});
  assert.equal(row.version,9); assert.equal(row.value.secret,oldGrant);
  const saved=await connections.save(migration,deps);
  assert.equal(saved.state,'connected'); assert.equal(saved.transport,'rest'); assert.equal(saved.provider_id,'ahrefs-free'); assert.equal(saved.tool_count,2);
  assert.equal(saved.allow_writes,false); assert.equal(saved.cost_kind,'free');
  assert.doesNotMatch(JSON.stringify(saved), /fake-ahrefs-api-key|old-oauth-token|old-client/);
  assert.deepEqual(vault.open(row.value.secret,actor.owner_hash+':connection:'+id,env),{access_token:config.access_token});
  assert.equal(calls.length,2);
});
test('plugin catalog advertises the native free token preset separately from paid MCP', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../admin-studio-plugins.js'),'utf8'),{window});
  const catalog = window.PureStudioModules.plugins.catalog;
  const free = catalog.find(p=>p.id==='ahrefs-free'), paid = catalog.find(p=>p.id==='ahrefs');
  assert.equal(free.native_provider,'ahrefs-free'); assert.equal(free.auth_type,'bearer');
  assert.equal(free.endpoint,endpoint); assert.equal(free.setup_kind,'native');
  assert.equal(free.cost_kind,'free'); assert.equal(paid.cost_kind,'paid');
});
