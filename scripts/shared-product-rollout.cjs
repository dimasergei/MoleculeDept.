'use strict';

// Promote the original design renderer's USD artifact, which is also the
// source of the Canadian detail. Use stable route cohorts, not user cookies.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const origin = 'https://getpurelabs.com';
const pilot = 'bpc-157';
const publicSlug = /^[a-z0-9][a-z0-9-]*$/;
const sharedDestination = /^\/__pure_design\/(?:pages|variants)\/product\//;
const digest = value => createHash('sha256').update(value).digest('hex');

function cohort(ids, level) {
  const percent = Number(level ?? 100);
  if (![0, 10, 50, 100].includes(percent)) throw Error('PURE_US_DETAIL_ROLLOUT must be 0, 10, 50 or 100.');
  const order = [...new Set(ids)].sort((a,b) => a===b ? 0 : a===pilot ? -1 : b===pilot ? 1 : digest(a).localeCompare(digest(b), 'en'));
  return new Set(order.slice(0, Math.ceil(order.length * percent / 100)));
}

function routesFor(ids, rewrites, percent) {
  const eligible = ids.filter(id => publicSlug.test(id) && rewrites.some(rule =>
    rule.source==='/product/'+id && sharedDestination.test(rule.destination) && !rule.has && !rule.missing));
  const promoted = cohort(eligible, percent);
  const plan = new Map();
  for (const id of promoted) {
    const route = '/product/'+id;
    const details = rewrites.filter(rule => rule.source===route && sharedDestination.test(rule.destination));
    const primary = details.find(rule=>!rule.has&&!rule.missing);
    if (!primary) throw Error('Missing base shared product '+route);
    const variants = details.filter(rule=>rule.has?.some(condition=>condition.type==='query' && condition.key==='size'));
    plan.set(id, {route, primary, variants, viewer: {source:route+'/view',destination:'/__pure_viewer/'+id+'.html'}});
  }
  return plan;
}

const lotRewrite={source:'/coas',has:[{type:'query',key:'product'},{type:'query',key:'lot'}],destination:'/api/customer-config?catalog_view=coas&view=lot'};
const viewerHeader={source:'/product/:productSlug/view',headers:[{key:'X-Robots-Tag',value:'noindex, follow'}]};
const directHeader={...viewerHeader,source:'/__pure_viewer/:path*'};
const orderedRoutes=({variants,primary,viewer})=>[...variants,primary,viewer];

// Vercel can snapshot checked-in routes before its build. The regional
// renderer indexes USD and CAD variants in the same order.
function mirrorPlan(rewrites) {
  const regional=rewrites.filter(row=>/^\/ca\/product\/[a-z0-9-]+$/.test(row.source)&&/^\/__pure_design\/(pages|variants)\/ca\/product\//.test(row.destination));
  const american=regional.map(row=>({...row,source:row.source.slice(3),destination:row.destination.replace(/^(\/__pure_design\/(?:pages|variants))\/ca\//,'$1/')}));
  return routesFor(american.filter(row=>!row.has&&!row.missing).map(row=>row.source.slice('/product/'.length)),american,100);
}

function assertMirror(config,actual) {
  const expected=mirrorPlan(config.rewrites);
  if(!expected.size)throw Error('No eligible US product routes in Vercel config');
  for(const [id,entry] of expected){
    const rules=orderedRoutes(entry);
    if(actual){
      const found=actual.get(id);
      if(!found||JSON.stringify(orderedRoutes(found))!==JSON.stringify(rules))throw Error('Generated USD routes diverge for '+id);
    }else{
      const wildcard=config.rewrites.findIndex(row=>row.source==='/product/:slug'&&row.destination==='/product/:slug.html');
      const found=config.rewrites.filter(row=>row.source===entry.route||row.source===entry.viewer.source);
      if(wildcard<0||JSON.stringify(found)!==JSON.stringify(rules)||found.some(row=>config.rewrites.indexOf(row)>=wildcard))
        throw Error('Missing or shadowed pinned USD route '+id);
    }
  }
  if(actual&&actual.size!==expected.size)throw Error('Generated USD catalog has unmirrored products');
  if(!actual){
    if(JSON.stringify(config.rewrites.find(row=>row.source==='/coas'))!==JSON.stringify(lotRewrite))throw Error('Exact lot path must precede the archive');
    for(const header of [viewerHeader,directHeader])if(!config.headers.some(row=>JSON.stringify(row)===JSON.stringify(header)))throw Error('Missing viewer noindex header '+header.source);
  }
  return expected;
}

// The original page must also be served from pinned destinations when the
// env switch rolls back a cohort, after generated-output validation finishes.
function publishRollback(out,fullPlan,promoted){
  for(const [id,entry] of fullPlan){
    if(promoted.has(id))continue;
    for(const {destination} of [entry.primary,...entry.variants])fs.copyFileSync(path.join(out,'product',id+'.html'),path.join(out,destination));
  }
}

function attachLotLookup(doc, route) {
  const reports=doc.getElementById('panel-documents');
  if(!reports)throw Error('Missing report section '+route);
  const section=doc.createElement('section');
  section.id='lot-lookup';
  section.innerHTML='<h3>Look up a lot report</h3><form action="/coas" method="get"><input type="hidden" name="product"><label for="pure-lot-number">Lot number</label><input id="pure-lot-number" name="lot" type="text" autocapitalize="off" spellcheck="false" required maxlength="120"><button type="submit">Find report</button></form>';
  section.querySelector('[name="product"]').value=route.slice('/product/'.length);
  reports.append(section);
}

function attachOfferNavigation(doc, route, viewer) {
  const detail = doc.querySelector('[data-detail-product]');
  const fieldset = detail?.querySelector('fieldset.pure-size-options');
  if (!detail || !fieldset || !doc.querySelector('#ap-age-dialog [data-action="age-confirm"]')) throw Error('Missing shared purchase controls '+route);
  if (doc.querySelectorAll('h1').length!==1 || doc.querySelector('main [aria-modal="true"],main[aria-modal="true"]')) throw Error('Invalid document product shell '+route);
  detail.dataset.productTemplate='shared-us';
  const staticNav=doc.createElement('nav');
  staticNav.setAttribute('aria-label','Select a size without JavaScript');
  for (const radio of fieldset.querySelectorAll('input[type=radio][data-size-choice]:not(:disabled)')) {
    const link=doc.createElement('a');
    link.href=route+'?size='+encodeURIComponent(radio.value);
    if(radio.hasAttribute('checked'))link.setAttribute('aria-current','page');
    link.textContent=radio.value;
    staticNav.append(link, doc.createTextNode(' '));
  }
  const noscript=doc.createElement('noscript');
  noscript.append(staticNav);
  fieldset.after(noscript);
  if (doc.getElementById('reviews')) {
    for (const rating of detail.querySelectorAll('[data-product-rating]')) rating.setAttribute('href','#reviews');
  }
  const viewerLink=doc.createElement('a');
  viewerLink.href=viewer.source;
  viewerLink.textContent='Open product viewer';
  viewerLink.className='plain-viewer-link';
  detail.querySelector('h1').after(viewerLink);
  const script=doc.createElement('script');
  script.defer=true;
  script.src='/assets/us-product-entry.js';
  doc.head.append(script);
  const stylesheet=doc.createElement('link');
  stylesheet.rel='stylesheet';stylesheet.href='/assets/shared-product.css';doc.head.append(stylesheet);
}

// Match the region exporter: approved offer order chooses the exact packaged
// variant. Never fall back to the old merchant PNG/SVG or a different size.
function verifiedArtwork(product, read) {
  if(!product?.variants?.length)throw Error('Missing approved offer artwork catalog');
  const bySize=new Map();
  for(const [index,offer] of product.variants.entries()) {
    const asset=product.variants.length>1 ? '/assets/pure-variants/'+product.id+'-'+index+'.webp' : product.image;
    if(typeof offer.size!=='string'||!offer.size||bySize.has(offer.size)||!/^\/assets\/(?:pure-variants|yeezy-products)\/[a-z0-9-]+\.webp$/.test(asset))
      throw Error('Invalid approved artwork mapping '+product.id+' '+offer.size);
    const bytes=read(asset);
    if(bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WEBP')
      throw Error('Artwork is not WebP for '+product.id+' '+offer.size+': '+asset);
    bySize.set(offer.size,origin+asset);
  }
  return bySize;
}

function publishArtwork(doc, route, artwork) {
  const selected=doc.querySelector('#detail-size option[selected]')?.value;
  const selectedImage=artwork.get(selected);
  if(!selectedImage)throw Error('Unmapped selected size on '+route+': '+selected);
  const emitted=new Set();
  let groups=0;
  for(const script of doc.head.querySelectorAll('script[type="application/ld+json"]')) {
    const record=JSON.parse(script.textContent);
    for(const item of record['@graph']||[record]) {
      if(!['Product','ProductGroup'].includes(item['@type']))continue;
      groups++;
      for(const variant of item.hasVariant||[item]) {
        const size=variant.size || (variant.url && new URL(variant.url,origin).searchParams.get('size'));
        const image=artwork.get(size);
        if(!image || emitted.has(size))throw Error('Unmapped or duplicate structured offer on '+route+': '+size);
        variant.image=image;
        emitted.add(size);
      }
      item.image=selectedImage;
    }
    script.textContent=JSON.stringify(record).replace(/</g,'\\u003c');
  }
  if(groups!==1||emitted.size!==artwork.size)throw Error('Incomplete structured offers on '+route);
  const image=doc.createElement('img');
  image.src=new URL(selectedImage).pathname;
  image.alt=doc.querySelector('[data-detail-product] h1').textContent.trim();
  image.decoding='async';
  image.className='shared-product-image';
  doc.querySelector('[data-detail-product] h1').before(image);
  for(const selector of ['meta[property="og:image"]','meta[name="twitter:image"]']) {
    const tag=doc.querySelector(selector);
    if(!tag)throw Error('Missing share image on '+route);
    tag.content=selectedImage;
  }
  doc.querySelector('meta[property="og:image:type"]')?.setAttribute('content','image/webp');
  for(const name of ['og:image:width','og:image:height'])doc.querySelector('meta[property="'+name+'"]')?.remove();
}

function publish(out, config, plan, products) {
  if (!plan.size) return;
  const {JSDOM} = require('jsdom');
  const write = (relative,html) => {
    const name = path.join(out,relative);
    fs.mkdirSync(path.dirname(name),{recursive:true});
    fs.writeFileSync(name,html);
  };
  const catalog=new Map(products.map(product=>[product.id,product]));
  for (const [id, {route,primary,variants,viewer}] of plan) {
    const artwork=verifiedArtwork(catalog.get(id),asset=>fs.readFileSync(path.join(out,asset)));
    const legacy=fs.readFileSync(path.join(out,'product',id+'.html'),'utf8');
    const legacyDOM=new JSDOM(legacy);
    try {
      const doc=legacyDOM.window.document;
      if(!doc.querySelector('.pure-viewer') || doc.querySelector('link[rel="canonical"]')?.href!==origin+route)
        throw Error('Invalid legacy viewer '+route);
      for (const node of doc.querySelectorAll('meta[name="robots"],meta[name="googlebot"],link[rel="alternate"][hreflang]')) node.remove();
      const robots=doc.createElement('meta');robots.name='robots';robots.content='noindex,follow';doc.head.append(robots);
      write(viewer.destination,legacyDOM.serialize());
    } finally { legacyDOM.window.close(); }
    for (const rule of [primary,...variants]) {
      const dom=new JSDOM(fs.readFileSync(path.join(out,rule.destination),'utf8'));
      try {
        const doc=dom.window.document;
        if (doc.documentElement.lang!=='en-US'||doc.querySelector('link[rel="canonical"]')?.href!==origin+route)
          throw Error('Incorrect market or canonical on '+rule.destination);
        attachOfferNavigation(doc,route,viewer);
        attachLotLookup(doc,route);
        publishArtwork(doc,route,artwork);
        write(rule.destination,dom.serialize());
      } finally { dom.window.close(); }
    }
  }
  const views=[...plan.values()].map(entry=>entry.viewer.source);
  config.headers=[...(config.headers||[]).filter(row=>![viewerHeader.source,directHeader.source].includes(row.source)),viewerHeader,directHeader];
  // Do not add viewer routes to sitemap or alternate relationships.
  if(views.some(route=>fs.readFileSync(path.join(out,'sitemap.xml'),'utf8').includes(origin+route+'</loc>')))
    throw Error('Viewer must not enter the sitemap');
  for (const asset of ['us-product-entry.js','shared-product.css'])
    fs.copyFileSync(path.join(__dirname,asset),path.join(out,'assets',asset));
}
module.exports={cohort,routesFor,publish,attachOfferNavigation,attachLotLookup,verifiedArtwork,publishArtwork,assertMirror,mirrorPlan,orderedRoutes,publishRollback,lotRewrite,viewerHeader,directHeader};
