'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');

// The initial index predates the storefront export, standalone supplies and
// pack pages. Use the final sitemap so aliases and retired products drop out.
function publish(out) {
  const file = path.join(out, 'assets/pure-design/search-index.json');
  const previous = new Map(JSON.parse(fs.readFileSync(file, 'utf8')).map(row => [row.url, row]));
  const sitemap = new JSDOM(fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8'), {
    contentType: 'application/xml'
  });
  const rows = [];
  try {
    for (const loc of sitemap.window.document.querySelectorAll('url > loc')) {
      const url = new URL(loc.textContent.trim()).pathname;
      // Show one result per item, as in the original search index.
      if (url.startsWith('/ca/product/')) continue;
      if (url !== '/' && !url.startsWith('/product/') && url !== '/shop/supplies') {
        if (!previous.has(url)) throw Error('Missing site search entry for ' + url);
        rows.push(previous.get(url));
        continue;
      }
      const name = url === '/' ? 'index.html' : url === '/shop/supplies'
        ? '__pure_design/pages/shop/supplies/index.html' : url.slice(1) + '.html';
      const page = JSDOM.fragment(fs.readFileSync(path.join(out, name), 'utf8'));
      const title = page.querySelector('h1')?.textContent.trim().replace(/\s+/g, ' ');
      const description = page.querySelector('meta[name="description"]')?.content.trim();
      if (!title || !description) throw Error('Incomplete site search entry for ' + url);
      const type = url.startsWith('/product/') ? 'Product' : 'Collection';
      const keywords = url === '/' ? 'shop catalog' : url.replace(/[/-]/g, ' ').trim();
      rows.push({url, title, description, type, keywords});
    }
  } finally { sitemap.window.close(); }
  fs.writeFileSync(file, JSON.stringify(rows) + '\n');
}

module.exports = {publish};
