'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const rest=require('../lib/studio-rest-plugins');
const connections=require('../lib/studio-connections');
const plugins=require('../admin-studio-plugins');
const activity=require('../lib/studio-activity');
const endpoint='https://api.figma.com/v1/me', mcp='https://mcp.figma.com/mcp';
const token='synthetic-personal-token';
const config={endpoint,access_token:token};
const account={id:'user',handle:'test-user',email:'private@example.test',img_url:'https://example.test/secret'};
const json=data=>({status:200,text:JSON.stringify(data)});
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('the native Figma probe checks only identity and keeps a working token if a replacement fails',async()=>{
  const rows=new Map(), urls=[];
  const deps={
    actor:{owner_hash:'a'.repeat(64)},env:{STUDIO_ENCRYPTION_KEY:Buffer.alloc(32,19).toString('base64url')},
    store:{
      recordGet:async ({key})=>rows.get(key),recordList:async()=>[...rows.values()],
      async recordPut({key,value}){const row={key,value,version:1};rows.set(key,row);return row;}
    },
    async request(url,options){
      urls.push(url);
      assert.equal(options.method,'GET');
      assert.equal(options.headers.Authorization,undefined);
      if(options.headers['X-Figma-Token']==='expired')return {status:403};
      assert.deepEqual(options.headers,{'X-Figma-Token':token});
      return json(account);
    }
  };
  const form={endpoint,name:'Figma',auth_type:'bearer',bearer_token:token,cost_kind:'free',allow_writes:false};
  await assert.rejects(connections.save({...form,allow_writes:true},deps),{code:'INVALID_CONNECTION'});
  await assert.rejects(connections.save({...form,auth_type:'none'},deps),{code:'INVALID_CONNECTION'});
  const saved=await connections.save(form,deps);
  assert.deepEqual(urls,[endpoint]);
  assert.equal(saved.provider_id,'figma-rest');
  assert.equal(saved.state,'connected');
  assert.equal(saved.allow_writes,false);
  assert.equal(saved.tool_count,3);
  const before=rows.get(saved.id);
  assert.ok(!JSON.stringify([before,saved]).includes(token));
  await assert.rejects(connections.save({...form,id:saved.id,version:saved.version,bearer_token:'expired'},deps),{code:'CONNECTION_AUTH_REQUIRED'});
  assert.equal(rows.get(saved.id),before);
  const result=await connections.invoke(saved.id,'figma_account',{},deps);
  assert.deepEqual(result.content.structuredContent,{id:'user',handle:'test-user'});
  assert.doesNotMatch(JSON.stringify(result),/private@example|secret|synthetic-personal-token/);
  await assert.rejects(connections.invoke(saved.id,'update_file',{},deps),{code:'TOOL_NOT_ALLOWED'});
});

test('design reads use fixed routes, normalize link IDs and return only bounded fields',async()=>{
  const requests=[];
  const root={id:'0:0',type:'DOCUMENT',name:'Design',children:[
    {id:'1:2',type:'CANVAS',name:'Page one'}, {id:'1:3',type:'CANVAS',name:'Page two'}
  ]};
  const frame={id:'1:2',type:'FRAME',name:'My '+token,layoutMode:'VERTICAL',absoluteBoundingBox:{width:390,height:768},
    children:[{id:'1:4',type:'TEXT',name:'Label',characters:'Hello',style:{fontSize:18},pluginData:'private'}]};
  const deps={request:async (url,{headers,method})=>{
    assert.equal(method,'GET');assert.deepEqual(headers,{'X-Figma-Token':token});
    requests.push(url);
    return requests.length===1 ? json({name:'test',document:root,thumbnailUrl:'private'}) : json({nodes:{'1:2':{document:frame}}});
  }};
  const file=await rest.callTool(config,'figma_file',{file_key:'Test123',limit:1},deps);
  assert.equal(file.structuredContent.document.next_offset,1);
  assert.deepEqual(file.structuredContent.document.children,[root.children[0]]);
  const node=await rest.callTool(config,'figma_node',{file_key:'Test123',node_id:'1-2'},deps);
  assert.deepEqual(node.structuredContent.bounds,{width:390,height:768});
  assert.deepEqual(node.structuredContent.children[0].typography,{fontSize:18});
  assert.doesNotMatch(JSON.stringify([file,node]),/private|synthetic-personal-token/);
  assert.deepEqual(requests,['https://api.figma.com/v1/files/Test123?depth=1','https://api.figma.com/v1/files/Test123/nodes?ids=1%3A2&depth=1']);
  for(const fields of [{file_key:'../me'},{node_id:'1:2&key=abc'},{node_id:'---'},{url:'https://example.test'},{limit:51}])
    await assert.rejects(rest.callTool(config,'figma_node',{file_key:'Test123',node_id:'1:2',...fields},deps),{code:'INVALID_TOOL_ARGUMENTS'});
  assert.equal(requests.length,2);
  const read=(response)=>rest.callTool(config,'figma_node',{file_key:'Test123',node_id:'1:2'},{request:async()=>response});
  await assert.rejects(read(json({nodes:{'1:2':null}})),{code:'PLUGIN_RECORD_NOT_FOUND'});
  await assert.rejects(read(json({nodes:{'1:2':{document:root}}})),{code:'PLUGIN_INVALID_RESPONSE'});
  await assert.rejects(read({status:429}),{code:'PLUGIN_RATE_LIMITED'});
  for (const other of [endpoint+'?token=x',endpoint+'/',endpoint.replace('.com/','.com.example.org/')]) {
    assert.equal(rest.byEndpoint(other),undefined);
    assert.equal(plugins.matchConnection({endpoint:other}),null);
  }
  assert.equal(activity.appForEndpoint(endpoint),'figma');
  assert.equal(activity.activityFor('call_connection_tool',{tool_name:'figma_file'}),'read_files');
});

test('an old MCP sign-in does not block token setup or replace existing saved accounts',async t=>{
  const dom=new JSDOM('<main></main>',{url:'https://getpurelabs.com/admin-studio.html',runScripts:'outside-only'});
  t.after(()=>dom.window.close());
  const {window}=dom,{document}=window;
  for(const name of ['apps','plugins','workspace'])window.eval(fs.readFileSync(require.resolve('../admin-studio-'+name+'.js'),'utf8'));
  const root=document.querySelector('main');
  const node=(tag,cls,label)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(label)el.textContent=label;return el;};
  const button=(label,cls,click)=>{const el=node('button',cls,label);el.type='button';el.onclick=click;return el;};
  const old={name:'Legacy',id:'old',endpoint:mcp,auth_type:'oauth',state:'needs_authorization',cost_kind:'unknown'};
  const accounts=[old],saved=[];
  const api=async(action,body)=>{
    if(action==='connections')return {connections:accounts};
    if(action==='settings')return {settings:{version:2,value:{enabled_connection_ids:['native']}}};
    assert.equal(action,'connection_save');
    saved.push(body);
    const connection={id:'native',name:'Figma',endpoint,provider_id:'figma-rest',transport:'rest',state:'connected',auth_type:'bearer',cost_kind:'free'};
    accounts.push(connection);return {connection};
  };
  const modules=window.PureStudioModules;
  assert.equal(modules.apps.identify(endpoint),'figma');
  const workspace=modules.workspace({node,button,api,openDialog:()=>{root.replaceChildren();return root;},
    projectSelect:node('select'),projectId:()=>null,thread:()=>({}),epoch:()=>1,alive:()=>true,controls(){},setDialogCleanup(){},notice(){}});
  const panel=()=>root.querySelector('[data-plugin="figma"]');
  workspace.open('connections');await tick();
  assert.equal(panel().querySelector('[data-connection-id="old"]').closest('details').open,false);
  assert.equal(panel().dataset.state,'off');
  const connect=[...panel().querySelectorAll('button')].find(b=>b.textContent==='Connect with token');
  connect.click();
  const form=root.querySelector('form'),input=form.querySelector('[name="bearer_token"]');
  assert.equal(input.type,'password');assert.equal(input.required,true);
  assert.match(form.textContent,/current_user:read and file_content:read/);
  assert.equal(form.querySelector('[name="endpoint"]'),null);
  input.value=token;
  form.requestSubmit();await tick();
  assert.equal(input.value,'');
  assert.equal(saved.length,1);
  assert.equal(saved[0].id,null);
  assert.equal(saved[0].endpoint,endpoint);
  assert.equal(saved[0].bearer_token,token);
  assert.equal(saved[0].allow_writes,false);
  assert.equal(panel().dataset.state,'on');
  assert.equal(panel().querySelectorAll('[data-connection-id]').length,2);
  assert.doesNotMatch(panel().textContent,/Connect with token|synthetic-personal-token/);
  old.state='connected';
  workspace.open('connections');await tick();
  assert.equal(panel().querySelector('[data-connection-id="old"]').closest('details'),panel());
  assert.equal(plugins.matchConnection(old),'figma');
});
