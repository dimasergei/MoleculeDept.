'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname,'..','admin-studio' + name),'utf8');
function fixture(t, html = '<main></main>') {
  const {window:w} = new JSDOM(html,{url:'https://example.org/admin-studio.html',runScripts:'outside-only',pretendToBeVisual:true});
  Object.assign(w,{TextEncoder,TextDecoder,Response,matchMedia:()=>({matches:false,addEventListener(){}})});
  t.after(()=>w.close());
  w.eval(read('-apps.js'));
  w.eval(read('-activity.js'));
  return {w, $:selector=>w.document.querySelector(selector)};
}

test('local activity has one live row, verified updates and grouped service history', async t => {
  const {w,$} = fixture(t);
  w.eval(read('-local-chat.js'));
  const labels = {list_computers:'Paired computers',computer_action:'Computer',call_connection_tool:'Plugin action'};
  let during;
  w.PureStudioLocalWork = {labels,skipsRecall:()=>true,run:async (_,req,ctx)=>{
    const tools = [];
    const stage = (name,app,operation) => {
      req.onStatus('Using ' + labels[name] + '…');
      ctx.onActivity({name,app,operation});
      tools.push(name);
    };
    const collect = () => { ctx.onTools([...tools]); };
    stage('list_computers');
    const before = $('.st-activity-toggle');
    ctx.onActivity({name:'list_computers',state:'completed',totalDevices:2,macOnline:true,chromeOnline:true});
    collect();
    stage('computer_action','chrome','browser_open');
    const current = $('.st-activity-label').textContent, mark = $('.st-activity-status img')?.src;
    const previous = $('.st-activity-steps').textContent;
    collect();
    for (let i=0;i<2;i++) { stage('computer_action','terminal','run_command'); collect(); }
    stage('call_connection_tool','github');
    during = {before,current,mark,previous,note:$('.st-activity-note').textContent,
      brand:$('.st-activity-status img')?.src, terminal:!!$('.st-activity-steps svg'),
      open:$('.st-activity-disclosure').open, count:$('.st-repeat-count')?.textContent};
    collect();
    return 'Finished';
  }};
  const close = w.PureStudioLocalChat.open({identity:'owner',container:$('main'),model:{id:'local'},service:{},
    api:async ()=>({threads:[]}),workOptions:()=>({files:[]})});
  t.after(()=>close());
  const temp = w.document.querySelectorAll('input')[1];
  temp.checked = true; temp.dispatchEvent(new w.Event('change'));
  $('textarea').value = 'Check the paired devices';
  $('textarea').dispatchEvent(new w.Event('input')); await close.submit();
  assert.ok(during,$('main').textContent);
  assert.equal(during.before,null);
  assert.equal(during.current,'Opening a tab in Chrome');
  assert.match(during.mark,/chrome\.svg$/);
  assert.match(during.brand,/github\.svg$/);
  assert.doesNotMatch(during.previous,/Chrome/);
  assert.equal(during.note,'Your Mac and Chrome both reported online.');
  assert.equal(during.terminal,true);
  assert.equal(during.open,false);
  assert.equal(during.count,'×2');
  assert.equal($('.st-activity-note'),null);
  assert.match($('.st-activity-steps').textContent,/GitHub/);
});

test('hosted activity excludes its live step and ignores arbitrary tool and device text', async t => {
  const {w,$} = fixture(t,read('.html'));
  let run, paint;
  w.PureAdminAuth = {authenticated:true,role:'ADMIN',username:'test',canAccess:()=>true,bindForm(){}};
  w.PureStudioModules.runs = ctx => {
    paint = ctx.onChange;
    return {snapshot:()=>run, active:()=>!!run};
  };
  w.eval(read('.js'));
  const step = {id:'1',name:'computer_action',activity:'run_commands',status:'running',summary:'private path'};
  run = {id:'demo',status:'running',steps:[step]};
  paint(run); await new Promise(resolve=>setTimeout(resolve,100));
  assert.equal($('#st-run .st-activity-toggle'),null);
  assert.ok($('#st-run .st-activity-status svg'));
  step.status='completed';
  step.content=JSON.stringify({output:'private path',exit_code:0});
  const list = {id:'2',name:'list_computers',status:'completed',content:JSON.stringify([
    {platform:'darwin 25',state:'online',name:'private path'},
    {platform:'Chrome MV3',transport:'chrome_extension',state:'online'}
  ])};
  run.steps.push({...step,id:'1a'},list,{id:'3',name:'call_connection_tool',activity:'read_files',status:'running',app:'github'});
  run.activity_revision=1;
  paint(run); await new Promise(resolve=>setTimeout(resolve,100));
  assert.match($('#st-run .st-activity-status img').src,/github\.svg$/);
  assert.match($('#st-run .st-activity-note').textContent,/Mac and Chrome/);
  assert.equal($('#st-run .st-repeat-count').textContent,'×2');
  assert.equal($('#st-run .st-activity-disclosure').open,false);
  assert.doesNotMatch($('#st-run .st-activity-steps').textContent,/private path|GitHub/);
  const activity = w.PureStudioModules.activity;
  assert.equal(activity.milestone({...list,truncated:true}),'');
  assert.equal(activity.milestone({...list,status:'failed'}),'');
  assert.doesNotMatch(activity.line({name:'computer_action',app:'private path',operation:'private path'},'running').label,/private path/);
});

test('service marks remain local and app identity survives hosted event replay', async t => {
  const {w} = fixture(t);
  const {appForEndpoint,publicApp} = require('../lib/studio-activity');
  w.eval(read('-runs.js'));
  const {apps,activity} = w.PureStudioModules;
  const endpoints = {
    'google-drive':'https://drivemcp.googleapis.com/mcp/v1',
    'google-calendar':'https://calendarmcp.googleapis.com/mcp/v1',
    figma:'https://mcp.figma.com/mcp', framer:'https://mcp.framer.com/mcp',
    shopify:'https://my-store.myshopify.com/api/mcp'
  };
  const id = 'deafbeef-abcd-4321-8765-123456789abc';
  const events = Object.keys(endpoints).map((app,i)=>({
    type:'tool_result',run_id:id,seq:i+1,payload:{step_id:String(i),name:'call_connection_tool',app}
  }));
  const runs = w.PureStudioModules.runs({allowed:()=>true,api:async()=>({run:{id,status:'completed',last_seq:events.length},events})});
  await runs.load(id);
  const steps = runs.snapshot().steps;
  runs.detach();
  assert.deepEqual(Array.from(steps,step=>step.app),Object.keys(endpoints));
  for (const step of steps) {
    const app = step.app, url = new URL(endpoints[app]);
    assert.equal(publicApp(appForEndpoint(url.href)),app);
    assert.equal(apps.identify(url.href),app);
    const mark = activity.icon(activity.line(step),w.document);
    assert.equal(mark.localName,'svg');
    assert.equal(mark.getAttribute('aria-hidden'),'true');
    assert.ok(mark.querySelector('path[stroke="none"]'));
    assert.equal(mark.querySelector('image, use, script, [href], [src]'),null);
    url.hostname += '.example.org';
    assert.equal(appForEndpoint(url.href),undefined);
    assert.equal(apps.identify(url.href),null);
  }
  assert.equal(appForEndpoint('https://store.myshopify.com/storefront'),undefined);
  assert.equal(apps.identify('https://user@store.myshopify.com/api/mcp'),null);
});
