'use strict';

// Last publish step. Replace every public page with the current US storefront,
// keep the admin and Studio documents, and delete the rest.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const esbuild = require('esbuild');
const {JSDOM} = require('jsdom');
const measurement = require('../../config/measurement.json');
const {icons, bagIcon} = require('../../lib/lab-shell.cjs');
const {brand, rebrand} = require('./brand.cjs');
const {catalog, reports} = require('./catalog.cjs');
const pages = require('./pages.cjs');
const {policies} = require('./policies.cjs');
const {accountPages} = require('./account-pages.cjs');
const {sweep, walk} = require('./sweep.cjs');
const routes = require('./routes.cjs');
const {markdown} = require('./markdown.cjs');
const root = path.resolve(__dirname, '../..');
const tsconfig = path.join(root, 'nextzy-app/tsconfig.json');

const documents = /^(?:admin|studio)-[a-z-]+\.html$/;
const scripts = ['start', 'measure', 'pay', 'account', 'partner', 'calculator'];

async function client(out, products, font) {
  const stub = {name: 'lab-store', setup(build) {
    const module = (filter, contents, loader = 'js') => {
      build.onResolve({filter}, args => ({path: args.path, namespace: 'lab-' + loader, pluginData: contents}));
      build.onLoad({filter, namespace: 'lab-' + loader}, args => ({contents: args.pluginData, loader, resolveDir: root}));
    };
    const rows = products.flatMap(product => product.variants.map(({id, ...variant}) => ({id, name: product.name, ...variant})));
    const data = Object.values(rows.reduce((all, {id, name, ...variant}) => {(all[id] ??= {id, name, variants: []}).variants.push(variant); return all;}, {}));
    // Only the current catalog reaches the browser.
    module(/(?:^@\/lib|^\.)\/products$/, `export const products=${JSON.stringify(data)};export const getProduct=id=>products.find(item=>item.id===id);export const usd=value=>"$"+value.toFixed(2);`);
    module(/(?:^@\/lib|^\.)\/product-markup$/, 'export const productImage=(product,size)=>product.variants.find(item=>item.size===size)?.image.replace(".webp","-s.webp");');
    module(/(?:^@\/lib|^\.)\/format-options$/, 'export const formats={},formatNames=[],labelFor=key=>key,formatSelection=()=>undefined;');
    module(/(?:^@\/lib|^\.)\/supply-prices$/, 'export const supplyPrice=()=>undefined,packAmount=()=>undefined;');
    // The order form and its messages carry the store name.
    build.onLoad({filter: /[\\/]nextzy-app[\\/].*\.(?:ts|tsx|js)$/}, args => ({contents: rebrand(fs.readFileSync(args.path, 'utf8')), loader: path.extname(args.path).slice(1)}));
    module(/^\.\/pure-mark$/, `export default ()=><span className="pure-wordmark">${brand.name}</span>;`, 'jsx');
    module(/^\.\/bag$/, `export default ({count})=><span className="pure-bag"><span dangerouslySetInnerHTML={{__html:${JSON.stringify(bagIcon)}}}/>{count>0&&<b>{count}</b>}</span>;`, 'jsx');
    build.onResolve({filter: /^\.\/account-client$/}, () => ({path: path.join(__dirname, 'client/login.js')}));
  }};
  const built = await esbuild.build({absWorkingDir: root, entryPoints: scripts.map(name => `scripts/lab-store/client/${name}.js`), outdir: path.join(out, 'assets/lab-store'),
    entryNames: '[name].[hash]', chunkNames: '[name].[hash]', bundle: true, splitting: true, format: 'esm', tsconfig, jsx: 'automatic', platform: 'browser', target: 'es2020',
    metafile: true, minify: true, define: {'process.env.NODE_ENV': '"production"', SUPPORT: JSON.stringify(brand.support), FONT: JSON.stringify(font), GOOGLE_ANALYTICS_ID: JSON.stringify(measurement.googleAnalyticsId), GOOGLE_ADS_ID: JSON.stringify(measurement.googleAdsId), GOOGLE_ADS_LABEL: JSON.stringify(measurement.googleAdsApplicationLabel)}, alias: {'next/image': path.join(root, 'scripts/home/photo.jsx')}, plugins: [stub]});
  const outputs = built.metafile.outputs;
  const entry = name => Object.keys(outputs).find(file => outputs[file].entryPoint === `scripts/lab-store/client/${name}.js`);
  // Everything a script needs before it runs, itself first. The page asks for all of it at once.
  const needs = (file, seen = new Set()) => {seen.add(file); for (const item of outputs[file].imports) if (item.kind === 'import-statement' && !seen.has(item.path)) needs(item.path, seen); return seen;};
  const first = [...needs(entry('start'))].slice(1).reduce((sum, file) => sum + outputs[file].bytes, 0);
  assert(first < 4000, 'Keep React out of page startup');
  const address = file => '/assets/lab-store/' + path.basename(file);
  return name => {
    const [own, ...parts] = [...needs(entry(name))].map(address);
    return parts.map(href => `<link rel="modulepreload" href="${href}">`).join('') + `<script type="module" src="${own}"></script>`;
  };
}

function write(out, {path: route, index, html}) {
  const file = path.join(out, route === '/' ? 'index.html' : route + '.html');
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, html);
  // The same page as plain text, for assistants that read the site badly in HTML.
  // Account, payment and bag pages say noindex, and a copy would not.
  const text = index && markdown({path: route, html});
  if (text) fs.writeFileSync(path.join(out, route === '/' ? 'index.md' : route + '.md'), text);
}
function hashed(out, name, extension, content) {
  const file = `/assets/lab-store/${name}.${createHash('sha256').update(content).digest('hex').slice(0, 12)}.${extension}`;
  fs.writeFileSync(path.join(out, file), content);
  return file;
}

// Every page of the site, in the order the route table lists them.
function site({products, reports, assets, own}) {
  const built = pages.build({products, reports, assets});
  for (const [name, {title, description, index = true, body}] of Object.entries(policies))
    built.push({path: '/' + name, index, html: pages.document({path: '/' + name, title, description, index, assets, body: pages.prose(body)})});
  for (const page of [...accountPages(products), {path: '/pay', title: 'Payment', description: 'Pay for your order by card.', body: pages.payPage(), script: 'pay'}])
    built.push({path: page.path, index: false, html: pages.document({...page, index: false, assets: own[page.script || 'account']})});
  return built;
}

async function publish(out) {
  const products = catalog(), files = reports(), legacy = routes.readLegacy();
  fs.rmSync(path.join(out, 'assets/lab-store'), {recursive: true, force: true});
  fs.mkdirSync(path.join(out, 'assets/lab-store'), {recursive: true});
  await require('./images.cjs')(out, products);
  await require('./social-cards.cjs')(out, products);
  const font = hashed(out, 'archivo', 'woff2', fs.readFileSync(path.join(__dirname, 'archivo.woff2')));
  const sheet = name => esbuild.transformSync(fs.readFileSync(path.join(__dirname, name), 'utf8').replace('archivo.woff2', path.basename(font)), {loader: 'css', minify: true}).code;
  const style = sheet('style.css');
  assert(style.includes(path.basename(font)), 'The styles do not load the store font');
  const css = hashed(out, 'lab', 'css', style), script = await client(out, products, font), bag = hashed(out, 'bag', 'css', sheet('bag.css'));
  // A stable address for the few pages an API renders itself.
  fs.writeFileSync(path.join(out, 'assets/lab-store/lab.css'), style);
  const common = icons + `<link rel="preload" href="${font}" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="${css}"><meta name="lab-bag-css" content="${bag}">` + script('start');
  // Account and payment pages are not measured. Stripe's own script loads only when a payment opens.
  const own = {account: {head: common + script('account')}, partner: {head: common + script('partner')}, pay: {head: common + script('pay')}};
  const assets = {head: common + script('measure'), calculator: script('calculator')};

  // Every public page of the earlier build goes. Only the admin and Studio pages stay.
  for (const file of walk(out)) if ((file.endsWith('.html') || file.endsWith('.md')) && !documents.test(file)) fs.rmSync(path.join(out, file));
  require('./admin.cjs').admin(out);
  const built = site({products, reports: files, assets, own});
  for (const page of built) write(out, page);

  fs.mkdirSync(path.join(out, path.dirname(pages.reportFile)), {recursive: true});
  fs.writeFileSync(path.join(out, pages.reportFile), pages.reportRows(files));
  require('./search.cjs').searchFiles(out, {products, reports: files, listed: built.filter(page => page.index).map(page => page.path)});
  const config = routes.transform(legacy, {pages: built.map(page => page.path), products: products.map(product => product.id), listed: built.filter(page => page.index).map(page => page.path)});
  fs.writeFileSync(routes.configFile, JSON.stringify(config, null, 2) + '\n');
  const freed = sweep(out);
  siteKeys(out);
  verify(out, built, config);
  console.log(`Published ${built.length} storefront pages with ${products.length} products and ${files.length} lab reports. Removed ${freed} files of the earlier store.`);
}

// Search engines read a key at /<key>.txt to confirm who runs the site. Keep these files in public/.
function siteKeys(out, from = path.join(root, 'public')) {
  for (const name of fs.readdirSync(from)) if (/^[a-f0-9]{32}\.txt$/.test(name) && fs.readFileSync(path.join(from, name), 'utf8').trim() === name.slice(0, -4)) fs.copyFileSync(path.join(from, name), path.join(out, name));
}

function verify(out, built, config) {
  const own = new Set(config.rewrites.map(row => row.source)), first = new Set(config.redirects.map(row => row.source));
  for (const row of config.rewrites) if (!row.destination.startsWith('/api/')) assert(fs.existsSync(path.join(out, row.destination)), 'Missing document for ' + row.source);
  const anchors = new Map(built.map(page => [page.path, new JSDOM(page.html).window.document]));
  for (const [route, doc] of anchors) {
    if (route !== '/404') assert(own.has(route) && !first.has(route), 'Unreachable page: ' + route);
    assert.equal(doc.querySelectorAll('h1').length, 1, 'One heading per page: ' + route);
    for (const node of doc.querySelectorAll('a[href^="/"],a[href^="#"],img[src^="/"],link[href^="/"],script[src^="/"]')) {
      const address = node.getAttribute('href') || node.getAttribute('src'), target = address.replace(/[?#].*$/, '') || route, part = /#(.+)$/.exec(address)?.[1];
      assert(target === route || own.has(target) || /\.[a-z0-9]+$/.test(target) && fs.existsSync(path.join(out, target)), `Broken link on ${route}: ${address}`);
      if (part && anchors.has(target)) assert(anchors.get(target).getElementById(part), `Broken link on ${route}: ${address}`);
    }
  }
}
module.exports = {publish, site, siteKeys};
if (require.main === module) publish(path.resolve(process.argv[2] || path.join(root, 'public-build'))).catch(error => {console.error(error); process.exitCode = 1;});
