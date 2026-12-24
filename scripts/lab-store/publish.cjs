'use strict';

// Last publish step. Replace every public page with the current US storefront,
// keep the sign-in, payment, existing-plan and admin documents, and delete the rest.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const esbuild = require('esbuild');
const {JSDOM} = require('jsdom');
const scope = require('../../config/storefront-scope.json');
const measurement = require('../../config/measurement.json');
const shell = require('../../lib/lab-shell.cjs');
const {brand, rebrand, rename} = require('./brand.cjs');
const {catalog, reports} = require('./catalog.cjs');
const pages = require('./pages.cjs');
const routes = require('./routes.cjs');
const root = path.resolve(__dirname, '../..');
const tsconfig = path.join(root, 'nextzy-app/tsconfig.json');

const documents = /^(?:(?:admin|studio)-[a-z-]+|account|checkout-result|gift-cards)\.html$/;
const reshell = ['account', 'checkout-result', 'gift-cards'];
const removed = ['__pure_design', '__pure_viewer', 'product', 'series', 'ca', 'fr', 'lab-catalog', 'guides', 'collections', 'research-documentation', 'research-tools',
  'customer-care', 'store-terms', 'store-privacy', 'privacy-choices', 'downloads/research', 'feeds', 'research-guides.xml', 'assets/home', 'assets/crawl',
  // Measurement from the earlier store. The public pages have their own.
  // Transfer and wallet payment. Stripe is the only way to pay.
  'guest-interac-pay.js', 'polygon-usdc-pay.js', 'native-pay.js',
  'merchant-landing.html', 'pure-google-tag.js', 'marketing-analytics.js'];
const policies = {
  'terms-and-conditions': ['Terms and Conditions', 'The terms that apply when you use this website or order research materials.'],
  'privacy-policy': ['Privacy Policy', 'What personal information we collect, how we use it and the choices you have.'],
  'refund-policy': ['Refund Policy', 'When a refund or replacement is available and how to ask for one.'],
  'research-use-policy': ['Research Use Policy', 'Who may buy, what the materials may be used for and how we check orders.'],
  'medical-disclaimer': ['Medical Disclaimer', 'This website gives no medical advice. Materials are for laboratory research only.'],
  'corrections-policy': ['Corrections Policy', 'How we correct factual errors on this website and how to report one.'],
  'privacy-choices': ['Privacy Choices', 'How to make a privacy request, including do not sell or share.'],
  'membership-terms': ['Membership Terms', 'Terms for memberships that were already purchased.', false],
  'partner-terms': ['Partner Terms', 'Terms for existing partner accounts.', false]
};
const edits = {
  'terms-and-conditions': [
    ['Pure provides research-grade peptides, small molecules and related compounds.', 'Pure provides research peptides and laboratory solutions.'],
    ['Prices are selected automatically for your location. The checkout total is the exact amount due in the currency shown for your order.', 'Prices are in US dollars. The checkout total is the exact amount due for your order.'],
    ['We ship to approved regions only. Certain products may have restrictions due to local laws.', 'We ship to United States addresses only. Certain products may have restrictions due to state or local laws.'],
    ['Shipping timelines are estimates and may vary due to logistics or customs processing.', 'Shipping timelines are estimates and may vary.'],
    ['Accurate and up-to-date personal and billing information must be provided.', 'You need an approved lab account to place an order. Accurate and up-to-date personal and billing information must be provided.']
  ],
  'privacy-policy': [
    ['When you type a US or Canadian street address at checkout', 'When you type a US street address at checkout'],
    ['<strong>Account Information:</strong> Login credentials, order history and account preferences.', '<strong>Account Information:</strong> Login credentials, order history, account preferences and your lab account application, including your organization, role, address and research description.'],
    ['Cookies and similar technologies to enhance your browsing experience, analyze website performance and provide targeted content.', 'Cookies and similar storage that keep you signed in, remember your bag and measure visits as described below.'],
    ['Payment details (processed securely through trusted providers).', 'We receive the result of a card payment, never your full card number. Card details go straight to <a href="https://stripe.com/privacy" rel="noopener noreferrer" target="_blank">Stripe</a>, which processes the payment. If you choose monthly delivery, Stripe also keeps your payment method so we can charge the later orders you agreed to, until you cancel. On the payment page Stripe also reads device information and sets cookies to prevent fraud.'],
    ['Effective Date: January 2026', 'Updated December 24, 2026']
  ],
  'refund-policy': [['we are committed to providing high-quality research peptides, compounds and biochemical products. Please read', 'we supply peptides and solutions for laboratory research. Please read']],
  'membership-terms': [
    ['>Pure MEMBERSHIPS<', '>Closed to new customers<'],
    [' Follow the receiving details shown after checkout.', ''],
    [' Card-to-crypto providers disclose their fees, conversion rate and final charge before payment.', ''],
    ['store credit and the merchandise Crypto incentive do not', 'and store credit do not'],
    [' Any eligible Crypto discount applies to the remaining retail merchandise balance when a Crypto payment is due.', ''],
    [' For CAD Interac orders, earnings use the catalog’s underlying USD merchandise value after the applicable merchandise discount.', '']
  ]
};

// The earlier store measured visits differently. Its paragraphs are replaced whole,
// so the policy describes what these pages do now and nothing else.
const visits = `<section><h2>Visit measurement</h2>
<p>On our public pages we use Vercel Web Analytics to count page views and four actions: adding to the bag, opening the bag, starting a lab account application and sending one. It uses no cookies. Vercel processes technical request information to produce totals by page, referrer, approximate location and device. For something added to the bag we record the product and size. We never send form contents, names, emails or order details, and we remove everything from the page address except campaign tags.</p>
<p>If an ad or a tagged link brought you here, your browser stores the source, campaign, ad click identifier and first page for up to 30 days. If you apply for a lab account in that time, we save them with your application so we know which ads reach laboratories.</p>
${measurement.googleAdsId ? '<p>We advertise with Google Ads. Its tag tells Google that a visit from an ad led to a lab account application. It may set cookies for this. We turn off ad personalization and ask Google to restrict its use of the data. Read <a href="https://policies.google.com/privacy">Google’s Privacy Policy</a>.</p>' : '<p>We do not load advertising tags from other companies.</p>'}
<p>None of this runs on account, payment or order pages, or when your browser sends Global Privacy Control or Do Not Track. You can also turn it off on the <a href="/privacy-choices">privacy choices</a> page. Read <a href="https://vercel.com/docs/analytics/privacy-policy" rel="noopener noreferrer" target="_blank">Vercel’s analytics privacy information</a>.</p></section>`;
const choice = `<section><h2>Visit measurement</h2><p>We count visits and applications on public pages, as the <a href="/privacy-policy">privacy policy</a> explains. This choice is saved in this browser.</p>
<label class="lab-check"><input type="checkbox" data-measure-choice checked><span>Allow visit measurement</span></label><p role="status" data-measure-status></p></section>`;
function currentMeasurement(body) {
  const from = /<p>(?:(?!<\/p>)[\s\S])*approximate network country to set[\s\S]*?<\/p>\s*<section><h2>Public-page analytics<\/h2>[\s\S]*?<\/section>/;
  assert(from.test(body), 'Privacy policy measurement text changed');
  return body.replace(from, () => visits);
}

function policy(html, name) {
  const dom = new JSDOM(html), doc = dom.window.document;
  const main = doc.querySelector('main');
  assert(main?.querySelector('h1'), 'Missing policy: ' + name);
  for (const node of main.querySelectorAll('script,style,svg,nav,.pure-policy-kicker,.ap-eyebrow')) node.remove();
  for (const link of main.querySelectorAll('a')) {
    if (/^(?:←|Return to|Compare Pure)/.test(link.textContent.trim())) link.remove();
    else {
      const url = new URL(link.getAttribute('href') || '', pages.origin);
      if (url.origin !== pages.origin || !/^(?:https:|\/)/.test(link.getAttribute('href') || '')) continue;
      const route = {'/contact': '/support', '/coas': '/lab-reports', '/store-privacy': '/privacy-policy'}[url.pathname] || url.pathname;
      // Keep the wording of a clause whose linked page is gone.
      if (policies[route.slice(1)] || ['/support', '/lab-reports', '/shipping-policy', '/commercial-terms', '/track-order'].includes(route) || /^\/account/.test(route)) link.setAttribute('href', route);
      else link.replaceWith(...link.childNodes);
    }
  }
  for (const node of main.querySelectorAll('*')) for (const {name: key} of [...node.attributes])
    if (key === 'class' || key === 'style' || key === 'id' && !/^returns$/.test(node.id)) node.removeAttribute(key);
  let body = main.innerHTML;
  for (const [before, after] of edits[name] || []) {
    const parts = body.split(before);
    // A policy sentence that moved must be reviewed, not silently skipped.
    if (parts.length !== 2 && before !== '>Pure MEMBERSHIPS<') throw Error(`Policy wording changed in ${name}: ${before}`);
    body = parts.join(after);
  }
  dom.window.close();
  if (name === 'privacy-policy') body = currentMeasurement(body);
  return rebrand(body).replace(/ (?:·|\|)\s*(?:·|\|)?\s*(?=<\/p>)/g, '');
}

async function client(out, products) {
  const stub = {name: 'lab-store', setup(build) {
    const module = (filter, contents, loader = 'js') => {
      build.onResolve({filter}, args => ({path: args.path, namespace: 'lab-' + loader, pluginData: contents}));
      build.onLoad({filter, namespace: 'lab-' + loader}, args => ({contents: args.pluginData, loader, resolveDir: root}));
    };
    const rows = products.flatMap(product => product.variants.map(({id, ...variant}) => ({id, name: product.name, ...variant})));
    const data = Object.values(rows.reduce((all, {id, name, ...variant}) => {(all[id] ??= {id, name, variants: []}).variants.push(variant); return all;}, {}));
    // Only the current catalog reaches the browser.
    module(/(?:^@\/lib|^\.)\/products$/, `export const products=${JSON.stringify(data)};export const getProduct=id=>products.find(item=>item.id===id);export const usd=value=>"$"+value.toFixed(2);`);
    module(/(?:^@\/lib|^\.)\/product-markup$/, 'export const productImage=(product,size)=>product.variants.find(item=>item.size===size)?.image;');
    module(/(?:^@\/lib|^\.)\/format-options$/, 'export const formats={},formatNames=[],labelFor=key=>key,formatSelection=()=>undefined;');
    module(/(?:^@\/lib|^\.)\/supply-prices$/, 'export const supplyPrice=()=>undefined,packAmount=()=>undefined;');
    module(/^\.\/format-photo$/, 'export default ()=>null;');
    // The order form and its messages carry the store name.
    build.onLoad({filter: /[\\/]nextzy-app[\\/].*\.(?:ts|tsx|js)$/}, args => ({contents: rebrand(fs.readFileSync(args.path, 'utf8')), loader: path.extname(args.path).slice(1)}));
    module(/^\.\/pure-mark$/, `export default ()=><span className="pure-wordmark">${brand.name}</span>;`, 'jsx');
    build.onResolve({filter: /^@\/lib\/use-locale$/}, () => ({path: path.join(__dirname, 'client/locale.js')}));
  }};
  const built = await esbuild.build({absWorkingDir: root, entryPoints: ['scripts/lab-store/client/start.js', 'scripts/lab-store/client/measure.js', 'scripts/lab-store/client/pay.js'], outdir: path.join(out, 'assets/lab-store'),
    entryNames: '[name].[hash]', chunkNames: '[name].[hash]', bundle: true, splitting: true, format: 'esm', tsconfig, jsx: 'automatic', platform: 'browser', target: 'es2020',
    metafile: true, minify: true, define: {'process.env.NODE_ENV': '"production"', SUPPORT: JSON.stringify(brand.support), GOOGLE_ADS_ID: JSON.stringify(measurement.googleAdsId), GOOGLE_ADS_LABEL: JSON.stringify(measurement.googleAdsApplicationLabel)}, alias: {'next/image': path.join(root, 'scripts/home/photo.jsx')}, plugins: [stub]});
  const outputs = built.metafile.outputs;
  const entry = name => Object.keys(outputs).find(file => outputs[file].entryPoint === `scripts/lab-store/client/${name}.js`);
  const first = outputs[entry('start')].imports.filter(item => item.kind === 'import-statement').reduce((sum, item) => sum + outputs[item.path].bytes, 0);
  assert(first < 4000, 'Keep React out of page startup');
  return {start: '/assets/lab-store/' + path.basename(entry('start')), measure: '/assets/lab-store/' + path.basename(entry('measure')), pay: '/assets/lab-store/' + path.basename(entry('pay'))};
}

function write(out, route, html) {
  const file = path.join(out, route === '/' ? 'index.html' : route + '.html');
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, html);
}
function hashed(out, name, extension, content) {
  const file = `/assets/lab-store/${name}.${createHash('sha256').update(content).digest('hex').slice(0, 12)}.${extension}`;
  fs.writeFileSync(path.join(out, file), content);
  return file;
}

// Pages kept from the earlier build, and the scripts they load, show the store
// name. A changed script gets a new address so no browser reuses its old copy.
function renameKept(out) {
  const files = new Map();
  const script = address => {
    const file = new URL(address, brand.origin).pathname;
    if (files.has(file)) return files.get(file);
    const target = path.join(out, file);
    if (!fs.existsSync(target)) return address;
    const code = fs.readFileSync(target, 'utf8'), next = rename(code);
    if (next !== code) fs.writeFileSync(target, next);
    files.set(file, next === code ? address : file + '?v=' + createHash('sha256').update(next).digest('hex').slice(0, 12));
    return files.get(file);
  };
  for (const name of reshell) {
    const file = path.join(out, name + '.html');
    const dom = new JSDOM(rename(fs.readFileSync(file, 'utf8')));
    for (const node of dom.window.document.querySelectorAll('script[src]:not([src*="://"])')) node.setAttribute('src', script(node.getAttribute('src')));
    for (const node of dom.window.document.querySelectorAll('link[rel="preload"][as="script"][href^="/"]')) node.setAttribute('href', script(node.getAttribute('href')));
    fs.writeFileSync(file, dom.serialize());
    dom.window.close();
  }
}

function refreshShell(html, name, assets, out) {
  const dom = new JSDOM(html), doc = dom.window.document;
  for (const node of doc.querySelectorAll('body > header, body > footer, body > nav.pure-dock, script[src*="public-store-nav"], script[src^="/assets/crawl/"], script[src*="-chrome.js"], script[src*="plain-store.js"], script[src*="navigation."], link[type="application/rss+xml"]')) node.remove();
  for (const node of doc.querySelectorAll('script[src^="/"],link[rel="stylesheet"][href^="/"]'))
    if (!fs.existsSync(path.join(out, (node.getAttribute('src') || node.getAttribute('href')).replace(/[?#].*$/, '')))) node.remove();
  // The account scripts expect this dialog. Its suggestions named the earlier catalog.
  for (const node of doc.querySelectorAll('.pure-popular-searches')) node.remove();
  const main = doc.querySelector('main');
  assert(main, 'Missing document: ' + name);
  main.insertAdjacentHTML('beforebegin', shell.header);
  doc.body.insertAdjacentHTML('beforeend', shell.footer);
  doc.head.insertAdjacentHTML('beforeend', assets.head);
  if (!doc.querySelector('meta[name="robots"]')) doc.head.insertAdjacentHTML('beforeend', '<meta name="robots" content="noindex,follow">');
  if (name === 'gift-cards') {
    // Issued cards can still be claimed. New cards are no longer sold.
    doc.head.insertAdjacentHTML('beforeend', '<style>.gc-builder,.gc-nav,#gc-faq{display:none!important}</style>');
    // The claim form has its own script. The rest belonged to the earlier store header.
    for (const node of doc.querySelectorAll('#bar, #pure-us-notice, footer:not(.lab-footer), script[src*="-store.js"]')) node.remove();
    doc.title = 'Claim a Gift Card | ' + brand.name;
    doc.querySelector('.gc-title').innerHTML = '<h1>Claim a gift card</h1><p>New gift cards are no longer sold. Cards already issued still work.</p>';
  }
  const next = dom.serialize();
  dom.window.close();
  return next;
}

async function publish(out) {
  const products = catalog(), files = reports(), legacy = routes.readLegacy();
  const current = new Set(Object.values(scope.products).flat());
  const retired = [...new Set(legacy.rewrites.map(row => /^\/product\/([a-z0-9-]+)$/.exec(row.source)?.[1]).filter(id => id && !current.has(id)))];
  const nextCss = path.join(out, '_next/static/css');
  const drawer = fs.readdirSync(nextCss).sort().map(name => fs.readFileSync(path.join(nextCss, name), 'utf8')).join('\n');
  const source = Object.fromEntries(Object.keys(policies).map(name => [name, fs.readFileSync(path.join(out, name + '.html'), 'utf8')]));

  fs.rmSync(path.join(out, 'assets/lab-store'), {recursive: true, force: true});
  fs.mkdirSync(path.join(out, 'assets/lab-store'), {recursive: true});
  await require('./images.cjs')(out, products);
  const style = esbuild.transformSync(fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8'), {loader: 'css', minify: true}).code;
  const css = hashed(out, 'lab', 'css', style), {start, measure, pay} = await client(out, products), bag = hashed(out, 'bag', 'css', drawer);
  // A stable address for the few pages an API renders itself.
  fs.writeFileSync(path.join(out, 'assets/lab-store/lab.css'), style);
  const icons = '<link rel="icon" type="image/png" sizes="192x192" href="/favicon-pure-circle-192.png"><link rel="icon" type="image/svg+xml" sizes="any" href="/favicon-pure-circle.svg"><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon-pure-circle.png">';
  const common = `<link rel="stylesheet" href="${css}"><meta name="lab-bag-css" content="${bag}"><script type="module" src="${start}"></script>`;
  const assets = {head: icons + common + `<script type="module" src="${measure}"></script>`};

  for (const name of removed) fs.rmSync(path.join(out, name), {recursive: true, force: true});
  for (const name of fs.readdirSync(path.join(out, '_next/static'))) if (!['css', 'media'].includes(name)) fs.rmSync(path.join(out, '_next/static', name), {recursive: true});
  for (const name of fs.readdirSync(out)) {
    if (name.endsWith('.html') && !documents.test(name)) fs.rmSync(path.join(out, name));
    if (/^(?:index|customer-care|store-terms|store-privacy|privacy-choices)\.txt$/.test(name)) fs.rmSync(path.join(out, name));
  }
  for (const name of reshell) {
    const file = path.join(out, name + '.html');
    fs.writeFileSync(file, refreshShell(fs.readFileSync(file, 'utf8'), name, {head: common}, out));
  }
  renameKept(out);
  require('./admin.cjs').admin(out);
  const built = pages.build({products, reports: files, assets});
  for (const [name, [title, description, index = true]] of Object.entries(policies))
    built.push({path: '/' + name, index, html: pages.document({path: '/' + name, title, description, index, assets, body: `<div class="lab-prose">${policy(source[name], name)}${name === 'privacy-choices' ? choice : ''}</div>`})});
  // No measurement on this page. Stripe's own script loads only when a payment opens.
  built.push({path: '/pay', index: false, html: pages.document({path: '/pay', title: 'Payment', description: 'Pay for your order by card.', index: false, body: pages.payPage(),
    assets: {head: icons + common + `<script type="module" src="${pay}"></script>`}})});
  for (const page of built) write(out, page.path, page.html);

  for (const name of ['admin-lab-accounts.html', 'admin-lab-accounts.js']) fs.copyFileSync(path.join(__dirname, name), path.join(out, name));

  const listed = built.filter(page => page.index).map(page => page.path);
  // The payment pages call these two functions. No purchase details leave them.
  fs.writeFileSync(path.join(out, 'purchase-receipt.js'), 'window.PurePurchase={begin(){},confirmed(){}};\n');

  fs.writeFileSync(path.join(out, 'sitemap.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + listed.map(route => `  <url><loc>${pages.origin + route}</loc></url>`).join('\n') + '\n</urlset>\n');
  const robots = path.join(out, 'robots.txt');
  fs.writeFileSync(robots, rebrand(fs.readFileSync(robots, 'utf8')));
  const facts = products.map(product => `- [${product.name}](${pages.origin}/product/${product.id}): ${product.description} Sizes and prices: ${product.variants.map(variant => `${variant.sizeLabel} $${variant.priceUSD.toFixed(2)}`).join(', ')}.`);
  const summary = `# ${brand.name}\n\n> ${brand.name} (${new URL(brand.origin).host}) sells research peptides and laboratory solutions to approved laboratories and businesses in the United States. Laboratory research only. Not for human or animal use.\n\nBuyers need an approved lab account. Orders ship to US addresses only. ${pages.savingsText} Published lab reports describe supplier samples and are not matched to a ${brand.name} inventory lot.\n\n## Products\n\n${facts.join('\n')}\n\n## Pages\n\n- [Lab Reports](${pages.origin}/lab-reports): ${files.length} supplier reports, searchable by lot or report number.\n- [Lab Accounts](${pages.origin}/lab-accounts): who can buy and how to apply.\n- [Support](${pages.origin}/support): contact form and common questions.\n- [Shipping Policy](${pages.origin}/shipping-policy): US rates.\n- [Research Use Policy](${pages.origin}/research-use-policy)\n`;
  fs.writeFileSync(path.join(out, 'llms.txt'), summary);
  fs.writeFileSync(path.join(out, 'llms-full.txt'), summary + '\n## Lab reports\n\n' + files.map(report => `- ${report.name} ${report.size}: ${report.lab}, report ${report.report}, lot ${report.lot || 'not printed'}, ${report.date}. ${report.url}`).join('\n') + '\n');

  const config = routes.transform(legacy, {pages: built.map(page => page.path), products: products.map(product => product.id), retired});
  fs.writeFileSync(routes.configFile, JSON.stringify(config, null, 2) + '\n');
  verify(out, built, config);
  console.log(`Published ${built.length} storefront pages with ${products.length} products and ${files.length} lab reports.`);
}

function verify(out, built, config) {
  const own = new Set(config.rewrites.map(row => row.source)), first = new Set(config.redirects.map(row => row.source));
  for (const row of config.rewrites) if (!row.destination.startsWith('/api/')) assert(fs.existsSync(path.join(out, row.destination)), 'Missing document for ' + row.source);
  for (const page of built) {
    if (page.path !== '/404') assert(own.has(page.path) && !first.has(page.path), 'Unreachable page: ' + page.path);
    const doc = new JSDOM(page.html).window.document;
    assert.equal(doc.querySelectorAll('h1').length, 1, 'One heading per page: ' + page.path);
    for (const node of doc.querySelectorAll('a[href^="/"],img[src^="/"],link[href^="/"],script[src^="/"]')) {
      const target = (node.getAttribute('href') || node.getAttribute('src')).replace(/[?#].*$/, '');
      assert(own.has(target) || /^\/account(?:\/|$)/.test(target) || /\.[a-z0-9]+$/.test(target) && fs.existsSync(path.join(out, target)), `Broken link on ${page.path}: ${target}`);
    }
  }
}
module.exports = {publish, policy, policies};
if (require.main === module) publish(path.resolve(process.argv[2] || path.join(root, 'public-build'))).catch(error => {console.error(error); process.exitCode = 1;});
