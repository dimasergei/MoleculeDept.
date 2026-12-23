'use strict';
const {JSDOM}=require('jsdom');
const colors=[['ocean','Ocean','#1574ca'],['iris','Iris','#8950cf'],['ruby','Ruby','#c71c36'],['graphite','Graphite','#393b43']];
const signIn='/account/login?returnTo='+encodeURIComponent('/gift-cards?cards=1');
const arrow='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>';
const art='<div class="gc-art" data-design="ocean" aria-hidden="true"><svg viewBox="0 0 30 27" aria-hidden="true"><use href="#PureMark"/></svg></div>';
const email='<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="3"/><path d="m3 7 8.1 6.4q.9.7 1.8 0L21 7"/></svg>';
const field=(key,label,opts='')=>`<label class="gc-field"><input name="${key}" placeholder=" " ${opts}><span>${label}</span></label>`;
const radio=(key,value,label,checked=false)=>`<label><input type="radio" name="${key}" value="${value}" ${checked?'checked':''}><span>${label}</span></label>`;
function page(){
 return `<div class="gc-nav"><div><a href="/gifts">Gifts</a><nav aria-label="Gift cards"><a href="#gc-faq">How it works</a><a href="#gift-card-account">My gift cards ${arrow}</a></nav></div></div>
 <div class="gc-wrap">
 <section id="gc-result" hidden aria-live="polite" tabindex="-1"></section>
 <header class="gc-title"><h1>Pure Gift Card</h1><p>Choose a design, add a note and send it by email.</p></header>
 <div class="gc-builder">
  <figure class="gc-showcase">
    <div class="gc-studio">${art}</div>
    <figcaption>${email} <span>Delivered by email</span></figcaption>
  </figure>
  <form id="gc-form" autocomplete="off" method="post">
   <fieldset><legend>Design. <span id="gc-color">Ocean</span></legend>
    <div class="gc-swatches">${colors.map(([id,name,color],i)=>radio('design',id,`<i style="--swatch:${color}" title="${name}" aria-hidden="true"></i><b>${name}</b>`,!i)).join('')}</div>
   </fieldset>
   <fieldset><legend>Amount. <span>Choose in USD.</span></legend>
    <div class="gc-grid">${[25,50,100,250,500].map(n=>radio('amount',n,'$'+n,n===100)).join('')}${radio('amount','custom','Other')}</div>
    <div id="gc-custom" hidden>${field('custom','Amount ($25 to $1,000 USD)','inputmode="decimal" disabled required type="number" min="25" max="1000" step="0.01"')}</div>
   </fieldset>
   <fieldset><legend>Delivery. <span>Who’s it for?</span></legend>
    <div class="gc-grid gc-pair">${radio('mode','gift','Someone else',true)}${radio('mode','self','Myself')}</div>
    <div id="gc-recipient">
     ${field('recipient','Recipient’s name (optional)','maxlength="80"')}
     ${field('recipient_email','Recipient’s email','required type="email" maxlength="254" autocapitalize="off"')}
     ${field('confirm_email','Confirm email','required type="email" maxlength="254" autocapitalize="off"')}
     <label class="gc-field"><textarea placeholder=" " name="note" rows="3" maxlength="250"></textarea><span>Message (optional)</span></label>
    </div>
    <p class="gc-help" id="gc-self" hidden>We’ll send the gift card to your verified account email.</p>
    <label class="gc-toggle"><input type="checkbox" name="later"> Send on a specific date</label>
    <div id="gc-schedule" hidden>${field('send_date','Delivery date','disabled required type="date"')}<p class="gc-help">Choose a date within 28 days. Delivery dates use UTC.</p></div>
   </fieldset>
   <div class="gc-pay" id="gc-checkout">
    <div class="gc-line"><strong>Total</strong><strong id="gc-total" aria-live="polite">$100 USD</strong></div>
    <p class="gc-help">Paid separately by card. The recipient can claim the full amount as Pure store credit using their verified email.</p>
    <label class="gc-toggle"><input type="checkbox" name="consent" required> <span>I confirm the amount and delivery details.</span></label>
    <button type="submit" class="gc-primary" id="gc-go" disabled>Continue to checkout</button>
    <p class="gc-help" id="gc-status" role="status">Checking payment availability…</p>
    <div id="gc-assist" hidden><button class="gc-link" type="button" id="gc-retry">Try again</button> · <a href="/customer-care">Contact support</a></div>
   </div>
  </form>
 </div></div>
 <section id="gift-card-account"><div class="gc-narrow">
  <div class="gc-line"><h2>My gift cards</h2><button type="button" class="gc-link" id="gc-refresh" hidden>Refresh</button></div>
  <p id="gc-login">Sign in with the email that received the gift to claim it or check a purchase.</p>
  <a class="gc-primary" id="gc-login-link" href="${signIn}">Sign in</a>
  <div id="gc-cards" aria-live="polite"></div>
  <button type="button" id="gc-more" class="gc-link" hidden>Show more</button>
  <a href="/account#rewards-and-credit" id="gc-credit" hidden>View store credit ${arrow}</a>
 </div></section>
 <section class="gc-narrow" id="gc-faq"><h2>How it works.</h2>
 <details><summary>When does the gift arrive?</summary><p>We email the gift after payment is confirmed, or on your selected delivery date if it’s later. Check the recipient’s email before paying. They’ll need that address to claim it.</p></details>
 <details><summary>How do I use a gift card?</summary><p>Open <a href="#gift-card-account">My gift cards</a> and sign in with the recipient’s verified email. Claim the card to add its value to your account. Choose store credit at an eligible USD checkout. Any unused balance stays in your account.</p></details>
 <details><summary>What currency will I pay in?</summary><p>Gift cards are purchased and redeemed in U.S. dollars. If your payment card uses another currency, your bank may apply a conversion rate or fee.</p></details>
 <details><summary>Can I apply a discount?</summary><p>Gift cards are purchased at face value. Discounts and existing store credit can’t be used to buy them.</p></details>
 <p class="gc-support">Need help? <a href="/customer-care">Contact support ${arrow}</a></p>
 </section>`;
}
function generate(home,assets=''){
 const dom=new JSDOM(home);
 try{
  const doc=dom.window.document, main=doc.querySelector('#main');
  main.className='gc-page';main.innerHTML=page();
  doc.querySelector('#series .brand').href='/';
  for(const a of doc.querySelectorAll('a[href="#catalog"]'))a.href='/#catalog';
  for(const el of doc.querySelectorAll('link[rel="preload"][as="image"],link[hreflang],script[type="application/ld+json"],meta[name="twitter:image"],meta[property="og:image"]'))el.remove();
  const url='https://getpurelabs.com/gift-cards',desc='Choose a Pure Gift Card design and amount from $25 to $1,000 USD. Add a message, schedule email delivery or claim a gift you received.';
  doc.title='Pure Gift Card | Send by Email from $25';
  doc.querySelector('link[rel="canonical"]').href=url;
  for(const [k,v] of Object.entries({description:desc,'og:description':desc,'twitter:description':desc,'og:title':doc.title,'twitter:title':doc.title,'og:url':url,'og:image':'https://getpurelabs.com/images/studio/gift-ocean.jpg','twitter:image':'https://getpurelabs.com/images/studio/gift-ocean.jpg'})){
   const attr=k.startsWith('og:')?'property':'name';
   const meta=doc.head.querySelector(`meta[${attr}="${k}"]`)||doc.createElement('meta');
   meta.setAttribute(attr,k);meta.content=v;doc.head.append(meta);
  }
  if(!doc.querySelector('script[src*="supabase-js"]')){
   const sdk=doc.createElement('script');sdk.defer=true;sdk.src='/assets/vendor/supabase.js';doc.head.append(sdk);
  }
  return dom.serialize().replace('</head>',()=>assets+'</head>');
 }finally{dom.window.close()}
}
module.exports={generate};
