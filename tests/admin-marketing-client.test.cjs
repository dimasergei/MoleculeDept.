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
      if(!body)return {authenticated:true,ai_enabled:true,engine:this.engine,email:this.email,workspace:this.workspace,revision:this.revision,instagram:this.instagram||{connected:false},outreach:{posts:require('../lib/post-writer').overview(),offer:outreach.offer(),audiences:[],sent_today:0,questions:[],visibility:null}};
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
    catch(error){return new Response(JSON.stringify({error:error.message}),{status:error.status||502,headers:{'Content-Type':'application/json'}});}
  }};
  for(const file of ['admin-outreach.js','admin-assistant.js','admin-visibility.js','admin-posts.js','admin-marketing.js'])window.eval(read(file));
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
  const dialog=h.$('mail-confirmation'),options=[...dialog.querySelectorAll('input[type=radio]')];assert.equal(dialog.open,true);assert.deepEqual(options.map(el=>[el.closest('label').textContent,el.checked]),[['Send this email',false],['Do not send',false]]);assert.doesNotMatch(dialog.textContent,/90 days/);
  await h.submit(dialog.querySelector('form'));assert.equal(calls(api,'email_confirm').length,0);
  options[0].checked=true;await h.submit(dialog.querySelector('form'));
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
  assert.match(dialog.textContent,/This question stays open until/);dialog.querySelector('button[type=button]').click();await settle();
  assert.deepEqual(calls(api,'email_confirm')[0].body.responses,{decision:{action:'cancel'}});assert.match(h.status(),/Cancelled\. Nothing was sent/);
  await h.press('Send answer');dialog.querySelectorAll('input[type=radio]')[1].checked=true;await h.submit(dialog.querySelector('form'));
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
  h.input(h.$('out-search'),'STOPPED');assert.equal(root().querySelectorAll('.mk-out-row').length,1);assert.deepEqual([...root().querySelectorAll('button')].map(el=>el.textContent),['Take off the list']);
  h.input(h.$('out-search'),'closed');await h.press('Put back','out-everyone-rows');assert.equal(h.cache().leads.find(lead=>lead.id==='closed').stage,'Contacted');
  await h.press('Remove','out-everyone-rows');assert.deepEqual(h.cache().leads.map(lead=>lead.id),['open','stopped']);
});

test('work this browser could not save comes back once, and a removed person stays removed',async t=>{
  const kept=JSON.stringify({leads:[ana,{...ana,id:'bob',name:'Bob',email:'bob@example.test'}],messages:[],style:'Short.'});
  const before=await harness(t,fixture(),{[KEY]:kept});assert.deepEqual(before.cache().leads.map(lead=>lead.id),['ana','bob']);assert.match(before.$('alert').textContent,/only this browser had: people 1, messages 0/);
  await settle(500);assert.deepEqual(before.api.workspace.leads.map(lead=>lead.id),['ana','bob']);assert.equal(before.$('sync-status').textContent,'Saved');assert.equal(before.window.localStorage.getItem(KEY+'_unsaved'),'no');
  const after=await harness(t,fixture(),{[KEY]:kept,[KEY+'_unsaved']:'no'});assert.deepEqual(after.cache().leads.map(lead=>lead.id),['ana']);assert.equal(calls(after.api,'save_workspace').length,0);
});

// People who are written to by direct message, so no mailbox is involved.
const dm=(id,extra)=>({id,name:id,platform:'Instagram',handle:'@'+id,profile_url:'https://www.instagram.com/'+id+'/',stage:'Drafted',affiliate:true,draft:'Hello '+id,source_url:'https://'+id+'.example.test/',created:'',updated:'',...extra});
// A server that refuses a save from an old copy and tidies the rules, as the real one does.
function strict(leads){
  const api=fixture(leads),normal=api.handle;api.offline=false;
  api.handle=async function(body){
    if(body?.action==='save_workspace'){
      if(this.offline)throw Error('The connection was lost.');
      if(body.revision!==this.revision)throw Object.assign(Error('Workspace changed in another browser. Refresh before overwriting.'),{status:409});
      body.payload.outreach=outreach.settings(body.payload.outreach);
    }
    return normal.call(this,body);
  };
  api.workspace.outreach=outreach.settings(api.workspace.outreach);
  api.elsewhere=change=>{change(api.workspace);api.revision++;};api.by=()=>Object.fromEntries(api.workspace.leads.map(lead=>[lead.id,lead]));
  return api;
}
const kept=h=>Object.fromEntries([KEY,KEY+'_unsaved',KEY+'_saved'].map(name=>[name,h.window.localStorage.getItem(name)]).filter(([,value])=>value!==null));

test('a save that another device got ahead of keeps both sides, and changes this browser could not save come back after a refresh',async t=>{
  const waits=dm('kim',{stage:'Contacted',step:1,channel:'dm',draft:'',followup:'2099-01-01',last_sent_at:'2026-12-01T10:00:00.000Z',updated:'2026-12-01T10:00:00.000Z'});
  const api=strict([dm('ana'),dm('bob'),dm('dee'),waits]),h=await harness(t,api);
  // The phone adds someone and changes a rule while the computer is open. Its clock is behind, and it marks kim as answered.
  api.elsewhere(work=>{work.leads.push(dm('cy'));work.outreach.must='US based';Object.assign(work.leads.find(lead=>lead.id==='kim'),{stage:'Replied',followup:'',updated:'2026-11-30T10:00:00.000Z'});});
  await h.press('Mark as sent');await settle(700);
  assert.equal(h.$('sync-status').textContent,'Saved');assert.equal(h.$('alert').textContent,'');
  // The computer never touched kim, so the phone's record stands, whatever the two clocks say.
  assert.deepEqual([api.by().kim.stage,api.by().kim.followup||''],['Replied','']);
  assert.deepEqual([api.by().ana.step,api.by().ana.stage],[1,'Contacted']);assert.ok(api.by().cy,'the person added on the phone is kept');assert.equal(api.workspace.outreach.must,'US based');assert.equal(api.workspace.messages.length,1);
  assert.equal(h.$('out-must').value,'US based');assert.match(h.$('out-position').textContent,/1 of 3/);
  // Now nothing can be saved. The computer goes on working, and the phone changes other things.
  api.offline=true;
  await h.press('Mark as sent');await h.press('Do not contact');h.$('out-avoid').value='No health talk';await h.submit(h.$('out-rules-form'));await settle(700);
  assert.equal(h.$('sync-status').textContent,'Not saved');assert.match(h.$('alert').textContent,/connection was lost\. This browser still has your changes/);
  assert.deepEqual([api.by().bob.step,api.by().dee.do_not_contact],[undefined,undefined]);
  api.elsewhere(work=>{Object.assign(work.leads.find(lead=>lead.id==='cy'),{stage:'Dormant',updated:new Date().toISOString()});work.outreach.sender_name='Sam';});
  // The refresh that the owner is asked for brings the work back, changes to people on the list included.
  api.offline=false;const again=await harness(t,api,kept(h));
  assert.match(again.$('alert').textContent,/Brought back what only this browser had: people 0, messages 1, changes to people 2, settings\./);await settle(700);
  assert.equal(again.$('sync-status').textContent,'Saved');assert.equal(again.window.localStorage.getItem(KEY+'_unsaved'),'no');
  const by=api.by();assert.deepEqual([by.ana.step,by.bob.step,by.bob.stage,by.dee.do_not_contact,by.dee.stage,by.cy.stage],[1,1,'Contacted',true,'Dormant','Dormant']);assert.equal(api.workspace.messages.length,2);
  assert.deepEqual([api.workspace.outreach.must,api.workspace.outreach.avoid,api.workspace.outreach.sender_name],['US based','No health talk','Sam']);
  assert.doesNotMatch(again.$('out-queue').textContent,/First message/,'nobody who was written to is offered again');
});

test('a person removed on another device stays removed, also when opening the queue saves at once',async t=>{
  const quiet=dm('quiet',{stage:'Contacted',step:2,channel:'dm',draft:'',followup:'2020-01-01',last_sent_at:'2020-01-01T00:00:00Z'});
  const local=JSON.stringify({leads:[dm('ana'),dm('bob'),quiet],messages:[{id:'m-bob',lead_id:'bob',type:'outbound',channel:'dm',text:'Hello bob',at:'2026-12-01T00:00:00Z'}],style:'Short.'});
  // Bob and his messages were removed on the phone. This browser's last save was complete.
  const api=strict([dm('ana'),quiet]),h=await harness(t,api,{[KEY]:local,[KEY+'_unsaved']:'no'});await settle(700);
  assert.deepEqual(Object.keys(api.by()),['ana','quiet']);assert.equal(api.by().quiet.stage,'Dormant','opening the queue closed the silent person and saved');assert.deepEqual(api.workspace.messages,[]);
  assert.equal(h.$('alert').textContent,'');assert.deepEqual(h.cache().leads.map(lead=>lead.id),['ana','quiet']);
  // With work that was not saved, a person the server once had and no longer has is still not brought back.
  const stale=JSON.stringify({leads:[dm('ana',{stage:'Dormant',updated:new Date().toISOString()}),dm('bob'),dm('new')],messages:[],style:'Short.'});
  const other=strict([dm('ana')]),next=await harness(t,other,{[KEY]:stale,[KEY+'_unsaved']:'yes',[KEY+'_saved']:JSON.stringify({ids:['ana','bob'],style:'Short.'})});await settle(700);
  assert.deepEqual(Object.keys(other.by()),['ana','new']);assert.equal(other.by().ana.stage,'Dormant');assert.match(next.$('alert').textContent,/people 1, messages 0, changes to people 1\./);
});

test('while the page is open, a person removed here stays removed and a person removed on another device goes',async t=>{
  const api=strict([dm('ana'),dm('bob'),dm('cy'),dm('stop',{stage:'Dormant',do_not_contact:true})]),h=await harness(t,api);
  api.workspace.messages.push({id:'m-bob',lead_id:'bob',type:'outbound',channel:'dm',text:'Hello bob',at:'2026-12-01T00:00:00Z'});
  // The phone removes cy. Its list no longer has the person who asked us to stop either, which must not undo that.
  api.elsewhere(work=>{work.leads=work.leads.filter(lead=>!['cy','stop'].includes(lead.id));});
  h.$('out-everyone').open=true;await settle();h.input(h.$('out-search'),'bob');await h.press('Remove','out-everyone-rows');await settle(700);
  assert.equal(h.$('sync-status').textContent,'Saved');assert.equal(h.$('alert').textContent,'');
  assert.deepEqual(Object.keys(api.by()).sort(),['ana','stop']);assert.equal(api.by().stop.do_not_contact,true);assert.deepEqual(api.workspace.messages,[]);
  assert.deepEqual(h.cache().leads.map(lead=>lead.id).sort(),['ana','stop']);
});

test('an answer that one device found is kept when another device changed the same person',async t=>{
  const at=days=>new Date(Date.now()-days*86400000).toISOString(),[old,found,late]=[at(5),at(2),at(1)],mailed={stage:'Contacted',step:1,channel:'email',draft:'',last_sent_at:old,followup:'2099-01-01',updated:old};
  const answer={stage:'Replied',reply_pending:true,reply_thread:'thread-9',reply_snippet:'Yes, tell me more.',replied_at:found,followup:'',updated:found},person=(id,...parts)=>dm(id,Object.assign({email:id+'@example.test'},mailed,...parts));
  // The phone found eve's answer. This browser wrote to her again without knowing, and could not save that.
  // fay's answer was found here, and the phone changed her record later. gus was already answered on the phone.
  const api=strict([person('eve',answer),person('fay',{updated:late}),person('gus',answer,{reply_pending:undefined,last_sent_at:late,updated:late})]);
  const local={leads:[person('eve',{step:2,last_sent_at:late,updated:late}),person('fay',answer),person('gus',answer)],messages:[],style:'Short.'};
  const h=await harness(t,api,{[KEY]:JSON.stringify(local),[KEY+'_unsaved']:'yes',[KEY+'_saved']:JSON.stringify({ids:['eve','fay','gus'],style:'Short.'})});await settle(700);
  const by=api.by();assert.equal(h.$('sync-status').textContent,'Saved');
  // eve: the copy that is further along wins, and the answer comes along with it.
  assert.deepEqual([by.eve.step,by.eve.last_sent_at,by.eve.stage,by.eve.reply_pending,by.eve.reply_thread,by.eve.replied_at,by.eve.followup||''],[2,late,'Replied',true,'thread-9',found,'']);
  // fay: the newer copy wins, and the answer that this browser found comes along.
  assert.deepEqual([by.fay.stage,by.fay.reply_pending,by.fay.reply_snippet,by.fay.replied_at],['Replied',true,'Yes, tell me more.',found]);
  // gus: the phone already answered that same email, so it is not shown as new again.
  assert.deepEqual([by.gus.reply_pending,by.gus.last_sent_at,by.gus.replied_at],[undefined,late,found]);
  assert.match(h.$('alert').textContent,/Brought back what only this browser had: people 0, messages 0, changes to people 2\./);assert.match(h.$('out-position').textContent,/1 of 2/);
});

test('the mailbox dialog closes after its request failed, without asking the mailbox again',async t=>{
  const api=fixture(),normal=api.handle;let confirms=0;
  api.handle=async function(body){
    if(body?.action==='email_send')return {pending:true,request_id:body.request_id,provider_confirmation:{provider:'Gmail',forms:[{id:'approval',message:'Send the displayed message?',schema:{properties:{decision:{enum:['allow','deny']}},required:['decision']}}]}};
    // The provider fails once. After that the request is over, and the server refuses every further answer.
    if(body?.action==='email_confirm')throw Object.assign(Error(++confirms===1?'The mailbox request failed before completion.':'This mailbox confirmation is no longer pending.'),{status:409});
    return normal.call(this,body);
  };
  const h=await harness(t,api);await h.press('Read and answer');
  for(const close of ['button','escape']){
    await h.press('Send answer');const dialog=h.$('mail-confirmation'),before=calls(api,'email_confirm').length;assert.equal(dialog.open,true);
    dialog.querySelectorAll('input[type=radio]')[0].checked=true;await h.submit(dialog.querySelector('form'));
    assert.equal(dialog.open,true);assert.match(dialog.textContent,/failed before completion|no longer pending/);const button=dialog.querySelector('button[type=button]');assert.equal(button.textContent,'Close');assert.equal(button.disabled,false);
    if(close==='button')button.click();else{const event=new h.window.Event('cancel',{cancelable:true});dialog.dispatchEvent(event);assert.equal(event.defaultPrevented,true);}
    await settle();assert.equal(dialog.open,false,close);assert.equal(calls(api,'email_confirm').length,before+1,'closing asks the mailbox nothing');assert.match(h.status(),/failed before completion|no longer pending/);
  }
  assert.equal(h.cache().leads[0].reply_pending,true);assert.equal(h.cache().messages.length,0);assert.equal(h.field('Your answer').value,'We pay every month.','the answer that was typed is still there');
});

const postRow=(id,extra)=>({id,at:'2026-12-20T00:00:00.000Z',updated:'2026-12-20T00:00:00.000Z',platform:'X',subject:'lab-reports',name:'Lab reports',title:'',text:'Saved '+id,outline:'',...extra});
async function desk(t,api,stored){
  const h=await harness(t,api,stored),copied=[],opened=[];
  Object.defineProperty(h.window.navigator,'clipboard',{value:{writeText:async text=>{copied.push(text);}}});h.window.open=url=>{opened.push(url);return null;};
  const choose=(id,value)=>{const el=h.$(id);el.value=value;assert.equal(el.value,value,id);el.dispatchEvent(new h.window.Event('change',{bubbles:true}));};
  h.$('panel-posts').open=true;await settle();return {...h,copied,opened,choose,post:id=>h.$('post-'+id),said:()=>h.$('post-status').textContent};
}
test('a post is written, changed, copied and opened by the owner, and it is kept',async t=>{
  const api=fixture([]),normal=api.handle;let answer={platform:'X',subject:'product/bpc-157',name:'BPC-157',title:'',text:'BPC-157 has a CAS number. & more',outline:'',posted:false};
  api.handle=async function(body){return body?.action==='post_write'?answer:normal.call(this,body);};
  const h=await desk(t,api);
  assert.equal(h.$('panel-posts').open,true);assert.equal(h.$('panel-outreach').open,false);assert.equal(h.post('editor').hidden,true);assert.equal(h.post('saved').hidden,true);
  assert.deepEqual([...h.post('platform').options].map(row=>row.value),['X','Instagram','TikTok','Reddit']);assert.match(h.post('rule').textContent,/paid partnership/);
  h.choose('post-platform','TikTok');assert.match(h.post('rule').textContent,/no store link and no selling/);h.choose('post-platform','Reddit');assert.match(h.post('rule').textContent,/say you run the store/);
  h.choose('post-platform','Instagram');assert.match(h.post('rule').textContent,/The assistant is off/);
  h.choose('post-platform','X');h.choose('post-subject','product/bpc-157');h.input(h.post('note'),'Explain the CAS number');await h.submit(h.post('form'));
  assert.deepEqual(calls(api,'post_write').map(call=>call.body),[{action:'post_write',platform:'X',subject:'product/bpc-157',note:'Explain the CAS number'}]);assert.match(h.said(),/post is ready/);
  assert.equal(h.post('text').value,answer.text);assert.equal(h.post('title-box').hidden,true);assert.equal(h.post('outline-box').hidden,true);assert.equal(h.post('copy-title').hidden,true);assert.match(h.post('count').textContent,/^32 of 280 characters\.$/);
  h.input(h.post('text'),'a'.repeat(281));assert.match(h.post('count').textContent,/Shorten the text/);
  h.input(h.post('text'),'');h.input(h.post('text'),'Mine & yours');h.post('text').dispatchEvent(new h.window.Event('change'));await settle(450);
  assert.equal(api.workspace.posts[0].text,'Mine & yours');
  await h.press('Copy','post-editor');assert.deepEqual(h.copied,['Mine & yours']);assert.match(h.said(),/post it yourself/);
  await h.press('Open X','post-editor');assert.deepEqual(h.opened,['https://x.com/intent/post?text=Mine%20%26%20yours']);
  // Reddit takes a title, and TikTok lines to say. Each can be copied on its own.
  answer={platform:'Reddit',subject:'lab-reports',name:'Lab reports',title:'Reading a report',text:'I run Molecule Dept.',outline:''};h.choose('post-platform','Reddit');await h.submit(h.post('form'));
  await h.press('Copy title','post-editor');await h.press('Open Reddit','post-editor');assert.equal(h.copied.at(-1),'Reading a report');assert.equal(h.opened.at(-1),'https://www.reddit.com/submit?type=TEXT&title=Reading%20a%20report&text=I%20run%20Molecule%20Dept.');
  answer={platform:'TikTok',subject:'lab-reports',name:'Lab reports',title:'',text:'Caption',outline:'One\nTwo\nThree'};await h.submit(h.post('form'));
  await h.press('Copy video lines','post-editor');await h.press('Open TikTok','post-editor');assert.equal(h.copied.at(-1),'One\nTwo\nThree');assert.equal(h.opened.at(-1),'https://www.tiktok.com/tiktokstudio/upload');assert.equal(h.post('title-box').hidden,true);
  answer={...answer,platform:'Instagram',outline:''};await h.submit(h.post('form'));await h.press('Open Instagram','post-editor');assert.equal(h.opened.at(-1),'https://www.instagram.com/');
  assert.equal(h.post('saved-title').textContent,'Texts (4)');h.post('rows').querySelectorAll('button')[3].click();assert.equal(h.post('text').value,'Mine & yours');assert.equal(h.post('heading').textContent,'Your X post');
  await settle(450);assert.deepEqual(api.workspace.posts.map(row=>row.platform),['Instagram','TikTok','Reddit','X']);
});
test('a refused post says why and keeps nothing, and the start word is offered only while the assistant answers',async t=>{
  const api=fixture([]),normal=api.handle;api.instagram={connected:true,username:'dept'};api.workspace.outreach.autopilot=true;
  api.handle=async function(body){if(body?.action==='post_write')throw Error('The AI did not write a post that keeps to the rules.');return normal.call(this,body);};
  const h=await desk(t,api);h.choose('post-platform','Instagram');assert.match(h.post('rule').textContent,/answered by the assistant/);
  await h.submit(h.post('form'));assert.match(h.said(),/keeps to the rules/);assert.equal(h.post('status').classList.contains('is-error'),true);assert.equal(h.post('editor').hidden,true);assert.equal(h.post('write').disabled,false);assert.equal(h.cache().posts,undefined);
});
test('saved posts come back, both devices keep theirs, and signing out takes them off the page',async t=>{
  const api=fixture([]);api.workspace.posts=[postRow('theirs',{at:'2026-12-21T00:00:00.000Z',text:'<b>Theirs</b>'}),postRow('both')];
  const mine={leads:[],messages:[],style:'',posts:[postRow('both',{updated:'2026-12-22T00:00:00.000Z',text:'Newer here'}),postRow('mine',{at:'2026-12-19T00:00:00.000Z'})]};
  const h=await desk(t,api,{[KEY]:JSON.stringify(mine),[KEY+'_unsaved']:'yes'});await settle(450);
  assert.deepEqual(api.workspace.posts.map(row=>[row.id,row.text]),[['theirs','<b>Theirs</b>'],['both','Newer here'],['mine','Saved mine']]);
  assert.match(h.$('alert').textContent,/posts 2/);assert.match(h.post('rows').textContent,/<b>Theirs<\/b>/);assert.equal(h.post('rows').querySelector('b'),null);
  h.post('rows').querySelectorAll('button')[1].click();assert.equal(h.post('text').value,'Newer here');
  await h.press('Log out','app');assert.equal(h.post('text').value,'');assert.equal(h.post('rows').children.length,0);assert.equal(h.post('editor').hidden,true);
});
// Another device saves in between: the first save here meets a 409 and takes in what is there.
const between=async(t,start,theirs,act)=>{
  const api=fixture(start),normal=api.handle;let clash=false;
  api.handle=async function(body){if(body?.action==='save_workspace'&&clash){clash=false;this.workspace=clone(theirs(this.workspace));this.revision++;throw Object.assign(Error('Saved elsewhere.'),{status:409});}return normal.call(this,body);};
  const h=await harness(t,api);await settle(500);await act(h,()=>{clash=true;},api);await settle(900);return {h,api,leads:api.workspace.leads};
};
const ig={id:'joe-ig',name:'Joe IG',platform:'Instagram',handle:'@joe',email:'',stage:'New',affiliate:true,source_url:'https://ig.example/joe',created:'',updated:'2026-12-01T00:00:00Z'};
test('someone found here stays when another device saved a different person with the same name on another platform',async t=>{
  const found=extra=>({name:'Joe X',platform:'X',handle:'@joe',profile_url:'https://x.com/joe',source_url:'https://links.example/joe',fit_score:80,risk:'none',...extra});
  const run=(there,row)=>between(t,[],work=>({...work,leads:[there]}),async(h,clash,api)=>{
    const normal=api.handle;api.handle=async function(body){return body?.action==='affiliate_find'?{leads:[row],notes:[]}:normal.call(this,body);};
    h.$('out-audience').value='custom';h.input(h.$('out-query'),'creators');clash();await h.submit(h.$('out-find-form'));
  });
  const both=await run(ig,found());assert.deepEqual(both.leads.map(row=>row.name).sort(),['Joe IG','Joe X']);
  // One address for two profiles is an agency. Nobody is dropped for it.
  const agency=await run({...ig,email:'team@agency.example'},found({email:'team@agency.example'}));assert.equal(agency.leads.length,2);
  // The same profile is one person, whatever the other device called it, and its mark counts.
  const same=await run({...ig,id:'joe-x',name:'Joe',platform:'Other',profile_url:'https://twitter.com/Joe',do_not_contact:true,stage:'Dormant'},found());
  assert.deepEqual(same.leads.map(row=>[row.id,row.platform,row.do_not_contact]),[['joe-x','X',true]]);
});
test('taking someone off the do-not-contact list survives a save from another device, but never ends a request of their own',async t=>{
  const eve={...ig,id:'eve',name:'Eve',handle:'@eve',email:'eve@lab.example',do_not_contact:true,stopped_by:'owner',stopped_at:'2026-12-01T00:00:00Z',stage:'Dormant'};
  const off=theirs=>between(t,[eve],theirs,async(h,clash,api)=>{
    const normal=api.handle;api.handle=async function(body){return body?.action==='affiliate_unstop'?{ok:true}:normal.call(this,body);};
    h.$('out-everyone').open=true;await settle();clash();await h.press('Take off the list','out-everyone-rows');
  });
  const one=await off(work=>({...work,leads:[...work.leads,ig]}));assert.equal(one.leads.find(row=>row.id==='eve').do_not_contact,undefined);assert.equal(one.leads.length,2);
  const two=await off(work=>({...work,leads:work.leads.map(row=>({...row,stopped_by:'them',stopped_at:'2026-12-02T00:00:00Z',updated:'2026-12-02T00:00:00Z'}))}));assert.deepEqual([two.leads[0].do_not_contact,two.leads[0].stopped_by],[true,'them']);
  const old=await off(work=>({...work,leads:work.leads.map(row=>({...row,niche:'changed',updated:'2099-01-01T00:00:00Z',stopped_at:'2099-01-01T00:00:00Z'}))}));assert.equal(old.leads[0].do_not_contact,true,'a newer mark of the owner counts');
  // A tab that still shows the old mark takes the new state in, and does not put the mark back.
  const three=await between(t,[eve,ig],work=>({...work,leads:work.leads.map(row=>{if(row.id!=='eve')return row;const {do_not_contact,stopped_by,stopped_at,...rest}=row;return {...rest,unstopped_at:'2026-12-20T00:00:00Z',updated:'2026-12-20T00:00:00Z'};})}),async(h,clash)=>{
    h.$('out-everyone').open=true;await settle();clash();await h.press('Remove','out-everyone-rows');
  });
  assert.deepEqual(three.leads.map(row=>[row.id,row.do_not_contact]),[['eve',undefined]]);
});
test('a new do-not-contact mark survives an older “off the list” when another device saved first',async t=>{
  // Once on the list, taken off, talked to again, and now stopped here while another device saves something else.
  const eve={...ig,id:'eve',name:'Eve',platform:'X',handle:'@eve',profile_url:'https://x.com/eve',stage:'Replied',step:1,channel:'dm',reply_pending:true,reply_snippet:'Stop writing to me.',replied_at:'2026-12-20T00:00:00Z',last_sent_at:'2026-12-18T00:00:00Z',unstopped_at:'2026-12-10T00:00:00Z'};
  const run=(label,theirs,start=eve)=>between(t,[start],theirs,async(h,clash,api)=>{
    const normal=api.handle;api.handle=async function(body){return body?.action==='affiliate_stop'?{do_not_contact:true}:body?.action==='affiliate_write'?{message:'',intent:'unsubscribe',summary:'Wants no more messages.',problems:[]}:normal.call(this,body);};
    clash();await h.press(label);
  });
  const other=work=>({...work,leads:[...work.leads,ig]}),newer=work=>({...work,leads:work.leads.map(row=>({...row,niche:'changed',updated:'2099-01-01T00:00:00Z'}))});
  for(const theirs of [other,newer])for(const [label,by] of [['Write the answer','them'],['Do not contact','owner']])for(const email of ['','eve@lab.example']){
    const {leads}=await run(label,theirs,{...eve,email}),row=leads.find(lead=>lead.id==='eve');assert.deepEqual([row.do_not_contact,row.stopped_by,row.stage],[true,by,'Dormant'],label+' '+email);
  }
  // The other way round: the other device stopped them, and this one still holds the old “off the list”.
  const back=await between(t,[eve,{...ig,id:'zed',name:'Zed',handle:'@zed'}],work=>({...work,leads:work.leads.map(row=>row.id==='eve'?{...row,do_not_contact:true,stopped_by:'owner',stopped_at:'2026-12-21T00:00:00Z',stage:'Dormant',updated:'2026-12-21T00:00:00Z'}:row)}),async(h,clash)=>{h.$('out-everyone').open=true;await settle();clash();await h.press('Remove','out-everyone-rows');});
  assert.equal(back.leads.find(row=>row.id==='eve')?.do_not_contact,true);
});
test('people healed on load are saved once, keep their conversation, and a clean list is not saved again',async t=>{
  const api=fixture([{...ig,id:'b',platform:'Other',profile_url:'https://x.com/joe',stage:'Contacted',step:1,channel:'dm'},{...ig,id:'a',platform:'X',profile_url:'https://x.com/joe'}]);
  api.workspace.messages=[{id:'m1',lead_id:'b',type:'outbound',channel:'dm',text:'Hello Joe',at:'2026-12-02T00:00:00Z'}];
  await harness(t,api);await settle(500);assert.equal(calls(api,'save_workspace').length,1);
  assert.deepEqual(api.workspace.leads.map(row=>[row.id,row.platform,row.stage,row.step]),[['a','X','Contacted',1]]);assert.deepEqual(api.workspace.messages.map(row=>row.lead_id),['a']);
  const again=fixture([ig,{...ig,id:'x1',platform:'X',profile_url:'https://x.com/joe'}]);await harness(t,again);await settle(500);assert.equal(calls(again,'save_workspace').length,0);
  // A copy with unsaved work from before the change is healed in the same way.
  const old=fixture([{...ig,id:'b',platform:'Other',profile_url:'https://x.com/joe'}]),kept={leads:[{...ig,id:'b',platform:'Other',profile_url:'https://x.com/joe',do_not_contact:true,stage:'Dormant'}],messages:[],style:'x'};
  await harness(t,old,{[KEY]:JSON.stringify(kept)});await settle(500);assert.deepEqual(old.workspace.leads.map(row=>[row.id,row.platform,row.do_not_contact]),[['b','X',true]]);
});
// ---- The one screen: what ran, what needs the owner, the switches ----
const HOUR=3600000,ago=hours=>new Date(Date.now()-hours*HOUR).toISOString(),PARTNERS='moleculedept.partners@gmail.com';
const ran=extra=>({on:true,day:'2026-12-25',running:false,last_run_at:ago(0),next_run_at:ago(-1),stopped:{kind:'',why:''},counts:{found:14,written:12,answers:3,replied:2,posts:4,sent:21,approved:0,waiting:0},joined:4,joined_today:1,bounced:0,needs_you:[],from:{connected:PARTNERS,accepted:PARTNERS},permission:{given_at:null,ends_at:null},
  posting:{possible:true,on:true,why:'',today:3,per_day:5,last:null,texts:{}},used:{ai:0,searches:0},sending:[],notes:[],limits:{today:50},...extra});
const shown=extra=>({on:true,possible:true,why:'',last:{at:ago(3),text:'x',url:'https://www.instagram.com/p/abc/'},next_at:ago(-3),today:2,per_day:4,stories:{today:1,on:true,why:''},...extra});
// The server as the page sees it: the daily run, the posts and the list.
function engine_(leads,daily=ran(),feed=shown(),more={}){
  const api=fixture(leads),normal=api.handle;Object.assign(api,{daily,feed,email:{connected:true,sending_enabled:true,address:PARTNERS,account:PARTNERS,choices:[]},...more});
  api.handle=async function(body){
    if(!body)return {...await normal.call(this,body),daily:this.daily,posts_overview:this.feed};
    if(api.also?.[body.action])return api.also[body.action](body);
    if(body.action==='daily_overview')return this.daily;if(body.action==='posts_overview')return this.feed;
    if(body.action==='daily_change'){this.daily={...this.daily,...(body.on===undefined?{}:{on:body.on}),posting:{...this.daily.posting,...(body.posts===undefined?{}:{on:body.posts})}};return this.daily;}
    if(body.action==='posts_change')return this.feed={...this.feed,on:body.on};
    return normal.call(this,body);
  };return api;
}
const sum=h=>Object.fromEntries([...h.$('now-numbers').children].map(row=>[row.querySelector('dt').textContent,row.querySelector('dd').textContent]));
const letter=(id,extra)=>({id,name:id,platform:'Other',stage:'Drafted',affiliate:true,email:id+'@example.test',contact_verified:true,draft:'Hello '+id,draft_subject:'Program',source_url:'https://'+id+'.example/',created:'',updated:'2026-12-01T00:00:00Z',...extra});

test('the page opens with today, says that nothing needs the owner, and starts no work of its own while the daily run is on',async t=>{
  const fresh={...letter('bo'),draft:'',draft_subject:'',stage:'New'},api=engine_([{...ana,draft:'The answer of the daily run.'},fresh]),h=await harness(t,api);await settle(300);
  assert.deepEqual(sum(h),{Found:'14',Written:'12',Sent:'19',Answered:'2',Joined:'1 4 in all',Posts:'5'});assert.equal(h.$('now-needs').textContent,'Nothing needs you.');
  assert.deepEqual([h.$('outreach-switch').getAttribute('aria-checked'),h.$('posting-switch').getAttribute('aria-checked')],['true','true']);
  const line=h.$('posting-lines').textContent;assert.match(line,/Instagram posts: 2 of 4 today, and 1 story\. Last one .* Next one /);assert.match(line,/X posts: 3 of 5 today\./);assert.doesNotMatch(line,/daily post/i);assert.equal(h.$('posting-lines').querySelector('a').href,'https://www.instagram.com/p/abc/');
  assert.match(h.$('sender-text').textContent,/leave from moleculedept\.partners@gmail\.com\..*“Always allow”.*90 days/);
  for(const name of ['outreach','assistant','posts','rules'])assert.equal(h.$('panel-'+name).open,false,name);
  h.$('panel-outreach').open=true;await settle();for(const id of ['out-find-box','out-write-box','out-refresh','ai-recruit'])assert.equal(h.$(id).hidden,true,id);
  h.$('panel-posts').open=true;await settle();assert.equal(h.$('post-write-box').hidden,true);
  // An answer the daily run is busy with is not put in front of the owner, and nobody is found, written to or looked up.
  assert.match(h.$('out-queue').textContent,/Nothing here needs your hand/);assert.deepEqual(api.calls.filter(call=>call.body).map(call=>call.body.action).filter(name=>!['daily_overview','posts_overview'].includes(name)),[]);
});
test('what the owner has to do is listed in plain words with the button that does it, and texts from outside stay text',async t=>{
  const daily=ran({stopped:{kind:'halted',why:'Too many emails came back.'},notes:['Too many emails came back.'],needs_you:[{lead_id:'ana',kind:'answer',why:'They ask for a <b>contract</b>.'},{lead_id:'gil',kind:'held',why:'The fit is low.'}]});
  const api=engine_([{...ana,name:'<img src=x>Ana',draft:'Ready from the daily run.'},letter('gil')],daily,shown({possible:false,why:'The Instagram assistant is off. Turn it on.',next_at:null}));
  api.workspace.outreach={address:''};api.also={daily_approve:body=>({approved:body.ids,refused:[]})};
  const h=await harness(t,api),titles=()=>[...h.$('now-needs').querySelectorAll('h3')].map(el=>el.textContent),click=async(title,label)=>{const row=[...h.$('now-needs').querySelectorAll('li')].find(el=>el.querySelector('h3').textContent===title);[...row.querySelectorAll('button')].find(el=>el.textContent===label).click();await settle(450);};
  assert.deepEqual(titles(),['Sending has stopped','Enter your mailing address','<img src=x>Ana','gil','Instagram posts are paused']);assert.equal(h.$('now-needs').querySelector('img,b'),null);assert.match(h.$('posting-lines').textContent,/Paused\. The reason is under “Needs you”/);
  await click('Enter your mailing address','Enter the address');assert.equal(h.$('panel-rules').open,true);assert.equal(h.window.document.activeElement.id,'mk-out-address');
  await click('gil','Let it go out');assert.deepEqual(calls(api,'daily_approve')[0].body.ids,['gil']);assert.match(h.$('now-status').textContent,/The email to gil goes out by itself/);
  await click('Sending has stopped','Go on sending');assert.equal(calls(api,'daily_change')[0].body.on,true);
  // The answer the daily run prepared is shown as it is. The page asks for no second one.
  await click('<img src=x>Ana','Read and answer');assert.equal(h.$('panel-outreach').open,true);assert.equal(h.field('Your answer').value,'Ready from the daily run.');assert.equal(calls(api,'affiliate_write').length,0);
  await h.press('Send answer');assert.equal(calls(api,'email_send')[0].body.body,'Ready from the daily run.');await settle(450);assert.deepEqual([api.workspace.leads[0].draft,api.workspace.leads[0].reply_pending],['',undefined]);
});
test('Google’s question about an email of the daily run shows the mailbox, Google’s own choices and what “Always allow” means',async t=>{
  const id='11111111-1111-4111-8111-111111111111',api=engine_([letter('bo')],ran({needs_you:[{lead_id:'bo',kind:'confirm',why:'Gmail wants you to confirm this email.',request_id:id}],sending:[{lead_id:'bo',step:'intro',state:'waiting for your confirmation in Gmail'}]}));
  api.also={email_pending:body=>({pending:true,request_id:body.request_id,provider_confirmation:{provider:'Gmail',account:PARTNERS,forms:[{id:'f',message:'Send <b>this</b>?',schema:{properties:{d:{title:'Answer',enum:['ALLOW_ONCE','ALLOW_TOOL_ALWAYS','DENY_ONCE'],enumNames:['Allow once','Always allow','Deny']}},required:['d']}}]}}),email_confirm:()=>({sent:true})};
  const h=await harness(t,api),before=calls(api,'email_confirm').length;h.$('now-needs').querySelector('button').click();await settle();
  const dialog=h.$('mail-confirmation'),options=[...dialog.querySelectorAll('input[type=radio]')];assert.equal(dialog.open,true);assert.match(dialog.textContent,/moleculedept\.partners@gmail\.com/);assert.equal(dialog.querySelector('b'),null);
  assert.deepEqual(options.map(el=>[el.closest('label').textContent,el.checked]),[['Allow once',false],['Always allow',false],['Deny',false]]);assert.match(dialog.textContent,/“Always allow” covers all later sends for 90 days/);
  await h.submit(dialog.querySelector('form'));assert.equal(calls(api,'email_confirm').length,before,'nothing is answered without a choice');
  options[1].checked=true;await h.submit(dialog.querySelector('form'));assert.deepEqual(calls(api,'email_confirm')[0].body,{action:'email_confirm',request_id:id,responses:{f:{action:'accept',content:{d:'ALLOW_TOOL_ALWAYS'}}}});assert.equal(dialog.open,false);
});
test('one switch for the outreach, one for all posts, and a half change is told',async t=>{
  const api=engine_([]),h=await harness(t,api),flip=async id=>{h.$(id).click();await settle();};
  await flip('outreach-switch');assert.deepEqual(calls(api,'daily_change').at(-1).body,{action:'daily_change',on:false});assert.equal(h.$('outreach-switch').getAttribute('aria-checked'),'false');assert.match(h.$('outreach-text').textContent,/^Off\./);assert.equal(h.$('out-find-box').hidden,false);
  assert.equal(h.$('posting-switch').getAttribute('aria-checked'),'true','posts go on without the outreach');
  await flip('posting-switch');assert.deepEqual(calls(api,'daily_change').at(-1).body,{action:'daily_change',posts:false});assert.equal(calls(api,'posts_change')[0].body.on,false);assert.equal(h.$('posting-switch').getAttribute('aria-checked'),'false');
  api.also={posts_change:()=>{throw Error('Try again.');}};await flip('posting-switch');assert.match(h.$('now-status').textContent,/Not everything was changed\. Instagram: Try again\./);assert.match(h.$('posting-lines').textContent,/Instagram posts: .*Switched off/);
});
test('a state that cannot be read is not shown as off, and the page starts nothing meanwhile',async t=>{
  const api=engine_([ana],ran({on:false,day:'',notes:['The state of the engine could not be read.']}),shown({possible:false,why:'The state of the Instagram posts could not be read. Try again in a moment.'})),h=await harness(t,api);await settle(200);
  assert.equal(h.$('outreach-text').textContent,'Not known right now.');assert.equal(h.$('outreach-switch').disabled,true);assert.equal(sum(h).Found,'–');assert.match(h.$('now-needs').textContent,/Today could not be read/);assert.equal(calls(api,'email_inbox').length,0);assert.equal(h.$('out-find-box').hidden,true);
  api.daily=ran();api.feed=shown();h.$('now-needs').querySelector('button').click();await settle();assert.equal(sum(h).Found,'14');assert.equal(h.$('outreach-switch').disabled,false);
});
test('another Gmail connection becomes the sender only after a question, and the server checks its address',async t=>{
  const api=engine_([],ran({stopped:{kind:'mailbox',why:'Not connected.'},from:{connected:'',accepted:PARTNERS}}),shown(),{email:{connected:false,sending_enabled:false,address:PARTNERS,reason:'Studio has no connection with that address yet.',choices:[{id:'c2',name:'<i>Second</i>'}]}});
  let yes=false,refuse=true;api.also={mailbox_choose:()=>{if(refuse)throw Object.assign(Error('That is another address.'),{status:409});api.email={connected:true,sending_enabled:true,address:PARTNERS,choices:[]};api.daily=ran();return {connected:true,address:PARTNERS};}};
  const h=await harness(t,api);h.window.confirm=()=>yes;const go=async()=>{[...h.$('sender-choices').querySelectorAll('button')].find(el=>el.textContent==='Send from this address').click();await settle();};
  assert.equal(h.$('sender-choices').querySelector('i'),null);assert.match(h.$('now-needs').textContent,/Connect the outreach mailbox/);assert.equal(h.$('now-needs').querySelector('a').getAttribute('href'),'/admin-studio.html#connections');
  await go();assert.equal(calls(api,'mailbox_choose').length,0);yes=true;await go();assert.match(h.$('now-status').textContent,/another address/);
  refuse=false;await go();assert.equal(calls(api,'mailbox_choose').at(-1).body.id,'c2');assert.match(h.$('now-status').textContent,/now leave from/);assert.equal(h.$('sender-choices').children.length,0);assert.equal(h.$('now-needs').textContent,'Nothing needs you.');
});
test('emails that go out by themselves can be read and stopped, and a person with only a profile gets a message to copy',async t=>{
  const fay=letter('fay',{email:'',platform:'Instagram',handle:'@fay',profile_url:'https://www.instagram.com/fay/'}),api=engine_([letter('bo'),fay],ran({counts:{...ran().counts,waiting:1},sending:[{lead_id:'bo',step:'intro',state:'waiting'}]}));api.also={daily_cancel:body=>{api.daily=ran();return {cancelled:body.ids};}};
  const h=await harness(t,api),copied=[],opened=[];Object.defineProperty(h.window.navigator,'clipboard',{value:{writeText:async text=>{copied.push(text);}}});h.window.open=url=>{opened.push(url);return null;};
  assert.equal(h.$('out-position').textContent,'1 of 1');assert.match(h.$('people-title').textContent,/People \(2\), 1 for your own hand/);await h.press('Copy and open profile');assert.deepEqual([copied,opened],[['Hello fay'],['https://www.instagram.com/fay/']]);
  assert.match(h.$('out-soon').textContent,/bo.*Goes out soon.*Hello bo/s);await h.press('Stop','out-soon');assert.deepEqual(calls(api,'daily_cancel')[0].body.ids,['bo']);assert.equal(calls(api,'affiliate_send').length,0);
  assert.match(h.$('out-position').textContent,/of 2/,'a stopped email is left for the owner');
});
test('while a permission is missing the owner sends one waiting email, and Google asks with it',async t=>{
  const api=engine_([letter('bo')],ran({stopped:{kind:'permission',why:'Google asks first.'},counts:{...ran().counts,waiting:1},needs_you:[{lead_id:'',kind:'permission',asks:true,why:'Google asks first.'}],sending:[{lead_id:'bo',step:'intro',state:'waiting'}]}));
  api.also={affiliate_send:body=>({pending:true,request_id:body.request_id,provider_confirmation:{provider:'Gmail',account:PARTNERS,forms:[{id:'f',schema:{properties:{d:{enum:['ALLOW_TOOL_ALWAYS'],enumNames:['Always allow']}},required:['d']}}]}})};
  const h=await harness(t,api);assert.equal(calls(api,'affiliate_send').length,0);h.$('now-needs').querySelector('button').click();await settle(500);
  const [sent]=calls(api,'affiliate_send');assert.deepEqual([sent.body.lead_id,sent.body.message,sent.body.reviewed],['bo','Hello bo',true]);assert.equal(h.$('mail-confirmation').open,true);assert.equal(calls(api,'email_confirm').length,0);
});
test('texts the daily run posts on X are only shown, and conversations are listed as plain text',async t=>{
  const api=engine_([ana],ran({posting:{...ran().posting,texts:{auto:'waiting'}}}));api.workspace.posts=[postRow('auto'),postRow('hand',{platform:'Reddit',title:'T'})];api.workspace.messages=[{id:'m1',lead_id:'ana',type:'inbound',channel:'email',text:'<script>1</script>Hi',at:ago(2)}];
  const h=await harness(t,api);assert.equal(h.$('posts-title').textContent,'Post texts (2), 1 to post by your own hand');h.$('panel-posts').open=true;await settle();
  const open=index=>h.$('post-rows').querySelectorAll('button')[index].click();open(0);assert.equal(h.$('post-actions').hidden,true);assert.equal(h.$('post-text').readOnly,true);assert.match(h.$('post-itself').textContent,/goes out on X by itself/);
  open(1);assert.equal(h.$('post-actions').hidden,false);assert.equal(h.$('post-text').readOnly,false);
  h.$('out-talks').closest('details').open=true;await settle();assert.match(h.$('out-talks').textContent,/<script>1<\/script>Hi/);assert.equal(h.$('out-talks').querySelector('script'),null);
});
test('an older copy in this browser takes over what the daily run wrote and answered instead of saving over it',async t=>{
  const start=letter('bo',{draft:'',draft_subject:'',stage:'Qualified'}),asked={...ana,updated:'2026-12-20T00:00:00Z',replied_at:'2026-12-20T00:00:00Z'};
  const api=engine_([{...start,stage:'Drafted',draft:'Written by the daily run',draft_subject:'S',updated:ago(5)},{...asked,stage:'Negotiating',reply_pending:undefined,last_sent_at:ago(5),updated:ago(5)}]);
  const h=await harness(t,api,{[KEY]:JSON.stringify({leads:[{...start,notes:'mine',updated:ago(1)},{...asked,notes:'mine',updated:ago(1)}],messages:[],style:'Short.'}),[KEY+'_unsaved']:'yes'});await settle(500);
  const [bo,one]=api.workspace.leads;assert.deepEqual([bo.notes,bo.draft,bo.draft_subject,bo.stage],['mine','Written by the daily run','S','Drafted']);assert.deepEqual([one.notes,one.reply_pending,one.stage],['mine',undefined,'Negotiating']);assert.doesNotMatch(h.$('out-queue').textContent,/Evidence/);
});

test('without Venice credit the page says who does the work now and links to where credit is added',async t=>{
  const h=await harness(t,engine_([ana],ran({needs_you:[{lead_id:'',kind:'credit',why:'The model on your Mac does the work.'}]}))),row=h.$('now-needs').querySelector('li');
  assert.equal(row.querySelector('h3').textContent,'Venice and RunPod are out');assert.match(row.textContent,/on your Mac/);assert.equal(new URL(row.querySelector('a').href).hostname,'console.runpod.io');
});
test('what is about nobody on the list has its own title: a full list, a stop from an unknown address and a post nobody confirmed',async t=>{
  const why='Google has reached its limit.',daily=ran({stopped:{kind:'limit',why},notes:[why],needs_you:[{lead_id:'',kind:'full',why:'The list is too long to save.'},{lead_id:'',kind:'stranger',id:'s1',why:'From <b>x</b>.'},{lead_id:'',kind:'post',id:'p1',why:'This post may not be on X.'}],posting:{...ran().posting,today:0,texts:{p1:'unsure'}}});
  const api=engine_([ana],daily);api.workspace.outreach={address:'1 Example Street, Albuquerque, NM 87101, USA'};api.workspace.posts=[postRow('p1')];api.also={daily_change(body){this.daily={...this.daily,needs_you:this.daily.needs_you.filter(row=>row.id!==body.seen)};return this.daily;}};
  const h=await harness(t,api),rows=()=>[...h.$('now-needs').querySelectorAll('li')],titles=()=>rows().map(el=>el.querySelector('h3').textContent);api.also.daily_change=api.also.daily_change.bind(api);
  assert.deepEqual(titles(),['The list of people is full','Somebody asked us to stop','A post on X is not confirmed']);assert.equal(h.$('now-needs').querySelector('b'),null);assert.match(h.$('outreach-notes').textContent,/reached its limit/);
  h.$('panel-posts').open=true;await settle();assert.match(h.$('post-rows').textContent,/Not confirmed on X/);h.$('post-rows').querySelector('button').click();assert.match(h.$('post-itself').textContent,/nobody confirmed/);assert.equal(h.$('post-actions').hidden,true);
  [...rows()[2].querySelectorAll('button')].find(el=>el.textContent==='Done').click();await settle(300);assert.deepEqual(calls(api,'daily_change')[0].body,{action:'daily_change',seen:'p1'});assert.deepEqual(titles(),['The list of people is full','Somebody asked us to stop']);
  rows()[0].querySelector('button').click();await settle();assert.equal(h.$('panel-outreach').open,true);assert.equal(h.$('out-everyone').open,true);
});
