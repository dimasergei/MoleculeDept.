'use strict';
// The Marketing page itself: signing in, keeping the list, the mailbox and the people on it.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom');
const outreach=require('../lib/affiliate-outreach');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const clone=value=>JSON.parse(JSON.stringify(value));
const settle=async(ms=60)=>{await new Promise(resolve=>setTimeout(resolve,ms));};
const KEY='altapure_marketing_workspace_v1';
const ana={id:'ana',name:'Evidence Skin Studio',email:'partnerships@example.test',platform:'Other',stage:'Replied',affiliate:true,step:1,reply_pending:true,reply_thread:'thread-1',reply_snippet:'Please send your terms.',source_url:'https://example.test/contact',source_excerpt:'Business enquiries: partnerships@example.test.',contact_verified:true,created:'',updated:''};
const incoming={id:'message-1',from:'Evidence Skin Studio <partnerships@example.test>',to:'support@moleculedept.com',date:'2026-12-08T06:00:00Z',body:'Please send your terms.',outgoing:false};
function fixture(leads=[ana]){
  return {
    calls:[],revision:0,workspace:{leads:clone(leads),messages:[],style:'Direct and professional.',outreach:{address:'1 Example Street, Albuquerque, NM 87101'}},
    engine:{available:true,search_available:true},email:{connected:true,account:'support@moleculedept.com',sending_enabled:true},messages:[incoming],
    async handle(body){
      if(!body)return {authenticated:true,ai_enabled:true,engine:this.engine,email:this.email,workspace:this.workspace,revision:this.revision,instagram:{connected:false},outreach:{offer:outreach.offer(),audiences:[],sent_today:0,questions:[],visibility:null}};
      if(body.action==='save_workspace'){this.workspace=clone(body.payload);return {revision:++this.revision};}
      if(body.action==='affiliate_write')return {message:'We pay every month.',subject:'',intent:'question',summary:'Asks about terms.',problems:[]};
      if(body.action==='affiliate_joined')return {partners:[]};
      if(body.action==='email_inbox')return {threads:[]};
      if(body.action==='email_thread')return {thread:{id:body.thread_id,subject:'Re: Affiliate program',messages:this.messages}};
      if(body.action==='email_send')return {sent:true,receipt:{id:'receipt-1'}};
      throw Error('Unexpected action '+body.action);
    }
  };
}
async function harness(t,api=fixture(),stored){
  const errors=[],virtualConsole=new VirtualConsole();virtualConsole.on('jsdomError',error=>errors.push(error.message));
  const dom=new JSDOM(read('admin-marketing.html'),{url:'https://www.moleculedept.com/admin-marketing.html',runScripts:'outside-only',virtualConsole}),{window}=dom;
  for(const [name,value] of Object.entries(stored||{}))window.localStorage.setItem(name,value);
  window.structuredClone=clone;
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  window.HTMLDialogElement.prototype.close=function(){this.open=false;};
  window.confirm=()=>true;
  window.PureAdminAuth={authenticated:true,bindForm(options){Promise.resolve().then(()=>options.onAuthenticated());},async logout(){this.authenticated=false;},async fetch(url,options={}){
    const body=options.body?JSON.parse(options.body):null;api.calls.push({url,body});
    try{return new Response(JSON.stringify(await api.handle(body)),{status:200,headers:{'Content-Type':'application/json'}});}
    catch(error){return new Response(JSON.stringify({error:error.message}),{status:502,headers:{'Content-Type':'application/json'}});}
  }};
  for(const file of ['admin-outreach.js','admin-assistant.js','admin-visibility.js','admin-marketing.js'])window.eval(read(file));
  await settle();
  t.after(()=>{window.close();assert.deepEqual(errors,[]);});
  const $=id=>window.document.getElementById('mk-'+id);
  const field=(label,root='out-queue')=>[...$(root).querySelectorAll('label')].find(row=>row.textContent.startsWith(label)).querySelector('input,textarea');
  const input=(el,value)=>{el.value=value;el.dispatchEvent(new window.Event('input',{bubbles:true}));};
  const press=async(label,root='out-queue')=>{const el=[...$(root).querySelectorAll('button')].find(item=>item.textContent===label);assert.ok(el,label);assert.equal(el.disabled,false,label);el.click();await settle();};
  const submit=async form=>{form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await settle();};
  const cache=()=>JSON.parse(window.localStorage.getItem(KEY));
  return {window,$,api,field,input,press,submit,cache,status:()=>$('out-status').textContent};
}
const calls=(api,action)=>api.calls.filter(call=>call.body?.action===action);

test('email retries keep their request ID and provider confirmation requires an explicit supplied choice',async t=>{
  const api=fixture(),normal=api.handle;let attempts=0;
  api.handle=async function(body){
    if(body?.action==='email_send'){
      if(++attempts===1)throw Error('Delivery state is temporarily unavailable.');
      return {pending:true,request_id:body.request_id,provider_confirmation:{provider:'Gmail',tool_name:'send_email',forms:[{id:'approval-1',message:'Send the displayed message?',schema:{properties:{decision:{title:'Decision',enum:['allow','deny'],enumNames:['Send this email','Do not send']}},required:['decision']}}]}};
    }
    if(body?.action==='email_confirm')return {sent:true,receipt:{id:'confirmed-send'}};
    return normal.call(this,body);
  };
  const h=await harness(t,api);await h.press('Read and answer');await h.press('Send answer');assert.match(h.status(),/temporarily unavailable/);await h.press('Send answer');
  const sends=calls(api,'email_send');assert.equal(sends.length,2);assert.equal(sends[0].body.request_id,sends[1].body.request_id);assert.equal(sends[0].body.reviewed,true);
  const dialog=h.$('mail-confirmation'),select=dialog.querySelector('select');assert.equal(dialog.open,true);assert.equal(select.value,'');
  await h.submit(dialog.querySelector('form'));assert.equal(calls(api,'email_confirm').length,0);
  select.value='0';await h.submit(dialog.querySelector('form'));
  assert.deepEqual(calls(api,'email_confirm')[0].body.responses,{'approval-1':{action:'accept',content:{decision:'allow'}}});
  assert.equal(calls(api,'email_send').length,2);assert.equal(dialog.open,false);
  const [lead]=h.cache().leads;assert.equal(lead.stage,'Negotiating');assert.equal(lead.reply_pending,undefined);assert.equal(h.cache().messages[0].confirmed,true);assert.equal(h.cache().messages[0].provider_receipt,'confirmed-send');assert.match(h.status(),/is sent/);
});

test('cancelling or denying at the provider sends nothing and leaves the reply waiting',async t=>{
  const api=fixture(),normal=api.handle;
  api.handle=async function(body){
    if(body?.action==='email_send')return {pending:true,request_id:body.request_id,provider_confirmation:{provider:'Gmail',expires_at:'2026-12-08T07:00:00Z',forms:[{id:'decision',message:'Allow sending?',schema:{properties:{answer:{enum:['ALLOW_ONCE','DENY_ONCE'],enumNames:['Allow once','Deny once']}},required:['answer']}}]}};
    if(body?.action==='email_confirm')return {cancelled:true,sent:false};return normal.call(this,body);
  };
  const h=await harness(t,api);await h.press('Read and answer');await h.press('Send answer');const dialog=h.$('mail-confirmation');
  assert.match(dialog.textContent,/Request expires/);dialog.querySelector('button[type=button]').click();await settle();
  assert.deepEqual(calls(api,'email_confirm')[0].body.responses,{decision:{action:'cancel'}});assert.match(h.status(),/Cancelled\. Nothing was sent/);
  await h.press('Send answer');dialog.querySelector('select').value='1';await h.submit(dialog.querySelector('form'));
  assert.equal(calls(api,'email_confirm')[1].body.responses.decision.content.answer,'DENY_ONCE');assert.equal(dialog.open,false);assert.match(h.status(),/Cancelled/);
  const sends=calls(api,'email_send');assert.notEqual(sends[0].body.request_id,sends[1].body.request_id,'a cancelled request is never used again');
  assert.equal(h.cache().leads[0].reply_pending,true);assert.equal(h.cache().messages.length,0);
});

test('a reply goes to whoever wrote last, shows their words as text and is sent in full',async t=>{
  const api=fixture();api.email.account='Business Gmail';
  api.messages=[{...incoming,from:'New Person <new@example.test>',body:'<img src=x onerror=alert(1)>Write to me instead.'},{id:'sent-1',from:'Molecule Dept. <support@moleculedept.com>',to:ana.email,body:'Thank you.',outgoing:true}];
  const h=await harness(t,api);await h.press('Read and answer');
  assert.equal(h.field('To').value,'new@example.test');assert.match(h.$('out-queue').textContent,/<img src=x onerror/);assert.equal(h.$('out-queue').querySelector('img'),null);
  assert.equal(h.field('Your answer').value,'We pay every month.');assert.equal(calls(api,'email_send').length,0);
  h.input(h.field('Your answer'),'A'.repeat(5500));await h.press('Send answer');
  const sent=calls(api,'email_send')[0].body;assert.equal(sent.body.length,5500);assert.equal(sent.thread_id,'thread-1');assert.equal(sent.to,'new@example.test');assert.equal(sent.subject,'Re: Affiliate program');
  const [lead]=h.cache().leads;assert.equal(h.cache().messages[0].text.length,4000);assert.equal(lead.email,'new@example.test');assert.equal(lead.contact_verified,false,'a new address is not verified');
});

test('missing connections show their real state and offer nothing that cannot work',async t=>{
  const api=fixture();api.engine={available:false,search_available:false,reason:'No provider configured.'};api.email={connected:true,sending_enabled:false,reason:'Sending is not allowed.'};
  const h=await harness(t,api);assert.equal(h.$('out-find').disabled,true);assert.match(h.$('out-find-help').textContent,/No provider configured/);
  await h.press('Read and answer');const send=[...h.$('out-queue').querySelectorAll('button')].find(el=>el.textContent==='Send answer');
  assert.equal(send.disabled,true);assert.match(h.$('out-queue').textContent,/Sending is not allowed/);assert.equal(calls(api,'affiliate_write').length,0);assert.equal(calls(api,'email_send').length,0);
});

test('late answers cannot bring a signed-out page back, and signing out empties it',async t=>{
  const api=fixture(),normal=api.handle;let release;
  api.handle=async function(body){if(body?.action==='email_thread')return new Promise(resolve=>{release=()=>resolve(normal.call(api,body));});return normal.call(this,body);};
  const h=await harness(t,api);await h.press('Read and answer');assert.ok(release);
  h.window.PureAdminAuth.authenticated=false;h.window.dispatchEvent(new h.window.CustomEvent('pure-admin-auth-change',{detail:{authenticated:false}}));release();await settle();
  assert.equal(h.$('app').hidden,true);assert.equal(h.$('out-queue').childElementCount,0);assert.equal(calls(api,'affiliate_write').length,0);assert.equal(calls(api,'email_send').length,0);
});

test('a contact is added in place, keeps the source and has to be checked again',async t=>{
  const person=(id,extra)=>({...ana,id,name:id,stage:'New',step:0,reply_pending:false,reply_thread:'',email:'',contact_verified:true,source_url:'https://'+id+'.example.test/',...extra});
  const h=await harness(t,fixture([person('kim'),person('leo')]));assert.match(h.$('out-aside').textContent,/kim.*leo/s);
  const add=async(value,at=0)=>{const button=[...h.$('out-aside').querySelectorAll('button')].filter(el=>el.textContent==='Add contact')[at];button.click();await settle();const form=h.$('out-aside').querySelector('form');h.input(form.querySelector('input'),value);await h.submit(form);};
  await add('javascript:alert(1)');assert.match(h.status(),/Enter an email address or the full link/);
  for(const bad of ['https://www.instagram.com/','someone at example']){h.input(h.$('out-aside').querySelector('form input'),bad);await h.submit(h.$('out-aside').querySelector('form'));assert.match(h.status(),/Enter an email address/);}
  h.input(h.$('out-aside').querySelector('form input'),'kim@example.test');await h.submit(h.$('out-aside').querySelector('form'));
  await add('instagram.com/leo.labs/?hl=en');
  const by=Object.fromEntries(h.cache().leads.map(row=>[row.id,row]));
  assert.equal(by.kim.email,'kim@example.test');assert.equal(by.kim.contact_verified,false);assert.equal(by.kim.source_url,'https://kim.example.test/');assert.equal(by.kim.source_excerpt,ana.source_excerpt);
  assert.equal(by.leo.platform,'Instagram');assert.equal(by.leo.handle,'@leo.labs');assert.match(by.leo.profile_url,/^https:\/\/instagram\.com\/leo\.labs\//);
});

test('everyone on the list can be found, put back or removed, except people who asked us to stop',async t=>{
  const row=(id,extra)=>({...ana,id,name:id,email:id+'@example.test',reply_pending:false,...extra});
  const h=await harness(t,fixture([row('open',{stage:'Contacted'}),row('closed',{stage:'Dormant',step:3,channel:'email'}),row('stopped',{stage:'Dormant',do_not_contact:true})]));
  h.$('out-everyone').open=true;await settle();const root=()=>h.$('out-everyone-rows');
  assert.match(h.$('out-everyone-title').textContent,/\(3\)/);assert.match(root().textContent,/Do not contact/);
  h.input(h.$('out-search'),'STOPPED');assert.equal(root().querySelectorAll('.mk-out-row').length,1);assert.equal(root().querySelectorAll('button').length,0);
  h.input(h.$('out-search'),'closed');await h.press('Put back','out-everyone-rows');assert.equal(h.cache().leads.find(lead=>lead.id==='closed').stage,'Contacted');
  await h.press('Remove','out-everyone-rows');assert.deepEqual(h.cache().leads.map(lead=>lead.id),['open','stopped']);
});

test('work this browser could not save comes back once, and a removed person stays removed',async t=>{
  const kept=JSON.stringify({leads:[ana,{...ana,id:'bob',name:'Bob',email:'bob@example.test'}],messages:[],style:'Short.'});
  const before=await harness(t,fixture(),{[KEY]:kept});assert.deepEqual(before.cache().leads.map(lead=>lead.id),['ana','bob']);assert.match(before.$('alert').textContent,/only this browser had: people 1, messages 0/);
  await settle(500);assert.deepEqual(before.api.workspace.leads.map(lead=>lead.id),['ana','bob']);assert.equal(before.$('sync-status').textContent,'Saved');assert.equal(before.window.localStorage.getItem(KEY+'_unsaved'),'no');
  const after=await harness(t,fixture(),{[KEY]:kept,[KEY+'_unsaved']:'no'});assert.deepEqual(after.cache().leads.map(lead=>lead.id),['ana']);assert.equal(calls(after.api,'save_workspace').length,0);
});
