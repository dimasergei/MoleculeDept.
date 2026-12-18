/* Shared US product page: keep the existing 21+ entry check for purchase,
   but don't require it to read or select a size. Checkout itself is unchanged. */
(() => {
  'use strict';
  const age=document.getElementById('ap-age-dialog');
  const selector='[data-add-product],[data-quick-add],[data-plain-bag],a[href="/cart"],a[href="/checkout"]';
  const message=document.querySelector('#ap-age-message');
  let marketReady=false, country=null, confirmed=false;
  const accepted=()=>{try{return sessionStorage.getItem('pure-us-age-confirmed')==='1';}catch{return false;}};
  Promise.resolve(window.AltaLocale?.countryReady).then(()=>{
    country=window.AltaLocale?.country;
    marketReady=Boolean(country && country!=='unknown');
  },()=>{});
  document.addEventListener('click',event=>{
    const target=event.target.closest?.('[data-action="age-confirm"]');
    if(age?.contains(target) && country==='US' && age.open && event.isTrusted){
      confirmed=true;
      try{sessionStorage.setItem('pure-us-age-confirmed','1');}catch{}
      return;
    }
    const purchase=event.target.closest?.(selector);
    if(!purchase || (marketReady && (country!=='US'||confirmed||accepted())))return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if(marketReady && country==='US' && age){
      age.open=true;
      const loading=age.querySelector('[data-age-loading]');
      const options=age.querySelector('[data-age-options]');
      const confirm=age.querySelector('[data-action="age-confirm"]');
      if(loading)loading.hidden=true;
      if(options)options.hidden=false;
      if(confirm)confirm.disabled=false;
      if(message)message.textContent='Confirm you meet the 21+ research-use requirement to continue.';
      age.querySelector('[data-action="age-confirm"]')?.focus();
    } else {
      let notice=document.getElementById('pure-us-market-status');
      if(!notice){
        notice=document.createElement('p');notice.id='pure-us-market-status';notice.setAttribute('role','status');
        purchase.insertAdjacentElement('afterend',notice);
      }
      notice.textContent='Your region could not be verified yet. Wait a moment or refresh before trying again.';
    }
  },true);
})();
