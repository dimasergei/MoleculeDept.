'use strict';
// Keep drawing data out of the picture-led storefront documents. Printed
// lettering goes to a cached SVG sprite, repeated icons are defined once per
// page, and definitions that a page never uses are dropped. Colors, sizes,
// classes and accessible names stay on the page.
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');

const pages = /^(?:index\.html|gifts\.html|journal(?:\/index)?\.html|series\/[\w-]+\.html|product\/[\w-]+-capsules\.html)$/;
const minimum = 100;
const ns = 'http://www.w3.org/2000/svg';
// Paint servers resolve in the document that names them.
const paint = /url\(/;

// Move long outlines into the sprite.
function outlines(doc, sprite) {
  for (const path of doc.querySelectorAll('svg path[d]')) {
    const d = path.getAttribute('d');
    if (d.length < minimum || path.id || path.children.length || path.closest('defs,clipPath,mask,symbol')) continue;
    if ([...path.attributes].some(a => paint.test(a.value))) continue;
    const use = doc.createElementNS(ns, 'use');
    for (const {name, value} of path.attributes) if (name !== 'd') use.setAttribute(name, value);
    use.setAttribute('href', sprite(d));
    path.replaceWith(use);
  }
}

// The outline and name on a package never change. Its last line shows the
// selected amount, so that element stays separate for the size controls.
// Pages without a size control need only the amount they show.
function labels(doc, sizes, group) {
  for (const svg of doc.querySelectorAll('svg[data-catalog-ink]')) {
    if (!sizes) for (const node of svg.querySelectorAll('[data-printed-size][display="none"]')) node.remove();
    const fixed = [...svg.children].filter((node, i, all) => !sizes || i < all.length - 1 && !node.hasAttribute('data-printed-size'));
    if (fixed.length < 2 || fixed.some(node => node.localName !== 'use' || node.children.length)) continue;
    const use = doc.createElementNS(ns, 'use');
    use.setAttribute('href', group(fixed.map(attributes)));
    fixed[0].before(use);
    for (const node of fixed) node.remove();
  }
}

const sizing = new Set(['class','width','height','aria-hidden','style','hidden','role','aria-label','focusable']);
function icons(doc) {
  const found = new Map();
  for (const svg of doc.querySelectorAll('svg[viewBox][aria-hidden="true"]')) {
    if (svg.querySelector('[id],use,title,[class]') || svg.closest('template') || svg.outerHTML.length < 150) continue;
    if ([...svg.attributes].some(a => a.name.startsWith('data-'))) continue;
    const key = svg.outerHTML;
    if (!found.has(key)) found.set(key, []);
    found.get(key).push(svg);
  }
  const body = [];
  for (const list of found.values()) {
    if (list.length < 3) continue;
    const id = 'icon-' + body.length;
    const symbol = doc.createElementNS(ns, 'symbol');
    symbol.id = id;
    for (const {name, value} of list[0].attributes) if (!sizing.has(name) && name !== 'xmlns') symbol.setAttribute(name, value);
    symbol.innerHTML = list[0].innerHTML;
    body.push(symbol);
    for (const svg of list) {
      for (const {name} of [...svg.attributes]) if (!sizing.has(name)) svg.removeAttribute(name);
      const use = doc.createElementNS(ns, 'use');
      use.setAttribute('href', '#' + id);
      svg.replaceChildren(use);
    }
  }
  if (!body.length) return;
  const holder = doc.createElementNS(ns, 'svg');
  holder.setAttribute('width', '0');
  holder.setAttribute('height', '0');
  holder.setAttribute('style', 'position:absolute');
  holder.setAttribute('aria-hidden', 'true');
  holder.append(...body);
  doc.body.append(holder);
}

// A definition stays when anything in the page or the shared scripts and
// styles names it.
function definitions(doc, code) {
  for (let again = true; again;) {
    again = false;
    const markup = doc.documentElement.outerHTML;
    for (const node of doc.querySelectorAll('svg > defs > [id]')) {
      const id = node.id;
      if (markup.includes('#' + id + ')') || markup.includes('"#' + id + '"') || code.includes(id)) continue;
      node.remove();
      again = true;
    }
  }
}

function text(html) {
  return html.replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().length;
}
const ratio = html => text(html) / html.length;

const attributes = node => [...node.attributes].map(a => [a.name, a.value]);
const write = (tag, list) => '<' + tag + list.map(([k, v]) => ' ' + k + '="' +
  v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;') + '"').join('') + '/>';

// Defaults and repeats that the browser already assumes.
function tidy(doc, code) {
  for (const node of doc.querySelectorAll('[aria-hidden="true"] [aria-hidden="true"]')) node.removeAttribute('aria-hidden');
  for (const svg of doc.querySelectorAll('svg[xmlns]')) svg.removeAttribute('xmlns');
  for (const node of doc.querySelectorAll('svg [class=""]')) node.removeAttribute('class');
  for (const image of doc.querySelectorAll('img[loading="lazy"][decoding="async"]')) image.removeAttribute('decoding');
  // The title beside it holds the same printed name.
  if (!/data-print\b|dataset\.print\b/.test(code)) for (const node of doc.querySelectorAll('svg [data-print]')) {
    if (node.querySelector(':scope > title')?.textContent === node.dataset.print) node.removeAttribute('data-print');
  }
  const round = value => value.replace(/-?\d+\.\d{4,}(?:e-?\d+)?/g, n => String(Number(Number(n).toFixed(3))));
  for (const node of doc.querySelectorAll('svg ellipse, svg [transform]')) {
    for (const name of ['cx', 'cy', 'rx', 'ry', 'transform']) {
      let value = node.getAttribute(name);
      if (value === null) continue;
      value = round(value);
      if (name === 'transform') value = value.replace(/ ?rotate\(0\)/g, '').replace(/ ?scale\(1\)/g, '').trim();
      if (value) node.setAttribute(name, value); else node.removeAttribute(name);
    }
  }
}

// Source indentation between elements has no effect on the layout, and empty
// attributes and childless drawing elements have shorter equivalents.
function minify(html) {
  return html.split(/(<(?:script|style|pre|textarea)\b[\s\S]*?<\/(?:script|style|pre|textarea)>)/i)
    .map((part, i) => i % 2 ? part : part.replace(/\s*\n\s*/g, '\n')
      .replace(/<[a-z][^\s>]*(?:\s+[^\s=>]+(?:="[^"]*")?)*\s*>/gi, tag => tag.replace(/="[^"]*"/g, value => value === '=""' ? '' : value))
      .replace(/<(use|path|rect|circle|ellipse|stop|image)\b([^>]*)><\/\1>/g, '<$1$2/>')).join('');
}

// `read` returns a published file and `save` stores one and returns its address.
function compact(files, {code, read, save}) {
  const outlined = new Map();
  const outline = href => {
    const [url, id] = href.split('#');
    if (!outlined.has(url)) {
      const sprite = new JSDOM(read(url), {contentType:'image/svg+xml'}).window.document;
      outlined.set(url, new Map([...sprite.querySelectorAll('path[id]')].map(p => [p.id, p.getAttribute('d')])));
    }
    const d = outlined.get(url).get(id);
    assert(d, 'Missing package outline ' + href);
    return d;
  };
  return files.map(({file, html}) => {
    const dom = new JSDOM(html), doc = dom.window.document;
    // Catalog labels load apart from the smaller artwork at the top of a page.
    const sprites = {ink:new Map(), art:new Map()};
    const store = name => markup => {
      const shapes = sprites[name];
      if (!shapes.has(markup)) shapes.set(markup, name + ':' + shapes.size.toString(36));
      return shapes.get(markup);
    };
    const draw = store('ink'), picture = store('art');
    labels(doc, !/^(?:index|gifts)\.html$/.test(file), parts => draw('<g>' + parts.map(list => write('path',
      list.filter(([k]) => !k.startsWith('data-')).map(([k, v]) => k === 'href' ? ['d', outline(v)] : [k, v]))).join('') + '</g>'));
    for (const use of doc.querySelectorAll('svg[data-catalog-ink] use[href*=".svg#"]')) {
      use.setAttribute('href', draw(write('path', [['d', outline(use.getAttribute('href'))]])));
    }
    outlines(doc, d => picture(write('path', [['d', d]])));
    icons(doc);
    definitions(doc, code);
    tidy(doc, code);
    for (const [name, shapes] of Object.entries(sprites)) if (shapes.size) {
      const url = save(name + '.svg', '<svg xmlns="' + ns + '"><defs>' + [...shapes].map(([markup, id]) =>
        markup.replace(/^<(g|path)/, '<$1 id="a' + id.slice(4) + '"')).join('') + '</defs></svg>');
      for (const use of doc.querySelectorAll('use[href^="' + name + ':"]')) use.setAttribute('href', url + '#a' + use.getAttribute('href').slice(4));
    }
    const result = minify(dom.serialize());
    dom.window.close();
    return {file, html:result};
  });
}
module.exports = {pages, compact, ratio};
