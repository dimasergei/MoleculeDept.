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
const shared = ['admin-dashboard.css', 'admin-experience.css', 'admin-violet.css'];
const sheets = {
  marketing: ['admin-dashboard.css', 'admin-marketing.css', 'admin-ui-polish.css', 'admin-experience.css', 'admin-violet.css', 'admin-compact.css', 'admin-marketing-prospects.css', 'admin-workspace-shell.css', 'admin-theme.css'],
  inventory: [...shared, 'admin-inventory.css', 'admin-compact.css', 'admin-workspace-shell.css', 'admin-theme.css'],
  studio: [...shared, 'admin-workspace-shell.css', 'admin-studio.css', 'admin-studio-local.css', 'admin-studio-voice.css', 'admin-studio-browser.css', 'admin-theme.css', 'admin-studio-sidebar.css', 'admin-studio-conversation.css']
};
function mediaMatches(query, width, touch) {
  return query.split(',').some(part => {
    if (/print|prefers-reduced-motion|forced-colors/.test(part)) return false;
    if (/any-pointer:\s*coarse|pointer:\s*coarse/.test(part) && !touch) return false;
    if (/hover:\s*hover/.test(part) && touch) return false;
    const max = part.match(/max-width:\s*(\d+)px/), min = part.match(/min-width:\s*(\d+)px/);
    return (!max || width <= Number(max[1])) && (!min || width >= Number(min[1]));
  });
}
function cascade(page, theme, markup, { width = 1440, touch = false } = {}) {
  const bodyClass = { marketing: 'mk-body', inventory: 'iv-body', studio: 'st-body' }[page];
  const dom = new JSDOM(`<html data-admin-theme="${theme}"><body class="${bodyClass}">${markup}</body></html>`);
  const rules = [];
  for (const file of sheets[page]) {
    const ast = postcss.parse(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));
    ast.walkRules(rule => {
      for (let parent = rule.parent; parent; parent = parent.parent) {
        if (parent.type === 'atrule' && parent.name === 'media' && !mediaMatches(parent.params, width, touch)) return;
        if (parent.type === 'atrule' && /keyframes$/.test(parent.name)) return;
      }
      const parsed = selectors().astSync(rule.selector);
      for (const selector of parsed.nodes) rules.push({ selector: selector.toString(), rank: specificity(selector.nodes), declarations: rule.nodes.filter(node => node.type === 'decl') });
    });
  }
  const cache = new WeakMap();
  function declarations(element) {
    if (cache.has(element)) return cache.get(element);
    const result = new Map();
    for (const rule of rules) {
      let matched = false;
      try { matched = element.matches(rule.selector.replace(/:hover\b/g, '[data-test-hover]')); } catch { /* Unsupported pseudo-elements never match an element. */ }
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

for (const theme of ['light', 'dark']) test(`Inventory and Marketing text remain readable in ${theme} mode`, () => {
  const inventory = cascade('inventory', theme, '<main id="iv-app" class="ap-workspace"><h1 id="heading">Inventory</h1><div class="iv-tabs"><button id="stock" class="iv-tab is-active" aria-selected="true">Stock list</button><button id="activity" class="iv-tab">Activity</button></div></main>');
  for (const id of ['stock', 'activity']) contrast(inventory, id);
  assert.match(inventory.property(inventory.get('heading'), 'font-family'), /Plus Jakarta Sans/);
  assert.match(inventory.property(inventory.get('stock'), 'font-family'), /ui-sans-serif/);
  inventory.close();
  const marketing = cascade('marketing', theme, '<main id="mk-app" class="ap-workspace ap-workspace-marketing"><div class="mk-title"><h1 id="marketing-heading">Marketing</h1><p id="eyebrow" class="mk-eyebrow">Overview</p></div><nav class="ap-marketing-sections"><button id="section-active" class="mk-subtab is-active">Inbox</button><button id="section" class="mk-subtab">Pipeline</button><button id="section-hover" class="mk-subtab" data-test-hover>Reports</button></nav><div class="ap-marketing-panel-container"><section id="mk-panel-pipeline" class="mk-panel"><article class="mk-card"><div class="mk-entry"><p id="message">Hello from a customer</p><small id="message-date">Today</small></div><label id="label">Account</label><span id="status" class="mk-status">Connected</span><button id="danger" class="mk-danger">Disconnect</button></article><div class="mk-metrics"><article><small id="metric">Today</small></article></div><table class="mk-table"><tbody><tr><td><div class="mk-actions"><a id="action" href="#">Contact</a><button id="button">Edit</button></div></td></tr></tbody></table></section></div></main>');
  for (const id of ['label', 'status', 'danger', 'metric', 'action', 'button', 'eyebrow', 'message', 'message-date', 'section-active', 'section', 'section-hover']) contrast(marketing, id);
  assert.equal(marketing.property(marketing.get('label'), 'color-scheme'), theme);
  assert.match(marketing.property(marketing.get('marketing-heading'), 'font-family'), /Archivo/);
  marketing.close();
});

for (const viewport of [{ width: 1440, touch: false }, { width: 390, touch: true }]) test(`Studio uses a black dark canvas and compact accessible workspace at ${viewport.width}px`, () => {
  const studio = cascade('studio', 'dark', '<main id="st-app" class="ap-workspace"><section class="ap-workspace-body" id="canvas"><header class="st-app-header" id="header"></header></section></main><dialog open class="st-dialog"><div class="st-dialog-content"><div class="st-workspace-tabs"><button class="st-button" id="tab" aria-selected="true" aria-pressed="true">Connections</button></div><section id="st-workspace-panel"><div class="st-resource-list"><div class="st-resource-row st-connection-card" id="card"><div class="st-resource-copy"><strong>Account</strong><p>Connected</p></div><div class="st-resource-actions"><button id="edit" class="st-text-button">Edit</button></div></div></div></section></div></dialog>', viewport);
  assert.equal(studio.background(studio.get('canvas')), '#000');
  assert.equal(studio.background(studio.get('header')), '#000');
  for (const id of ['tab', 'edit']) assert.equal(studio.property(studio.get(id), 'min-height'), viewport.touch ? '44px' : '36px');
  assert.equal(studio.property(studio.get('card'), 'padding'), '10px 0');
  studio.close();
});
