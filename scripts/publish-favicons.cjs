'use strict';

const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

// Match Next's metadata on static pages published by other document builders.
// Keep a stable, large PNG first for search crawlers that do not support SVG.
const links = [
  '<link rel="icon" type="image/png" sizes="192x192" href="/favicon-pure-circle-192.png">',
  '<link rel="icon" type="image/svg+xml" sizes="any" href="/favicon-pure-circle.svg">',
  '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon-pure-circle.png">'
].join('');

function updateHead(html) {
  // Keep scripts, page content, and non-icon metadata byte-for-byte intact.
  const tags = /<!--[^]*?-->|<(script|style|title)\b[^>]*>[^]*?<\/\1\s*>|<link\b[^>]*>|<\/head\s*>|<body\b/gi;
  const icon = /\srel\s*=\s*["']?(?:(?:shortcut\s+)?icon|apple-touch-icon(?:-precomposed)?|mask-icon)(?=["'\s/>])/i;
  let start = 0, head = '';
  for (const {0:tag, index} of html.matchAll(tags)) {
    if (/^<(?:\/head|body)/i.test(tag)) return head + html.slice(start, index) + links + html.slice(index);
    if (/^<link\b/i.test(tag) && icon.test(tag)) {
      head += html.slice(start, index);
      start = index + tag.length;
    }
  }
  return html;
}

// ICO entries contain standard PNG frames. Native sizes keep small tab icons sharp.
function ico(frames) {
  const directory = Buffer.alloc(6 + 16 * frames.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(frames.length, 4);
  let offset = directory.length;
  for (const [i, [size, png]] of frames.entries()) {
    const pos = 6 + 16 * i;
    directory[pos] = directory[pos + 1] = size === 256 ? 0 : size;
    directory.writeUInt16LE(1, pos + 4);
    directory.writeUInt16LE(32, pos + 6);
    directory.writeUInt32LE(png.length, pos + 8);
    directory.writeUInt32LE(offset, pos + 12);
    offset += png.length;
  }
  return Buffer.concat([directory, ...frames.map(([, png]) => png)]);
}

async function publish(out) {
  // Reuse the official bar geometry without modifying the in-page brand artwork.
  const mark = fs.readFileSync(path.join(__dirname, '../assets/pure-studio-mark.svg'), 'utf8');
  const svg = mark.replace('<g fill="#fff"', '<circle cx="16" cy="16" r="16" fill="#fff"/>\n  <g fill="#000"');
  if (mark === svg || !mark.includes('viewBox="0 0 32 32"')) throw Error('Check the PURE mark before publishing favicons.');
  const write = (data, ...names) => names.forEach(name => fs.writeFileSync(path.join(out, name), data));
  write(svg, 'favicon-pure-circle.svg', 'favicon.svg', 'favicon-pure.svg', 'favicon-pure-mark.svg');
  const frames = [];
  for (const size of [16, 32, 48, 64, 96, 128, 180, 192, 256]) {
    const png = await sharp(Buffer.from(svg), {density:768}).resize(size).png().toBuffer();
    if (size !== 180 && size !== 192) frames.push([size, png]);
    if (size <= 96) write(png, 'favicon-' + size + '.png', 'favicon-pure-' + size + '.png', 'favicon-pure-mark-' + size + '.png');
    if (size === 180) write(png, 'apple-touch-icon-pure-circle.png', 'apple-touch-icon.png', 'apple-touch-icon-pure.png', 'apple-touch-icon-precomposed.png');
    if (size === 192) write(png, 'favicon-pure-circle-192.png');
  }
  write(ico(frames), 'favicon.ico', 'favicon-pure-mark.ico', 'favicon-pure-20261117.ico', 'favicon-pure-20261117b.ico');
  for (const file of fs.readdirSync(out, {recursive:true})) {
    if (!file.endsWith('.html')) continue;
    const target = path.join(out, file);
    const original = fs.readFileSync(target, 'utf8');
    const updated = updateHead(original);
    if (updated !== original) fs.writeFileSync(target, updated);
  }
}

module.exports = {publish};
