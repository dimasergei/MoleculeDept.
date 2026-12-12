'use strict';

// Public documents and form responses share the storefront's text-page controls.
// A normal link also works for a visitor arriving directly from a search engine.
const header = `<header class="plain-top">
  <a href="/" aria-label="Go back" data-plain-back><svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg></a>
  <a href="/cart" aria-label="Open checkout" data-plain-bag><span aria-hidden="true"></span><svg aria-hidden="true" width="14" height="16" viewBox="0 0 14 16" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 5V4a3 3 0 0 1 6 0v1"/><rect x="1" y="5" width="12" height="10" rx="2"/></svg></a>
</header>`;
const footer = `<footer class="plain-footer">
  <nav aria-label="Customer service">
    <a href="/customer-care">Customer Care</a><a href="/store-terms">Terms</a><a href="/store-privacy">Privacy</a>
    <a href="/privacy-choices">Do Not Sell or Share My Personal Information</a>
  </nav>
</footer>`;

function page(title, mainHTML) {
  const escaped = title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escaped}</title><link rel="stylesheet" href="/assets/plain-store.css"><script defer src="/assets/plain-store.js"></script></head><body>${header}<main>${mainHTML}</main>${footer}</body></html>`;
}
module.exports = {header, footer, page};
