'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const mcp = require('../lib/studio-mcp');
const connections = require('../lib/studio-connections');
const vault = require('../lib/studio-crypto');

const endpoint = 'https://mcp.semrush.com/v2/mcp';
const key = 'synthetic-semrush-key';
const env = { STUDIO_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64url') };
function service(expected, expectedEndpoint = endpoint) {
  const calls = [];
  const deps = {
    async request(url, opts) {
      assert.equal(url, expectedEndpoint);
      assert.equal(opts.headers.Authorization, expected);
      const input = opts.body ? JSON.parse(opts.body) : {};
      calls.push(input.method || opts.method);
      const headers = {'content-type':'application/json', 'mcp-session-id':'fixture-session'};
      if (!input.id) return {status:204,headers,text:''};
      let result;
      switch (input.method) {
        case 'initialize': result = {protocolVersion:mcp.PROTOCOL}; break;
        case 'tools/list':
          result = {tools:[
            {name:'domain_lookup', description:'Lookup domains',inputSchema:{type:'object',properties:{domain:{type:'string'}},required:['domain']},annotations:{readOnlyHint:true}},
            {name:'modify_project',inputSchema:{type:'object'},annotations:{readOnlyHint:false}},
            {name:'unknown_action',inputSchema:{type:'object'}}
          ]};
          break;
        case 'tools/call':
          assert.equal(input.params.name,'domain_lookup');
          result = {content:[{type:'text',text:'Domain metadata'}]};
          break;
        default: assert.fail('Unexpected MCP request');
      }
      return {status:200,headers,text:JSON.stringify({jsonrpc:'2.0',id:input.id,result})};
    }
  };
  return {calls,deps};
}
test('Semrush API keys use Apikey for initialization, listing, calls and session disposal; OAuth and unrelated providers remain Bearer', async () => {
  const fixture = service('Apikey '+key);
  const config = {endpoint, access_token:key, authorization_scheme:'apikey'};
  const listed = await mcp.listTools(config,fixture.deps);
  assert.equal(listed.tools.length,3);
  await mcp.callTool(config,'domain_lookup',{domain:'getpurelabs.com'},fixture.deps);
  assert.deepEqual(fixture.calls, ['initialize','notifications/initialized','tools/list','DELETE','initialize','notifications/initialized','tools/call','DELETE']);
  for (const target of [endpoint,'https://mcp.elsewhere.org/mcp']) {
    const ordinary = service('Bearer '+key,target);
    await mcp.listTools({endpoint:target,access_token:key},ordinary.deps);
  }
});
test('a Semrush API key is never sent with that scheme to a lookalike or modified endpoint', async () => {
  for (const target of ['https://mcp.semrush.com.evil.net/v2/mcp','https://mcp.semrush.com/v1/mcp','https://mcp.semrush.com/v2/mcp?proxy=1','https://mcp.semrush.com/v2/mcp/','https://elsewhere.org/v2/mcp']) {
    await assert.rejects(mcp.listTools({endpoint:target,access_token:key,authorization_scheme:'apikey'}, {
      request(){ assert.fail('Must not transmit the key'); }
    }), {code:'CONNECTION_AUTH_REQUIRED'});
  }
});
test('the saved Semrush API key connection is encrypted and uses the existing read-only connection path', async () => {
  const fixture = service('Apikey '+key);
  const rows = new Map();
  const store = {
    async recordGet({key}) { return rows.get(key); },
    async recordPut({key,value,version}) {
      const row = {key,value,version:(version || 0)+1};
      rows.set(key,row);
      return row;
    }
  };
  const deps = {...fixture.deps,env,store,actor:{owner_hash:'fixture-owner'}};
  const input = {name:'Semrush',endpoint,auth_type:'bearer',cost_kind:'free',allow_writes:false,bearer_token:key};
  const saved = await connections.save(input,deps);
  assert.equal(saved.state,'connected');
  assert.equal(saved.allow_writes,false);
  assert.ok(!JSON.stringify(saved).includes(key));
  assert.ok(!JSON.stringify(rows.get(saved.id)).includes(key));
  assert.equal(vault.open(rows.get(saved.id).value.secret,'fixture-owner:connection:'+saved.id,env).access_token,key);
  const listed = await connections.toolList(saved.id,deps);
  assert.deepEqual(listed.tools.map(t=>t.name),['domain_lookup']);
  await assert.rejects(connections.invoke(saved.id,'modify_project',{},deps),{code:'TOOL_NOT_ALLOWED'});
  await assert.rejects(connections.invoke(saved.id,'unknown_action',{},deps),{code:'TOOL_NOT_ALLOWED'});
  await assert.rejects(connections.save({...input,id:saved.id,version:saved.version,allow_writes:true},deps),{code:'INVALID_CONNECTION'});
  assert.equal(fixture.calls.filter(x=>x==='tools/call').length,0);
  assert.equal(rows.get(saved.id).value.allow_writes,false);
  const result = await connections.invoke(saved.id,'domain_lookup',{domain:'getpurelabs.com'},deps);
  assert.equal(result.content.content[0].text,'Domain metadata');
  assert.equal(fixture.calls.filter(x=>x==='tools/call').length,1);
});
