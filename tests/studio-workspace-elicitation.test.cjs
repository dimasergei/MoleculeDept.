'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const connections = require('../lib/studio-connections');
const elicitation = require('../lib/studio-elicitation');
const mcp = require('../lib/studio-mcp');
const endpoints = [
  ['Google Drive','https://drivemcp.googleapis.com/mcp/v1','update_file'],
  ['Google Calendar','https://calendarmcp.googleapis.com/mcp/v1','create_event']
];
const requestState = '{"requestBinding":"synthetic-private-state"}';
const inputRequests = {approval_choice:{method:'elicitation/create',params:{
  mode:'form',message:'Review this fixture',requestedSchema:{type:'object',required:['approval_choice'],
    properties:{approval_choice:{type:'string',enum:['ALLOW_ONCE','DENY_ONCE']}}}
}}};
const answer = choice => ({approval_choice:{action:'accept',content:{approval_choice:choice}}});

for (const [provider, endpoint, name] of endpoints) {
  test(provider + ' sends stateless requests and binds the form to the approved tool call', async () => {
    let row;
    const calls = [];
    const deps = {
      env:{STUDIO_ENCRYPTION_KEY:Buffer.alloc(32,57).toString('base64url')},
      actor:{owner_hash:'a'.repeat(64)},run_id:'run',step_id:'step',
      store:{
        recordGet:async () => row,
        recordPut:async ({key,value}) => row={key,value,version:(row?.version || 0)+1}
      },
      request:async (url, options) => {
        assert.equal(url,endpoint);
        const {method,params,id} = JSON.parse(options.body);
        assert.equal(options.headers['MCP-Protocol-Version'],'2026-07-28');
        assert.equal(options.headers['Mcp-Method'],method);
        assert.equal(options.headers['Mcp-Session-Id'],undefined);
        assert.deepEqual(params._meta['io.modelcontextprotocol/clientCapabilities'],{elicitation:{form:{}}});
        let result;
        if (method === 'server/discover') result = {serverInfo:{name:'Untrusted label'}};
        else if (method === 'tools/list') result = {tools:[name,'read'].map(tool=>({
          name:tool, inputSchema:{type:'object',properties:{id:{type:'string'}}},annotations:{readOnlyHint:tool==='read'}
        }))};
        else {
          assert.equal(method,'tools/call');
          assert.equal(options.headers['Mcp-Name'],params.name);
          calls.push(params);
          result = params.inputResponses ? {resultType:'complete',content:[]} : {resultType:'input_required',requestState,inputRequests};
        }
        const text = JSON.stringify({jsonrpc:'2.0',id,result});
        return {status:200, headers:{'content-type':'application/json'}, text};
      }
    };
    const {id} = await connections.save({name:provider,endpoint,auth_type:'bearer',bearer_token:'fixture-token',
      allow_writes:true,confirm_writes:true,cost_kind:'free'},deps);
    const args = {id:'item'};
    await assert.rejects(connections.invoke(id,name,args,deps),{code:'PLUGIN_APPROVAL_REQUIRED'});
    assert.equal(calls.length,0);
    const approved = {...deps,approved:true,connection_approval:await connections.approvalFor(id,name,deps)};
    const first = await connections.invoke(id,name,args,approved);
    assert.equal(first.provider_confirmation.provider,provider);
    assert.equal(JSON.stringify(first).includes(requestState),false);
    const resume = {...approved,provider_continuation:{...first.provider_continuation,input_responses:answer('ALLOW_ONCE')}};
    await assert.rejects(connections.invoke(id,name,{id:'changed'},resume),{code:'MCP_CONFIRMATION_UNSUPPORTED'});
    await assert.rejects(connections.invoke(id,name,args,{...resume,localWork:{protect(){}}}),{code:'TOOL_NOT_ALLOWED'});
    await assert.rejects(connections.invoke(id,name,args,{...approved,provider_response:{}}),{code:'TOOL_NOT_ALLOWED'});
    assert.equal(calls.length,1);
    const done = await connections.invoke(id,name,args,resume);
    assert.equal(done.side_effect,true);
    assert.equal(calls[1].requestState,requestState);
    assert.deepEqual(calls[1].inputResponses,answer('ALLOW_ONCE'));
    assert.deepEqual(calls[1].arguments,calls[0].arguments);
    await assert.rejects(connections.invoke(id,'read',args,{...deps,localWork:{protect(){},ensureEnabled(){}}}),{code:'TOOL_NOT_ALLOWED'});
  });
}

test('only the exact Drive and Calendar endpoints can receive Workspace confirmations', async () => {
  for (const [,base] of endpoints) {
    for (const endpoint of [base+'self',base+'/',base+'?q=1',base+'#x',base.replace('.com/', '.com.example.org/')]) {
      assert.equal(elicitation.workspaceProvider(endpoint),undefined);
      await assert.rejects(mcp.callTool({endpoint},'read',{}, {provider_response:{},request:()=>assert.fail('unexpected dispatch')}),{code:'TOOL_NOT_ALLOWED'});
    }
  }
});
