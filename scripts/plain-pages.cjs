'use strict';

// Run after the native, regional and Next exports. Public HTML can also be
// requested by filename, including size-specific pre-rendered documents.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {transformSync} = require('esbuild');
const {JSDOM} = require('jsdom');
const {header,publicHeader,isPrivateShell,footer,publicFooter} = require('../lib/plain-shell.cjs');
const {referenceLinks} = require('./reference-links.cjs');
const {refreshAccountChrome} = require('./account-public-chrome.cjs');
const root = path.resolve(__dirname,'..');
const out = path.join(root,'public-build');
const read = f => fs.readFileSync(f,'utf8');
const hash = text => createHash('sha256').update(text).digest('hex').slice(0,16);
const htmlFiles = dir => fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry => {
  const file = path.join(dir,entry.name);
  return entry.isDirectory() ? htmlFiles(file) : entry.name.endsWith('.html') ? [file] : [];
});

// These two standalone scripts bypass the earlier public asset publisher.
// Preserve classic-script bindings and derive cache keys from the served bytes.
const compactScript = file => transformSync(read(file), {
  loader:'js', sourcefile:file, target:'esnext', charset:'utf8', legalComments:'inline',
  minifyWhitespace:true, minifySyntax:false, minifyIdentifiers:false, treeShaking:false
}).code;

// The same local stylesheet supplies typography, colours and navigation
// for both the exported catalog and these static or server-rendered pages.
function publishAssets() {
  const css = ['plain-store.css','plain-forms.css','plain-query.css'].map(file=>read(path.join(__dirname,file))).join('\n');
  const js = compactScript(path.join(__dirname,'plain-store.js'));
  fs.writeFileSync(path.join(out,'public-store-nav.js'),compactScript(path.join(__dirname,'public-store-nav.js')));
  fs.writeFileSync(path.join(out,'assets/plain-store.css'),css);
  fs.writeFileSync(path.join(out,'assets/plain-store.js'),js);
  return '<link rel="stylesheet" href="/assets/plain-store.css?v='+hash(css)+'"><link rel="stylesheet" href="/assets/pure-light.css"><script defer="" src="/assets/plain-store.js?v='+hash(js)+'"></script>';
}

// Retain the layout rules for stateful account, order and planner components.
// Keep them below the shared typography and controls in the cascade.
const native = /^(account|track-order|payment-options|monthly-orders|bulk-orders|volume-pricing|memberships|subscribe-and-save|gift-cards|partner-program|spin-and-save|research-builder|research-checkout|checkout-result|guest-interac-pay|pay|cart|coas|contact|rewards)\.html$/;
const layers = new Map();
function legacyCss(css) {
  return '@layer legacy {\n'+css.replace(/@font-face\s*\{[^}]*\}|@import\s+[^;]+;|!important/gi,'')+'\n}';
}
function keepLayout(link) {
  const url = link.getAttribute('href').split('?')[0];
  if (!/^\/[\w./-]+\.css$/.test(url) || url.includes('..')) return link.remove();
  const file = path.join(out,url);
  if (!fs.existsSync(file)) return link.remove();
  if (!layers.has(url)) {
    const css = legacyCss(read(file));
    const name = '/assets/plain-layout.'+hash(css)+'.css';
    fs.writeFileSync(path.join(out,name),css);
    layers.set(url,name);
  }
  link.setAttribute('href',layers.get(url));
}

function removePhotos(doc) {
  for (const node of doc.querySelectorAll('.detail-visual,.ap-detail-image,.product-image,.ed-material-image,.pure-blend-card-image,.pure-coa-hero-art,.pr-library-photo,.start-brand,.pure-auth-visual-stage,.spin-save-shortcut')) node.remove();
  // Retain original report sheets opened by the reader, plus third-party
  // verification frames. Decorative photography never enters the page load.
  for (const node of doc.querySelectorAll('img,picture,video')) {
    if (node.closest('.coa-image-sheets,.ap-coa-dialog,.ap-coa-image-pages,noscript')) continue;
    node.remove();
  }
  for (const template of doc.querySelectorAll('template')) removePhotos(template.content);
}

// Keep the existing help and policy links available without carrying over
// the promotional footer, newsletter artwork or full menu on every screen.
function siteLinks(doc) {
  const links = doc.querySelector('footer .pure-site-footer-grid');
  if (!links) return null;
  const directory=doc.createElement('details');
  directory.className='plain-directory';
  directory.innerHTML='<summary>Site links</summary><a href="/search">Search</a>';
  directory.append(links);
  const legal=doc.querySelector('footer .pure-site-footer-legal');
  if (legal) directory.append(legal);
  return directory;
}

function disclosure(node, label) {
  const details=node.ownerDocument.createElement('details');
  const summary=node.ownerDocument.createElement('summary');
  summary.textContent=label;
  node.replaceWith(details);
  details.append(summary,node);
}

// This planner uses the native cart dialog after adding a plan. Preserve its
// action when moving from the old compact header to the full storefront nav.
function preserveSubscriptionBag(doc) {
  if (!doc.querySelector('#ap-cart-dialog')) return;
  const bag=doc.querySelector('.plain-top [data-plain-bag]');
  if (!bag || bag.matches('button[data-action="cart"]')) return;
  const button=doc.createElement('button');
  button.type='button';
  button.dataset.action='cart';
  button.dataset.plainBag='';
  button.setAttribute('aria-label',bag.getAttribute('aria-label'));
  button.setAttribute('aria-haspopup','dialog');
  button.setAttribute('aria-controls','ap-cart-dialog');
  button.append(...bag.childNodes);
  bag.replaceWith(button);
  doc.querySelector('.plain-top').classList.add('ap-header');
}

function adapt(html, name, assets, navigation) {
  const dom = new JSDOM(html);
  try {
    const doc = dom.window.document;
    const main = doc.querySelector('main');
    if (!main) throw Error('Missing main element in '+name);
    const isNative = native.test(name);
    if (isNative) doc.body.classList.add('plain-native');
    if (!main.id) main.id='plain-content';
    // The previous home export is still accessible by its literal filename.
    // The active home, checkout and product galleries are separate Next files.
    if (name==='__pure_design/pages/index.html') {
      for (const node of doc.querySelectorAll('script[src*="/storefront-commerce."],script[src*="/storefront-ui."]')) node.remove();
      main.innerHTML='<h1>PURE</h1><p><a href="/">All products</a></p><p><a href="/coas">Lab reports</a></p><p><a href="/research-documentation">Research library</a></p><p><a href="/faq">Frequently asked questions</a></p>';
    }
    const directory=siteLinks(doc);
    for (const nav of main.querySelectorAll('nav.guide-toc')) {
      const heading=nav.querySelector(':scope > p:first-child');
      if (!heading || !nav.querySelector('a[href^="#"]')) continue;
      disclosure(nav,heading.textContent);
      heading.remove();
    }
    const chart=main.querySelector('figure:has(#trace-diagram-title)');
    if (chart) disclosure(chart,'View example chromatogram');
    // Reuse original IDs, form actions, language, fragment targets, canonicals,
    // structured data, consent dialogs, analytics and application scripts.
    for (const node of doc.querySelectorAll('body > header,body > .pure-site-announcement,body > .ap-announcement,body > .guide-skip,body > .pure-site-skip,body > .ap-skip,body > .skip-link,body > footer')) {
      for (const dialog of node.querySelectorAll('dialog:not(.pure-shop-sheet)')) doc.body.append(dialog);
      node.remove();
    }
    for (const node of doc.querySelectorAll('link[rel="preload"][as="font"],link[rel="preload"][as="image"],link[rel="preload"][as="video"],link[rel="preconnect"][href*="fonts."]')) node.remove();
    for (const node of doc.querySelectorAll('link[rel="stylesheet"],style')) {
      if (node.closest('noscript')) continue;
      if (!isNative) node.remove();
      else if (node.tagName==='LINK') keepLayout(node);
      else node.textContent=legacyCss(node.textContent);
    }
    for (const node of doc.querySelectorAll('script[src]')) {
      const url = node.getAttribute('src');
      if (/\/(?:shell|navigation)\.[a-f0-9]{16}\.js$/.test(url)) node.setAttribute('src',navigation);
      else if (/\/(?:storefront-navigation|motion|ambient-motion)(?:\.[a-f0-9]{16})?\.js(?:\?|$)/.test(url)) node.remove();
    }
    removePhotos(doc);
    const theme=doc.querySelector('meta[name="theme-color"]') || doc.createElement('meta');
    theme.name='theme-color';
    theme.content='#f6f7fc';
    doc.head.append(theme);
    doc.head.insertAdjacentHTML('beforeend',assets);
    main.insertAdjacentHTML('beforebegin',isPrivateShell(name)?header:publicHeader);
    if (name==='subscribe-and-save.html') preserveSubscriptionBag(doc);
    const skip=doc.createElement('a');
    skip.className='plain-skip ap-skip';
    skip.href='#'+main.id;
    skip.textContent='Skip to content';
    doc.body.prepend(skip);
    main.insertAdjacentHTML('afterend',isPrivateShell(name)?footer:publicFooter);
    if (directory) doc.querySelector('.plain-footer').prepend(directory);
    if (!doc.getElementById('year')) doc.querySelector('.plain-footer').insertAdjacentHTML('beforeend','<span id="year" hidden></span>');
    if (doc.documentElement.lang.startsWith('fr')) {
      skip.textContent='Aller au contenu';
      doc.querySelector('[data-plain-back]')?.setAttribute('aria-label','Retour');
      for (const bag of doc.querySelectorAll('[data-plain-bag]')) bag.setAttribute('aria-label','Ouvrir le panier');
    }
    if (!doc.querySelector('meta[name="viewport"]')) doc.head.insertAdjacentHTML('afterbegin','<meta name="viewport" content="width=device-width, initial-scale=1">');
    return dom.serialize();
  } finally { dom.window.close(); }
}

async function build() {
  const assets = publishAssets();
  const source = JSON.parse(read(path.join(root,'redesign/release-manifest.json'))).assets['navigation.js'];
  if (!source || !fs.existsSync(path.join(out,source))) throw Error('Missing navigation script');
  const code = compactScript(path.join(out,source));
  const navigation = '/assets/pure-design/navigation.'+hash(code)+'.js';
  fs.writeFileSync(path.join(out,navigation),code);
  function render(html,name) {
    let result=html.includes('/assets/plain-store.css')
      ? html.replace(/<link rel="stylesheet" href="\/assets\/plain-store\.css[^"]*">(?:<link rel="stylesheet" href="\/assets\/pure-light\.css">)?\s*<script defer(?:="")? src="\/assets\/plain-store\.js[^"]*"><\/script>/,assets)
      : adapt(html,name,assets,navigation);
    // A repeat publish or checked-in search shell may still carry the old public masthead.
    if (!isPrivateShell(name) && !result.includes('pure-public-header')) {
      result=result.replace(/<header\b[^>]*\bclass="[^"]*\bplain-top\b[^"]*"[^>]*>[\s\S]*?<\/header>/,publicHeader);
      if (name==='subscribe-and-save.html') {
        const dom=new JSDOM(result);
        try { preserveSubscriptionBag(dom.window.document); result=dom.serialize(); }
        finally { dom.window.close(); }
      }
    }
    if (!isPrivateShell(name)) result=result.replace(/<nav\b[^>]*\bclass="[^"]*\bpure-dock\b[^"]*"[^>]*>[\s\S]*?<\/nav>/g,'');
    if (!result.includes(assets) || !result.includes('data-plain-bag') || (isPrivateShell(name) && !result.includes('data-plain-back'))) {
      throw Error('Incomplete storefront styling on '+name);
    }
    // Only regional products include the review widget. Change the rating
    // anchor alone, including on a repeat publish of a previously styled file.
    const reviewed=result.replace(/(<a\b[^>]*\bdata-product-rating="([a-z0-9-]+)"[^>]*\bhref=")(\/product\/\2#reviews")/g,
      (tag,prefix,id,href)=>fs.existsSync(path.join(out,'__pure_design','pages','ca','product',id,'index.html'))?prefix+'/ca'+href:tag);
    // Previously styled pages can also be inputs to a repeat build.
    const branded=reviewed.replace(/(<p\b[^>]*class="[^"]*\bpure-local-eyebrow\b[^"]*"[^>]*>)PURE · Waterloo Region(?=<\/p>)/g,'$1Pure · Waterloo Region');
    return referenceLinks(name==='account.html'||name==='monthly-orders.html'?refreshAccountChrome(branded,{subscription:name==='monthly-orders.html'}):branded).replace(/(src=["'])\/assets\/pure-design\/navigation\.[a-f0-9]{16}\.js(?=["'])/g,'$1'+navigation);
  }
  let styled=0,store=0;
  for (const file of htmlFiles(out)) {
    const name=path.relative(out,file).split(path.sep).join('/');
    if (/^(admin-|studio-|merchant-landing\.html$)/.test(name)) continue;
    const html=read(file);
    if (html.includes('/_next/static/') && !html.includes('/assets/plain-store.css')) {store++;continue;}
    fs.writeFileSync(file,render(html,name));
    styled++;
    // Release pending jsdom tasks before constructing the next document.
    await new Promise(resolve => setImmediate(resolve));
  }
  const query=path.join(root,'lib/public-catalog-shell.html');
  const base=read(query);
  if (!base.includes('<!-- public-catalog-results -->')) throw Error('Missing search results slot');
  fs.writeFileSync(query,render(base,'query'));
  console.log('Public layout verified for '+styled+' additional HTML documents, '+store+' storefront documents and the search template.');
}
module.exports = {build};
if (require.main === module) build().catch(error => { console.error(error); process.exitCode = 1; });
