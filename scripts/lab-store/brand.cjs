'use strict';

// Name, lettering and drawn brand images. The name, web address and support
// mailbox are set once in config/brand.json.
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const brand = require('../../config/brand.json');
const ink = require('./label-ink.json');
const colors = {yellow: '#ffd21f', ink: '#111111', white: '#ffffff'};

// Pages and scripts from the earlier build carry the earlier name. Membership
// tier names are not this store's name.
const earlier = /(?<![-\w./#])(?:Pure|PURE)(?: Labs)?(?![-\w])(?! (?:WHITE|BLACK)\b)(\.(?!\w))?/g;
const movedTo = text => text.replace(/https:\/\/(?:www\.)?getpurelabs\.com(?![\w.-])/g, brand.origin).replaceAll('support@getpurelabs.com', brand.support);
const rebrand = text => movedTo(text).replace(earlier, (match, stop) => stop && !brand.name.endsWith('.') ? brand.name + stop : brand.name);

// The account area names itself after the store in its own title bar, under the store header.
const rename = text => rebrand(text.replace(/\byour Pure Account\b/g, 'your account').replace(/(["'>])Pure Account(?=["'<])/g, '$1Account').replace(/ – Pure Account(?=["'])/g, ' – Pure').replaceAll(bars, initial()));
const bars = 'M5 6H11L6 21H0ZM16 0H22L13 27H7ZM24 3H30L23 24H17Z';
// Drawn in the 30 by 27 box of the mark it replaces.
const initial = () => {const letter = run('M.', 'bold', 27, -.045); return letter.draw((30 - letter.width) / 2, 23);};

function run(value, weight, size, tracking = 0) {
  let cursor = 0, path = '';
  const at = (x, y, left, baseline) => `${(left + (cursor + x) * size / 1000).toFixed(2)} ${(baseline - y * size / 1000).toFixed(2)}`;
  const draw = (left, baseline) => {
    cursor = 0; path = '';
    for (const char of value) {
      const [advance, outline] = ink[weight][char] || ink[weight]['?'];
      for (const [op, ...points] of outline) {
        path += op;
        for (let i = 0; i < points.length; i += 2) path += (i ? ' ' : '') + at(points[i], points[i + 1], left, baseline);
      }
      cursor += advance + tracking * 1000;
    }
    return path;
  };
  const width = ([...value].reduce((sum, char) => sum + (ink[weight][char] || ink[weight]['?'])[0] + tracking * 1000, 0) - tracking * 1000) * size / 1000;
  return {width, draw};
}
// Left is the start of the line, or its end when `end` is set.
function text(value, {weight = 'medium', size, tracking, left, baseline, fill, max = Infinity, end = false}) {
  let line = run(value, weight, size, tracking);
  if (line.width > max) line = run(value, weight, size * max / line.width, tracking);
  return {width: line.width, svg: `<path fill="${fill}" d="${line.draw(end ? left - line.width : left, baseline)}"/>`};
}

// "C_187H_291" sets the digits after each underscore below the line.
function formula(value, {size, left, baseline, fill, tracking = .2, max = Infinity}) {
  const parts = [...value.matchAll(/_(\d+)|[^_]+?(?=_\d|$)/g)].map(row => row[1] ? {value: row[1], small: true} : {value: row[0]});
  const measure = scale => parts.reduce((sum, part) => sum + run(part.value, 'medium', size * scale * (part.small ? .62 : 1), part.small ? .04 : tracking).width + size * scale * (part.small ? .1 : tracking * .5), 0);
  const scale = Math.min(1, max / measure(1));
  let cursor = left, svg = '';
  for (const part of parts) {
    const line = text(part.value, {size: size * scale * (part.small ? .62 : 1), tracking: part.small ? .04 : tracking, left: cursor, baseline: baseline + (part.small ? size * scale * .2 : 0), fill});
    svg += line.svg;
    cursor += line.width + size * scale * (part.small ? .1 : tracking * .5);
  }
  return svg;
}

// The store's initial, drawn on a 16-unit grid so its stems stay sharp in a browser tab.
const letter = 'M2 12V4H4.7L6.5 9L8.3 4H11V12H9V7L7.3 12H5.7L4 7V12ZM12 10H14V12H12Z';
const icon = ({corner = 3.5, scale = 1} = {}) => `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><rect width="16" height="16" rx="${corner}" fill="${colors.yellow}"/><path fill="${colors.ink}" d="${letter}"${scale === 1 ? '' : ` transform="translate(${8 - 8 * scale} ${8 - 8 * scale}) scale(${scale})"`}/></svg>`;
const png = (svg, size) => sharp(Buffer.from(svg), {density: 72 * size / 16}).resize(size, size).png({compressionLevel: 9}).toBuffer();
// An ICO file may hold PNG images as they are.
async function ico(sizes) {
  const images = await Promise.all(sizes.map(size => png(icon(), size))), head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let from = head.length;
  sizes.forEach((size, index) => {
    const at = 6 + 16 * index;
    head[at] = head[at + 1] = size; head.writeUInt16LE(1, at + 4); head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(images[index].length, at + 8); head.writeUInt32LE(from, at + 12);
    from += images[index].length;
  });
  return Buffer.concat([head, ...images]);
}
// The name as one drawing with nothing around it, so it can fill any width exactly.
function sign() {
  const line = run(brand.name, 'bold', 100, -.06), path = line.draw(0, 0), points = [...path.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(row => [Number(row[1]), Number(row[2])]);
  const [x, y, right, bottom] = [Math.min, Math.min, Math.max, Math.max].map((pick, index) => pick(...points.map(point => point[index % 2])));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${(right - x).toFixed(2)} ${(bottom - y).toFixed(2)}"><path fill="${colors.yellow}" d="${path}"/></svg>`;
}

async function brandImages(out) {
  const folder = path.join(out, 'assets/lab-store'), mark = icon(), full = icon({corner: 0});
  // Pages kept from the earlier build, and saved bookmarks, use these addresses.
  await Promise.all(fs.readdirSync(out).filter(name => /^(?:favicon|apple-touch-icon)[\w-]*\.(?:png|svg|ico)$/.test(name)).map(async name => {
    const file = path.join(out, name);
    if (name.endsWith('.svg')) return fs.writeFileSync(file, mark);
    if (name.endsWith('.ico')) return fs.writeFileSync(file, await ico([16, 32, 48]));
    fs.writeFileSync(file, await png(name.startsWith('apple') ? full : mark, (await sharp(file).metadata()).width));
  }));
  // New addresses, because browsers keep an icon they already have for a long time.
  // Apple and Android cut their own corners, so those two fill the square.
  const files = {'favicon.ico': ico([16, 32, 48]), 'icon.svg': mark, 'icon-96.png': png(mark, 96), 'icon-192.png': png(mark, 192), 'icon-512.png': png(mark, 512),
    'icon-apple.png': png(full, 180), 'icon-maskable.png': png(icon({corner: 0, scale: .8}), 512), 'assets/lab-store/icon-512.png': png(mark, 512), 'assets/lab-store/sign.svg': sign()};
  await Promise.all(Object.entries(files).map(async ([name, content]) => fs.writeFileSync(path.join(out, name), await content)));
  fs.writeFileSync(path.join(out, 'site.webmanifest'), JSON.stringify({name: brand.name, short_name: brand.name, start_url: '/', display: 'browser', background_color: colors.yellow, theme_color: colors.yellow,
    icons: [{src: '/icon-192.png', sizes: '192x192', type: 'image/png'}, {src: '/icon-512.png', sizes: '512x512', type: 'image/png'}, {src: '/icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable'}]}, null, 2) + '\n');
  const line = (value, options) => text(value, {weight: 'bold', tracking: -.045, fill: colors.ink, ...options});
  // Mail clients need a bitmap at a stable address. Shown at 160 by 26.
  const word = line(brand.name, {size: 96, left: 0, baseline: 76});
  fs.writeFileSync(path.join(folder, 'wordmark.png'), await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="104">${word.svg}</svg>`)).png().toBuffer());
  const [first, ...rest] = brand.name.split(' ');
  fs.writeFileSync(path.join(folder, 'share.png'), await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="${colors.yellow}"/>${
    line(first, {size: 228, left: 64, baseline: 232}).svg}${line(rest.join(' '), {size: 228, left: 64, baseline: 432}).svg}${
    text('Research peptides, filed by sequence.', {size: 38, left: 74, baseline: 562, fill: colors.ink}).svg}</svg>`)).png().toBuffer());
}
module.exports = {brand, colors, rebrand, rename, run, text, formula, icon, brandImages};
