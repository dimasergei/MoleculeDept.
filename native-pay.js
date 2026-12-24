(() => {
 'use strict';const $=id=>document.getElementById(id);let auth,model,widget,three,guest=false,processing=false,poll=null;
 let cardHoldPending=false,unconfirmedCardAttempt=null;
 const hasCardHold=data=>data.gateway?.provider==='pure_gateway'&&
  (data.invoice.cancellation_status!=null||data.invoice.cancellation_requested_at!=null);
 const unconfirmedMessage='We could not confirm the card payment. Do not pay again. Refresh the order status or contact support@getpurelabs.com with your order reference.';
 const query=new URLSearchParams(location.search),invoice=query.get('invoice');
 const refresh=$('native-refresh');refresh.hidden=true;refresh.disabled=true;
 const money=(n,c)=>new Intl.NumberFormat(c==='CAD'?'en-CA':'en-US',{style:'currency',currency:c,currencyDisplay:c==='CAD'?'narrowSymbol':'symbol'}).format(n/100);
 // What the customer is told about a payment that is not final. A Stripe test payment never marks an order paid: say so plainly.
 const attemptNote=(a,g)=>g.provider==='pure_gateway'&&a.state==='unknown'&&!a.redirect_url?
  'We could not confirm a card payment link. Do not pay again. '+(guest?'Contact support@getpurelabs.com with your order reference.':'Open My orders to check this order or request cancellation.'):a.error_code==='pure_gateway_test_payment'?'This was a test payment (card payments are in test mode), so no money was taken and this order was not marked as paid.':g.provider==='pure_gateway'&&a.state==='review'?'We received your card payment and it is being checked. Do not pay again; we will confirm your order shortly.':'Existing payment attempt: '+a.state+'. Do not start another charge.';
 async function request(body,token){
  const r=await fetch('/api/checkout?native=customer&invoice='+encodeURIComponent(invoice),{method:body?'POST':'GET',cache:'no-store',credentials:'same-origin',headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const result=await r.json().catch(()=>null);
  if(!r.ok||!result)throw Object.assign(Error(result?.error||'Payment result is unavailable. Check your order before retrying.'),{status:r.status});
  return result;
 }
 async function api(body){
  if(guest)return request(body);
  const session=await auth.auth.getSession(),token=session.data?.session?.access_token;
  if(!token)throw Error('Sign in to view your order.');
  return request(body,token);
 }
 const unavailable=error=>[401,403,404].includes(error.status);
 const usdcNetwork=provider=>window.DirectCheckout?.usdcNetwork?.(provider);
 async function guestInvoice(){
  try{
   const result=await request();
   const provider=result.gateway?.provider;
   if(result.invoice?.guest!==true||result.invoice.id!==invoice||provider!=='pure_gateway'&&!usdcNetwork(provider))throw Error('Guest order access could not be verified.');
   guest=true;return result;
  }catch(error){if(!unavailable(error))throw error;return null;}
 }
 async function loadInvoice(){
  const guestLink=query.get('guest')==='1',paymentReturn=query.has('payment_intent');
  if(window.PureWalletHandoff&&!await window.PureWalletHandoff)throw Error('This wallet link is invalid or expired. Copy a new link from your checkout browser.');
  if(guestLink||paymentReturn){const result=await guestInvoice();if(result)return result;}
  if(guestLink)throw Error('This guest order is unavailable in this browser. Open the link in the browser used at checkout or contact support.');
  const r=await fetch('/api/customer-config',{cache:'no-store'}),c=await r.json();
  if(!r.ok)throw Error('Account configuration unavailable.');
  auth=window.supabase.createClient(c.supabaseUrl,c.anonKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,flowType:'pkce'}});
  const session=await auth.auth.getSession(),token=session.data?.session?.access_token;
  if(token){
   try{return await request(null,token);}
   catch(error){if(paymentReturn||!unavailable(error))throw error;const result=await guestInvoice();if(result)return result;throw error;}
  }
  const result=paymentReturn?null:await guestInvoice();if(result)return result;
  const signIn='/account/login?returnTo='+encodeURIComponent('/pay.html?invoice='+invoice);
  const link=$('native-back');if(link){link.href=signIn;link.textContent='Sign in to view your order';}
  throw Error('Sign in to view your order, or open your guest order in the browser used at checkout.');
 }
 function paymentDestination(value,gateway){return gateway.provider==='pure_gateway'?window.DirectCheckout.gatewayPaymentUrl(value,gateway.origin):value;}
 async function sdk(){if(window.mountNmiPayments)return;await new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='https://cdn.jsdelivr.net/npm/@nmipayments/nmi-pay@1.1.1/dist/nmi-payments-cdn.iife.js';s.integrity='sha384-qp9Er1mVythwqCixKu2kKWEUOFRdWQjXovOGr0O+TuhQOFmd8zihM9I0yC9VavFe';s.crossOrigin='anonymous';s.onload=resolve;s.onerror=()=>reject(Error('Secure payment component could not load. No charge was requested.'));document.head.append(s);});}
 function billing(){const form=$('native-billing');if(!form.reportValidity())throw Error('Complete your billing details and confirm the displayed amount.');return Object.fromEntries(new FormData(form));}
 async function authenticate(token,bill){if(!model.gateway.three_ds)return null;return new Promise((resolve,reject)=>{let done=false;const timer=setTimeout(()=>{if(!done){done=true;three?.destroy();reject(Error('Cardholder authentication timed out. No charge was requested.'));}},120000);three=window.mountNmiThreeDSecure('#native-3ds',{tokenizationKey:model.gateway.tokenization_key,modal:true,onComplete:e=>{if(done)return;done=true;clearTimeout(timer);resolve({status:e.cardHolderAuth,cavv:e.cavv,directory_server_id:e.directoryServerId,three_ds_version:e.threeDsVersion,xid:e.xid});},onFailure:()=>{if(done)return;done=true;clearTimeout(timer);reject(Error('Cardholder authentication did not complete. No charge was requested.'));}});three.startThreeDSecure({paymentToken:token,currency:model.invoice.currency,amount:(model.invoice.amount_cents/100).toFixed(2),firstName:bill.first_name,lastName:bill.last_name,email:model.customer.email,address1:bill.address1,city:bill.city,state:bill.state,postalCode:bill.zip,country:bill.country});});}
 async function pay(token){
  if(processing)return 'A payment is already being checked.';
  processing=true;
  const card=model.gateway.provider==='pure_gateway';
  let attempt;
  $('native-status').textContent='Checking the one-time payment. Do not close the page or submit another charge.';
  try{
   const hosted=card||model.gateway.provider==='rampex',bill=hosted?undefined:billing(),authData=token?await authenticate(token,bill):undefined;
   attempt=crypto.randomUUID();
   const result=await api({action:'pay',invoice_id:invoice,attempt_id:attempt,payment_token:token,billing:bill,cardholder_auth:authData,
    confirm_amount_cents:model.invoice.amount_cents,confirm_currency:model.invoice.currency,consent:hosted||$('native-consent').checked,
    crypto_conversion_consent:!card&&(hosted||$('native-conversion-consent').checked)});
   if(result.redirect_url&&result.state==='redirected'){
    const destination=paymentDestination(result.redirect_url,model.gateway);
    if(card)$('native-form').hidden=true;
    location.assign(destination);return true;
   }
   if(result.state==='paid'){
    void api().then(render).catch(()=>{});$('native-status').textContent='Payment confirmed. Your invoice has been updated.';$('native-form').hidden=true;return true;
   }
   if(result.state==='declined'){
    $('native-status').textContent='The card was declined. No paid order was created.';return 'Card declined. Review your details or choose another card.';
   }
   if(card)return waitForCardStatus(attempt);
   $('native-form').hidden=true;$('native-status').textContent='Payment is awaiting confirmation or review. Do not pay again. Refresh this invoice to see the result.';
   schedulePoll();return 'Confirmation pending—do not submit another payment.';
  }catch(e){
   if(card&&attempt)return waitForCardStatus(attempt);
   $('native-status').textContent=e.message;return e.message;
  }finally{processing=false;three?.destroy();three=null;}
 }
 function waitForCardStatus(attempt){
  unconfirmedCardAttempt=attempt;
  $('native-form').hidden=true;
  $('native-status').textContent=unconfirmedMessage;
  schedulePoll();
  return unconfirmedMessage;
 }
 function schedulePoll(){
  clearInterval(poll);
  let count=0,checking=false;
  const timer=poll=setInterval(async()=>{
   if(checking||processing||refresh.disabled||poll!==timer)return;
   checking=true;
   const previous=model;
   try{
    const fresh=guest?await guestInvoice():await api();
    if(!fresh||poll!==timer||previous!==model||refresh.disabled||processing)return;
    if(hasCardHold(fresh)||canRequestGuestHold(fresh)||Object.hasOwn(orderStatuses,fresh.invoice.status)){
     clearInterval(timer);await render(fresh);
    }
   }catch{}finally{checking=false;if(++count>=20)clearInterval(timer);}
  },5000);
 }
 const orderStatuses={paid:'Paid',processing:'Processing',shipped:'Shipped',delivered:'Delivered',refunded:'Refunded',void:'Canceled'};
 function canRequestGuestHold(data){
  const i=data.invoice,a=data.attempts?.[0];
  return guest&&i.guest===true&&i.id===invoice&&i.kind==='goods'&&i.status==='accepted'&&
   data.gateway.provider==='pure_gateway'&&i.can_request_card_hold===true&&!i.cancellation_requested_at&&!i.cancellation_status&&
   data.attempts?.length===1&&a.operation==='sale'&&a.state==='unknown'&&!a.redirect_url;
 }
 function offerGuestHold(data){
  const status=$('native-status'),button=document.createElement('button'),i=data.invoice;
  clearInterval(poll);
  status.textContent='We could not confirm a card payment link. Do not pay again. If you have not paid, you can request cancellation. Your order will be on hold while we check the payment.';
  button.type='button';button.id='native-request-cancellation';button.className='ap-button ap-button-secondary';button.textContent='Request cancellation';
  status.append(document.createElement('br'),button);
  button.onclick=async()=>{
   if(processing||refresh.disabled||button.disabled||!button.isConnected||model!==data)return;
   if(!window.confirm('Request cancellation for '+(i.order_number||invoice)+'? Confirm you have not sent any payment. This puts your order on hold while we check the payment. Cancellation is not final.'))return;
   processing=true;refresh.disabled=true;button.disabled=true;
   status.textContent='Requesting cancellation. Do not send payment.';
   try{
    const result=await api({action:'guest_card_hold',invoice_id:invoice,no_payment_sent:true});
    if(result.id!==invoice||result.status!=='accepted'||result.cancellation_status!=='pending')throw Error('Unexpected cancellation response.');
    cardHoldPending=true;
    // A delayed or unavailable refresh cannot reopen payment after a confirmed hold.
    await render(data);
    refresh.disabled=true;
    const fresh=await guestInvoice().catch(()=>null);
    if(fresh)await render(fresh);
   }catch{
    status.textContent='We could not verify your cancellation request. Do not send payment. Refresh the order status or contact support@getpurelabs.com with your order reference.';
   }finally{processing=false;refresh.disabled=false;}
  };
 }
 async function render(data){
  model=data;widget?.destroy();widget=null;$('native-form').hidden=true;
  const i=data.invoice,g=data.gateway,link=$('native-back');
  if(hasCardHold(data))cardHoldPending=true;
  const cardHold=cardHoldPending;
  if(guest&&link){link.href='/shop';link.textContent='← Continue shopping';}
  $('native-title').textContent=i.status==='paid'?'Payment confirmed':guest?'Order payment':'Invoice payment';
  $('native-reference').textContent=(guest&&i.order_number?i.order_number:'INV-'+i.id.toUpperCase())+' · '+(guest?(orderStatuses[i.status]||(cardHold?'Cancellation pending':'Awaiting payment')):i.status);
  $('native-total').textContent=money(i.amount_cents,i.currency);refresh.hidden=false;refresh.disabled=false;
  if(orderStatuses[i.status]){
   void window.PurePurchase?.confirmed({id:i.id,status:i.status,cents:i.amount_cents,currency:i.currency},g.mode==='live' && i.kind==='goods');
   $('native-status').textContent=guest?'Order status: '+orderStatuses[i.status]+'.':'Current invoice status: '+i.status+'. View your invoice history for details.';return;
  }
  if(cardHold){
   clearInterval(poll);
   $('native-status').textContent=i.cancellation_status==='review'?
    'Your order is on hold for payment review. Do not send payment. Contact support@getpurelabs.com with your order reference.':
    'Cancellation requested. Your order is on hold while we check the card payment. Cancellation is not final. Do not send payment.';
   return;
  }
  if(i.status!=='accepted'){$('native-status').textContent=guest?'This order is unavailable for payment. Contact support with your order reference.':'Accept the final amount in My invoices before paying.';return;}

 if(canRequestGuestHold(data)){offerGuestHold(data);return;}
  // A delayed read with no matching attempt is not evidence that the POST failed.
  if(g.provider==='pure_gateway'&&unconfirmedCardAttempt){
   const match=data.attempts.find(a=>a.operation==='sale'&&a.id===unconfirmedCardAttempt);
   if(match?.state==='declined')unconfirmedCardAttempt=null;
   else if(!data.attempts.some(a=>a.operation==='sale'&&a.state!=='declined')){
    $('native-status').textContent=unconfirmedMessage;return;
   }
  }
 const network=usdcNetwork(g.provider);
 if(network){
  $('native-billing').hidden=true;$('native-crypto').hidden=true;$('native-widget').hidden=false;$('native-widget').replaceChildren();
  $('native-form').hidden=false;
  if(!window.PureUSDC?.mount){$('native-status').textContent='The wallet payment screen could not load. Refresh your saved order before retrying.';return;}
  $('native-status').textContent='Pay USDC on '+network.label+' directly from your wallet. You need '+network.gas+' for gas; the exact recipient and amount are shown before signing.';
  widget=await window.PureUSDC.mount({host:$('native-widget'),auth,guest,onPaid:()=>api().then(render).catch(()=>{}),invoice:i.id,amount:i.amount_cents,currency:i.currency,ready:g.ready&&Date.parse(i.expires_at)>Date.now(),state:data.crypto,paymentProvider:g.provider});
  return;
 }
 const active=data.attempts.find(a=>a.operation==='sale'&&a.state!=='declined');if(active){$('native-status').textContent=attemptNote(active,g);if(active.state==='redirected'&&active.redirect_url){try{const a=document.createElement('a');a.href=paymentDestination(active.redirect_url,g);a.className='ap-button';a.textContent='Resume the existing payment session ↗';$('native-status').append(document.createElement('br'),a);}catch(error){$('native-status').textContent=error.message+' Contact support before trying again.';}}schedulePoll();return;}
 if(!g.ready||Date.parse(i.expires_at)<=Date.now()){$('native-status').textContent='This gateway is not activated or the invoice has expired. No payment can be collected here yet.';return;}
 $('native-status').textContent=(g.mode==='sandbox'?'SANDBOX ONLY—no real order entitlement will be granted. ':'')+(g.provider==='nmi'?'Pay with the secure NMI component below.':g.provider==='pure_gateway'?'Pay securely by card. '+(window.DirectCheckout?.cardPageNotice||'PURE is the seller and Stripe processes your card. Check your order and total before you enter your card details.'):g.provider==='rampex'?'Continue to secure card-to-crypto checkout through Rampex. The provider displays its fees, conversion rate and final charge before payment. Cards and digital wallets depend on country, device and eligibility.':g.provider==='peptidepay'?'PeptidePay uses a third-party crypto purchase to pay this invoice. Read the disclosure below before continuing.':'Continue to the configured PayerURL crypto checkout.');
 $('native-form').hidden=false;const f=$('native-billing'),names=data.customer.name.split(/\s+/),address=data.customer.address;f.elements.first_name.value=names.shift()||'';f.elements.last_name.value=names.join(' ');for(const [k,v]of Object.entries({address1:address.line1,city:address.city,state:address.region,zip:address.postal_code}))if(v)f.elements[k].value=v;f.elements.country.replaceChildren();for(const code of g.countries){const o=document.createElement('option');o.value=code;o.textContent=code;f.elements.country.append(o);}if(address.country&&g.countries.includes(address.country))f.elements.country.value=address.country;
 $('native-crypto').hidden=g.provider==='nmi';$('native-crypto').textContent=g.provider==='pure_gateway'?'Continue to secure card payment ↗':g.provider==='rampex'?'Continue to secure card checkout ↗':g.provider==='peptidepay'?'Continue to PeptidePay ↗':'Continue to crypto payment ↗';$('native-conversion').hidden=g.provider!=='peptidepay';$('native-conversion-consent').required=g.provider==='peptidepay';const hosted=['rampex','pure_gateway'].includes(g.provider);$('native-billing').hidden=hosted;const label=$('native-consent').closest?.('label');if(label)label.hidden=hosted;$('native-consent').required=!hosted;$('native-widget').hidden=g.provider!=='nmi';
 if(g.provider==='nmi'){await sdk();const methods=['card'];if(g.wallets.google)methods.push('google-pay');if(g.wallets.apple)methods.push('apple-pay');widget=window.mountNmiPayments('#native-widget',{tokenizationKey:g.tokenization_key,paymentMethods:methods,payButtonText:'Pay '+money(i.amount_cents,i.currency),expressCheckoutConfig:{amount:(i.amount_cents/100).toFixed(2),currency:i.currency,countryCode:f.elements.country.value,emailRequired:true,billingRequired:true,applePay:{totalLabel:'PURE'},googlePay:{totalPriceStatus:'FINAL',buttonType:'pay'}},onPay:e=>pay(e.token),onExpressCheckout:e=>pay(e.token)});}
 }
 $('native-crypto').onclick=()=>{if(!$('native-form').hidden&&!cardHoldPending&&!refresh.disabled)return pay();};
 $('native-billing').onsubmit=e=>e.preventDefault();
 refresh.onclick=async()=>{
  if(refresh.disabled||processing||!model)return;
  refresh.disabled=true;
  const previous=model;
  try{
   const fresh=guest?await guestInvoice():await api();
   if(!fresh)throw Error('Guest order access could not be verified.');
   if(previous===model)await render(fresh);
  }catch(e){
   if(previous!==model)return;
   const hold=model.invoice.cancellation_status==='review'?'Your order is on hold for payment review.':'Cancellation requested.';
   $('native-status').textContent=cardHoldPending?hold+' Do not send payment. Unable to refresh the order status.':unconfirmedCardAttempt?unconfirmedMessage:e.message;
  }
  finally{refresh.disabled=false;}
 };
 (async()=>{if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(invoice||''))throw Error('Open the secure payment link from your accepted invoice.');
  let first=await loadInvoice();
  // Returning from the card payment page: the address only says a payment was attempted. The server re-checks it with the provider.
  if(first.gateway?.provider==='pure_gateway'&&query.has('payment_intent')&&!canRequestGuestHold(first)&&!hasCardHold(first)&&first.attempts?.some(x=>x.state!=='declined')){
   $('native-status').textContent='Confirming your card payment…';
   try{await api({action:'confirm_card',invoice_id:invoice});first=await api();}catch{/* the invoice status below remains authoritative */}
  }
  await render(first);})().catch(e=>{$('native-title').textContent='Payment unavailable';$('native-status').textContent=e.message;});
})();
