(() => {
  'use strict';
  const rows = [...document.querySelectorAll('[data-pack-table] tbody tr')];
  const target = document.querySelector('[data-pack-target]');
  const sizes = new URLSearchParams(location.search).getAll('size');
  const selected = sizes.length===1 && rows.find(row=>row.cells[0].textContent===sizes[0]);
  if (selected && selected.cells[1].hasAttribute('data-pack-usd')) {
    selected.setAttribute('aria-current','true');
    target.href = selected.cells[0].querySelector('a').href;
  }
  const script = document.querySelector('[data-pack-schema]');
  const data = JSON.parse(script.textContent);
  const variants = data.hasVariant || [data];
  const locale = window.AltaLocale;
  function update(){
    const currency = locale?.effectiveCurrency==='CAD' ? 'CAD' : 'USD';
    const money = new Intl.NumberFormat(currency==='CAD'?'en-CA':'en-US',
      {style:'currency',currency,currencyDisplay:'narrowSymbol'});
    for (const [index,row] of rows.entries()) {
      const cell = row.cells[1];
      const offer = variants[index].offers;
      if (!offer) continue;
      const cents = Number(currency==='CAD'?cell.dataset.packCad:cell.dataset.packUsd);
      cell.textContent = money.format(cents/100);
      const count = Number(row.cells[2].dataset.packCount);
      row.cells[2].textContent = count ? money.format(Math.round(cents/count)/100) : '—';
      offer.priceCurrency = currency;
      offer.price = (cents/100).toFixed(2);
    }
    document.querySelector('[data-pack-currency]').textContent = currency;
    script.textContent = JSON.stringify(data).replaceAll('<','\\u003c');
  }
  function start() {
    locale?.onChange?.(update);
    update();
  }
  // The table contains the published cents for both markets. Only country
  // detection must settle, not a separate FX request.
  const ready = locale?.countryReady || locale?.ready;
  if (ready) Promise.resolve(ready).then(start, start);
  else start();
})();
