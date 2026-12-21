'use strict';
const {JSDOM}=require('jsdom');
const {partner}=require('../../config/conversion.json');
const {affiliateMinimum}=require('../../lib/order-thresholds');
const {publicPriceMarkup}=require('../../lib/public-price-markup.cjs');

const percent=bps=>bps/100+'%';
const price=cents=>publicPriceMarkup(cents,{trimWhole:true});
const first=percent(partner.first_order_bps);
const repeat=percent(partner.repeat_order_bps);
const discount=percent(partner.customer_discount_bps);
const description=`Introduce new research teams to Pure. Earn ${first} on their first qualifying order and ${repeat} on subsequent qualifying orders.`;
const arrow='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>';

// A static edition of the same three facets stays visible without graphics acceleration.
function crystal(){
 return `<figure class="pp-crystal" aria-hidden="true">
  <svg viewBox="-6 -5 42 37" fill="none">
   <defs>
    <linearGradient id="pp-face" x1="0" y1="0" x2=".83" y2=".96">
     <stop stop-color="#a8dcff"/><stop offset=".2" stop-color="#eafaff"/><stop offset=".33" stop-color="#81ccff"/><stop offset=".59" stop-color="#2175e6"/><stop offset=".86" stop-color="#2231aa"/><stop offset="1" stop-color="#7896fd"/>
    </linearGradient>
    <linearGradient id="pp-rim" x2=".15" y2="1">
     <stop stop-color="#3984cf"/><stop offset=".24" stop-color="#0831a3"/><stop offset=".6" stop-color="#71ccff"/><stop offset=".87" stop-color="#0b52de"/><stop offset="1" stop-color="#032290"/>
    </linearGradient>
    <radialGradient id="pp-shade"><stop stop-color="#3963b9" stop-opacity=".2"/><stop offset="1" stop-color="#789adf" stop-opacity="0"/></radialGradient>
   </defs>
   <ellipse cx="13" cy="29" rx="16" ry="1.9" fill="url(#pp-shade)"/>
   <g stroke="#fff" stroke-width=".07" stroke-linejoin="round">
    <path fill="url(#pp-rim)" d="M11 6l1.8-1-5 15L6 21zm11-6 1.8-1-9 27-1.8 1zm8 3 1.8-1-7 21-1.8 1z"/>
    <path fill="#acdfff" d="M5 6l1.8-1h6L11 6ZM16 0l1.8-1h6L22 0Zm8 3 1.8-1h6L30 3z"/>
    <path fill="url(#pp-face)" d="M5 6H11L6 21H0ZM16 0H22L13 27H7ZM24 3H30L23 24H17Z"/>
   </g>
  </svg>
  <canvas hidden></canvas>
 </figure>`;
}

function calculator(){
 const example=Math.max(Math.ceil(affiliateMinimum/100),250);
 return `<section class="pp-demo" id="commission" aria-labelledby="pp-estimate" hidden>
  <div class="pp-wrap">
   <div class="pp-basis">
    <h2 id="pp-estimate">What could you earn?</h2>
    <p>Choose an order type and adjust the amount to estimate your commission in US dollars.</p>
    <p>Use the eligible merchandise total after discounts, points and store credit. Leave out tax, shipping and membership fees.</p>
   </div>
   <div class="pp-calculator">
    <fieldset><legend>Order type</legend>
     <label><input name="pp-kind" type="radio" value="${partner.first_order_bps}" checked><span>First order</span></label>
     <label><input name="pp-kind" type="radio" value="${partner.repeat_order_bps}"><span>Repeat order</span></label>
    </fieldset>
    <div class="pp-row"><label for="pp-total">Eligible merchandise</label><b id="pp-amount">$${example}</b></div>
    <input id="pp-total" type="range" min="${Math.ceil(affiliateMinimum/100)}" max="${example*4}" value="${example}" step="1">
    <div class="pp-result">Estimated commission at <span id="pp-rate">${first}</span>
     <output for="pp-total" aria-label="Estimated commission"></output>
    </div>
    <small>Illustration only. Earnings aren’t guaranteed.</small>
   </div>
  </div>
 </section>`;
}

function page(){
 return `<nav class="pp-nav" aria-label="Partner Program"><div class="pp-wrap">
  <a href="/partner-program">Partner Program</a>
  <a href="#how">How it works</a><a href="/partner-terms">Terms</a>
  <a class="pp-button" href="/account/partner">Dashboard</a>
 </div></nav>
 <section class="pp-hero">
  <div class="pp-wrap">
   <div class="pp-intro">
    <h1>Partner<br>with Pure.</h1>
    <p>${description}</p>
    <div class="pp-actions"><a class="pp-button" href="/account/partner">Join for free</a><a class="pp-link" href="#how">How it works ${arrow}</a></div>
   </div>
   ${crystal()}
  </div>
 </section>
 <section class="pp-wrap pp-steps" id="how">
  <h2>How it works.</h2>
  <ol>
   <li><h3>Join the program.</h3><p>Sign in with a verified Pure account, accept the partner terms and choose a referral code.</p></li>
   <li><h3>Share your link.</h3><p>Give a new research team your link or code for ${discount} off their first qualifying order. Let them know you earn a commission.</p></li>
   <li><h3>Follow your earnings.</h3><p>Track each commission in your dashboard, from the first paid order through delivery and payout.</p></li>
  </ol>
 </section>
 ${calculator()}
 <section class="pp-wrap pp-faq">
  <h2>Common questions.</h2>
  <details><summary>How does Pure track referrals?</summary>
   <p>Pure remembers the first valid partner link for ${partner.cookie_days} days. A new customer’s first qualifying paid order links them to you for future qualifying orders. Self-referrals are excluded.</p></details>
  <details><summary>How does the ${discount} discount work?</summary>
   <p>New customers follow your link or enter your code and sign in at checkout. Their first qualifying order must include at least ${price(affiliateMinimum)} in merchandise after discounts. Only one merchandise offer applies per order. Eligible crypto savings can apply afterward.</p></details>
  <details><summary>Which orders earn commission?</summary>
   <p>You earn ${first} on the first qualifying order and ${repeat} on subsequent qualifying orders. Pure calculates commission on eligible merchandise after discounts, points and store credit, excluding tax, shipping and membership fees. Refunds, voids and recorded chargebacks reverse the associated commission.</p></details>
  <details><summary>When will I get paid?</summary>
   <p>Commission becomes eligible on the first day of the month after delivery (UTC). Pure processes monthly payouts manually once your eligible balance reaches ${price(partner.minimum_payout_cents)}. Smaller balances carry forward. In your Wallet, choose bank transfer or native USDC on Polygon.</p></details>
  <a class="pp-link" href="/partner-terms">Read the Partner Program terms ${arrow}</a>
 </section>
 <section class="pp-end"><div class="pp-wrap">
  <svg width="45" height="41" viewBox="0 0 30 27" aria-hidden="true"><use href="#PureMark"/></svg>
  <h2>Become a Pure Partner.</h2>
  <div class="pp-actions"><a href="/account/partner" class="pp-button">Join for free</a><a class="pp-link" href="/account/partner">Open dashboard ${arrow}</a></div>
  <p>For laboratory research only. Not for human or animal use.</p>
 </div></section>`;
}

function generate(home,assets=''){
 const dom=new JSDOM(home);
 try{
  const doc=dom.window.document,main=doc.querySelector('#main');
  main.className='pp-page';main.innerHTML=page();
  doc.querySelector('#series .brand').href='/';
  for(const link of doc.querySelectorAll('a[href="#catalog"]'))link.href='/#catalog';
  for(const el of doc.querySelectorAll('link[rel="preload"][as="image"],link[hreflang],script[type="application/ld+json"],meta[name="twitter:image"],meta[property="og:image"]'))el.remove();
  const url='https://getpurelabs.com/partner-program';
  doc.title='Pure Partner Program';
  doc.querySelector('link[rel="canonical"]').href=url;
  for(const [key,value] of Object.entries({description,'og:description':description,'twitter:description':description,'og:title':doc.title,'twitter:title':doc.title,'og:url':url})){
   const attr=key.startsWith('og:')?'property':'name';
   const meta=doc.head.querySelector(`meta[${attr}="${key}"]`)||doc.createElement('meta');
   meta.setAttribute(attr,key);meta.content=value;doc.head.append(meta);
  }
  return dom.serialize().replace('</head>',()=>assets+'</head>');
 }finally{dom.window.close()}
}
module.exports={generate};
