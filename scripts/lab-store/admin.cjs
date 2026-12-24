'use strict';

// The admin and Studio pages come from the earlier build. This gives them the
// store's name, marks and colors, and leaves how they work alone.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const {createHash} = require('node:crypto');
const {brand, colors, rename, run} = require('./brand.cjs');

const digest = value => createHash('sha256').update(value).digest('hex');
// The installed app and the Chrome extension still carry the earlier name on the
// owner's devices, so instructions about them must keep it.
const installed = [/PURE app\b/g, /Reload for PURE Studio/g];
function name(text) {
  const kept = [];
  for (const pattern of installed) text = text.replace(pattern, match => `\u0001${kept.push(match) - 1}\u0001`);
  return rename(text).replace(/\u0001(\d+)\u0001/g, (_, index) => kept[index]);
}

// The earlier panels were lavender with indigo accents.
const paint = css => css.replace(/#([0-9a-f]{6})([0-9a-f]{2})?\b/gi, (match, hex, alpha = '') => {
  const [r, g, b] = [0, 2, 4].map(at => parseInt(hex.slice(at, at + 2), 16));
  if (b < r + 4 || b < g + 4 || Math.abs(r - g) > 16) return match;
  if (b > 200 && r < 110) return colors.ink + alpha;
  if (b > 247 && r < 230) return colors.yellow + alpha;
  const gray = Math.round(.299 * r + .587 * g + .114 * b).toString(16).padStart(2, '0');
  return '#' + gray.repeat(3) + alpha;
});

const wordmark = () => {
  const line = run(brand.name, 'bold', 100, -.045);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${line.width.toFixed(1)} 100"><path d="${line.draw(0, 76)}"/></svg>`;
};
const mark = () => {
  const letter = run('M.', 'bold', 21, -.045);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 32 32" role="img" aria-label="${brand.name}"><rect width="32" height="32" rx="6" fill="${colors.yellow}"/><path fill="${colors.ink}" d="${letter.draw((32 - letter.width) / 2, 23.4)}"/></svg>`;
};

function admin(out) {
  const own = file => /^(?:admin-|studio-|interac-invoice-admin\.)/.test(file);
  const style = fs.readFileSync(path.join(__dirname, 'admin.css'), 'utf8');
  fs.writeFileSync(path.join(out, 'assets/lab-store/admin.css'), style);
  fs.writeFileSync(path.join(out, 'assets/lab-store/wordmark.svg'), wordmark());
  fs.writeFileSync(path.join(out, 'assets/pure-studio-mark.svg'), mark());
  const moved = new Map();
  for (const file of fs.readdirSync(out).filter(file => own(file) && /\.(?:js|css)$/.test(file))) {
    const target = path.join(out, file), code = fs.readFileSync(target, 'utf8'), next = file.endsWith('.css') ? paint(code) : name(code);
    if (next === code) continue;
    // Browsers keep a file named by its contents forever, so a changed one gets a new name.
    const fixed = /^(admin-studio-core\.)[a-f0-9]{16}(\.(?:css|js))$/.exec(file);
    if (!fixed) {fs.writeFileSync(target, next); continue;}
    const fresh = fixed[1] + digest(next).slice(0, 16) + fixed[2];
    fs.rmSync(target);
    fs.writeFileSync(path.join(out, fresh), next);
    moved.set(file, {file: fresh, code: next});
  }
  for (const file of fs.readdirSync(out).filter(file => own(file) && file.endsWith('.html'))) {
    let html = paint(name(fs.readFileSync(path.join(out, file), 'utf8')));
    for (const [before, {file: after}] of moved) html = html.replaceAll(before, after);
    html = html.replace('</head>', `<link rel="stylesheet" href="/assets/lab-store/admin.css?v=${digest(style).slice(0, 12)}"></head>`);
    fs.writeFileSync(path.join(out, file), html);
  }
  const list = path.join(out, 'studio-assets-manifest.json');
  if (!fs.existsSync(list)) return;
  const manifest = JSON.parse(fs.readFileSync(list, 'utf8'));
  for (const asset of Object.values(manifest.assets)) {
    const change = moved.get(asset.file);
    if (change) Object.assign(asset, {file: change.file, sha256: digest(change.code), bytes: Buffer.byteLength(change.code), gzip_bytes: zlib.gzipSync(change.code).length});
  }
  fs.writeFileSync(list, JSON.stringify(manifest, null, 2) + '\n');
}
module.exports = {admin, name, paint};
