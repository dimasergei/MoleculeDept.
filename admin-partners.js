'use strict';
(()=>{
 const form=document.querySelector('#partner-login'),root=document.querySelector('#partner-records'),auth=window.PureAdminAuth;
 if(!form||!root)return;
 const login=document.querySelector('#partner-login-panel'),loginError=document.querySelector('#partner-login-error'),logout=document.querySelector('#partner-logout');
 let epoch=0,opened=false,opening;
 const isOwner=()=>auth?.authenticated&&auth.role==='ADMIN'&&!auth.impersonating;
 const money=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format((Number(n)||0)/100);
 const amount=n=>(Number(n)/100).toFixed(2);
 const node=(tag,text='',className)=>{const element=document.createElement(tag);element.textContent=text;if(className)element.className=className;return element;};
 const button=(text,secondary=false)=>{const element=node('button',text,'ap-button'+(secondary?' ap-button-secondary':''));element.type='submit';return element;};
 const output=()=>{const element=node('p');element.setAttribute('role','status');return element;};
 const checkbox=text=>{const label=node('label','','ap-checkbox-label'),input=document.createElement('input');input.type='checkbox';input.required=true;label.append(input,node('span',text));return {label,input};};
 const methodName=method=>method==='usdc_polygon'?'Native USDC · Polygon PoS':'Bank transfer · USD';
 const date=value=>value?new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short'}).format(new Date(value)):'';
 function field(text,name,options={}){const label=node('label',text),input=document.createElement('input');input.name=name;for(const [key,value] of Object.entries(options))input[key]=value;label.append(input);return {label,input};}
 function summaryRows(values){const list=node('dl','','rd-payout-snapshot');for(const [label,value] of values){if(value===undefined||value===null||value==='')continue;const row=node('div');row.append(node('dt',label),node('dd',String(value),'rd-payout-destination'));list.append(row);}return list;}
 function destinationText(payout){const destination=payout.destination||{};return payout.method==='usdc_polygon'?destination.address||'Address unavailable':[destination.bank_name,destination.account_type,destination.last4?'ending in '+destination.last4:''].filter(Boolean).join(' · ');}
 async function api(body){
  if(!isOwner())throw Error('Sign in to your ADMIN account to manage partner payouts.');
  const ticket=epoch;
  const response=await auth.fetch('/api/customer-config?partner=admin',{method:body?'POST':'GET',...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  const data=await response.json();
  if(ticket!==epoch||!isOwner())throw Error('Your account session changed. Sign in again to continue.');
  if(!response.ok)throw Error(data.error||'Could not load partners.');return data;
 }
 function submit(form,submitButton,status,body){
  form.onsubmit=async event=>{
   event.preventDefault();if(submitButton.disabled||!form.reportValidity())return;
   submitButton.disabled=true;status.textContent='Saving…';
   try{await api(body());await load();}
   catch(error){if(form.isConnected){status.textContent=error.message;submitButton.disabled=false;}}
  };
 }
 function partnerDetails(partner){
  const day=value=>value?new Intl.DateTimeFormat('en-US',{dateStyle:'medium'}).format(new Date(value)):'',method=partner.payout_preference?.method;
  const list=summaryRows([
   ['Name',partner.name||'Not given'],['Email',partner.email||'Could not be loaded. Reload this page.'],['Status',partner.status==='active'?'Active':'Paused'],
   [partner.codes?.length>1?'Codes':'Code',(partner.codes?.length?partner.codes:[partner.code]).join(', ')],['Link',location.origin+'/?ref='+encodeURIComponent(partner.code)],
   ['Joined',day(partner.created_at)],['Last signed in',day(partner.last_sign_in_at)],
   ['Paid by',method==='usdc_polygon'?methodName(method)+' · '+partner.payout_preference.address:partner.bank?'Bank transfer · '+[partner.bank.bank_name,partner.bank.account_type,'ending in '+partner.bank.last4].join(' · '):'No payout details yet. They add them in their partner account.']
  ]);
  if(partner.email){const mail=node('a',partner.email);mail.href='mailto:'+partner.email;list.children[1].lastElementChild.replaceChildren(mail);}
  const details=node('div');details.append(list);
  if(partner.bank)details.append(bankReveal('View full bank details',{action:'read_bank',partner_id:partner.customer_id,payout_purpose:true}));
  return details;
 }
 function bankSnapshot(payout){return bankReveal('View bank details for this payout',{action:'read_payout_bank',id:payout.id,payout_purpose:true});}
 function bankReveal(label,request){
  const wrapper=node('div'),reveal=button(label,true),details=node('div','','rd-bank-reveal');reveal.type='button';
  let timer;
  const hide=()=>{clearTimeout(timer);details.replaceChildren();reveal.disabled=false;};
  reveal.onclick=async()=>{
   reveal.disabled=true;
   try{
    const data=await api(request);
    if(!data.bank)throw Error('These bank details are unavailable.');
    details.replaceChildren(summaryRows([['Account holder',data.bank.holder],['Bank',data.bank.bank_name],['Account type',data.bank.account_type],['Routing number',data.bank.routing_number],['Account number',data.bank.account_number],['Phone',data.bank.phone],['Address',data.bank.address]]));
    details.append(node('p','Hidden again after one minute.'));
    const hideButton=button('Hide bank details',true);hideButton.type='button';hideButton.onclick=hide;details.append(hideButton);
    timer=setTimeout(hide,60000);
   }catch(error){details.replaceChildren(node('p',error.message));reveal.disabled=false;}
  };
  wrapper.append(reveal,details);return wrapper;
 }
 function cancelForm(payout){
  const details=node('details'),cancel=node('form','','ap-form'),confirmed=checkbox('I have not sent or submitted this payment.'),save=button('Cancel payout',true),status=output();
  details.append(node('summary','Cancel this payout'));
  cancel.append(node('p','This releases the reserved commissions. Do not cancel after sending or submitting a payment. A pending transaction may still complete.'),confirmed.label,save,status);details.append(cancel);
  submit(cancel,save,status,()=>({action:'cancel_payout',id:payout.id,version:payout.version,funds_sent:false}));return details;
 }
 function payoutCard(payout,cryptoAvailable){
  const section=node('section','','rd-payout-stage'),head=node('div','','rd-payout-entry-head');
  section.dataset.payoutId=payout.id;section.dataset.payoutStatus=payout.status;
  const states={prepared:'Ready for review',processing:'Awaiting external transfer confirmation',paid:'Paid',canceled:'Canceled'};
  const badge=node('span',states[payout.status]||payout.status,'rd-payout-state');badge.dataset.state=payout.status;
  head.append(node('h3',money(payout.amount_cents)+(payout.status==='paid'?' paid':['prepared','processing'].includes(payout.status)?' reserved payout':' payout')),badge);section.append(head);
  const crypto=payout.method==='usdc_polygon';
  section.append(summaryRows([
   ['Method',methodName(payout.method)],['Amount',crypto?amount(payout.amount_cents)+' USDC ('+money(payout.amount_cents)+' commission)':money(payout.amount_cents)],
   ['Recipient',destinationText(payout)],['Sending address',payout.sender_address],
   ['Network',crypto?'Polygon PoS · chain 137':null],['Token',crypto?payout.token_address:null],['Sending fee',crypto?'Paid by Molecule Dept., in addition to the commission':null],
   ['Prepared',date(payout.created_at)],['Reference',payout.reference],['Transaction',payout.tx_hash],['Paid',date(payout.paid_at)]
  ]));
  if(['prepared','processing'].includes(payout.status)){
   section.append(node('p','The amount and destination above are reserved for this payout. Later changes to the partner’s Wallet do not change these details.'));
   if(!crypto)section.append(bankSnapshot(payout));
  }
  if(payout.status==='prepared'){
   const review=node('form','','ap-form'),confirmed=checkbox('I reviewed the complete recipient details and exact amount for this payout.'),start=button('Review complete · Lock for transfer'),status=output();
   review.dataset.action='start_payout';
   review.append(confirmed.label,start,status);section.append(review);
   if(crypto&&!cryptoAvailable){start.disabled=true;status.textContent='USDC verification is unavailable. Configure the verification connection before locking a crypto payout.';}
   submit(review,start,status,()=>({action:'start_payout',id:payout.id,version:payout.version}));
   section.append(cancelForm(payout));
  }else if(payout.status==='processing'){
   section.append(node('p',crypto?'Only if you have not already sent or submitted this payout: send exactly '+amount(payout.amount_cents)+' native USDC on Polygon PoS from the sending address above to the reviewed recipient. Molecule Dept. covers the network fee. If already submitted, do not send again; enter the existing transaction hash for verification.':'Only if you have not already sent or submitted this payout: send exactly '+money(payout.amount_cents)+' to the bank details saved for this payout using your external banking service. If already submitted, do not send again; use the existing transfer reference and record it once the bank confirms completion.'));
   const record=node('form','','ap-form');record.dataset.action=crypto?'verify_crypto_payout':'record_bank_payout';
   const reference=field(crypto?'Polygon transaction hash':'External bank transfer reference',crypto?'tx_hash':'reference',{required:true,minLength:crypto?66:8,maxLength:crypto?66:180,autocomplete:'off',...(crypto?{pattern:'0x[0-9a-fA-F]{64}',spellcheck:false}:{})});
   const confirmed=checkbox(crypto?'I sent this exact USDC payout externally from the reviewed sending address to the reviewed recipient.':'I sent this exact bank payout externally and verified the recipient and completed transfer.'),save=button(crypto?'Verify transfer and mark paid':'Record completed bank payout'),status=output();
   record.append(reference.label,confirmed.label,save,status);
   if(crypto){record.append(node('p','The transfer must be successful and finalized, with the reviewed native-USDC token, sender, recipient and amount. If it is pending or verification times out, keep the same transaction hash and retry verification. Do not send another payment.'));if(!cryptoAvailable){save.disabled=true;status.textContent='USDC verification is temporarily unavailable. Keep the transaction hash and retry verification when the connection is restored. Do not send another payment.';}}
   submit(record,save,status,()=>({action:crypto?'verify_crypto_payout':'record_bank_payout',id:payout.id,version:payout.version,[crypto?'tx_hash':'reference']:reference.input.value.trim(),funds_sent:confirmed.input.checked}));
   section.append(record,cancelForm(payout));
  }
  return section;
 }
 function prepareForm(partner,cryptoAvailable){
  const section=node('section','','rd-payout-stage'),preference=partner.payout_preference,method=preference?.method||'bank',crypto=method==='usdc_polygon';
  section.append(node('h3','Prepare next payout'));
  if((partner.payouts||[]).some(payout=>['prepared','processing'].includes(payout.status))){section.append(node('p','Finish or cancel the existing payout before preparing another.'));return section;}
  if(partner.status!=='active'){section.append(node('p','Payout preparation is available for active partners.'));return section;}
  if(Number(partner.summary.eligible_cents)<10000){section.append(node('p','The eligible balance must reach US$100. Smaller balances carry forward.'));return section;}
  if(crypto?!preference?.address:!partner.bank){section.append(node('p','The partner needs to save their payout details in Wallet before you can prepare a payout.'));return section;}
  section.append(node('p',methodName(method)+' · '+(crypto?preference.address:[partner.bank.bank_name,partner.bank.account_type,'ending in '+partner.bank.last4].join(' · '))));
  const prepare=node('form','','ap-form'),save=button('Prepare '+money(partner.summary.eligible_cents)+' payout'),status=output(),id=window.crypto.randomUUID();
  prepare.dataset.action='prepare_payout';let sender;
  if(crypto){sender=field('Business sending address','sender_address',{required:true,minLength:42,maxLength:42,pattern:'0x[0-9a-fA-F]{40}',autocomplete:'off',spellcheck:false,placeholder:'0x…'});prepare.append(sender.label,node('p','Enter the address that will send this USDC payout. Verification will check this sender as well as the recipient and amount.'));if(!cryptoAvailable){save.disabled=true;status.textContent='USDC payout verification is unavailable. This payout cannot be prepared until the verification connection is ready.';}}
  prepare.append(node('p','Preparation reserves the eligible commissions and snapshots the recipient details for review. It does not send funds.'),save,status);
  submit(prepare,save,status,()=>({action:'prepare_payout',id,partner_id:partner.customer_id,method,...(crypto?{sender_address:sender.input.value.trim()}:{})}));
  section.append(prepare);return section;
 }
 // Pausing stops the partner's codes. Earned commission and payouts already started stay as they are.
 function statusForm(partner){
  const paused=partner.status!=='active',details=node('details'),form=node('form','','ap-form'),status=output();
  const confirmed=checkbox(paused?'Let this partner’s codes and links work again.':'Stop this partner’s codes and links now.'),save=button(paused?'Resume partner':'Pause partner',true);
  form.dataset.action='set_status';
  form.append(node('p',paused?'New orders earn commission again. Orders placed while the partner was paused do not.':'New orders earn nothing while the partner is paused. Commission already earned stays on their balance, and no new payout can be prepared.'),confirmed.label,save,status);
  details.append(node('summary',paused?'Resume this partner':'Pause this partner'),form);
  submit(form,save,status,()=>({action:'set_status',partner_id:partner.customer_id,status:paused?'active':'suspended',confirmed:confirmed.input.checked}));
  return details;
 }
 function chargebackForm(){
  const details=node('details'),form=node('form','','ap-form'),status=output(),save=button('Take back the commission',true);
  const invoice=field('Order ID','invoice_id',{required:true,pattern:'[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}',title:'The full order ID, 36 characters',autocomplete:'off',spellcheck:false});
  const reference=field('Chargeback reference from the card processor','reference',{required:true,minLength:8,maxLength:180,autocomplete:'off'}),confirmed=checkbox('The card processor confirmed this chargeback.');
  form.dataset.action='record_chargeback';
  form.append(node('p','A refund or cancellation takes the commission back by itself. Record a chargeback here so its commission is taken back too.'),invoice.label,reference.label,confirmed.label,save,status);
  details.append(node('summary','Record a chargeback'),form);
  submit(form,save,status,()=>({action:'record_chargeback',invoice_id:invoice.input.value.trim(),reference:reference.input.value.trim(),confirmed:confirmed.input.checked}));
  return details;
 }
 function reportForm(){
  const details=node('details'),form=node('form','','ap-form'),status=output(),save=button('Download CSV',true);
  const now=new Date(),month=field('Month','month',{type:'month',required:true,min:'2026-11',value:now.toISOString().slice(0,7),max:now.toISOString().slice(0,7)});
  form.dataset.action='report';form.append(month.label,save,status);details.append(node('summary','Download commissions'),form);
  form.onsubmit=async event=>{
   event.preventDefault();if(save.disabled||!form.reportValidity())return;
   save.disabled=true;status.textContent='Preparing…';
   try{
    if(!isOwner())throw Error('Sign in to your ADMIN account to download commissions.');
    const response=await auth.fetch('/api/customer-config?partner=admin&month='+encodeURIComponent(month.input.value),{method:'GET'});
    if(!response.ok)throw Error((await response.json().catch(()=>({}))).error||'The commissions could not be downloaded. Try again.');
    const link=node('a');link.href=URL.createObjectURL(await response.blob());link.download='molecule-dept-commissions-'+month.input.value+'.csv';link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),60000);status.textContent='Downloaded.';
   }catch(error){status.textContent=error.message;}
   save.disabled=false;
  };
  return details;
 }
 const openPayout=partner=>(partner.payouts||[]).some(payout=>['prepared','processing'].includes(payout.status));
 const needsPayout=partner=>openPayout(partner)||partner.status==='active'&&Number(partner.summary.eligible_cents)>=10000;
 function overview(partners,terms){
  const panel=node('section','','ap-panel rd-partner-record rd-partner-overview'),sum=(pick)=>money(partners.reduce((total,partner)=>total+Number(pick(partner)||0),0)),percent=bps=>bps/100+'%';
  const active=partners.filter(partner=>partner.status==='active').length,due=partners.filter(needsPayout).length;
  panel.append(node('h2','Affiliate program'));
  panel.append(summaryRows([
   ['Partners',active+' active'+(partners.length>active?', '+(partners.length-active)+' paused':'')],['Payouts to handle',String(due)],
   ['Ready to pay',sum(partner=>partner.summary.eligible_cents)],['Waiting for delivery',sum(partner=>partner.summary.pending_cents)],['Paid so far',sum(partner=>partner.summary.paid_cents)],
   ['Sales, last 30 days',partners.some(partner=>partner.performance)?sum(partner=>partner.performance?.merchandise_cents):''],
   ['Rates',terms?percent(terms.first_order_bps)+' of a first order, '+percent(terms.repeat_order_bps)+' after that. Customers get '+percent(terms.customer_discount_bps)+' off the first one.':'']
  ]));
  const page=node('p'),link=node('a','Open the public affiliate page');link.href='/affiliates';page.append(link);
  panel.append(page,reportForm(),chargebackForm());
  return panel;
 }
 function search(cards){
  const {label,input}=field('Find a partner','partner_search',{type:'search',placeholder:'Name, email or code',autocomplete:'off'}),none=node('p','No partner matches.');
  none.hidden=true;const box=node('div','','ap-form rd-partner-search');box.append(label);
  input.oninput=()=>{const words=input.value.trim().toLowerCase();let shown=0;for(const [partner,card] of cards){card.hidden=!!words&&![partner.name,partner.email,partner.code,...(partner.codes||[])].some(value=>String(value||'').toLowerCase().includes(words));shown+=!card.hidden;}none.hidden=shown>0;};
  return [box,none];
 }
 function partnerCard(partner,cryptoAvailable){
  const card=node('article','','ap-panel rd-partner-record');
  const reserved=(partner.payouts||[]).filter(payout=>['prepared','processing'].includes(payout.status)).reduce((total,payout)=>total+Number(payout.amount_cents||0),0);
  card.append(node('h2',partner.name||partner.email||partner.code),partnerDetails(partner),node('p','Earned '+money(partner.summary.earned_cents)+' · Pending '+money(partner.summary.pending_cents)+' · Eligible total '+money(partner.summary.eligible_cents)+(reserved?' (includes '+money(reserved)+' reserved)':'')+' · Paid '+money(partner.summary.paid_cents)));
  const stats=partner.performance;
  if(stats){const activity=node('details');activity.append(node('summary','Last 30 days'),node('p',stats.starts+' new link starts · '+stats.paid_orders+' paid orders · '+stats.delivered_orders+' delivered'),node('p',stats.first_orders+' first orders · '+stats.repeat_orders+' repeat · '+stats.reversed_orders+' reversed'),node('p',money(stats.merchandise_cents)+' commissionable sales · '+money(stats.commission_cents)+' commission accrued (USD)'),node('p','Link starts count fresh referral cookies. Orders include link and code referrals, grouped by payment date (UTC), excluding reversals.'));card.append(activity);}
  else card.append(node('p','30-day activity is temporarily unavailable.'));
  const current=(partner.payouts||[]).filter(payout=>['prepared','processing'].includes(payout.status));
  for(const payout of current)card.append(payoutCard(payout,cryptoAvailable));
  card.append(prepareForm(partner,cryptoAvailable));
  const past=(partner.payouts||[]).filter(payout=>!['prepared','processing'].includes(payout.status));
  if(past.length){const history=node('details');history.append(node('summary','Previous payouts ('+past.length+')'));for(const payout of past)history.append(payoutCard(payout,cryptoAvailable));card.append(history);}
  card.append(statusForm(partner));
  return card;
 }
 async function load(){
  root.replaceChildren(node('p','Loading partners…'));
  try{
   const data=await api();root.replaceChildren();
   if(data.crypto_payout_available===false)root.append(node('p',data.crypto_payout_error||'USDC verification is temporarily unavailable. Bank payout recording remains available.'));
   // Partners with a payout to prepare or finish come first.
   const partners=[...data.partners||[]].sort((a,b)=>needsPayout(b)-needsPayout(a)),cards=partners.map(partner=>[partner,partnerCard(partner,data.crypto_payout_available===true)]);
   root.append(overview(partners,data.terms),...(cards.length>1?search(cards):[]),...cards.map(([,card])=>card));
   if(!data.partners?.length)root.append(node('p','Nobody has joined yet. Share the affiliate page to bring in the first partner.'));
  }catch(error){if(isOwner())root.replaceChildren(node('p',error.message));}
 }
 function showLogin(message=''){
  ++epoch;opened=false;opening=null;root.replaceChildren();root.hidden=true;
  if(login)login.hidden=false;if(logout)logout.hidden=true;
  if(loginError){loginError.textContent=message;loginError.hidden=!message;}
 }
 async function openWorkspace(){
  if(!isOwner()){showLogin('Partner payouts are available to ADMIN only. Return to your ADMIN account to continue.');return;}
  if(opened)return opening;
  opened=true;if(login)login.hidden=true;root.hidden=false;if(logout)logout.hidden=false;
  const ticket=epoch;opening=load().finally(()=>{if(ticket===epoch)opening=null;});return opening;
 }
 if(!auth){showLogin('Partner access could not start. Reload this page to try again.');return;}
 auth.bindForm({form,heading:document.querySelector('#partner-login-heading'),description:document.querySelector('#partner-login-description'),status:document.querySelector('#partner-login-status'),error:loginError,workspace:'orders',onAuthenticated:openWorkspace});
 window.addEventListener('pure-admin-auth-change',event=>{if(!event.detail.authenticated||!isOwner())showLogin(event.detail.authenticated?'Partner payouts are available to ADMIN only.':'');else if(!opened)void openWorkspace();});
 if(logout)logout.onclick=async()=>{logout.disabled=true;try{await auth.logout();showLogin('Logged out.');}catch(error){if(loginError){loginError.textContent=error.message;loginError.hidden=false;}}finally{logout.disabled=false;}};
})();
