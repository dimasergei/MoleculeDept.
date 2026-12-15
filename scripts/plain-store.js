(() => {
  'use strict';
  const back = document.querySelector('[data-plain-back]');
  const bags = document.querySelectorAll('[data-plain-bag]');
  if (!back || !bags.length) return;
  back.addEventListener('click', event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (document.referrer.startsWith(location.origin + '/') && history.length > 1) {
      event.preventDefault();
      history.back();
    }
  });
  function updateCount() {
    let count = 0;
    try {
      const lines = JSON.parse(localStorage.getItem('pp-cart') || '[]');
      if (Array.isArray(lines)) {
        for (const line of lines) {
          const qty = Number(line?.qty);
          if (Number.isSafeInteger(qty) && qty > 0) count += qty;
        }
      }
    } catch { /* Allow navigation with storage disabled. */ }
    const french=document.documentElement.lang.startsWith('fr');
    const label=french ? 'Ouvrir le panier, ' + count + (count > 1 ? ' articles' : ' article')
      : 'Open checkout, ' + count + (count === 1 ? ' item' : ' items');
    for (const bag of bags) {
      bag.querySelector('span').textContent = count ? String(count) : '';
      bag.setAttribute('aria-label', label);
    }
  }
  for (const event of ['pageshow', 'storage', 'alta:cart', 'pure:cart-change']) {
    window.addEventListener(event, updateCount);
  }
  updateCount();
})();
