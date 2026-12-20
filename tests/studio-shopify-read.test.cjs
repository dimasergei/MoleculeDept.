'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const mcp = require('../lib/studio-mcp');
const endpoint = 'https://sample-shop.myshopify.com/api/mcp';
const tool = {name:'search_shop_policies_and_faqs',inputSchema:{type:'object'}};

test('anonymous Shopify discovery identifies only its exact public policy search', async () => {
  const request = async (url, {body,headers}) => {
    assert.equal(url,endpoint);
    assert.equal(headers.Authorization,undefined);
    const {id,method} = JSON.parse(body);
    if (method === 'notifications/initialized') return {status:202,headers:{}};
    assert.ok(['initialize','tools/list'].includes(method));
    const result = method === 'initialize' ? {protocolVersion:mcp.PROTOCOL} :
      {tools:[tool,{...tool,name:'update_cart'},{...tool,name:tool.name+'_v2'}]};
    return {status:200,headers:{'content-type':'application/json'},text:JSON.stringify({jsonrpc:'2.0',id,result})};
  };
  const {tools} = await mcp.listTools({endpoint},{request});
  assert.deepEqual(tools.map(t => [t.read_only,t.destructive]),[[true,false],[false,true],[false,true]]);
});

test('Shopify policy fallback rejects aliases, extra path segments, authenticated and conflicting metadata', () => {
  const unsafe = [
    'http://sample-shop.myshopify.com/api/mcp', 'https://myshopify.com/api/mcp',
    'https://extra.shop.myshopify.com/api/mcp', 'https://shop.myshopify.com.example.org/api/mcp',
    'https://user@shop.myshopify.com/api/mcp', 'https://shop.myshopify.com:8443/api/mcp',
    'https://shop.myshopify.com/admin/api/mcp', endpoint + '/', endpoint + '?key=mock', endpoint + '#fragment'
  ];
  assert.equal(mcp.safeTool(tool,{endpoint,auth_type:'none'}).read_only,true);
  for (const value of unsafe) assert.equal(mcp.safeTool(tool,{endpoint:value}).read_only,false,value);
  for (const options of [{access_token:'token'},{auth_type:'oauth'},{authorization_scheme:'apikey'},{headers:{}}])
    assert.equal(mcp.safeTool(tool,{endpoint,...options}).read_only,false);
  for (const annotations of [{readOnlyHint:false},{destructiveHint:true},{readOnlyHint:true,destructiveHint:true}])
    assert.equal(mcp.safeTool({...tool,annotations},{endpoint}).read_only,false);
  assert.equal(mcp.safeTool(tool).read_only,false);
  assert.equal(mcp.safeTool({...tool,annotations:{readOnlyHint:true}}).read_only,true);
});
