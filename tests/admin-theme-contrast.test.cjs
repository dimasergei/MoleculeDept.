'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const postcss = require('postcss');
const selectors = require('postcss-selector-parser');
const values = require('postcss-value-parser');
const { JSDOM } = require('jsdom');

// Resolve the real stylesheet cascade: jsdom alone does not honor selector
// specificity or resolve inherited custom properties in computed styles.
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
function specificity(nodes) {
  const total = [0, 0, 0];
  for (const node of nodes) {
    if (node.type === 'id') total[0]++;
    else if (node.type === 'class' || node.type === 'attribute') total[1]++;
    else if (node.type === 'tag' || node.type === 'pseudo' && node.value.startsWith('::')) total[2]++;
    else if (node.type === 'pseudo' && node.value !== ':where') {
      if ([':is', ':not', ':has'].includes(node.value)) {
        const best = node.nodes.map(item => specificity(item.nodes)).sort(compare).pop() || [0, 0, 0];
        best.forEach((n, i) => { total[i] += n; });
      } else total[1]++;
    }
  }
  return total;
}
// Follow the same linked CSS and final brand injection as the production build.
// A test limited to the source HTML misses the last Archivo override.
function dashboardSheets(page) {
  const markup = fs.readFileSync(path.join(__dirname, '..', 'admin-' + page + '.html'), 'utf8');
  const names = [...markup.matchAll(/<link [^>]*href="\/(admin-[^"?]+\.css)/g)]
    .map(match => match[1]).filter(name => name !== 'admin-violet.css');
  const index = names.indexOf('admin-workspace-shell.css');
  assert.ok(index >= 0, page + ' must include the workspace shell');
  names.splice(index, 0, 'admin-violet.css');
  return [...names, 'pure-brand.css'];
}
const sheetCache = new Map();
function mediaMatches(query, width, touch) {
  return query.split(',').some(part => {
    if (/print|prefers-reduced-motion|forced-colors/.test(part)) return false;
    if (/any-pointer:\s*coarse|pointer:\s*coarse/.test(part) && !touch) return false;
    if (/hover:\s*hover/.test(part) && touch) return false;
    const max = part.match(/max-width:\s*(\d+)px/), min = part.match(/min-width:\s*(\d+)px/);
    return (!max || width <= Number(max[1])) && (!min || width >= Number(min[1]));
  });
}
function cascade(page, theme, markup, { width = 1440, touch = false, native = false } = {}) {
  const bodyClass = { home: 'mk-body home-body', orders: '', marketing: 'mk-body', inventory: 'iv-body', studio: 'st-body' }[page];
  const dom = new JSDOM(`<html data-admin-theme="${theme}"><body class="${bodyClass}">${markup}</body></html>`);
  const rules = [];
  const sheets = dashboardSheets(page);
  if (native) {
    // StudioWebSession injects these styles at document start, before the web theme.
    dom.window.document.documentElement.dataset.pureNative = 'ios';
    sheets.unshift('admin-mobile-app.css');
  }
  for (const file of sheets) {
    const cacheKey = [file, width, touch].join('|');
    if (sheetCache.has(cacheKey)) { rules.push(...sheetCache.get(cacheKey)); continue; }
    const first = rules.length;
    const ast = postcss.parse(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));
    ast.walkRules(rule => {
      for (let parent = rule.parent; parent; parent = parent.parent) {
        if (parent.type === 'atrule' && parent.name === 'media' && !mediaMatches(parent.params, width, touch)) return;
        if (parent.type === 'atrule' && /keyframes$/.test(parent.name)) return;
      }
      if (!rule.nodes.some(node => node.type === 'decl' && /^(?:--|color|background|font-family|outline|padding|min-height|min-width|opacity|box-shadow)/.test(node.prop))) return;
      const parsed = selectors().astSync(rule.selector);
      for (const selector of parsed.nodes) rules.push({ selector: selector.toString(), rank: specificity(selector.nodes), declarations: rule.nodes.filter(node => node.type === 'decl') });
    });
    sheetCache.set(cacheKey, rules.slice(first));
  }
  const cache = new WeakMap();
  function declarations(element) {
    if (cache.has(element)) return cache.get(element);
    const result = new Map();
    for (const rule of rules) {
      let matched = false;
      try { matched = element.matches(rule.selector.replace(/:hover\b/g, '[data-test-hover]').replace(/:focus-visible\b/g, '[data-test-focus]')); } catch { /* Unsupported pseudo-elements never match an element. */ }
      if (!matched) continue;
      for (const declaration of rule.declarations) {
        const prop = declaration.prop === 'background' ? 'background-color' : declaration.prop;
        const candidate = { value: declaration.value, important: !!declaration.important, rank: rule.rank };
        const previous = result.get(prop);
        if (!previous || Number(candidate.important) > Number(previous.important) || candidate.important === previous.important && compare(candidate.rank, previous.rank) >= 0) result.set(prop, candidate);
      }
    }
    cache.set(element, result); return result;
  }
  function property(element, name, depth = 0) {
    if (!element || depth > 30) return '';
    const raw = declarations(element).get(name)?.value;
    if (!raw || raw === 'inherit') return name.startsWith('--') || ['color', 'font-family', 'color-scheme'].includes(name) ? property(element.parentElement, name, depth + 1) : '';
    const ast = values(raw);
    ast.walk(node => {
      if (node.type !== 'function' || node.value !== 'var') return;
      const divider = node.nodes.findIndex(item => item.type === 'div' && item.value === ',');
      const key = values.stringify(divider < 0 ? node.nodes : node.nodes.slice(0, divider)).trim();
      node.type = 'word'; node.value = property(element, key, depth + 1) || (divider < 0 ? '' : values.stringify(node.nodes.slice(divider + 1)).trim()); delete node.nodes;
      return false;
    });
    const resolved = ast.toString();
    return resolved === 'currentColor' ? property(element, 'color', depth + 1) : resolved;
  }
  function background(element) {
    const color = property(element, 'background-color');
    return color && color !== 'transparent' ? color : element.parentElement ? background(element.parentElement) : '#fff';
  }
  const get = id => dom.window.document.getElementById(id);
  return { get, property, background, close: () => dom.window.close() };
}
function luminance(hex) {
  const digits = hex.trim().replace('#', '');
  assert.match(digits, /^(?:[0-9a-f]{3}|[0-9a-f]{6})$/i, `Expected an opaque color, got ${hex}`);
  const normalized = digits.length === 3 ? [...digits].map(char => char + char).join('') : digits;
  const rgb = [0, 2, 4].map(i => parseInt(normalized.slice(i, i + 2), 16) / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4);
  return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
}
function contrast(styles, id) {
  const el = styles.get(id), foreground = styles.property(el, 'color'), background = styles.background(el);
  const a = luminance(foreground), b = luminance(background), ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
  assert.ok(ratio >= 4.5, `${id}: ${foreground} on ${background} has ${ratio.toFixed(2)}:1 contrast`);
}

function checkText(styles, ids) {
  for (const id of ids) {
    assert.ok(styles.get(id), 'missing ' + id);
    contrast(styles, id);
    assert.match(styles.property(styles.get(id), 'font-family'), /^ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif$/, id);
  }
}

for (const theme of ['light', 'dark']) test(`Inventory and Marketing text remain readable in ${theme} mode`, () => {
  const inventory = cascade('inventory', theme, `
    <main id="iv-app" class="ap-workspace">
      <header class="iv-title"><h1 id="heading">Inventory</h1></header>
      <div class="iv-tabs">
        <button id="stock" class="iv-tab is-active" aria-selected="true">Stock list</button>
        <button id="activity" class="iv-tab" aria-selected="false">Activity</button>
        <button id="activity-hover" class="iv-tab" data-test-hover>Activity</button>
        <button id="activity-selected" class="iv-tab" aria-selected="true" data-test-focus>Activity</button>
      </div>
      <button id="add" class="iv-button iv-primary" data-test-hover>New product</button>
      <span id="symbol" class="iv-search-symbol">⌕</span>
      <button id="previous" class="iv-page-button" disabled>Previous</button>
    </main>
    <dialog open class="iv-dialog"><label>Name <span id="optional" class="iv-optional">optional</span></label><p class="iv-adjust-current"><span id="current">Current quantity</span></p></dialog>`);
  checkText(inventory, ['heading', 'stock', 'activity', 'activity-hover', 'activity-selected', 'add', 'previous', 'symbol', 'optional', 'current']);
  assert.notEqual(inventory.background(inventory.get('stock')), inventory.background(inventory.get('activity')));
  assert.equal(inventory.background(inventory.get('stock')), inventory.background(inventory.get('activity-selected')));
  assert.match(inventory.property(inventory.get('activity-selected'), 'outline'), /^2px solid/);
  assert.equal(inventory.property(inventory.get('previous'), 'opacity'), '1');
  inventory.close();
  const marketing = cascade('marketing', theme, `
    <main id="mk-app" class="ap-workspace ap-workspace-marketing">
      <div class="mk-title"><h1 id="marketing-heading">Marketing</h1><p id="eyebrow" class="mk-eyebrow">Overview</p></div>
      <nav class="ap-marketing-sections">
        <button id="section-active" class="mk-subtab is-active">Inbox</button>
        <button id="section" class="mk-subtab">Pipeline</button>
        <button id="section-hover" class="mk-subtab" data-test-hover>Reports</button>
      </nav>
      <div class="ap-marketing-panel-container"><section id="mk-panel-pipeline" class="mk-panel">
        <article class="mk-card">
          <p id="description">Contact attempts</p>
          <div class="mk-entry"><p id="message">Hello from a customer</p><small id="message-date">Today</small></div>
          <label id="label">Account</label><span id="status" class="mk-status">Connected</span>
          <button id="danger" class="mk-danger">Disconnect</button>
          <button class="mk-email-thread" aria-pressed="true"><span id="preview">Selected thread</span></button>
          <button id="submit" class="mk-button" disabled>Send reply</button>
        </article>
        <div class="mk-toolbar"><input id="field" type="search"><button id="filters" class="ap-filter-control" data-test-hover aria-expanded="true">Filters</button></div>
        <div class="mk-metrics"><article><small id="metric">Today</small></article></div>
        <table class="mk-table"><tbody><tr><td id="td"><div class="mk-actions"><a id="action" href="#">Contact</a><button id="button">Edit</button></div></td></tr></tbody></table>
      </section></div>
    </main>
    <dialog open class="mk-dialog"><h2 id="title">Prospect</h2><label id="name">Name</label></dialog>`);
  checkText(marketing, ['marketing-heading', 'description', 'preview', 'submit', 'filters', 'field', 'td', 'name', 'title', 'label', 'status', 'danger', 'metric', 'action', 'button', 'eyebrow', 'message', 'message-date', 'section-active', 'section', 'section-hover']);
  assert.equal(marketing.property(marketing.get('label'), 'color-scheme'), theme);
  assert.equal(marketing.property(marketing.get('submit'), 'opacity'), '1');
  marketing.close();
});

for (const theme of ['light', 'dark']) test(`Home, Orders and account controls use system text and contrast in ${theme}`, () => {
  const home = cascade('home', theme, `
    <main id="home-app" class="ap-workspace">
      <div class="home-title"><h1 id="title">Home</h1><p id="hint">Today</p></div>
      <div class="home-custom-dates"><label id="from">From</label></div>
      <div class="home-segmented"><button id="pressed" aria-pressed="true">Revenue</button></div>
      <div class="home-card"><table class="home-table"><tbody><tr><td id="total">Total</td></tr></tbody></table></div>
    </main>`);
  checkText(home, ['title', 'hint', 'from', 'pressed', 'total']);
  home.close();
  const orders = cascade('orders', theme, `
    <main id="orders-view" class="ap-workspace ap-workspace-orders">
      <aside class="ap-workspace-sidebar"><nav class="ap-primary-nav"><a class="admin-nav-link is-active" id="orders">Orders</a></nav><span id="account" class="ap-account-name">Admin</span></aside>
      <p id="applied-filter-summary">Active orders</p><label id="select" class="select-all">Select visible</label><span id="result-summary">50 orders per page</span>
      <section id="fulfillment-hub">
        <div class="uc-queue-filters"><label id="filter-label">Payment</label></div>
        <div class="uc-order-row is-selected">
          <div class="uc-order-identity"><strong id="number">Order</strong><span id="customer" class="uc-row-customer">Customer</span></div>
          <div class="uc-row-meta"><time id="date">Yesterday</time></div>
          <div class="uc-order-total"><span id="status" class="uc-row-status">Processing</span></div>
        </div>
      </section>
    </main>
    <dialog class="ap-team-dialog" open><button id="manage" class="ap-team-primary">Manage account</button></dialog>`);
  checkText(orders, ['orders', 'account', 'filter-label', 'number', 'customer', 'date', 'status', 'manage', 'applied-filter-summary', 'result-summary', 'select']);
  orders.close();
});

test('Installed Inventory keeps light controls and shows keyboard focus with a saved light web setting', () => {
  const inventory = cascade('inventory', 'light', `
    <main id="iv-app" class="ap-workspace">
      <button id="toggle" class="iv-actions-toggle">More</button>
      <select id="status"><option>In stock</option></select>
    </main>`, { width: 390, touch: true, native: true });
  const toggle = inventory.get('toggle');
  toggle.ownerDocument.documentElement.dataset.adminInputMode = 'keyboard';
  toggle.focus();
  assert.match(inventory.property(toggle, 'outline'), /^2px solid/);
  assert.equal(inventory.property(inventory.get('status'), 'color-scheme'), 'light');
  assert.equal(inventory.background(toggle.ownerDocument.body), '#f6f6f6');
  checkText(inventory, ['status']);
  inventory.close();
});

for (const viewport of [{ width: 1440, touch: false }, { width: 390, touch: true }, { width: 320, touch: true }]) test(`Studio uses a black dark canvas and compact accessible workspace at ${viewport.width}px`, () => {
  const studio = cascade('studio', 'dark', `
    <main id="st-app" class="ap-workspace"><section class="ap-workspace-body" id="canvas"><header class="st-app-header" id="header"></header></section></main>
    <dialog open class="st-dialog"><div class="st-dialog-content">
      <div class="st-workspace-tabs"><button class="st-button" id="tab" aria-selected="true">Connections</button></div>
      <section id="st-workspace-panel">
        <div class="st-resource-list"><div class="st-resource-row st-connection-card" id="card">
          <div class="st-resource-copy"><strong id="owner">Account</strong><p id="state">Connected</p></div>
          <div class="st-resource-actions"><button id="edit" class="st-text-button">Edit</button></div>
        </div></div>
        <button id="new" class="st-button">New task</button>
        <div class="st-resource-actions"><button id="preset" data-test-hover class="st-button st-primary">Add MCP connection</button></div>
      </section>
    </div></dialog>`, viewport);
  assert.equal(studio.background(studio.get('canvas')), '#000');
  assert.equal(studio.background(studio.get('header')), '#000');
  checkText(studio, ['owner', 'state', 'edit', 'new', 'preset']);
  for (const id of ['tab', 'edit', 'new', 'preset']) {
    assert.equal(studio.property(studio.get(id), 'min-height'), viewport.touch ? '44px' : '36px', id);
    if (viewport.touch) assert.equal(studio.property(studio.get(id), 'min-width'), '44px', id);
  }
  assert.equal(studio.property(studio.get('card'), 'padding'), '10px 0');
  studio.close();
});
