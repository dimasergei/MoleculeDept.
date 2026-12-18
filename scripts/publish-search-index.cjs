'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const {publishSnippet,topics}=require('./priority-public-snippets.cjs');

// Use the same shortcuts and index order as the empty query in navigation.js.
// Deliver the final list with the page so it never pushes the footer down.
function publishShortcuts(out, rows) {
  const file = path.join(out, '__pure_design/pages/search/index.html');
  const dom = new JSDOM(fs.readFileSync(file, 'utf8'));
  try {
    const doc = dom.window.document;
    const list = doc.querySelector('[data-pure-full-results]');
    const count = doc.querySelector('[data-pure-full-count]');
    if (!list || !count) throw Error('Search results markup missing');
    const routes = new Set(['/', '/research-documentation', '/research-tools', '/coas', '/shipping-policy']);
    const shortcuts = rows.filter(row => routes.has(row.url));
    list.replaceChildren();
    for (const row of shortcuts) {
      const item = doc.createElement('li');
      item.innerHTML = '<a><strong></strong><span></span></a><p></p>';
      item.querySelector('a').href = row.url;
      item.querySelector('strong').textContent = row.title;
      item.querySelector('span').textContent = row.type;
      item.querySelector('p').textContent = row.description;
      list.append(item);
    }
    count.textContent = shortcuts.length + (shortcuts.length === 1 ? ' result' : ' results');
    fs.writeFileSync(file, dom.serialize());
  } finally { dom.window.close(); }
}

// The initial index predates the storefront export, standalone supplies and
// pack pages. Use the final sitemap so aliases and retired products drop out.
function publish(out,routing) {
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
      if (Object.hasOwn(topics,url)){
        routing??=JSON.parse(fs.readFileSync(path.join(__dirname,'../vercel.json'),'utf8'));
        rows.push(publishSnippet(out,url,routing));
        continue;
      }
      if (url !== '/' && !url.startsWith('/product/') && url !== '/shop/supplies' && url !== '/delivery') {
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
      const type = url === '/delivery' ? 'Support' : url.startsWith('/product/') ? 'Product' : 'Collection';
      const keywords = url === '/' ? 'shop catalog' : url.replace(/[/-]/g, ' ').trim();
      rows.push({url, title, description, type, keywords});
    }
  } finally { sitemap.window.close(); }
  publishShortcuts(out, rows);
  fs.writeFileSync(file, JSON.stringify(rows) + '\n');
}

module.exports = {publish};
