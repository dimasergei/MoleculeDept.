'use strict';

const path = require('node:path');
const core = require('./core-readings.json');
const {hubs, destination} = require('./guide-consolidation.cjs');

const ALIASES = Object.freeze({
  '/research-documentation/unit-converter': '/research-tools/unit-conversion',
  '/tools/mass-concentration': '/research-tools/mass-concentration'
});
const CATEGORIES = [
  ['fundamentals', 'Fundamentals'], ['evidence', 'Laboratory evidence'],
  ['records', 'Records and traceability'], ['procurement', 'Research purchasing'],
  ['materials', 'Material reference'], ['comparisons', 'Comparisons'],
  ['tools', 'Laboratory calculators'], ['reference', 'Reference and worksheets']
];
const NATIVE_CATEGORY = {fundamentals: 'fundamentals', analytical: 'evidence', records: 'records', comparisons: 'comparisons'};
const SAVED_CATEGORY = {'Lab reports': 'evidence', Procurement: 'procurement', 'Material reference': 'materials'};
const LAB_SCRIPTS = new Set(['/laboratory-calculations.js', '/research-tools.js']);

function element(document, tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function canonicalPath(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return null;
  const pathname = value.split(/[?#]/)[0];
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
}

function sourceDocument(nativeDocuments, route) {
  return nativeDocuments instanceof Map ? nativeDocuments.get(route) : nativeDocuments?.[route];
}

function loadContent(root) {
  const sourceRoot = typeof root === 'string' ? root : path.resolve(__dirname, '../..');
  return {
    ...require(path.join(sourceRoot, 'lib/research-guides.cjs')),
    ...require(path.join(sourceRoot, 'lib/research-tools.cjs')),
    ...require(path.join(sourceRoot, 'lib/research-glossary.cjs'))
  };
}

function controls(document, id, categories, label, placeholder) {
  const form = element(document, 'form', 'pr-search');
  form.setAttribute('role', 'search');
  form.setAttribute('aria-label', label);
  form.setAttribute('data-pr-controls', '');
  form.hidden = true;
  const field = element(document, 'label', 'pr-search-label', label);
  field.htmlFor = id;
  const input = document.createElement('input');
  Object.assign(input, {id, type: 'search', placeholder, maxLength: 120, autocomplete: 'off'});
  input.setAttribute('data-pr-query', '');
  const reset = element(document, 'button', 'pr-search-reset', 'Clear filters');
  reset.type = 'reset';
  const row = element(document, 'div', 'pr-search-row');
  row.append(input, reset);
  const filters = element(document, 'div', 'pr-filter-list');
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', 'Resource categories');
  for (const [key, title] of [['all', 'All'], ...categories]) {
    const button = element(document, 'button', 'pr-filter', title);
    button.type = 'button';
    button.dataset.prCategory = key;
    button.setAttribute('aria-pressed', String(key === 'all'));
    filters.append(button);
  }
  const status = element(document, 'p', 'pr-result-status');
  status.setAttribute('data-pr-status', '');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  form.append(field, row, filters, status);
  return form;
}

function emptyState(document) {
  const node = element(document, 'p', 'pr-empty', 'No matching resources. Try a broader term or clear the filters.');
  node.setAttribute('data-pr-empty', '');
  node.hidden = true;
  return node;
}

const { editions } = require('./scientific-editions.cjs');

function directoryEntries(content, manifest, topics) {
  const entries = new Map();
  const pages = Array.isArray(manifest) ? manifest : manifest?.pages || [];
  for (const record of pages) {
    const route = canonicalPath(record.clean || record.route);
    if (!route?.startsWith('/research-documentation/')) continue;
    const href = ALIASES[route] || route;
    const edition = editions[route.split('/').at(-1)];
    entries.set(href, {
      href, title: record.heading || String(record.title || '').replace(/\s*\|\s*PURE\s*$/, ''),
      description: edition?.description || record.description || '',
      category: ALIASES[route] ? 'tools' : SAVED_CATEGORY[topics.get(route)] || 'materials',
      kind: ALIASES[route] ? 'calculator' : 'guide', label: ALIASES[route] ? 'Calculator' : 'Guide'
    });
  }
  for (const guide of content.guides) entries.set(guide.route, {
    href: guide.route, title: guide.title, description: guide.summary || guide.description,
    category: NATIVE_CATEGORY[guide.category] || 'materials', kind: 'guide', label: 'Guide'
  });
  for (const tool of content.tools) entries.set(tool.route, {
    href: tool.route, title: tool.title, description: tool.summary || tool.description,
    category: 'tools', kind: 'calculator', label: 'Calculator'
  });
  entries.set(content.glossary.route, {
    href: content.glossary.route, title: content.glossary.title,
    description: content.glossary.summary || content.glossary.description,
    category: 'reference', kind: 'glossary', label: 'Glossary'
  });
  for (const sheet of content.worksheets) entries.set(sheet.html, {
    href: sheet.html, csv: sheet.csv, title: sheet.title, description: sheet.summary,
    category: 'reference', kind: 'worksheet', label: 'Worksheet'
  });
  entries.set('/faq', {
    href: '/faq', title: 'Ordering and research questions',
    description: 'Find answers about ordering, delivery, laboratory reports, units and measurement limits.',
    category: 'reference', kind: 'faq', label: 'FAQs'
  });
  return [...entries.values()].sort((a, b) => a.title.localeCompare(b.title, 'en'));
}

function directoryCard(document, entry) {
  const card = element(document, 'article', 'pr-library-card');
  card.dataset.prEntry = entry.category;
  card.dataset.prKind = entry.kind;
  card.dataset.prSearch = [entry.title, entry.description, entry.label].join(' ');
  const label = element(document, 'p', 'pr-card-kind', entry.label);
  const title = element(document, 'h4');
  const link = element(document, 'a', null, entry.title);
  link.href = destination(entry.href);
  link.setAttribute('data-pr-entry-link', '');
  title.append(link);
  card.append(label, title, element(document, 'p', 'pr-card-description', entry.description));
  if (entry.csv) {
    const download = element(document, 'a', 'pr-card-download', 'Download CSV');
    download.href = entry.csv;
    download.setAttribute('download', '');
    card.append(download);
  }
  return card;
}

function enhanceHub(document, view, content, manifest, topics, photograph) {
  const body = view.querySelector('.guide-body');
  const nativeBrowser = body?.querySelector('[data-resource-browser]');
  if (!body || !nativeBrowser) throw new Error('The current resource hub is missing its curated content.');
  const entries = directoryEntries(content, manifest, topics);
  const presentCategories = CATEGORIES.filter(([key]) => entries.some(entry => entry.category === key));
  body.setAttribute('data-pr-browser', 'library');
  body.dataset.prResourceCount = String(entries.length);
  const oldControls = nativeBrowser.querySelector('[data-resource-controls]');
  oldControls?.remove();
  nativeBrowser.querySelector('[data-resource-empty]')?.remove();
  nativeBrowser.removeAttribute('data-resource-browser');
  nativeBrowser.classList.add('pr-curated');
  nativeBrowser.setAttribute('data-pr-curated', '');
  const start = element(document, 'section', 'pr-core');
  start.id = 'start-here';
  start.tabIndex = -1;
  start.setAttribute('aria-labelledby', 'starting-points');
  const title = element(document, 'h2', null, 'Start here');
  title.id = 'starting-points';
  const intro = element(document, 'p', 'pr-section-intro', 'Choose a comparison, check a supplier report or find a term from a study. Laboratory research only. Not for human or animal use.');
  const grid = element(document, 'div', 'pr-core-grid');
  for (const group of core) {
    const topic = element(document, 'section');
    const heading = element(document, 'h3', null, group.topic);
    heading.id = group.id;
    const links = element(document, 'ul');
    for (const [slug, label] of group.items) {
      const item = element(document, 'li');
      const link = element(document, 'a', null, label);
      link.href = '/research-documentation/' + slug;
      item.append(link);
      links.append(item);
    }
    topic.append(heading, links);
    grid.append(topic);
  }
  const shortcuts = element(document, 'nav', 'pr-quick-links');
  shortcuts.setAttribute('aria-label', 'Go to a research resource');
  for (const [href, label] of [['/coas', 'Look up a report'], ['/research-tools', 'Laboratory calculators'], ['#full-library', 'Full library']]) {
    const link = element(document, 'a', null, label);
    link.href = href;
    shortcuts.append(link);
  }
  start.append(title, intro, shortcuts, grid);
  for (const section of nativeBrowser.querySelectorAll('[data-resource-section]')) {
    if (core.some(group => group.id === section.querySelector('h2')?.id)) {
      section.remove();
      continue;
    }
    const details = element(document, 'details', 'pr-start-group');
    const heading = section.querySelector('h2');
    const summary = element(document, 'summary');
    const name = element(document, 'span', 'pr-start-title', heading?.textContent || 'Resources');
    if (heading?.id) name.id = heading.id;
    const count = section.querySelectorAll('[data-resource-card]').length;
    const number = element(document, 'span', 'pr-start-count', count + ' resources');
    summary.append(name, number);
    heading?.remove();
    details.append(summary);
    while (section.firstChild) details.append(section.firstChild);
    details.open = heading?.id === 'category-tools';
    if (details.querySelector('a[href^="/downloads/research/"]')) {
      details.id = 'worksheets';
      details.open = true;
    }
    section.replaceWith(details);
  }
  const search = controls(document, 'pr-library-query', presentCategories, 'Search the full resource library', 'Search a title, material, report or measurement');
  const overview = element(document, 'div', 'pr-library-overview');
  const guideCount = entries.filter(entry => entry.kind === 'guide').length;
  const coreCount = core.reduce((count, group) => count + group.items.length, 0);
  overview.append(element(document, 'p', 'pr-library-total', coreCount + ' guides · ' + hubs.length + ' reference collections · ' + content.tools.length + ' laboratory calculators'));
  const quick = element(document, 'nav', 'pr-quick-links');
  quick.setAttribute('aria-label', 'Explore the resource library');
  for (const [href, label] of [['#full-library', 'Browse the complete library'], [content.toolCollection.route, 'All calculators'], [content.glossary.route, 'Scientific glossary'], ['/research-guides.xml', 'Research guide RSS']]) {
    const anchor = element(document, 'a', null, label); anchor.href = href; quick.append(anchor);
  }
  overview.append(quick);
  nativeBrowser.before(start, overview, search, emptyState(document));
  const topicsNav = element(document, 'nav', 'pr-collection-list');
  topicsNav.setAttribute('aria-labelledby', 'collection-index');
  const heading = element(document, 'h2', null, 'Reference collections');
  heading.id = 'collection-index';
  topicsNav.append(heading, element(document, 'p', 'pr-section-intro', 'Browse ' + (guideCount - coreCount) + ' readings by topic. Each collection opens with a linked table of contents.'));
  const index = element(document, 'ul');
  for (const hub of hubs) {
    const item = element(document, 'li');
    const link = element(document, 'a', null, hub.title);
    link.href = hub.route;
    item.append(link);
    index.append(item);
  }
  topicsNav.append(index);
  nativeBrowser.append(topicsNav);
  if (photograph) {
    photograph.classList.add('pr-library-photo');
    overview.before(photograph);
  }
  const library = element(document, 'section', 'pr-full-library');
  library.id = 'full-library';
  library.setAttribute('aria-labelledby', 'pr-library-title');
  const libraryTitle = element(document, 'h2', null, 'Browse the complete library');
  libraryTitle.id = 'pr-library-title';
  library.append(libraryTitle, element(document, 'p', 'pr-section-intro', 'Search above or browse by topic. Each link opens the relevant guide, section or tool.'));
  for (const [key, label] of presentCategories) {
    const group = element(document, 'section', 'pr-library-group');
    group.setAttribute('data-pr-group', '');
    const heading = element(document, 'h3', 'pr-group-title', label);
    heading.id = 'pr-topic-' + key;
    group.setAttribute('aria-labelledby', heading.id);
    const grid = element(document, 'div', 'pr-library-grid');
    for (const entry of entries.filter(entry => entry.category === key)) grid.append(directoryCard(document, entry));
    group.append(heading, grid); library.append(group);
  }
  nativeBrowser.after(library);
}

function enhanceFaq(document, view) {
  const content = view.querySelector('.pure-policy-content') || view.querySelector('.pr-native');
  if (!content) return;
  content.setAttribute('data-pr-browser', 'faq');
  const firstHeading = content.querySelector('#ordering-questions');
  const learning = content.querySelector('#learning-questions');
  if (firstHeading && learning && firstHeading.parentNode === learning.parentNode) {
    const group = element(document, 'section', 'pr-faq-group');
    group.setAttribute('data-pr-group', '');
    group.setAttribute('aria-labelledby', firstHeading.id);
    firstHeading.before(group);
    let current = firstHeading;
    while (current && current !== learning) {
      const next = current.nextSibling; group.append(current); current = next;
    }
  }
  learning?.setAttribute('data-pr-group', '');
  for (const details of content.querySelectorAll('details')) details.dataset.prEntry = details.closest('#learning-questions') ? 'research' : 'service';
  const heading = content.querySelector('h1');
  heading?.after(controls(document, 'pr-faq-query', [['service', 'Orders and service'], ['research', 'Research and laboratory records']], 'Search questions', 'Try shipping, report, units or purity'), emptyState(document));
}

function preserveLabScripts(document, nativeDocument) {
  for (const script of nativeDocument.querySelectorAll('script[src]')) {
    const src = script.getAttribute('src');
    if (!LAB_SCRIPTS.has(new URL(src, 'https://getpurelabs.com').pathname)) continue;
    if (![...document.querySelectorAll('script[src]')].some(node => node.getAttribute('src') === src)) document.head.append(document.importNode(script, true));
  }
}

function staticGuideNavigation(document, view) {
  for (const button of view.querySelectorAll('button[data-ed-jump]')) {
    const target = button.getAttribute('data-ed-jump');
    const destination = target && document.getElementById(target);
    if (!destination || !view.contains(destination)) continue;
    const link = element(document, 'a', button.className || null, button.textContent);
    link.href = '#' + target;
    button.replaceWith(link);
  }
}

function transformResources({document, route, nativeDocument, root, manifest, nativeDocuments}) {
  const content = loadContent(root);
  const canonical = ALIASES[route] || route;
  const nativeRoutes = new Set([...content.documentationPages, ...content.toolPages, content.glossary].map(page => page.route));
  const handlesNative = nativeRoutes.has(canonical) || canonical === '/faq';
  const savedGuide = route.startsWith('/research-documentation/');
  if (!handlesNative && !savedGuide) return false;
  const view = document.querySelector('#view');
  if (!view) throw new Error('The redesign shell is missing #view for ' + route);
  view.classList.add('pure-resource-view');
  if (view.dataset.prIntegrated === route) return true;
  const topics = new Map([...view.querySelectorAll('[data-ed-item][data-topic][href]')].map(node => [canonicalPath(node.getAttribute('href')), node.dataset.topic]));
  const photograph = view.querySelector('.reference-library-photo')?.cloneNode(true);
  if (handlesNative) {
    const original = canonical === route ? nativeDocument || sourceDocument(nativeDocuments, canonical) : sourceDocument(nativeDocuments, canonical);
    const nativeMain = original?.querySelector('main');
    if (!nativeMain) throw new Error('Missing current native educational content for ' + canonical);
    const imported = element(document, 'div', 'pr-native');
    if (nativeMain.id && nativeMain.id !== 'view') imported.id = nativeMain.id;
    for (const child of nativeMain.childNodes) imported.append(document.importNode(child, true));
    for (const script of imported.querySelectorAll('script')) script.remove();
    view.replaceChildren(imported);
    view.dataset.prCanonical = canonical;
    for (const table of view.querySelectorAll('.guide-table')) {
      table.tabIndex = 0;
      table.setAttribute('role', 'region');
      table.setAttribute('aria-label', table.querySelector('caption')?.textContent || 'Reference table');
    }
    if (canonical === content.collection.route) enhanceHub(document, view, content, manifest, topics, photograph);
    if (canonical === '/faq') enhanceFaq(document, view);
    preserveLabScripts(document, original);
  } else {
    view.classList.add('pr-saved-guide');
    staticGuideNavigation(document, view);
  }
  if (!document.querySelector('link[rel="alternate"][type="application/rss+xml"]')) {
    const feed = document.createElement('link');
    feed.rel = 'alternate'; feed.type = 'application/rss+xml'; feed.title = 'PURE Research Guides'; feed.href = '/research-guides.xml';
    document.head.append(feed);
  }
  view.dataset.prIntegrated = route;
  return true;
}

module.exports = {transformResources, ALIASES};
