'use strict';

// The Next export replaces the homepage that the metadata publishing step
// previously tagged. Restore the same consent-aware loader, once, on the
// final homepage document. Its URL allowlist still excludes cart, checkout
// and other private routes even when they share this document.
function restoreHomeAnalytics(doc) {
  const src = '/marketing-analytics.js';
  for (const node of doc.querySelectorAll('script[src]')) {
    if (node.getAttribute('src').split(/[?#]/,1)[0] === src) node.remove();
  }
  const loader = doc.createElement('script');
  loader.defer = true;
  loader.setAttribute('src', src);
  doc.head.append(loader);
}

module.exports = {restoreHomeAnalytics};
