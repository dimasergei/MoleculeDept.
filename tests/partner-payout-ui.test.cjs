// Isolated UI fixtures. No production account, bank or blockchain calls.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const config=require('../config/conversion.json');
const auth={auth:{getSession:async()=>({data:{session:{access_token:'fixture-only-token'}}})}};
const recipient='0x'+'1'.repeat(40),changedRecipient='0x'+'2'.repeat(40),sender='0x'+'3'.repeat(40);
const tx='0x'+'4'.repeat(64),payoutId='20000000-0000-4000-8000-000000000001';
const bank={bank_name:'Fixture Bank',account_type:'checking',country:'US',last4:'1111'};
const base=()=>({partner:{code:'FIXTURE',status:'active'},codes:[{code:'FIXTURE'}],events:[],summary:{earned_cents:12500,pending_cents:0,eligible_cents:12500,paid_cents:0},terms:config.partner,bank,bank_setup_available:true,crypto_payout_available:true,payout_preference:null,payouts:[]});
function partnerFixture(data=base()){
 const dom=new JSDOM('<main id="root"></main>',{url:'https://pure.test/account/partner',runScripts:'outside-only'}),w=dom.window,calls=[],root=w.document.querySelector('main');
 w.fetch=async(url,options)=>{
  const body=options?.body?JSON.parse(options.body):null;calls.push({url,body});
  if(body?.action==='save_payout_preference')data.payout_preference={method:body.method,address:body.address,terms_version:body.terms_version};
  return {ok:true,json:async()=>data};
 };
 w.eval(fs.readFileSync('conversion-ui.js','utf8'));
 return {dom,w,root,calls,data};
}
function setInput(w,input,value){input.value=value;input.dispatchEvent(new w.Event('input',{bubbles:true}));}
const submit=form=>form.onsubmit({preventDefault(){},target:form});

test('crypto selection requires matching full addresses and fresh consent under the current terms',async()=>{
 const env=partnerFixture();
 try{
  await env.w.ConversionUI.partner(env.root,auth,'wallet');
  const form=env.root.querySelector('.rd-payout-preference');
  form.elements.authorized.checked=true;form.elements.accepted.checked=true;
  form.elements.method.value='usdc_polygon';form.elements.method.dispatchEvent(new env.w.Event('change'));
  assert.equal(form.elements.authorized.checked,false);assert.equal(form.elements.accepted.checked,false);
  assert.equal(form.querySelector('.rd-crypto-fields').hidden,false);
  setInput(env.w,form.elements.address,recipient);setInput(env.w,form.elements.confirm_address,changedRecipient);
  form.elements.authorized.checked=true;form.elements.accepted.checked=true;
  await submit(form);
  assert.equal(env.calls.some(call=>call.body?.action==='save_payout_preference'),false);
  assert.match(form.elements.confirm_address.validationMessage,/addresses must match/);
  setInput(env.w,form.elements.confirm_address,recipient);
  await submit(form);
  const saved=env.calls.find(call=>call.body?.action==='save_payout_preference').body;
  assert.deepEqual(saved,{action:'save_payout_preference',method:'usdc_polygon',address:recipient,confirm_address:recipient,authorized:true,accepted:true,terms_version:'partner-2026-12-v2'});
  assert.equal(env.calls.some(call=>call.body?.action==='save_bank'),false);
  assert.match(env.root.textContent,/Changes apply to future payouts/);
 }finally{env.dom.window.close();}
});

test('saving bank details preserves an existing crypto choice and the frozen payout destination',async()=>{
 const data=base();data.payout_preference={method:'usdc_polygon',address:changedRecipient,terms_version:config.partner.version};
 data.payouts=[{id:payoutId,method:'usdc_polygon',status:'processing',amount_cents:12500,destination:{address:recipient}}];
 const env=partnerFixture(data);
 try{
  await env.w.ConversionUI.partner(env.root,auth,'wallet');
  const form=env.root.querySelector('.rd-bank-form');
  const values={holder:'Fixture Partner',phone:'555-0100',bank_name:'Fixture Bank',address:'Fixture address',routing_number:'021000021',account_number:'12341111',confirm_account:'12341111'};
  for(const [name,value] of Object.entries(values))form.elements[name].value=value;
  form.elements.authorized.checked=true;
  await submit(form);
  assert.equal(env.calls.filter(call=>call.body?.action==='save_bank').length,1);
  assert.equal(env.calls.some(call=>call.body?.action==='save_payout_preference'),false);
  assert.equal(env.root.querySelector('.rd-payout-preference').elements.method.value,'usdc_polygon');
  assert.equal(env.root.querySelector('.rd-payout-entry .rd-payout-destination').textContent,recipient);
  assert.match(env.root.textContent,/eligible total includes \$125.00 reserved/);
  assert.match(env.root.querySelector('.rd-payout-entry').textContent,/Wallet changes apply to future payouts/);
 }finally{env.dom.window.close();}
});

test('bank payout preference cannot be saved before bank details exist',async()=>{
 const data=base();data.bank=null;const env=partnerFixture(data);
 try{await env.w.ConversionUI.partner(env.root,auth,'wallet');const form=env.root.querySelector('.rd-payout-preference');assert.equal(form.querySelector('button').disabled,true);await submit(form);assert.equal(env.calls.some(call=>call.body),false);}finally{env.dom.window.close();}
});

function adminFixture(payout,{cryptoAvailable=true,preference,role='ADMIN',impersonating=null}={}){
 const dom=new JSDOM('<section id="partner-login-panel"><h2 id="partner-login-heading">Partner access</h2><p id="partner-login-description">Sign in.</p><form id="partner-login"><input name="password"></form><p id="partner-login-status"></p><p id="partner-login-error"></p></section><button id="partner-logout" hidden>Log out</button><main id="partner-records"></main>',{url:'https://pure.test/admin-partners.html',runScripts:'outside-only'}),w=dom.window,calls=[];
 const partner={customer_id:'10000000-0000-4000-8000-000000000001',code:'FIXTURE',status:'active',summary:{earned_cents:12500,pending_cents:0,eligible_cents:12500,paid_cents:0},bank:{...bank,bank_name:'Changed Bank',last4:'9999'},payout_preference:preference||(payout?.method==='usdc_polygon'?{method:'usdc_polygon',address:changedRecipient}:{method:'bank'}),payouts:payout?[payout]:[]};
 let verificationFails=false,bound;
 w.fetch=async(url,options)=>{
  const body=options?.body?JSON.parse(options.body):null;calls.push({url,body,options});
  if(body?.action==='read_payout_bank')return {ok:true,json:async()=>({bank:{...bank,holder:'Fixture Payee',routing_number:'021000021',account_number:'12341111',phone:'555-0100',address:'Fixture address'}})};
  if(body?.action==='verify_crypto_payout'&&verificationFails)return {ok:false,json:async()=>({error:'The transfer is not finalized.'})};
  if(body?.action==='start_payout'){partner.payouts[0]={...payout,status:'processing',version:2};}
  if(body?.action==='verify_crypto_payout'||body?.action==='record_bank_payout')partner.payouts[0]={...partner.payouts[0],status:'paid',version:3,tx_hash:body.tx_hash,reference:body.reference};
  return {ok:true,json:async()=>({partners:[partner],crypto_payout_available:cryptoAvailable})};
 };
 w.PureAdminAuth={authenticated:true,role,impersonating,bindForm(options){bound=options;},fetch:async(url,options)=>w.fetch(url,{...options,credentials:'same-origin',headers:{...options.headers,...(options.method==='POST'?{'x-pure-admin-csrf':'fixture-session-csrf'}:{})}}),logout:async()=>{w.PureAdminAuth.authenticated=false;}};
 w.eval(fs.readFileSync('admin-partners.js','utf8'));
 return {dom,w,calls,root:w.document.querySelector('main'),setVerificationFailure(value){verificationFails=value;},async login(){await bound.onAuthenticated();}};
}
const preparedBank=()=>({id:payoutId,partner_id:'10000000-0000-4000-8000-000000000001',version:1,method:'bank',status:'prepared',amount_cents:12500,currency:'USD',destination:bank,created_at:'2026-12-02T12:00:00Z'});

test('admin reviews a frozen bank snapshot, then locks it before recording an external transfer',async()=>{
 const env=adminFixture(preparedBank());
 try{
  await env.login();
  assert.equal(env.root.querySelector('[data-action="record_bank_payout"]'),null);
  const reveal=[...env.root.querySelectorAll('button')].find(button=>button.textContent==='View bank details for this payout');await reveal.onclick();
  const read=env.calls.find(call=>call.body?.action==='read_payout_bank').body;
  assert.deepEqual(read,{action:'read_payout_bank',id:payoutId,payout_purpose:true});
  assert.equal(env.calls.some(call=>call.body?.action==='read_bank'),false);
  assert.match(env.root.querySelector('[data-payout-id] .rd-bank-reveal').textContent,/12341111/);
  assert.doesNotMatch(env.root.querySelector('[data-payout-id] .rd-bank-reveal').textContent,/9999/);
  const review=env.root.querySelector('[data-action="start_payout"]');await submit(review);assert.equal(env.calls.some(call=>call.body?.action==='start_payout'),false);
  review.querySelector('input[type="checkbox"]').checked=true;await submit(review);
  assert.deepEqual(env.calls.find(call=>call.body?.action==='start_payout').body,{action:'start_payout',id:payoutId,version:1});
  const record=env.root.querySelector('[data-action="record_bank_payout"]');record.elements.reference.value='fixture-bank-reference';record.querySelector('input[type="checkbox"]').checked=true;await submit(record);
  assert.deepEqual(env.calls.find(call=>call.body?.action==='record_bank_payout').body,{action:'record_bank_payout',id:payoutId,version:2,reference:'fixture-bank-reference',funds_sent:true});
  assert.equal(env.calls.some(call=>call.body?.action==='record_payout'),false);
 }finally{env.dom.window.close();}
});

test('unfinalized crypto proof leaves the payout unpaid and available for retry',async()=>{
 const payout={...preparedBank(),status:'processing',version:2,method:'usdc_polygon',destination:{address:recipient,network:'polygon',chain_id:137,asset:'USDC'},sender_address:sender,token_address:'0x'+'5'.repeat(40)};
 const env=adminFixture(payout);
 try{
  env.setVerificationFailure(true);await env.login();
  assert.match(env.root.textContent,new RegExp(sender));assert.match(env.root.textContent,/125\.00 USDC/);
  let record=env.root.querySelector('[data-action="verify_crypto_payout"]');record.elements.tx_hash.value=tx;record.querySelector('input[type="checkbox"]').checked=true;await submit(record);
  assert.match(record.querySelector('[role="status"]').textContent,/not finalized/);
  assert.equal(record.querySelector('button').disabled,false);
  assert.equal(env.root.querySelector('[data-payout-status="paid"]'),null);
  env.setVerificationFailure(false);await submit(record);
  assert.deepEqual(env.calls.filter(call=>call.body?.action==='verify_crypto_payout').at(-1).body,{action:'verify_crypto_payout',id:payoutId,version:2,tx_hash:tx,funds_sent:true});
  assert.ok(env.root.querySelector('[data-payout-status="paid"]'));
 }finally{env.dom.window.close();}
});

test('crypto preparation stays blocked without verification connectivity',async()=>{
 const env=adminFixture(null,{cryptoAvailable:false,preference:{method:'usdc_polygon',address:recipient}});
 try{
  await env.login();
  const prepare=env.root.querySelector('[data-action=\"prepare_payout\"]');
  prepare.elements.sender_address.value=sender;assert.equal(prepare.querySelector('button').disabled,true);
  await submit(prepare);assert.equal(env.calls.some(call=>call.body?.action==='prepare_payout'),false);
  // A previously prepared payout must also stay blocked at the lock step.
  const other=adminFixture({...preparedBank(),method:'usdc_polygon',destination:{address:recipient},sender_address:sender},{cryptoAvailable:false});
  try{await other.login();const form=other.root.querySelector('[data-action="start_payout"]');form.querySelector('input').checked=true;assert.equal(form.querySelector('button').disabled,true);await submit(form);assert.equal(other.calls.some(call=>call.body?.action==='start_payout'),false);}finally{other.dom.window.close();}
 }finally{env.dom.window.close();}
});

test('normal ADMIN session auto-opens payouts and sends mutations through the shared CSRF wrapper',async()=>{
 const html='<section id="partner-login-panel"><h2 id="partner-login-heading">Partner access</h2><p id="partner-login-description">Sign in with your ADMIN account.</p><form id="partner-login"><label data-admin-username-field><input name="username" data-admin-username></label><label><span data-admin-password-label>Password</span><input name="password" data-admin-password type="password"></label><label data-admin-confirm-field><input data-admin-password-confirm></label><p data-admin-password-hint></p><button type="submit">Sign in</button><button data-admin-request-setup type="button">Reset password</button></form><p id="partner-login-status"></p><p id="partner-login-error"></p></section><button id="partner-logout" hidden>Log out</button><main id="partner-records" hidden></main>';
 const dom=new JSDOM(html,{url:'https://pure.test/admin-partners.html',runScripts:'outside-only'}),w=dom.window,calls=[];
 w.Headers=Headers;
 let payout=preparedBank();
 w.fetch=async(url,options={})=>{
  const body=options.body?JSON.parse(options.body):null;calls.push({url:String(url),options,body});
  if(String(url).includes('admin_auth=session'))return {ok:true,status:200,json:async()=>({authenticated:true,csrf_token:'fixture-session-csrf',username:'fixture_admin',role:'ADMIN',workspaces:['orders','inventory','marketing','studio'],password_configured:true})};
  if(body?.action==='start_payout')payout={...payout,status:'processing',version:2};
  return {ok:true,status:200,json:async()=>({partners:[{customer_id:payout.partner_id,code:'FIXTURE',status:'active',summary:{eligible_cents:12500},bank,payouts:[payout]}],crypto_payout_available:true})};
 };
 try{
  w.eval(fs.readFileSync('admin-auth.js','utf8'));
  let wrapperCalls=0;
  const original=w.PureAdminAuth;
  w.PureAdminAuth=new Proxy({}, {get(_target,key){if(key==='fetch')return(...args)=>{wrapperCalls++;return original.fetch(...args);};return Reflect.get(original,key);}});
  w.eval(fs.readFileSync('admin-partners.js','utf8'));
  await original.ready();await new Promise(setImmediate);
  assert.equal(w.document.querySelector('#partner-login-panel').hidden,true);
  assert.equal(w.document.querySelector('#partner-records').hidden,false);
  const review=w.document.querySelector('[data-action="start_payout"]');assert.ok(review);
  review.querySelector('input').checked=true;await submit(review);
  const mutation=calls.find(call=>call.body?.action==='start_payout');assert.ok(mutation);
  assert.ok(wrapperCalls>=3,'initial read, mutation and updated read use the shared session wrapper');
  assert.equal(mutation.options.headers.get('x-pure-admin-csrf'),'fixture-session-csrf');
  assert.equal(mutation.options.headers.has('x-admin-password'),false);
  assert.equal(mutation.options.credentials,'same-origin');
  assert.equal(calls.filter(call=>call.url.includes('admin_auth=session')&&call.body).length,0,'existing ADMIN session does not require a new password or legacy secret');
 }finally{dom.window.close();}
});

test('TEAM and an ADMIN viewing TEAM cannot load partner records',async()=>{
 for(const options of [{role:'TEAM'},{role:'TEAM',impersonating:{account_id:'fixture-team',admin_username:'fixture_admin'}}]){
  const env=adminFixture(preparedBank(),options);
  try{await env.login();assert.equal(env.calls.length,0);assert.equal(env.root.hidden,true);assert.match(env.w.document.querySelector('#partner-login-error').textContent,/ADMIN only/);}finally{env.dom.window.close();}
 }
});

test('the owner sees who a partner is, and full bank details only on request',async()=>{
 const env=adminFixture(null);
 const plain=env.w.fetch;
 env.w.fetch=async(url,options)=>{
  const body=options?.body?JSON.parse(options.body):null;
  if(body?.action==='read_bank'){env.calls.push({url,body,options});return{ok:true,json:async()=>({bank:{...bank,holder:'Fixture Payee',routing_number:'021000021',account_number:'12341111',phone:'555-0100',address:'Fixture address'}})};}
  const response=await plain(url,options),data=await response.json();
  Object.assign(data.partners[0],{name:'Sample Partner',email:'partner@example.test',codes:['FIXTURE','SECOND'],created_at:'2026-12-08T12:00:00Z'});
  return{ok:true,json:async()=>data};
 };
 try{
  await env.login();
  assert.equal(env.root.querySelector('article h2').textContent,'Sample Partner');
  assert.equal(env.root.querySelector('a[href="mailto:partner@example.test"]').textContent,'partner@example.test');
  assert.match(env.root.textContent,/FIXTURE, SECOND/);assert.doesNotMatch(env.root.textContent,/12341111/);
  const reveal=[...env.root.querySelectorAll('button')].find(node=>node.textContent==='View full bank details');
  await reveal.onclick();
  assert.equal(env.calls.at(-1).body.action,'read_bank');assert.equal(env.calls.at(-1).body.payout_purpose,true);
  assert.match(env.root.textContent,/12341111/);assert.match(env.root.textContent,/Fixture address/);
  [...env.root.querySelectorAll('button')].find(node=>node.textContent==='Hide bank details').click();
  assert.doesNotMatch(env.root.textContent,/12341111/);
 }finally{env.dom.window.close();}
});
