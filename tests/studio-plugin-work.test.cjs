'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const plugins = require('../admin-studio-plugins');
const tick = () => new Promise(resolve => setImmediate(resolve));

test('Studio lists the requested 22 integrations and trusts provider endpoints only', () => {
  assert.deepEqual(plugins.catalog.map(p => p.name), [
    'GitHub','Vercel','Supabase','Neon','PURE Studio Admin','Browser','RunPod','TinyFish',
    'Google Analytics','Google Search Console','Semrush','Ahrefs',
    'Supermetrics','Typefully','Figma','Framer','Higgsfield','Shopify','Stripe','Gmail','Google Calendar','Google Drive'
  ]);
  assert.equal(plugins.matchConnection({name:'GitHub', endpoint:'https://fake.example/mcp'}), null);
  assert.equal(plugins.matchConnection({endpoint:'https://mcp.vercel.com/mcp'}), null);
  assert.equal(plugins.matchConnection({endpoint:'https://mcp.supabase.com/mcp?project_ref=demo'}),'supabase');
  assert.equal(plugins.matchConnection({endpoint:'https://example.myshopify.com/api/mcp'}),'shopify');
});

test('summary reflects actual account eligibility and mixed account errors', () => {
  const account = {id:'a',state:'connected',cost_kind:'free'};
  const state = {enabled:new Set(['a']), pending:new Set(), failed:new Set()};
  const label = (...rows) => plugins.status({},rows,state)[1];
  assert.equal(label(),'Not connected');
  assert.equal(label(account),'Work on');
  assert.equal(label({...account,cost_kind:'unknown'}),'Work paused');
  assert.equal(label({...account,id:'b'}),'Work off');
  assert.equal(label({...account,state:'needs_authorization'}),'Sign in');
  assert.equal(label(account,{id:'b',state:'error'}),'1 on · Check account');
  assert.equal(label({...account,authorization_pending:true}),'1 on · Sign in');
  state.pending.add('a');
  assert.equal(label(account),'Saving…');
  state.failed.add('a');
  assert.equal(label(account),'Not saved');
});

function node(tag, className, textContent) {
  return {
    tag, className, textContent, children:[], dataset:{}, classList:{add(){},toggle(){}},
    append(...items){this.children.push(...items);},
    prepend(...items){this.children.unshift(...items);},
    replaceChildren(...items){this.children=items;},
    all(){return [this, ...this.children.flatMap(child => child.all())];},
    querySelectorAll(selector){return this.all().filter(child => child.tag === selector);},
    querySelector(selector){return this.querySelectorAll(selector)[0];},
    closest(){}, setAttribute(){}, removeAttribute(){}, focus(){}
  };
}

test('legacy connections cannot crowd out selected plugins, toggling retains unrelated saved IDs', async () => {
  const window = {};
  const document = {createElement:node, createElementNS:(_,tag) => node(tag), querySelectorAll:()=>[]};
  const context = vm.createContext({window,document,URL,location:{origin:'https://getpurelabs.com'},setTimeout,clearTimeout});
  for (const file of ['apps','plugins','workspace'])
    vm.runInContext(fs.readFileSync(require.resolve('../admin-studio-'+file+'.js'),'utf8'),context);
  const accounts = Array.from({length:25},(_,i)=>({id:'old'+i,endpoint:'https://old.example/'+i,state:'connected',cost_kind:'free'}));
  accounts.push({id:'gh',name:'GitHub',endpoint:'https://api.githubcopilot.com/mcp/',state:'connected',cost_kind:'free'});
  let settings = {version:3,value:{enabled_connection_ids:accounts.map(row=>row.id)}};
  let fail = false;
  const api = async (action,body) => {
    if (action === 'connections') return {connections:accounts};
    if (action === 'projects') return {projects:[]};
    if (action === 'settings') return {settings};
    assert.equal(action,'settings_save');
    if (fail) throw Error('Connection lost');
    settings = {version:settings.version+1,value:body.value};
    return {settings};
  };
  const root = node('main');
  const workspace = window.PureStudioModules.workspace({
    node, button:(text,cls,click)=>Object.assign(node('button',cls,text),{click}),
    api, openDialog:()=>root, projectSelect:node('select'), projectId:()=>null, thread:()=>({}),
    epoch:()=>1, alive:()=>true, controls(){}, setDialogCleanup(){}, notice(){}
  });
  assert.deepEqual([...(await workspace.prepareRun('Review a pull request')).enabled_connection_ids], ['gh']);
  workspace.open('connections');
  await tick();
  const rows = root.querySelectorAll('details');
  assert.equal(rows.length,21); // The RunPod switch is the one non-disclosure row.
  assert.equal(root.all().filter(el=>el.dataset.plugin==='runpod').length,1);
  assert.ok(rows.every(row=>!row.open));
  const git = rows.find(row=>row.dataset.plugin==='github');
  git.open = true;
  const use = git.querySelector('input');
  assert.equal(use.checked, true);
  use.checked = false;
  await use.onchange();
  assert.equal(git.dataset.state,'off');
  assert.ok(git.open);
  assert.equal(settings.value.enabled_connection_ids.length,25);
  fail=true;
  use.checked=true;
  await use.onchange();
  assert.equal(git.dataset.state,'error');
  assert.ok(root.all().some(child=>/Could not save the Work setting/.test(child.textContent)));
});

test('a task over the account limit drops extra accounts of one plugin before any plugin', async () => {
  const window = {}, document = {createElement:node, createElementNS:(_,tag) => node(tag), querySelectorAll:()=>[]};
  const context = vm.createContext({window,document,URL,location:{origin:'https://www.moleculedept.com'},setTimeout,clearTimeout});
  for (const file of ['apps','plugins','workspace']) vm.runInContext(fs.readFileSync(require.resolve('../admin-studio-'+file+'.js'),'utf8'),context);
  const row = (id,endpoint,name=id) => ({id,name,endpoint,state:'connected',cost_kind:'free'});
  const accounts = [row('shop-a','https://a.myshopify.com/api/mcp'),row('shop-b','https://b.myshopify.com/api/mcp'),row('shop-c','https://c.myshopify.com/api/mcp'),
    row('sb-1','https://mcp.supabase.com/mcp'),row('sb-2','https://mcp.supabase.com/mcp?project_ref=x'),
    ...plugins.catalog.filter(p=>p.endpoint&&p.id!=='supabase').map(p=>row(p.id,p.endpoint))];
  assert.equal(accounts.length,22);
  const root = node('main'), workspace = window.PureStudioModules.workspace({
    node, button:(text,cls,click)=>Object.assign(node('button',cls,text),{click}), openDialog:()=>root, projectSelect:node('select'), projectId:()=>null, thread:()=>({}),
    api:async action=>action==='connections'?{connections:accounts}:action==='projects'?{projects:[]}:{settings:{version:1,value:{enabled_connection_ids:accounts.map(a=>a.id)}}},
    epoch:()=>1, alive:()=>true, controls(){}, setDialogCleanup(){}, notice(){}
  });
  const picked = async text => [...(await workspace.prepareRun(text)).enabled_connection_ids];
  const dropped = async text => {const ids=await picked(text);assert.equal(ids.length,20);return accounts.map(a=>a.id).filter(id=>!ids.includes(id));};
  assert.deepEqual(await dropped('Do everything'),['shop-c','sb-2']);
  const other = await dropped('Read the policies of shop c');
  assert.deepEqual(other,['shop-b','sb-2']);
});

test('an unused Ahrefs subscription login does not mask a verified free connection',()=>{
  const free={id:'free',state:'connected',provider_id:'ahrefs-free',cost_kind:'free'};
  const paid={id:'paid',state:'needs_authorization'};
  const state={enabled:new Set(['free']),pending:new Set(),failed:new Set()};
  const check=rows=>plugins.status({id:'ahrefs'},rows,state);
  assert.deepEqual(check([free,paid]),['on','Free plan']);
  assert.equal(check([free,{...paid,authorization_pending:true}])[0],'attention');
  state.enabled.clear();
  assert.notEqual(check([free,paid])[0],'on');
});

test('Plugins only submits enabled, eligible accounts after explicit opt-in and can undo it',async t=>{
  const {JSDOM} = require('jsdom');
  const {window} = new JSDOM('<main></main>',{runScripts:'outside-only',url:'https://getpurelabs.com/admin-studio.html'});
  t.after(()=>window.close());
  for (const file of ['apps','plugins','workspace'])
    window.eval(fs.readFileSync(require.resolve('../admin-studio-'+file+'.js'),'utf8'));
  const root = window.document.querySelector('main');
  const element = (tag,cls,text) => {
    const el = window.document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  };
  const account = {id:'gh',version:2,name:'GitHub',endpoint:'https://api.githubcopilot.com/mcp/',
    state:'connected',cost_kind:'free',automatic_status:'available'};
  const accounts = [account,{...account,id:'disabled',name:'Disabled'},{...account,id:'ro',name:'Read only',automatic_status:null},
    {...account,id:'old',name:'Hidden',endpoint:'https://unknown.example/mcp'},
    {...account,id:'manual',name:'Allowed by hand',automatic_status:'allowed'}];
  const changes = [];
  const api = async (action,body) => {
    if (action==='connections') return {connections:accounts};
    if (action==='settings') return {settings:{version:7,value:{enabled_connection_ids:['gh','ro','old','manual']}}};
    if (action==='projects') return {projects:[]};
    changes.push([action,JSON.parse(JSON.stringify(body))]);
    account.version++;
    account.automatic_status = body.enable ? 'active' : 'available';
    return {updated:1,failed:0};
  };
  const workspace = window.PureStudioModules.workspace({
    node:element, button:(text,cls,click)=>Object.assign(element('button',cls,text),{onclick:click}),
    api, openDialog:()=>root, projectSelect:element('select'), projectId:()=>null, thread:()=>({}),
    epoch:()=>1, alive:()=>true, controls(){}, setDialogCleanup(){}, notice(){}
  });
  workspace.open('connections');
  await tick();
  const toggle = () => [...root.querySelectorAll('details')].find(el=>el.textContent.startsWith('Automatic changes'));
  const initial = toggle();
  assert.ok(initial);
  assert.equal(initial.open,false);
  assert.match(initial.textContent,/1 of 2 accounts/);
  assert.match(initial.textContent,/GitHub/);
  assert.doesNotMatch(initial.textContent,/Disabled|Hidden|Read only|Allowed by hand/);
  const allow = initial.querySelector('button');
  assert.equal(allow.textContent,'Allow changes');
  allow.click();
  assert.equal(changes.length,0);
  initial.open=true;
  allow.click();
  allow.click();
  await tick();
  assert.deepEqual(changes,[['connection_automation',{enable:true,settings_version:7,accounts:[{id:'gh',version:2}]}]]);
  assert.match(toggle().textContent,/2 of 2 accounts/);
  allow.click();
  assert.equal(changes.length,1);
  toggle().open=true;
  const restore = toggle().querySelector('button');
  assert.equal(restore.textContent,'Restore permissions');
  restore.click();
  await tick();
  assert.deepEqual(changes[1],['connection_automation',{enable:false,settings_version:7,accounts:[{id:'gh',version:3}]}]);
  assert.match(toggle().textContent,/1 of 2 accounts/);
});

test('a second Gmail account can use the saved Google app without its client secret',async t=>{
  const {JSDOM} = require('jsdom');
  const {window} = new JSDOM('<main></main>',{runScripts:'outside-only',url:'https://www.moleculedept.com/admin-studio.html'});
  t.after(()=>window.close());
  for (const file of ['apps','plugins','workspace'])
    window.eval(fs.readFileSync(require.resolve('../admin-studio-'+file+'.js'),'utf8'));
  const root = window.document.querySelector('main');
  const element = (tag,cls,text) => {const el=window.document.createElement(tag);if(cls)el.className=cls;if(text)el.textContent=text;return el;};
  const first = {id:'one',version:4,name:'Gmail',endpoint:'https://gmailmcp.googleapis.com/mcp/v1',auth_type:'oauth',
    state:'connected',cost_kind:'free',allow_writes:true,oauth_client_configured:true};
  let accounts = [];
  const saves = [], signIns = [], api = async (action,body) => {
    if (action==='connections') return {connections:accounts};
    if (action==='settings') return {settings:{version:1,value:{}}};
    if (action==='projects') return {projects:[]};
    if (action==='connection_authorize') {signIns.push(JSON.parse(JSON.stringify(body)));return {authorization_url:'https://accounts.example.test/authorize'};}
    assert.equal(action,'connection_save');
    saves.push(JSON.parse(JSON.stringify(body)));
    const saved = {...first,...body,id:'two',version:1,state:'needs_authorization'};
    accounts = [first,saved];
    return {connection:saved};
  };
  const workspace = window.PureStudioModules.workspace({
    node:element, button:(text,cls,click)=>Object.assign(element('button',cls,text),{onclick:click}),
    api, openDialog:()=>{root.replaceChildren();return root;}, projectSelect:element('select'), projectId:()=>null, thread:()=>({}),
    epoch:()=>1, alive:()=>true, controls(){}, setDialogCleanup(){}, notice(){}
  });
  const start = async text => {
    workspace.open('connections');await tick();await tick();
    [...root.querySelectorAll('[data-plugin="gmail"] button')].find(el=>el.textContent===text).click();
    const form=root.querySelector('form'),reuse=[...form.querySelectorAll('.st-toggle-row')].find(row=>/already saved with Gmail/.test(row.textContent));
    return {form,offered:!reuse.parentElement.hidden,use:reuse.querySelector('input')};
  };
  // Nothing is saved yet, so there is nothing to use again.
  let view = await start('Connect');
  assert.equal(view.offered,false);
  assert.equal(view.form.elements.oauth_client_secret.required,true);
  accounts = [first];
  view = await start('Connect another account');
  const {form,use} = view, submit = () => form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(view.offered,true);
  // Only the name tells two Gmail accounts apart, so none is made up here.
  assert.equal(form.elements.name.value,'');
  assert.match(form.textContent,/Use the mailbox address as the name/);
  assert.equal(use.checked,false);
  use.checked=true;use.dispatchEvent(new window.Event('change'));
  assert.equal(form.elements.oauth_client_secret.disabled,true);
  submit();
  assert.equal(saves.length,0);
  form.elements.name.value='partners@example.test';
  use.checked=false;use.dispatchEvent(new window.Event('change'));
  submit();
  assert.equal(saves.length,0);
  use.checked=true;use.dispatchEvent(new window.Event('change'));
  submit();for (let i=0;i<8;i++) await tick();
  assert.equal(saves.length,1);
  assert.equal(saves[0].id,null);
  assert.equal(saves[0].reuse_google_oauth_client,true);
  assert.equal(saves[0].allow_writes,true);assert.equal(saves[0].confirm_writes,true);assert.equal(saves[0].cost_kind,'free');
  assert.ok(!('oauth_client_id' in saves[0])&&!('oauth_client_secret' in saves[0]));
  // Google is told which mailbox is meant. A name that is no address says nothing.
  assert.deepEqual(signIns,[{id:'two',version:1,login_hint:'partners@example.test'}]);
  const press = async id => {[...root.querySelector('[data-connection-id="'+id+'"]').querySelectorAll('button')].find(el=>/^(?:Authorize|Reconnect)$/.test(el.textContent)).click();await tick();};
  await press('one');
  assert.deepEqual(signIns[1],{id:'one',version:4});
  // Another service never gets the address, whatever the account is called.
  accounts = [{...first,id:'three',name:'partners@example.test',endpoint:'https://mcp.framer.com/mcp'}];
  workspace.open('connections');await tick();await tick();await press('three');
  assert.deepEqual(signIns[2],{id:'three',version:4});
  accounts = [first];
  // The first account keeps its own saved app and is never offered a replacement.
  assert.equal((await start('Edit')).offered,false);
});
