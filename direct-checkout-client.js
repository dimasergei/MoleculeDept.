(() => {
 'use strict';
 const node=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=String(text);return e;};
 const money=(v,c='USD',currencyDisplay='symbol')=>new Intl.NumberFormat('en-US',{style:'currency',currency:c,currencyDisplay:c==='CAD'?'narrowSymbol':currencyDisplay}).format(v/100);
 const checkoutMoney=(v,c)=>money(v,c,'symbol');
 // Checkout configuration comes from the trusted server even when the separate
 // storefront country lookup is unavailable or the shopper selects another display currency.
 let configuredCurrency;
 const visitorCurrency=()=>configuredCurrency||(window.AltaLocale?.country==='US'?'USD':'CAD');
 const usdNetwork=method=>method?.currency==='USD'&&paymentKind(method)==='crypto'&&method.sale_scope!=='membership'?usdcNetwork(method.native_provider):null;
 const expectedCurrency=method=>usdNetwork(method)?'USD':paymentKind(method)==='interac'?'CAD':visitorCurrency();
 const currencyLabel=currency=>['USD','CAD'].includes(currency)?currency:'';
 const displayCurrency=q=>q?.currency==='CAD'||q?.currency==='USD'?q.currency:visitorCurrency();
 function displayMoney(value,quote,{fromUsd=false,method}={}){
  if(!Number.isSafeInteger(value))return 'Calculating…';
  const currency=displayCurrency(quote);
  // A stale USD quote must not turn into an apparently payable Canadian total.
  if(quote?.currency==='USD'&&visitorCurrency()!=='USD'&&!usdNetwork(method))return 'Calculating…';
  if(usdNetwork(method)&&currency!=='USD')return 'Calculating…';
  const source=fromUsd?'USD':quote?.currency||currency;
  if(currency===source)return checkoutMoney(value,currency);
  if(currency==='CAD'&&source==='USD'){
   const rate=quote?.pricing?.fx_ppm;
   if(Number.isSafeInteger(rate)&&rate>0)return checkoutMoney(Math.round(value*rate/1000000),'CAD');
   return window.PureDisplayPricing?.formatUsdCents(value,{currency:'CAD'})||'Calculating…';
  }
  return 'Calculating…';
 }
 const usdcAmount=cents=>(cents/100).toFixed(2)+' USDC';
 function paymentDisclosure(q,method){
  const network=usdNetwork(method);
  if(network&&q?.currency==='USD'&&Number.isSafeInteger(q.total_cents)&&q.total_cents>0)
   return 'Pay '+usdcAmount(q.total_cents)+' on '+network.label+'. Prices are in USD. Wallet network fees are separate.';
  return q?.currency==='USD'&&visitorCurrency()!=='USD'&&!network
   ?'Your payment currency could not be verified. Refresh checkout before continuing.':'';
 }
 const confirmationMoney=(q,method)=>usdNetwork(method)&&q.currency==='USD'&&Number.isSafeInteger(q.total_cents)
  ?usdcAmount(q.total_cents):displayMoney(q.total_cents,q,{method});
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const USDC_NETWORKS={polygon_usdc:{label:'Polygon',gas:'POL'},base_usdc:{label:'Base',gas:'ETH'},ethereum_usdc:{label:'Ethereum',gas:'ETH'}};
 const usdcNetwork=provider=>Object.hasOwn(USDC_NETWORKS,provider)?USDC_NETWORKS[provider]:null;
 function usdcNetworkOptions(methods,selected){
  return '<option value="">Select a network</option>'+methods.map(method=>'<option value="'+esc(method.id)+'"'+(method.id===selected?' selected':'')+'>'+esc(method.network_label||usdcNetwork(method.native_provider).label)+'</option>').join('');
 }
 async function api(auth,body,mode='customer',id){
  const guest=mode==='guest';
  const s=guest?null:await auth.auth.getSession(),token=s?.data?.session?.access_token;
  if(!guest&&!token)throw Error('Sign in to continue.');
  const url=mode==='orders'?'/api/customer-config?commerce=customer'+(id?'&id='+encodeURIComponent(id):''):'/api/customer-config?checkout='+(guest?(body?'customer':'public'):mode);
  const r=await fetch(url,{method:body?'POST':'GET',cache:'no-store',credentials:'same-origin',headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(guest?{...body,guest:true}:body)}:{})});
  const data=await r.json();if(!r.ok)throw Error(data.error||'The request could not be confirmed.');
  if(!body && ['guest','customer','public'].includes(mode) && ['USD','CAD'].includes(data.config?.currency))configuredCurrency=data.config.currency;
  return data;
 }
 function paymentKind(method){
  if(method?.kind==='interac'||method?.provider_key==='interac')return method.kind==='interac'&&method.currency==='CAD'&&!method.native_provider&&method.provider_key==='interac'?'interac':null;
  return method?.native_provider==='rampex'&&method.rampex_provider==='hosted'||method?.native_provider==='pure_gateway'?'card':usdcNetwork(method?.native_provider)?'crypto':null;
 }
 const paymentLabel=kind=>kind==='interac'?'Interac e-Transfer':kind==='card'?'Card':'Crypto';
 const interacNote='Pay by Interac e-Transfer. Your final total is shown before you place the order. Receiving details and your payment reference appear immediately afterward.';
 const validCadQuote=q=>q?.currency==='CAD'&&q.request_only!==true&&typeof q.fx_quote==='string'&&q.fx_quote.length>0&&typeof q.quote==='string'&&q.quote.length>0&&Number.isSafeInteger(q.total_cents)&&q.total_cents>0&&Number.isSafeInteger(q.pricing?.fx_ppm)&&q.pricing.fx_ppm>0;
 const bulkTotals=['subtotal_cents','discount_cents','shipping_cents','tax_cents','total_cents'];
 function sameBulkQuote(previous,current){
  if(!previous||previous.currency!==current.currency||bulkTotals.some(key=>previous[key]!==current[key]))return false;
  if((previous.points_redeemed||0)!==(current.points_redeemed||0)||(previous.credit_redeemed_cents||0)!==(current.credit_redeemed_cents||0))return false;
  if(current.currency==='CAD'&&previous.pricing?.fx_ppm!==current.pricing?.fx_ppm)return false;
  if(current.currency==='USD'&&(previous.pricing?.shipping_policy||current.pricing?.shipping_policy)&&
    (previous.total_cad_cents!==current.total_cad_cents||previous.pricing?.shipping_policy?.fx?.fx_ppm!==current.pricing?.shipping_policy?.fx?.fx_ppm))return false;
  const amounts=({pricing})=>JSON.stringify([
   pricing?.lines?.map(({id,size,qty,gross_cents,line_total_cents})=>[id,size,qty,gross_cents,line_total_cents]),
   pricing?.delivery?.shipping_cents,
   pricing?.delivery?.extras?.map(({id,amount_cents})=>[id,amount_cents])
  ]);
  return amounts(previous)===amounts(current);
 }
 function methodForVisit(method){
  const kind=paymentKind(method);
  if(kind==='crypto')return !!usdNetwork(method);
  return !!kind&&(visitorCurrency()==='USD'||kind==='interac'||method.native_provider==='pure_gateway');
 }
 function methodAvailable(method,country){return methodForVisit(method)&&method.active!==false&&Array.isArray(method.countries)&&method.countries.includes(country);}
 function directCryptoDescription(method,count,bulk){
  const network=usdcNetwork(method?.native_provider);
  if(!network)return 'SETUP PENDING — Direct USDC on Polygon becomes available after the receiving address and on-chain confirmation are verified.';
  const destination=count>1?'on your selected network':'on '+network.label;
  if(bulk)return 'Pay USDC directly '+destination+'. Your bulk volume savings remain in place; no additional Crypto merchandise discount applies.';
  const gas=count>1?'the gas token for your selected network':network.gas+' for gas';
  return 'Pay USDC directly '+destination+' with a compatible browser wallet. You need '+gas+'; verify the exact authorization before signing. Save an extra 5% on merchandise after any applied coupon. Shipping, tax and fees are excluded.';
 }
 const cardPageNotice='PURE is the seller. The external Get Pure Skin payment page collects card payments for PURE orders. Check your order and total there before entering your card details.';
 function directPaymentRows(methods,bulk,cosmetics=false){
  return ['card',...(methods.some(usdNetwork)?['crypto']:[]),...(methods.some(item=>paymentKind(item)==='interac')?['interac']:[])].filter(kind=>!cosmetics||methods.some(method=>paymentKind(method)===kind)).map(kind=>{
   const matching=methods.filter(item=>paymentKind(item)===kind),method=matching[0],isCrypto=kind==='crypto';
   const copy=kind==='interac'?interacNote:isCrypto?directCryptoDescription(method,matching.length,bulk):
    method?.native_provider==='pure_gateway'?cardPageNotice:
    method?.native_provider==='rampex'?'Secure card-to-crypto checkout. The provider displays fees, conversion rate and final charge before you pay. Cards and digital wallets depend on country, device and eligibility.':
    'Card payment is currently unavailable.';
   const picker=isCrypto&&matching.length>1?'<label data-dc-crypto-networks hidden>USDC network<select data-dc-crypto-network disabled></select></label>':'';
   const unavailable=bulk?'<small id="dc-'+kind+'-unavailable" data-dc-method-unavailable hidden>Unavailable for this destination.</small>':'';
   return '<label class="dc-method"><input type="radio" name="method_id" data-payment-kind="'+kind+'" value="'+esc(!isCrypto?method?.id||'':'')+'" '+(method?'':'disabled data-unavailable="true"')+(bulk?' aria-labelledby="dc-'+kind+'-label"':'')+' required><span><strong'+(bulk?' id="dc-'+kind+'-label"':'')+'>'+paymentLabel(kind)+'</strong><small data-dc-method-description'+(isCrypto?' data-dc-crypto-description':'')+(bulk?' id="dc-'+kind+'-description" hidden':'')+'>'+copy+'</small>'+unavailable+'</span></label>'+picker;
  }).join('');
 }
 function verifyCardOrder(result,q,method){
  // Replays belong in saved orders, where an existing session can be resumed safely.
  if(result?.status!=='accepted'||result.replayed||result.cancellation_status!=null||result.cancellation_requested_at!=null||
   result.card_payment_unconfirmed||result.manual_transfer||result.request_only||
   (result.currency!==undefined&&result.currency!==q.currency)||
   (result.total_cents!==undefined&&result.total_cents!==q.total_cents)||
   (result.method_id!==undefined&&result.method_id!==method.id)||
   (q.method_id!==undefined&&q.method_id!==method.id))
   throw Error('Check your saved order before paying. No new card payment was requested.');
 }
 function gatewayPaymentUrl(value,origin){
  let url;try{url=new URL(value);}catch{throw Error('The provider returned an invalid payment destination.');}
  if(!origin||url.origin!==origin||url.pathname!=='/pay'||!/^[?]pi=pi_[A-Za-z0-9_]{6,120}$/.test(url.search)||url.username||url.password||url.hash||(url.protocol!=='https:'&&!/^(localhost|127[.]0[.]0[.]1)$/.test(url.hostname)))
   throw Error('The provider returned an unexpected payment destination.');
  return url.href;
 }
 async function openHostedPayment(auth,invoice,amount,currency,method,billing={},guest=false){
  const kind=paymentKind(method);if(!kind)throw Error('This payment route is unavailable for a new order.');
  if(kind==='interac')throw Error('Use the Interac receiving details in My Orders to complete your payment.');
  if(kind==='crypto'&&(!usdNetwork(method)||currency!=='USD'))throw Error('Verify the USDC network and USD total before continuing.');
  if(kind==='crypto')return{url:'/pay.html?invoice='+encodeURIComponent(invoice)+(guest?'&guest=1':'')};
  const session=guest?null:await auth.auth.getSession(),token=session?.data?.session?.access_token;
  if(!guest&&!token)throw Error('Sign in again to pay your saved order.');
  const response=await fetch('/api/checkout?native=customer&invoice='+encodeURIComponent(invoice),{
   method:'POST',cache:'no-store',credentials:'same-origin',headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},
   body:JSON.stringify({action:'pay',invoice_id:invoice,attempt_id:crypto.randomUUID(),
    confirm_amount_cents:amount,confirm_currency:currency,consent:true,
    crypto_conversion_consent:kind==='card'&&method.native_provider!=='pure_gateway',redirect_notice_ack:method.native_provider==='pure_gateway',billing})
  });
  let payment;try{payment=await response.json();}catch{throw Error('Payment status could not be verified. Do not create a second order.');}
  if(!response.ok)throw Error(payment.error||'The provider could not confirm a payment link. Check your saved order before retrying.');
  if(payment.state==='paid')return{paid:true};
  if(method.native_provider==='pure_gateway'&&payment.state==='unknown')
   throw Error('The card page did not open. Do not pay again. Open your saved order to check its status or request cancellation.'+(guest?' For help, contact support@getpurelabs.com with your order reference.':''));
  if(payment.state!=='redirected'||!payment.redirect_url)throw Error('The payment link needs review. No second payment link will be created automatically.');
  if(method.native_provider==='pure_gateway')return{url:gatewayPaymentUrl(payment.redirect_url,method.gateway_origin)};
  let url;try{url=new URL(payment.redirect_url);}catch{throw Error('The provider returned an invalid payment destination.');}
  const trusted=url.origin==='https://checkout.rampex.io';
  if(!trusted||url.protocol!=='https:'||url.username||url.password||url.port||url.hash||url.pathname==='/'
   ||kind==='card'&&(url.searchParams.getAll('provider').length>1||url.searchParams.has('provider')&&url.searchParams.get('provider')!=='hosted'))
   throw Error('The provider returned an unexpected payment destination.');
  return{url:url.href};
 }
 function link(label,url){const a=node('a',label);a.href=url;a.className='ap-button ap-button-secondary';return a;}
 function summary(q,kind,method){const box=node('section');box.className='dc-review-summary';box.append(node('span','ORDER TOTAL · '+displayCurrency(q)));const totals=node('div');totals.className='dc-totals';
  const rows=[['Subtotal',q.subtotal_cents]];
  if(q.pricing?.bulk_unit_count&&q.pricing.quantity_discount_cents>0)rows.push(['Bulk savings',-q.pricing.quantity_discount_cents]);
  if(q.pricing?.discount_source==='member_stack')rows.push(['Member Stack savings ('+(q.pricing.lines?.[0]?.discount_bps===2000?'20%':'40%')+')',-q.pricing.discount_cents]);
   if(q.pricing?.membership_discount_cents>0)rows.push([(q.pricing.membership_name||'Membership')+' savings',-q.pricing.membership_discount_cents]);
  if(q.pricing?.coupon_discount_cents>0)rows.push([q.pricing.affiliate_code?'Partner savings':'Coupon savings',-q.pricing.coupon_discount_cents]);
  if(q.pricing?.crypto_discount_cents>0)rows.push(['Crypto discount (5%)',-q.pricing.crypto_discount_cents]);
  const cadEstimate=false,totalLabel='Total ('+displayCurrency(q)+')';
  rows.push(['Delivery',q.shipping_cents],['Tax',q.tax_cents],['Points redeemed',-q.points_redeemed],['Store credit',-q.credit_redeemed_cents],[totalLabel,q.total_cents]);
  for(const [label,value] of rows){if(!value&&['Points redeemed','Store credit'].includes(label))continue;const total=label===totalLabel,row=node('div');row.className='dc-total-row'+(total?' dc-due':'');if(total&&cadEstimate)row.dataset.dcCadEstimate='';row.append(node('span',label),node('strong',displayMoney(value,q,{total,method})));totals.append(row);}
  box.append(totals);const disclosure=paymentDisclosure(q,method);if(disclosure)box.append(node('p',disclosure));if(kind==='interac')box.append(node('p','Send the total above by Interac using the receiving details shown after you place your order.'));if(q.pricing?.crypto_discount_suppressed_for_balance)box.append(node('p','The extra 5% Crypto discount requires a remaining Crypto payment. Your selected account balance covers the discounted total, so the Crypto discount is removed. Any applied coupon is kept.'));if(q.pricing?.discount_source==='coupon_crypto')box.append(node('p','Your coupon is applied first, then an extra 5% Crypto discount on the remaining merchandise.'));if(q.pricing?.shipping_note)box.append(node('p',q.pricing.shipping_note));return box;
 }
 function cartSummary(cart){const box=node('aside');box.className='dc-summary';box.setAttribute('aria-label','Order summary');box.append(node('h2','Your order'));
  for(const item of cart){const row=node('div');row.className='dc-cart-item';const img=node('img');img.src=window.AltaStore.image(window.AltaStore.product(item.id),item.size);img.alt='';row.append(img);const label=node('div');label.append(node('strong',item.name),node('small',item.size+' · Qty '+item.qty));const price=node('strong','Calculating…');price.dataset.dcLinePrice=JSON.stringify([item.id,item.size]);row.append(label,price);box.append(row);}
  const estimate=node('div');estimate.className='dc-totals';estimate.innerHTML='<p role="status">Calculating your order total…</p>';box.append(estimate);return {box,estimate};
 }
 function checkoutSteps(form,root,data,cart){
  const original=[...form.querySelectorAll(':scope > .dc-section')],details=original[0],payment=original[1],review=original[2];
  const delivery=node('section');delivery.className='dc-section';delivery.innerHTML='<span class="dc-kicker">02 · Delivery</span><h2>Delivery method</h2>'+window.ReadinessUI.delivery(data,cart,form.dataset.bulkOrder==='true');
  details.after(delivery);review.querySelector('.dc-kicker')?.remove();review.querySelector('h2')?.remove();payment.append(...review.childNodes);review.remove();payment.querySelector('.dc-kicker').textContent='03 · Payment';
  if(new URLSearchParams(location.search).get('balance')==='1'&&form.dataset.bulkOrder!=='true'&&form.dataset.memberStack!=='true'){
   const rewards=form.querySelector('.dc-rewards');
   if(rewards){rewards.open=true;details.querySelector('h2').after(rewards);}
  }
  const sections=[details,delivery,payment],labels=['Shipping','Delivery','Payment'];let current=0;
  if(form.dataset.expressBulk==='true'){
   root.querySelector('.dc-steps')?.remove();
   form.noValidate=true;
   return {ready(){for(const section of sections){const bad=[...section.querySelectorAll('input,select,textarea')].find(e=>!e.checkValidity());if(bad){bad.reportValidity();return false;}}return true;}};
  }
  const nav=node('nav');nav.className='dc-step-nav';nav.setAttribute('aria-label','Checkout steps');const buttons=labels.map((label,i)=>{const b=node('button');b.type='button';b.innerHTML='<span>'+(i+1)+'</span>'+label;b.onclick=()=>move(i);nav.append(b);return b;});root.querySelector('.dc-steps').replaceWith(nav);
  const invalid=section=>[...section.querySelectorAll('input,select,textarea')].find(e=>!e.checkValidity());
  function show(i){current=i;sections.forEach((s,n)=>s.hidden=n!==i);buttons.forEach((b,n)=>{b.setAttribute('aria-current',n===i?'step':'false');b.classList.toggle('dc-step-complete',n<i);});}
  function move(i){if(i>current){for(let n=current;n<i;n++){const bad=invalid(sections[n]);if(bad){show(n);bad.reportValidity();return;}}}show(i);}
  sections.forEach((section,i)=>{const actions=node('div');actions.className='dc-step-actions';if(i>0){const back=node('button','← Back');back.type='button';back.className='ap-button ap-button-secondary';back.onclick=()=>move(i-1);actions.append(back);}if(i<2){const next=node('button','Continue to '+labels[i+1]+' →');next.type='button';next.className='ap-button';next.dataset.stepNext=String(i);next.onclick=()=>move(i+1);actions.append(next);}section.append(actions);});
  form.noValidate=true;show(0);
  return {ready(){if(current<2){move(current+1);return false;}for(let i=0;i<sections.length;i++){const bad=invalid(sections[i]);if(bad){show(i);bad.reportValidity();return false;}}return true;}};
 }
 async function checkout(root,auth,user,options={}){
  try{
   const params=new URLSearchParams(location.search);if(!options.bulk&&(params.has('plan')||params.has('period')))return window.PureMembershipCheckout.checkout(root,auth,user);
   const bulk=options.bulk||location.pathname?.replace(/\/$/,'')==='/bulk-orders/checkout'||params.get('bulk')==='1',stack=!bulk&&params.get('member_stack')==='1',data=await api(auth,null,bulk&&!user?'guest':'customer');
   if(!user&&bulk)data.balances={points:0,credit_cents:0};
    if(stack&&!['vip','elite'].includes(data.membership?.plan))throw Error('An active PURE WHITE or PURE BLACK membership unlocks Member Stack.');
    const stackShipping=stack?(data.membership.plan==='vip'?'standard':'express'):null;
    let stackDraft={};try{stackDraft=JSON.parse(localStorage.getItem('pure-member-stack-v1')||'{}');}catch{}
    if(stack&&bulk)throw Error('Choose the Member Stack checkout or bulk checkout.');
    // Member Stack is a one-time paid member benefit; no separate plan or renewal is created.
    const cart=stack?window.AltaStore.normalizeLines(Array.isArray(stackDraft.lines)?stackDraft.lines:[]):bulk?window.AltaStore.normalizeLines(window.AltaStore.read('ap-bulk-draft-v2',[]),{bulk:true}):window.AltaStore?.cart||[];
    if(stack&&(cart.length!==4||new Set(cart.map(item=>item.id)).size!==4||cart.some(item=>item.qty!==1)))throw Error('Choose four different compounds in your Member Stack first.');
   root.innerHTML='<div class="dc-topline"><a href="'+(stack?'/account/membership#member-stack':bulk?'/volume-pricing':'/shop')+'">← '+(stack?'Back to Member Stack':bulk?'Back to Volume Pricing':'Continue shopping')+'</a><a href="/account/purchases">My orders</a></div><header class="dc-heading"><h1>'+(stack?'Member Stack checkout':bulk?'Bulk checkout':'Checkout')+'</h1><p class="dc-steps">Your details &nbsp; / &nbsp; Review order &nbsp; / &nbsp; Payment</p></header>';document.title=(stack?'Member Stack Checkout':bulk?'Bulk Checkout':'Checkout')+' | PURE';
   if(!cart.length){root.append(node('p',bulk?'Your bulk order is empty.':'Your cart is empty.'),link(bulk?'Volume Pricing':'Shop products',bulk?'/volume-pricing':'/shop'));return;}
   await window.AltaLocale?.countryReady;
   const cosmetic=item=>!!window.PureCosmetics?.product(item.id);
   const cosmetics=!bulk&&!stack&&cart.some(cosmetic),research=!cosmetics||cart.some(item=>!cosmetic(item));
   if(cosmetics)data.methods=data.methods.filter(method=>['crypto','interac'].includes(paymentKind(method)));
   const methods=data.methods.filter(method=>(method.sale_scope==='both'||method.sale_scope==='goods')&&methodForVisit(method)&&(!stack||paymentKind(method)==='card'||visitorCurrency()==='USD'&&paymentKind(method)==='crypto'));
   const profile=user?.user_metadata?.alta_profile||{},address=profile.shipping||{};
   const form=node('form');form.className='ap-form dc-form';form.dataset.bulkOrder=String(bulk);form.dataset.expressBulk=String(bulk);form.dataset.memberStack=String(stack);
   form.innerHTML=`<section class="dc-section"><span class="dc-kicker">01 · Delivery details</span><h2>Where should we send your order?</h2><p>Free standard shipping from US$100 or CA$150 after discounts. See the shipping policy for eligibility. <a href="/account/profile">Manage saved details</a></p><div class="dc-fields"><label>Full name<input name="name" autocomplete="shipping name" maxlength="120" required value="${esc(address.name||user?.user_metadata?.full_name||'')}"></label><label>Laboratory / organization (optional)<input name="organization" maxlength="180" autocomplete="shipping organization" value="${esc(address.organization||profile.organization||'')}"></label><label>Street address<input name="line1" autocomplete="shipping address-line1" required minlength="3" maxlength="180" value="${esc(address.line1||'')}"></label><label>Apartment, suite, etc. (optional)<input name="line2" autocomplete="shipping address-line2" maxlength="180" value="${esc(address.line2||'')}"></label><div class="ap-form-row"><label>City<input name="city" required minlength="2" maxlength="80" autocomplete="shipping address-level2" value="${esc(address.city||'')}"></label><label>State<input name="region" required maxlength="80" autocomplete="shipping address-level1" value="${esc(address.region||'')}"></label></div><div class="ap-form-row"><label>ZIP code<input name="postal_code" required minlength="2" maxlength="20" autocomplete="shipping postal-code" value="${esc(address.postal_code||'')}"></label><label>Country<select name="country" autocomplete="shipping country"><option value="US">United States</option></select></label></div><p class="dc-note"><a href="/shipping-policy.html">See delivery estimates and shipping details</a></p></div></section><section class="dc-section"><span class="dc-kicker">02 · Payment</span><h2>Choose how to pay</h2><p>Review the total before placing your order.</p>${directPaymentRows(methods,bulk,cosmetics)}</section><section class="dc-section"><span class="dc-kicker">03 · Review</span><h2>Finish your order</h2><div class="dc-coupon"><label>Coupon code (optional)<input name="coupon" maxlength="40" placeholder="Enter code" autocomplete="off"></label><div class="ap-actions"><button type="button" class="ap-button ap-button-secondary" data-dc-apply-coupon>Apply</button><button type="button" class="ap-button ap-button-secondary" data-dc-remove-coupon hidden>Remove</button></div><p data-dc-coupon-status role="status" aria-live="polite"></p></div><details class="dc-rewards"><summary>Use points or store credit</summary><p class="dc-note">Available: ${Math.max(0,data.balances.points)} points · ${money(data.balances.credit_cents)} store credit.</p><div class="ap-form-row"><label>Points to use<input name="points" type="number" min="0" step="1" max="${Math.max(0,data.balances.points)}" value="0"></label><label>Store credit ($)<input name="credit" type="number" min="0" step="0.01" max="${(data.balances.credit_cents/100).toFixed(2)}" value="0"></label></div><p class="dc-note" data-dc-balance-note>100 points = $1; minimum 100 points. Points apply to merchandise; credit can also cover delivery.</p></details><div class="dc-fields"><label>Order note (optional)<textarea name="note" rows="2" maxlength="1000"></textarea></label><label class="ap-checkbox-label"><input name="research_use" type="checkbox" required> I am 21 or older. Products are for controlled laboratory research only, not human or animal use.</label><label class="ap-checkbox-label"><input name="consent" type="checkbox" required><span>I agree to the <a href="/commercial-terms.html" target="_blank" rel="noopener">checkout terms</a>, <a href="/shipping-policy.html" target="_blank" rel="noopener">shipping policy</a> and <a href="/refund-policy.html" target="_blank" rel="noopener">refund policy</a>.</span></label><button type="submit" class="ap-button">Review order total →</button></div></section>`;
   if(cosmetics){
    if(!methods.length)throw Error('No eligible payment methods are available for this order.');
    const checkbox=form.elements.research_use;
    const terms=research?' Research materials are for controlled laboratory research only, never for human or animal use.':'';
    checkbox.closest('label').replaceChildren(checkbox,' I am 21 or older.'+terms+' I will follow the label directions for the cosmetics in this order.');
   }
   const countries=data.config.shipping_countries||['CA'],countryNames=new Intl.DisplayNames(['en'],{type:'region'});
   form.elements.country.innerHTML=countries.map(code=>({code,label:countryNames.of(code)||code})).sort((a,b)=>a.label.localeCompare(b.label)).map(({code,label})=>'<option value="'+esc(code)+'">'+esc(label)+'</option>').join('');
   await window.AltaLocale?.countryReady;
   const savedCountry=address.country||localStorage.getItem('ap-shipping-country')||window.AltaLocale?.country;
   form.elements.country.value=stack?'US':countries.includes(savedCountry)?savedCountry:countries.includes('CA')?'CA':countries[0];if(stack){form.elements.country.innerHTML='<option value="US">United States</option>';form.querySelector('.dc-coupon').hidden=true;form.querySelector('.dc-rewards').hidden=true;}
   if(bulk){
    form.querySelector('.dc-coupon').remove();
    const deliveryCopy=form.querySelector('.dc-section p');
    deliveryCopy.textContent='US bulk orders include two-day express shipping after dispatch. Other destinations show available rates at checkout.';
    form.querySelectorAll('.dc-section')[1].querySelector('p').textContent='Choose a payment method for your order.';
   }
   window.PureCheckoutAddress?.attach(form);
   const preferred=options.method||new URLSearchParams(location.search).get('method');
   const cryptoRadio=form.querySelector('[data-payment-kind=crypto]'),cryptoPicker=form.querySelector('[data-dc-crypto-network]');
   const cryptoMethods=methods.filter(method=>paymentKind(method)==='crypto');
   function syncBalances(){
    const interac=paymentKind(methods.find(m=>m.id===form.querySelector('[name=method_id]:checked')?.value))==='interac',cad=expectedCurrency(methods.find(m=>m.id===form.querySelector('[name=method_id]:checked')?.value))==='CAD';
    if(cad)delete form.dataset.shippingFxQuote;else delete form.dataset.fxQuote;
    for(const name of ['points','credit']){const input=form.elements[name];if(cad)input.value='0';input.disabled=cad;input.dataset.unavailable=String(cad);}
    form.querySelector('.dc-rewards').hidden=cad;
    form.querySelector('[data-dc-balance-note]').textContent=cad?'Points and store credit are unavailable for this payment.':'100 points = $1; minimum 100 points. Points apply to merchandise; credit can also cover delivery.';
   }
   function syncPaymentAvailability(){
    const country=form.elements.country.value,availableCrypto=cryptoMethods.filter(method=>methodAvailable(method,country));
    const currentCrypto=cryptoRadio?.value,network=availableCrypto.find(method=>method.id===currentCrypto)||availableCrypto.find(method=>method.id===preferred);
    if(cryptoRadio)cryptoRadio.value=availableCrypto.length===1?availableCrypto[0].id:network?.id||'';
    const cryptoDescription=form.querySelector('[data-dc-crypto-description]');if(cryptoDescription)cryptoDescription.textContent=directCryptoDescription(availableCrypto[0]||cryptoMethods[0],availableCrypto.length,bulk);
    if(cryptoPicker)cryptoPicker.innerHTML=availableCrypto.length>1?usdcNetworkOptions(availableCrypto,cryptoRadio?.value):'';
    for(const control of form.querySelectorAll('[name=method_id]')){
     const available=control===cryptoRadio?availableCrypto.length>0:methodAvailable(methods.find(m=>m.id===control.value),country);
     control.disabled=!available;control.dataset.unavailable=String(!available);if(!available)control.checked=false;
     const unavailable=control.closest('.dc-method').querySelector('[data-dc-method-unavailable]');
     if(unavailable)unavailable.hidden=available;
    }
    if(!form.querySelector('[name=method_id]:checked')){const preferredControl=[...form.querySelectorAll('[name=method_id]')].find(control=>!control.disabled&&control.value===preferred)||form.querySelector('[name=method_id]:not(:disabled)');if(preferredControl)preferredControl.checked=true;}
    syncPaymentDetails();syncBalances();
   }
   function syncPaymentDetails(){
    if(bulk){
     for(const control of form.querySelectorAll('[name=method_id]')){
      const row=control.closest('.dc-method'),description=row.querySelector('[data-dc-method-description]');
      description.hidden=!control.checked;
      if(control.checked)control.setAttribute('aria-describedby',description.id);
      else if(control.disabled)control.setAttribute('aria-describedby',row.querySelector('[data-dc-method-unavailable]').id);
      else control.removeAttribute('aria-describedby');
     }
    }
    if(!cryptoPicker)return;
    const visible=cryptoRadio.checked&&cryptoPicker.options.length>1;
    cryptoPicker.parentElement.hidden=!visible;cryptoPicker.required=visible;cryptoPicker.disabled=!visible;cryptoPicker.dataset.unavailable=String(!visible);
   }
   syncPaymentAvailability();form.elements.country.addEventListener('change',syncPaymentAvailability);
   cryptoPicker?.addEventListener('change',()=>{cryptoRadio.value=cryptoPicker.value;cryptoRadio.dispatchEvent(new Event('change',{bubbles:true}));});
   form.addEventListener('change',event=>{if(event.target.name==='method_id'){syncPaymentDetails();syncBalances();}});
   const {box:aside,estimate}=cartSummary(cart),layout=node('div');layout.className='dc-layout';
   if(bulk){
    root.querySelector('.dc-heading h1').textContent='Complete your bulk order';
    const note=node('p','Bulk pricing applies to this order. Your regular cart stays saved for later.');
    root.querySelector('.dc-heading').append(note);
    aside.querySelector('h2').textContent='Bulk order summary';
    const edit=link('Change quantities','/volume-pricing');
    edit.className='ap-text-link';
    aside.insertBefore(edit,estimate);
   }
   const review=node('div'),status=node('p');status.className='dc-confirm-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');aside.append(review,status);layout.append(form,aside);root.append(layout);const steps=checkoutSteps(form,root,data,cart);
   const button=form.querySelector('button[type="submit"]');
   let visibleEstimate,reviewedQuote;
   if(bulk){
    const [details,delivery,payment]=form.querySelectorAll(':scope > .dc-section');
    const left=node('div');left.className='dc-bulk-details';left.append(details,delivery);
    form.classList.add('dc-layout','dc-bulk-checkout');
    root.append(form);layout.remove();form.append(left,aside);aside.insertBefore(payment,review);
    button.textContent='Place order';button.classList.add('dc-bulk-place');status.before(button);
   }
   window.ReadinessUI.enhanceCheckout(form,aside,auth,cart,data,bulk?(quote,pending)=>{
    visibleEstimate=quote;
    button.disabled=pending;
   }:undefined);
    if(stack){
      form.querySelectorAll('[name=shipping_speed]').forEach(input=>{input.checked=input.value===stackShipping;input.disabled=input.value!==stackShipping;input.closest('label')?.toggleAttribute('hidden',input.value!==stackShipping);});
      form.querySelectorAll('[name=delivery_extra]').forEach(input=>{input.checked=false;input.disabled=true;input.closest('label')?.setAttribute('hidden','');});
      form.querySelector('.rd-delivery-extras')?.setAttribute('hidden','');
      form.querySelector('.rd-delivery-grid')?.insertAdjacentHTML('afterend','<p class="dc-note">US '+stackShipping+' shipping and Reconstitution Solution 3mL are included with your Member Stack.</p>');
    }
   if(bulk&&!user){
    const signIn=link('Sign in to complete your order','/account/login?returnTo='+encodeURIComponent('/bulk-orders/checkout'));
    button.replaceWith(signIn);
    form.onsubmit=e=>e.preventDefault();
    return;
   }
   let busy=false,body,nmiWidget=null,nmiLocked=false,lastFingerprint=sessionStorage.getItem('ap-checkout-fingerprint')||'',requestId=sessionStorage.getItem('ap-checkout-id')||crypto.randomUUID();sessionStorage.setItem('ap-checkout-id',requestId);
   const invalidateReview=event=>{if(!busy&&!review.contains(event.target)){nmiWidget?.destroy();nmiWidget=null;nmiLocked=false;review.replaceChildren();estimate.hidden=false;status.textContent='';reviewedQuote=null;if(bulk)button.textContent='Place order';}};
   form.addEventListener('input',invalidateReview);form.addEventListener('change',invalidateReview);
   form.onsubmit=async e=>{e.preventDefault();if(busy||form.dataset.couponPending==='true'||!steps.ready())return;busy=true;button.disabled=true;status.textContent='Calculating your total…';
    let placing=false;
    const availableControls=[...form.elements].filter(control=>!control.disabled);
    const unlock=()=>{busy=false;for(const control of availableControls)control.disabled=false;button.disabled=false;};
    try{
     const d=Object.fromEntries(new FormData(form));const request={kind:'goods',bulk_order:bulk,...(stack?{research_builder_mode:'member_stack'}:{}),items:cart.map(({id,size,qty})=>({id,size,qty})),address:{line1:d.line1,line2:d.line2,city:d.city,region:d.region,postal_code:d.postal_code,country:d.country},research_use:research&&d.research_use==='on',...(cosmetics?{cosmetics_confirmed:d.research_use==='on'&&d.consent==='on'}:{}),name:d.name,organization:d.organization,note:d.note,consent:d.consent==='on',method_id:d.method_id,points:stack?0:Number(d.points||0),credit_cents:stack?0:Math.round(Number(d.credit||0)*100),coupon:bulk||stack?'':form.dataset.appliedCoupon||'',delivery:stack?{shipping:stackShipping,extras:[]}:window.ReadinessUI.selection(form),checkout_version:data.config.version};
     for(const control of form.elements)control.disabled=true;
     const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(request))))).map(x=>x.toString(16).padStart(2,'0')).join('');if(lastFingerprint&&lastFingerprint!==fingerprint){requestId=crypto.randomUUID();sessionStorage.setItem('ap-checkout-id',requestId);}lastFingerprint=fingerprint;sessionStorage.setItem('ap-checkout-fingerprint',fingerprint);
     if(form.querySelector('[name=method_id]:checked')===cryptoRadio&&!request.method_id)throw Error('Select a USDC network.');
     const selected=methods.find(m=>m.id===request.method_id),kind=paymentKind(selected);
     if(!methodAvailable(selected,request.address.country))throw Error('This payment method is unavailable for your destination.');
     body={...request,id:requestId,action:'quote',...(form.dataset.fxQuote?{fx_quote:form.dataset.fxQuote}:{}),...(form.dataset.shippingFxQuote?{shipping_fx_quote:form.dataset.shippingFxQuote}:{})};let q=await api(auth,body);
     if(kind==='crypto'&&q.method_id!=null&&q.method_id!==selected.id)throw Error('Verify the selected USDC network before continuing.');
     if(q.currency!==expectedCurrency(selected))throw Error('Your payment currency could not be verified. Refresh checkout before continuing.');
     if(expectedCurrency(selected)==='CAD'&&!validCadQuote(q))throw Error('Your total could not be verified. Refresh checkout before placing the order.');
     if(bulk&&(!q.quote||typeof q.quote!=='string'||q.currency!==expectedCurrency(selected)||q.request_only===true||bulkTotals.some(key=>!Number.isSafeInteger(q[key])||q[key]<0)))throw Error('Your order total could not be verified. Try placing your order again.');
     if(q.currency==='CAD'){body.fx_quote=q.fx_quote;form.dataset.fxQuote=q.fx_quote;}
     else if(q.shipping_fx_quote){body.shipping_fx_quote=q.shipping_fx_quote;form.dataset.shippingFxQuote=q.shipping_fx_quote;}
     window.ReadinessUI.syncCheckoutPrices?.(form,aside,cart,data,q);
     estimate.hidden=true;review.replaceChildren(summary(q,kind,selected));
     const place=bulk?button:node('button',kind==='interac'?'Place order · '+checkoutMoney(q.total_cents,'CAD'):q.total_cents===0?'Place order using account balance':kind==='card'?'Place order & pay by card':'Place order & pay with crypto');
     if(!bulk){
      review.scrollIntoView({behavior:'auto',block:'nearest'});status.textContent=kind==='interac'?'Place your order to see the Interac payment details.':'Review the final total, then place your order.';
      place.type='button';place.className='ap-button';review.append(place);
      if(kind==='card'&&q.total_cents>0){
       const note=node('p',selected.native_provider==='pure_gateway'?cardPageNotice:'The payment provider displays its fees, conversion rate and final charge before you pay. Identity verification and country or device restrictions may apply.');
       note.className='dc-note';review.append(note);
      }
     }
     const placeOrder=async()=>{busy=true;place.disabled=true;button.disabled=true;for(const x of form.elements)x.disabled=true;status.textContent='Saving your order. Please wait…';
      let savedOrder;
      try{
       if(q.currency==='CAD'&&!bulk){
        status.textContent='Checking your current total…';
        const refreshed=await api(auth,{...body,action:'quote'});
        if(!validCadQuote(refreshed))throw Error('Your total could not be verified. Refresh checkout before placing the order.');
        const changed=['subtotal_cents','discount_cents','shipping_cents','tax_cents','total_cents'].some(key=>refreshed[key]!==q[key])||refreshed.pricing.fx_ppm!==q.pricing.fx_ppm;
        q=refreshed;body.fx_quote=q.fx_quote;form.dataset.fxQuote=q.fx_quote;
        window.ReadinessUI.syncCheckoutPrices?.(form,aside,cart,data,q);
        review.querySelector('.dc-review-summary').replaceWith(summary(q,kind,selected));place.textContent='Place order · '+checkoutMoney(q.total_cents,'CAD');
        if(changed){
         status.textContent='Your price has updated. Review the total above, then choose Place order to continue.';
         place.disabled=false;unlock();return;
        }
       }
       savedOrder=body.id;const result=await api(auth,{...body,action:'place',quote:q.quote});if(result.id!==savedOrder)throw Error('The saved order reference could not be verified.');
       if(selected.native_provider==='pure_gateway'&&q.total_cents>0)verifyCardOrder(result,q,selected);
       if(kind==='crypto'&&(result.currency!=null&&result.currency!=='USD'||result.total_cents!=null&&result.total_cents!==q.total_cents||
          result.method_id!=null&&result.method_id!==selected.id||result.request_only===true||result.manual_transfer===true))
        throw Error('The saved order does not match the USDC quote. Check its status before trying again.');
       if(kind==='interac'&&(result.currency!=='CAD'||result.manual_transfer!==true||result.total_cents!==q.total_cents||result.request_only===true||result.status!=='accepted'&&!(result.replayed===true&&['paid','processing','shipped','delivered','void','refunded'].includes(result.status))))throw Error('The Interac order could not be verified. Check its status before trying again.');
       window.PurePurchase?.begin(result.id, body.coupon);
       let next='/account/purchases?id='+encodeURIComponent(result.id);
       if(kind==='interac')status.textContent='Your order is saved. Opening Interac payment details…';
       else if(q.total_cents>0){
        status.textContent=kind==='card'?'Opening secure card payment…':'Opening USDC wallet payment…';
        const payment=await openHostedPayment(auth,result.id,q.total_cents,q.currency,selected,{country:body.address.country});
        next=payment.paid?'/pay.html?invoice='+encodeURIComponent(result.id):payment.url;
       }
       sessionStorage.removeItem('ap-checkout-id');sessionStorage.removeItem('ap-checkout-fingerprint');
       if(!['void','refunded'].includes(result.status)){if(stack){}else if(bulk){const current=window.AltaStore.normalizeLines(window.AltaStore.read('ap-bulk-draft-v2',[]),{bulk:true});if(JSON.stringify(current.map(({id,size,qty})=>({id,size,qty})))===JSON.stringify(body.items))localStorage.removeItem('ap-bulk-draft-v2');}else{const current=window.AltaStore?.cart||[];if(JSON.stringify(current.map(({id,size,qty})=>({id,size,qty})))===JSON.stringify(body.items)){localStorage.removeItem('pp-cart');}}}
       location.assign(next);
      }catch(err){
       status.replaceChildren();
       if(savedOrder){
        status.append(node('span','Your order reference is '+savedOrder+'. '+err.message+' Check its status before starting another order.'));
        status.append(document.createTextNode(' '));
        status.append(link('Check order status','/account/purchases?id='+encodeURIComponent(savedOrder)));
        place.textContent='CHECK ORDER STATUS';place.disabled=true;
        return;
       }else status.textContent=err.message+' Your checkout reference is '+requestId+'.';
       place.disabled=false;unlock();
      }
     };
     if(!bulk){place.onclick=()=>{if(!busy)return placeOrder();};return;}
     const previous=reviewedQuote||visibleEstimate;
     reviewedQuote=q;
     if(!sameBulkQuote(previous,q)){
      place.textContent='Place order · '+confirmationMoney(q,selected);
      status.textContent=previous?'Your '+(kind==='interac'?'price':'order total')+' has updated. Review the total above, then choose Place order to continue.':'Review the total above, then choose Place order to continue.';
      review.scrollIntoView({behavior:'auto',block:'nearest'});
      return;
     }
     placing=true;await placeOrder();
    }catch(err){status.textContent=err.message;}finally{if(!placing)unlock();}
   };
  }catch(e){root.replaceChildren(node('p',e.message));}
 }
 function shipmentCertificates(order){
  if(!['shipped','delivered'].includes(order.status)||!order.coas?.length)return null;
  const groups=new Map();
  for(const certificate of order.coas){
   let url;
   try{url=new URL(certificate.verification_url);}catch{continue;}
   if(url.protocol!=='https:'||url.username||url.password)continue;
   const key=certificate.variant_key;
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push({lot:certificate.lot_number,report:certificate.report_id,url:url.href});
  }
  if(!groups.size)return null;
  const section=node('section');section.className='dc-shipment-certificates';
  section.append(node('h3','Certificates for this shipment'));
  for(const [key,reports] of groups){
   const shipped=order.shipments?.find(item=>item.variant_key===key);
   const requested=order.request_data?.items?.find(item=>item.id+'|'+item.size===key);
   const product=shipped||requested;
   const group=node('div');group.className='dc-shipment-certificate-group';
   if(product?.name){
    const title=node('h4',[product.name,product.size].filter(Boolean).join(' · '));group.append(title);
   }
   if(Number.isSafeInteger(shipped?.qty)&&shipped.qty>0){
    const bonus=shipped.bogo_free_qty;
    const quantity=shipped.qty+' shipped'+(Number.isSafeInteger(bonus)&&bonus>0&&bonus<=shipped.qty?' ('+bonus+' free)':'');
    group.append(node('small',quantity));
   }
   const list=node('ul');
   for(const report of reports){
    const row=node('li'),link=node('a','Lot '+report.lot+' · '+report.report);
    link.href=report.url;link.target='_blank';link.rel='noopener noreferrer';
    row.append(link);list.append(row);
   }
   group.append(list);section.append(group);
  }
  return section;
 }
 async function orders(root,auth,user,options={}){
  root.replaceChildren(node('p','Loading orders…'));
  const recordMoney=(value,currency)=>{const code=String(currency||'USD').toUpperCase();return money(value,code)+(code==='USD'?' USD':'');};
  const compact=id=>'AP'+String(id||'').replace(/-/g,'').slice(0,10).toUpperCase();
  const state=s=>({accepted:'Awaiting payment',paid:'Paid',processing:'Processing',shipped:'Shipped',delivered:'Delivered',refunded:'Refunded',void:'Canceled',issued:'Payment pending',requested:'Under review'}[s]||String(s||'Pending'));
  const isInterac=r=>r.request_data?.preferred_payment?.provider_key==='interac'||r.payment_snapshot?.kind==='interac';
  const unconfirmedCard=r=>r.status==='accepted'&&!r.cancellation_status&&r.card_payment_unconfirmed===true;
  const orderState=r=>r.cancellation_status==='pending'?'Cancellation pending':r.cancellation_status==='review'?'Cancellation needs payment review':unconfirmedCard(r)?'Card payment unconfirmed':isInterac(r)?({requested:'Order under review',issued:'Order total ready',accepted:'Awaiting Interac payment'}[r.status]||state(r.status)):state(r.status);
  function interacDetails(r){
   const box=node('section');box.className='dc-interac-invoice';box.setAttribute('aria-label','Interac payment');
   if(r.status==='requested'){
    box.append(node('h3','Your order is being prepared'),node('p','PURE is confirming your order, delivery and tax. Your final total will appear here for you to confirm before payment. No payment is due yet.'));
    return box;
   }
   if(r.currency!=='CAD'||!Number.isSafeInteger(r.total_cents)||r.total_cents<=0){box.append(node('p',r.status==='void'?'This order was canceled. No payment is due.':r.status==='refunded'?'This order was refunded. No payment is due.':'Your order total is unavailable. Contact support before sending payment.'));return box;}
   box.append(node('h3','Order total'));
   const totals=node('div');totals.className='dc-totals';
   for(const [label,value] of [['Subtotal',r.subtotal_cents],['Discount',-r.discount_cents],['Delivery',r.shipping_cents],['Tax',r.tax_cents],['Total',r.total_cents]]){
    if(!Number.isSafeInteger(value)||label==='Discount'&&!value)continue;
    const row=node('div');row.className='dc-total-row'+(label==='Total'?' dc-due':'');row.append(node('span',label),node('strong',money(value,'CAD')));totals.append(row);
   }
   box.append(totals);
   const taxReview=r.pricing?.delivery_tax;
   if(taxReview?.seller_name)box.append(node('p','Seller: '+taxReview.seller_name));
   if(taxReview?.tax_basis)box.append(node('p','Tax treatment: '+taxReview.tax_basis));
   for(const tax of taxReview?.taxes||[]){
    box.append(node('p',tax.label+' '+(tax.rate_ppm/10000)+'%: '+money(tax.amount_cents,'CAD')+' · Registration / authority: '+tax.registration_number));
   }
   const delivery=taxReview?.delivery;
   if(delivery){
    box.append(node('p','Delivery: '+delivery.carrier+' · '+delivery.service+'. Handling: up to '+delivery.handling_max_days+' business days. Estimated transit: '+delivery.transit_min_days+'–'+delivery.transit_max_days+' business days after dispatch.'));
    if(delivery.duties&&delivery.duties!=='domestic')box.append(node('p',(delivery.duties==='seller'?'PURE':'The customer')+' handles import duties, taxes and brokerage.'));
   }
   const expires=Date.parse(r.expires_at),current=r.payable&&Number.isFinite(expires)&&expires>Date.now()&&!r.cancellation_status;
   if(Number.isFinite(expires))box.append(node('p',(expires>Date.now()?'Payment deadline: ':'Payment deadline passed: ')+new Date(expires).toLocaleString()+'.'));
   if(r.status==='issued'&&current){
    box.append(node('p','Review the final total and delivery details. Confirm your order to view payment instructions. This confirmation does not send money.'));
    const label=node('label');label.className='ap-checkbox-label dc-invoice-accept';const consent=node('input');consent.type='checkbox';consent.name='confirm_cad_order';
    const copy=node('span','I agree to this order total and the '),terms=node('a','commercial terms');terms.href='/commercial-terms.html';terms.target='_blank';terms.rel='noopener';copy.append(terms,document.createTextNode('.'));label.append(consent,copy);
    const accept=node('button','Confirm order & view payment details');accept.type='button';accept.className='ap-button';const out=node('p');out.setAttribute('role','status');out.setAttribute('aria-live','polite');
    accept.onclick=async()=>{
     if(!consent.checked){out.textContent='Confirm the final amount first.';return;}
     accept.disabled=true;consent.disabled=true;out.textContent='Confirming your order…';
     try{await api(auth,{action:'accept',id:r.id,version:r.version,terms_version:r.terms_version,consent:true},'orders');await orders(root,auth,user,options);}
     catch(error){out.textContent=error.message;accept.disabled=false;consent.disabled=false;}
    };
    box.append(label,accept,out);
   }else if(r.status==='accepted'&&current&&r.payment_snapshot?.kind==='interac'&&(!r.payment_snapshot.currency||r.payment_snapshot.currency==='CAD')){
    const method=r.payment_snapshot;box.append(node('h3','Pay by Interac e-Transfer'),node('p','Payee: '+method.payee));
    const instructions=node('pre',method.instructions);instructions.className='dc-invoice-instructions';box.append(instructions);
    const reference=node('p','Order reference: '+(method.payment_reference||'INV-'+r.id.toUpperCase()));reference.className='dc-invoice-reference';box.append(reference,node('p','Send the exact total above before the payment deadline. Payment is pending until PURE verifies receipt in its bank account. Your order remains unpaid until that confirmation.'));
   }else if(['issued','accepted'].includes(r.status))box.append(node('p','Payment instructions are unavailable. Do not send payment. Contact support about this order.'));
   return box;
  }
  try{
   const query=new URLSearchParams(location.search);
   const data=await api(auth,null,'orders',query.get('id'));root.replaceChildren();
   // The private order-rating form has its own store credit program.
   const reviewURL=!query.has('review') && document.querySelector('meta[name="pure-google-review-url"]')?.content;
   const invoices=(data.invoices||[]).filter(r=>options.view==='tracking'?!!r.tracking_number||r.shipments?.some(s=>s.tracking_number):options.view==='pending'?['accepted','issued','requested'].includes(r.status):true);
   if(!invoices.length)root.append(node('p',options.view==='tracking'?'Tracking appears here when your order ships.':options.view==='pending'?'No orders are awaiting payment.':'No checkout orders yet.'));
   for(const r of invoices){
    if(isInterac(r)) void window.PurePurchase?.confirmed({id:r.id,status:r.status,cents:r.total_cents,currency:r.currency}, true);
    const card=node('article');card.className='ap-panel dc-clean-order';
    const head=node('div');head.className='dc-clean-order-head';
    const left=node('div');left.append(node('h2','Order '+(r.public_order_number||compact(r.id))),node('small',new Date(r.created_at).toLocaleString()));
    const right=node('div');right.className='dc-clean-order-right';right.append(node('strong',isInterac(r)&&!Number.isSafeInteger(r.total_cents)?r.status==='requested'?'Total pending':'Total unavailable':recordMoney(r.total_cents,r.currency)),node('span',orderState(r)));
    head.append(left,right);card.append(head);
    const items=node('div');items.className='dc-clean-items';
    const reviewable=new Set();
    for(const x of r.pricing?.lines||r.request_data?.items||[]){
     const item=node('div');item.append(node('span',(x.name||'Research item')+' · '+(x.size||'')+' × '+(x.qty||1)));
     if(Number.isSafeInteger(x.line_total_cents))item.append(node('strong',recordMoney(x.line_total_cents,r.currency)));
     if(r.status==='delivered' && window.AltaStore?.product?.(x.id) && !reviewable.has(x.id)){
      reviewable.add(x.id);
      item.append(link('Review '+(x.name||'product'),'/account/purchases?product_review='+encodeURIComponent(x.id)));
     }
     items.append(item);
    }if(items.childElementCount)card.append(items);
    const reports=shipmentCertificates(r);
    if(reports)card.append(reports);
    const detail=node('div');detail.className='dc-clean-meta';detail.append(node('span','Payment: '+orderState(r)));
    if(r.tracking_number)detail.append(node('span','Tracking: '+r.tracking_carrier+' '+r.tracking_number));
    if(r.status==='accepted'&&!r.cancellation_status&&!unconfirmedCard(r))detail.append(node('span','Payment required before fulfillment'));
    card.append(detail);
    const actions=node('div');actions.className='dc-clean-actions';
    if(r.status==='delivered' && reviewURL){
     const review=link('Leave an optional Google review',reviewURL);
     review.target='_blank';
     review.rel='noopener noreferrer';
     actions.append(review);
    }
    if(unconfirmedCard(r)){
     actions.append(node('p','We could not confirm your card payment. Do not pay again. If you have not paid, you can request cancellation. For help, contact support@getpurelabs.com with your order number.'));
    }else if(r.request_data?.payment_choice==='per_invoice' && r.status==='accepted' && !r.cancellation_status && Date.parse(r.expires_at)>Date.now()){
     actions.append(link('Pay monthly invoice','/monthly-orders?invoice='+encodeURIComponent(r.id)));
    }else if(isInterac(r))actions.append(interacDetails(r));
    else if(r.status==='accepted'&&!r.cancellation_status&&r.payable&&r.payment_snapshot){
     const m=r.payment_snapshot;
     if(m.payment_url)actions.append(link('Pay securely',m.payment_url));
     else{actions.append(node('p',m.label+' · '+m.payee));const i=node('pre',m.instructions);i.style.whiteSpace='pre-wrap';actions.append(i);}
    }else if(r.status==='accepted'&&!r.cancellation_status&&!r.payable)actions.append(node('p','Payment unavailable. Contact support or cancel this unpaid order.'));
    if(r.cancellation_status==='pending')actions.append(node('p',r.card_cancellation_pending?'Cancellation requested. Do not send payment. Your order is on hold while we check the card payment. Contact support@getpurelabs.com with your order number if you need help.':'Cancellation requested. Do not send payment. We will finish canceling automatically once the wallet authorization expires and we confirm no payment arrived.'));
    if(r.cancellation_status==='review')actions.append(node('p','A crypto payment arrived after cancellation was requested. Your order is on hold. Contact support@getpurelabs.com with this order number so we can review the payment.'));
    if(r.checkout_version&&r.status==='accepted'&&r.cancellation_status!=='review'){
     const cancel=node('button',r.cancellation_status==='pending'?'Check cancellation':'Cancel order'),out=node('p');cancel.type='button';cancel.className='ap-button ap-button-secondary';out.setAttribute('role','status');out.className='dc-cancel-feedback';
     cancel.onclick=async()=>{
      if(!r.cancellation_status&&!window.confirm('Cancel '+(r.public_order_number||compact(r.id))+'? Only continue if you have not paid. Any issued payment link may remain valid; do not use it after cancellation.'))return;
      cancel.disabled=true;try{const response=await api(auth,{action:'cancel',id:r.id,no_payment_sent:true});if(response.status!=='void'&&!['pending','review'].includes(response.cancellation_status))throw Error('Cancellation not confirmed.');await orders(root,auth,user,options);}catch(e){out.textContent=e.message;cancel.disabled=false;}
     };actions.append(cancel,out);
    }
    if(r.status==='void')actions.append(node('p','This order was canceled. No refund was automatically issued.'));
    card.append(actions);root.append(card);
   }
  }catch(e){root.replaceChildren(node('p',e.message));}
 }
 async function balance(root,auth,path){return window.ReadinessUI.balance(root,auth,path);}
 async function overview(root,auth,user){return window.ReadinessUI.overview(root,auth,user);}
 window.DirectCheckout={visitorCurrency,expectedCurrency,currencyLabel,methodForVisit,api,checkout,orders,balance,overview,openHostedPayment,paymentKind,methodAvailable,gatewayPaymentUrl,usdcNetwork,usdcNetworkOptions,displayCurrency,displayMoney,paymentDisclosure,confirmationMoney,cardPageNotice,verifyCardOrder};
})();
