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
// tier names and the "Get Pure Skin" payment page are not this store's name.
const earlier = /(?<![-\w./#]|Get )(?:Pure|PURE)(?: Labs)?(?![-\w])(?! (?:WHITE|BLACK|Skin)\b)(\.(?!\w))?/g;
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

const icon = size => {
  const scale = size / 100, letter = run('M.', 'bold', 74 * scale, -.045);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" rx="${18 * scale}" fill="${colors.yellow}"/><path fill="${colors.ink}" d="${letter.draw((size - letter.width) / 2, 76 * scale)}"/></svg>`;
};
const png = (svg, size) => sharp(Buffer.from(svg)).resize(size).png({compressionLevel: 9}).toBuffer();
// An ICO file may hold a PNG as is.
function ico(image, size) {
  const head = Buffer.alloc(22);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4);
  head[6] = head[7] = size; head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12);
  head.writeUInt32LE(image.length, 14); head.writeUInt32LE(22, 18);
  return Buffer.concat([head, image]);
}

async function brandImages(out) {
  const folder = path.join(out, 'assets/lab-store'), mark = icon(512);
  // Pages kept from the earlier build, and saved bookmarks, use these addresses.
  await Promise.all(fs.readdirSync(out).filter(name => /^(?:favicon|apple-touch-icon)[\w-]*\.(?:png|svg|ico)$/.test(name)).map(async name => {
    const file = path.join(out, name);
    if (name.endsWith('.svg')) return fs.writeFileSync(file, mark);
    if (name.endsWith('.ico')) return fs.writeFileSync(file, ico(await png(mark, 48), 48));
    fs.writeFileSync(file, await png(mark, (await sharp(file).metadata()).width));
  }));
  fs.writeFileSync(path.join(folder, 'icon-512.png'), await png(mark, 512));
  const line = (value, options) => text(value, {weight: 'bold', tracking: -.045, fill: colors.ink, ...options});
  // Mail clients need a bitmap at a stable address. Shown at 160 by 26.
  const word = line(brand.name, {size: 96, left: 0, baseline: 76});
  fs.writeFileSync(path.join(folder, 'wordmark.png'), await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="104">${word.svg}</svg>`)).png().toBuffer());
  const [first, ...rest] = brand.name.split(' ');
  fs.writeFileSync(path.join(folder, 'share.png'), await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="${colors.yellow}"/>${
    line(first, {size: 228, left: 64, baseline: 232}).svg}${line(rest.join(' '), {size: 228, left: 64, baseline: 432}).svg}${
    text('Research peptides, filed by sequence.', {size: 38, left: 74, baseline: 562, fill: colors.ink}).svg}</svg>`)).png().toBuffer());
}
module.exports = {brand, colors, rebrand, rename, text, formula, brandImages};
