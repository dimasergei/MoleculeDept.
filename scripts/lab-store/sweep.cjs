'use strict';

// The steps before this one still make every file of the earlier store. Keep what
// the published pages, the admin area and the server name, and delete the rest.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');

const readable = /\.(?:html|js|mjs|css|json|svg|webmanifest)$/;
// Asked for by address: by search engines, browsers, phones and installed apps.
// The iPhone app adds admin-mobile-app.css to every page it opens.
// The Studio release checks read studio-assets-manifest.json.
// Studio joins the address of an app icon or Journal cover in code, so no page names those files.
const known = /^(?:robots\.txt|sitemap(?:-images)?\.xml|llms(?:-full)?\.txt|[a-f0-9]{32}\.txt|site\.webmanifest|\.well-known\/.*|favicon[^/]*|apple-touch-icon[^/]*|icon[-.][^/]*|admin-mobile-app\.css|studio-assets-manifest\.json|downloads\/.*|images\/(?:studio|journal)\/.*|assets\/studio-apps\/.*|assets\/lab-store\/.*)$/;

const walk = (folder, prefix = '') => fs.readdirSync(folder, {withFileTypes: true})
  .flatMap(entry => entry.isDirectory() ? walk(path.join(folder, entry.name), prefix + entry.name + '/') : [prefix + entry.name]);

const read = file => fs.readFileSync(file, 'utf8');

// Every API function and each file of this repository it loads, as one text.
function serverCode() {
  const queue = walk(path.join(root, 'api')).filter(file => file.endsWith('.js')).map(file => path.join(root, 'api', file)), seen = new Map();
  for (const file of queue) {
    if (seen.has(file)) continue;
    seen.set(file, read(file));
    for (const [, target] of seen.get(file).matchAll(/(?:require|import)\(\s*['"](\.[^'"]+)['"]/g)) {
      const found = ['', '.js', '.cjs', '.json', '/index.js'].map(ending => path.resolve(path.dirname(file), target) + ending).find(name => fs.statSync(name, {throwIfNoEntry: false})?.isFile());
      if (found) queue.push(found);
    }
  }
  return [...seen.values()].join('\n');
}

function sweep(out) {
  const files = walk(out);
  // Server code gives a public file its whole address. Pages may use a relative one.
  const server = serverCode();
  const live = new Set(files.filter(file => file.endsWith('.html') || known.test(file) || server.includes('/' + file)));
  for (const file of live) {
    if (!readable.test(file)) continue;
    const content = read(path.join(out, file));
    for (const other of files) if (!live.has(other) && content.includes(path.posix.basename(other))) live.add(other);
  }
  const gone = files.filter(file => !live.has(file));
  for (const file of gone) {
    fs.rmSync(path.join(out, file));
    for (let folder = path.dirname(path.join(out, file)); folder !== out && !fs.readdirSync(folder).length; folder = path.dirname(folder)) fs.rmdirSync(folder);
  }
  return gone.length;
}
module.exports = {sweep, walk};
