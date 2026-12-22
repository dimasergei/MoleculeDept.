'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const {researchFeed, journalRoutes, activityRoute} = require('../redesign/integration/guide-consolidation.cjs');
const origin = 'https://getpurelabs.com';
// First RSS assembly, independent of the articles' editorial dates.
const firstIncluded = 'Tue, 22 Dec 2026 07:35:19 GMT';

function published(out, route) {
  const file = path.join(out, route === activityRoute ? route : route + '.html');
  if (!fs.existsSync(file)) return null;
  const dom = new JSDOM(fs.readFileSync(file, 'utf8'));
  try {
    const doc = dom.window.document;
    const title = doc.querySelector('h1')?.textContent.trim();
    const description = doc.querySelector('meta[name="description"]')?.content.trim();
    if (!title || !description || doc.querySelector('link[rel="canonical"]')?.href !== origin + route ||
        [...doc.querySelectorAll('meta[name="robots" i]')].some(meta => /\b(?:noindex|none)\b/i.test(meta.content))) return null;
    if (route === activityRoute) {
      if (!doc.querySelector('main fieldset') || !doc.querySelector('main table tbody tr')) return null;
    } else if (!doc.querySelector('main article li[id^="source-"] a[href^="https://"]')) return null;
    return {route, title, description, firstIncluded};
  } finally { dom.window.close(); }
}

function publish(out) {
  const file = path.join(out, 'research-guides.xml');
  const sitemap = new JSDOM(fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8'), {contentType:'application/xml'});
  const indexed = new Set([...sitemap.window.document.querySelectorAll('url > loc')].map(node => node.textContent.trim()));
  sitemap.window.close();
  const routes = [...journalRoutes.filter(route => indexed.has(origin + route)), activityRoute];
  const resources = routes.map(route => published(out, route)).filter(Boolean);
  const feed = researchFeed(fs.readFileSync(file, 'utf8'), [], resources);
  fs.writeFileSync(file, feed.xml);
}

module.exports = {publish};
