'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { inventory } = require('../scripts/studio-plugin-inventory.cjs');

test('inventory classifies the current Studio roster, including on-demand RunPod and per-store Shopify',async()=>{
  const {counts,entries}=await inventory();
  assert.deepEqual(counts,{total:18,native:2,remote_mcp:12,custom_mcp:1,provider_support:0,built_in:3});
  assert.equal(new Set(entries.map(e=>e.id)).size,entries.length);
  assert.equal(new Set(entries.map(e=>e.category)).size,6);
  const byId=Object.fromEntries(entries.map(e=>[e.id,e]));
  for(const id of ['chatgpt-space','linkedin','google-contacts','chatgpt-ads-manager','triggercmd'])assert.ok(!byId[id]);
  for(const entry of entries){
    if(entry.guide){
      const url=new URL(entry.guide,'https://getpurelabs.com');
      assert.equal(url.protocol,'https:');
    }
    if(entry.endpoint){
      const url=new URL(entry.endpoint);
      assert.equal(url.protocol,'https:');
      assert.equal(url.username+url.password+url.search+url.hash,'');
    }
    assert.equal(entry.connections,null);
    assert.equal(entry.installed,null);
  }
  assert.equal(byId.ahrefs.setup_kind,'native');
  assert.equal(byId.ahrefs.documented_cost,'free');
  assert.equal(byId.ahrefs.available_actions.length,2);
  assert.ok(byId.ahrefs.available_actions.every(t=>t.read_only));
  assert.equal(byId.figma.setup_kind,'native');
  assert.deepEqual(byId.figma.available_scopes,['current_user:read','file_content:read']);
  assert.deepEqual(byId.figma.available_actions.map(tool=>tool.name),['figma_account','figma_file','figma_node']);
  assert.ok(byId.figma.available_actions.every(tool=>tool.read_only));
  assert.equal(byId.runpod.setup_kind,'built_in');
  assert.equal(byId.runpod.documented_cost,'paid');
  assert.equal(byId.shopify.setup_kind,'custom_mcp');
  assert.equal(byId.shopify.endpoint,null);
});

test('inventory projects status only for actual roster endpoints and excludes supplied credentials and identifiers', async()=>{
  const checked='2026-12-14T04:00:00.000Z';
  const report=await inventory({plugin_ids:['github'],enabled_connection_ids:['private-account-id'],connections:[
    {id:'private-account-id',name:'Renamed',endpoint:'https://api.githubcopilot.com/mcp/?token=private-api-token',auth_type:'bearer',
      state:'connected',tool_count:4,checked_at:checked,access_token:'private-api-token'},
    {name:'GitHub',endpoint:'https://other.example/mcp',state:'error'},
    {name:'RunPod',endpoint:'https://other.example/mcp',state:'connected'},
    {name:'Store',endpoint:'https://private-store.myshopify.com/api/mcp',state:'connected'},
    {name:'Store 2',endpoint:'https://private-store-2.myshopify.com/api/mcp',state:'connected'}
  ]});
  const row=id=>report.entries.find(entry=>entry.id===id);
  assert.equal(report.live_connection_snapshot_supplied,true);
  assert.equal(row('github').installed,true);
  assert.equal(row('github').connections.length,1);
  assert.equal(row('github').connections[0].enabled,true);
  assert.equal(row('github').connections[0].last_successful_check_at,checked);
  assert.equal(row('shopify').connections.length,2);
  assert.deepEqual(row('runpod').connections,[]);
  assert.deepEqual(row('supabase').connections,[]);
  assert.doesNotMatch(JSON.stringify(report),/private-account-id|private-api-token|private-store/);
});
