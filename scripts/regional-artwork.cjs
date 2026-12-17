'use strict';

const fs = require('node:fs');
const path = require('node:path');
const manifest = require('../assets/products-pure/manifest.json');
const origin = 'https://getpurelabs.com';
const encode = data => JSON.stringify(data).replaceAll('<', '\\u003c');

// Regional pages come from a second catalog export. Match the storefront's
// display name while keeping identifiers and case-sensitive report URLs intact.
function alignLabels(html, product) {
  if (!product || !html.includes('MOTS-C')) return html;
  const {parse, serialize} = require('parse5');
  const page = parse(html);
  const label = value => value.replace(/\bMOTS-C\b/g, product.name);
  const labels = new Set(['alt', 'aria-label', 'title', 'data-share-caption', 'placeholder']);
  function visit(node) {
    if (node.nodeName === 'style') return;
    if (node.nodeName === 'script') {
      const source = node.childNodes[0];
      if (source?.value.includes('MOTS-C') && node.attrs.some(a =>
          (a.name === 'type' && a.value === 'application/ld+json') ||
          (a.name === 'id' && a.value === 'pure-commerce-data'))) {
        const data = JSON.parse(source.value, (key, value) =>
          typeof value === 'string' && ['name','headline','description'].includes(key) ? label(value) : value);
        source.value = encode(data);
      }
      return;
    }
    if (node.nodeName === '#text') node.value = label(node.value);
    for (const attr of node.attrs || []) {
      if (labels.has(attr.name) || (node.nodeName === 'meta' && attr.name === 'content' && !attr.value.includes('://'))) {
        attr.value = label(attr.value);
      }
    }
    for (const child of node.childNodes || []) visit(child);
  }
  visit(page);
  return serialize(page);
}

function publish(out, products) {
  const catalog = new Map(products.map(p => [p.id, p]));
  const images = new Map();
  const previews = new Map();
  for (const {product_id: id, size, file, name} of manifest) {
    const product = catalog.get(id);
    const index = product?.variants.findIndex(v => v.size === size) ?? -1;
    const key = id + ':' + size;
    if (index < 0 || images.has(key)) throw Error('Invalid artwork mapping for ' + key);
    const image = product.variants.length > 1 ? '/assets/pure-variants/' + id + '-' + index + '.webp' : product.image;
    if (!image.endsWith('.webp') || !fs.existsSync(path.join(out, image))) throw Error('Missing artwork ' + image);
    images.set(key, image);
    const preview = {id, image, alt: 'PURE Labs ' + name + ' ' + size + ' packaging'};
    previews.set(path.parse(file).name + '.png', preview);
    previews.set(path.basename(image), preview);
  }
  function artwork(id, size) {
    const image = images.get(id + ':' + size);
    if (!image) throw Error('Unmapped regional artwork for ' + id + ' ' + size);
    return image;
  }

  const root = path.join(out, '__pure_design');
  const published = new Set();
  for (const route of fs.readdirSync(root, {recursive: true})) {
    if (!route.endsWith('.html')) continue;
    const file = path.join(root, route);
    const before = fs.readFileSync(file, 'utf8');
    const id = route.split(path.sep).join('/').match(/^(?:pages|variants)\/ca\/product\/([^/]+)\//)?.[1];
    let html = before.replace(/(<script id="pure-commerce-data" type="application\/json">)([\s\S]*?)<\/script>/g, (_, tag, json) => {
      const data = JSON.parse(json);
      for (const product of data.products) {
        for (const variant of product.variants) {
          variant.image = artwork(product.id, variant.size);
          variant.srcset = variant.image + ' 1254w';
        }
      }
      return tag + encode(data) + '</script>';
    });
    if (id) {
      // The original merchant image identifies the selected size, even when
      // the storefront and regional page generators order variants differently.
      const src = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
      const preview = previews.get(path.basename(src || ''));
      if (preview?.id !== id || published.has(preview.image)) throw Error('Invalid regional preview in ' + route);
      published.add(preview.image);
      const tags = {
        'og:image': origin + preview.image, 'twitter:image': origin + preview.image,
        'og:image:alt': preview.alt, 'twitter:image:alt': preview.alt,
        'og:image:type': 'image/webp', 'og:image:width': '1254', 'og:image:height': '1254'
      };
      html = html.replace(/(<meta (?:property|name)="((?:og|twitter):image[^"]*)" content=")[^"]*"/g, (whole, prefix, tag) => {
        if (!Object.hasOwn(tags, tag)) return whole;
        const value = tags[tag];
        delete tags[tag];
        return prefix + value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;') + '"';
      });
      let count = 0;
      html = html.replace(/(<script type="application\/ld\+json">)([\s\S]*?)<\/script>/g, (_, tag, json) => {
        const schema = JSON.parse(json);
        for (const group of schema['@graph']) {
          if (!['Product', 'ProductGroup'].includes(group['@type'])) continue;
          // Each regional size URL has its own selected packaging preview.
          if (group['@type'] === 'ProductGroup') group.image = origin + preview.image;
          for (const variant of group.hasVariant || [group]) {
            variant.image = origin + artwork(id, variant.size);
            count++;
          }
        }
        return tag + encode(schema) + '</script>';
      });
      if (Object.keys(tags).length || count !== catalog.get(id).variants.length || html.includes('/assets/products-pure/')) {
        throw Error('Incomplete regional artwork in ' + route);
      }
    }
    if (route.startsWith('pages/') || route.startsWith('variants/')) html = alignLabels(html, catalog.get('mots-c'));
    if (html !== before) fs.writeFileSync(file, html);
  }
  const expected = manifest.filter(row => row.file.endsWith('.svg')).length;
  if (published.size !== expected) throw Error('Expected ' + expected + ' regional previews, got ' + published.size);
}

module.exports = { publish };
