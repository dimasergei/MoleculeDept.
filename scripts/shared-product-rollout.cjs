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
  const percent = Number(level ?? 10);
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
  noscript.innerHTML=staticNav.outerHTML;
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

function publish(out, config, plan) {
  if (!plan.size) return;
  const {JSDOM} = require('jsdom');
  const write = (relative,html) => {
    const name = path.join(out,relative);
    fs.mkdirSync(path.dirname(name),{recursive:true});
    fs.writeFileSync(name,html);
  };
  for (const [id, {route,primary,variants,viewer}] of plan) {
    const legacy=fs.readFileSync(path.join(out,'product',id+'.html'),'utf8');
    const legacyDOM=new JSDOM(legacy);
    let artwork;
    try {
      const doc=legacyDOM.window.document;
      if(!doc.querySelector('.pure-viewer') || doc.querySelector('link[rel="canonical"]')?.href!==origin+route)
        throw Error('Invalid legacy viewer '+route);
      const metadata = [...doc.querySelectorAll('script[type="application/ld+json"]')].flatMap(script=>{
        const record=JSON.parse(script.textContent);
        return record['@graph']||[record];
      });
      artwork = new Map(metadata.find(record=>record['@type']==='ProductGroup')?.hasVariant?.map(v=>[v.sku,v.image])||[]);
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
        const selected=doc.querySelector('#detail-size option[selected]')?.value;
        let selectedImage;
        for(const script of doc.head.querySelectorAll('script[type="application/ld+json"]')) {
          const record=JSON.parse(script.textContent);
          for(const item of record['@graph']||[record]) {
            if(item['@type']!=='ProductGroup')continue;
            for(const variant of item.hasVariant||[]) {
              const candidate=artwork.get(variant.sku);
              const asset=candidate ? new URL(candidate,origin) : null;
              if(asset?.origin===origin && asset.pathname.endsWith('.webp') && fs.existsSync(path.join(out,asset.pathname))) variant.image=asset.href;
            }
            const active=item.hasVariant?.find(variant=>selected && variant.url && new URL(variant.url,origin).searchParams.get('size')===selected) || item.hasVariant?.[0];
            selectedImage=active?.image;
            if(selectedImage)item.image=selectedImage;
          }
          script.textContent=JSON.stringify(record).replace(/</g,'\\u003c');
        }
        if(selectedImage) {
          const image=doc.createElement('img');
          image.src=new URL(selectedImage).pathname;
          image.alt=doc.querySelector('[data-detail-product] h1').textContent.trim();
          image.decoding='async';
          image.className='shared-product-image';
          doc.querySelector('[data-detail-product] h1').before(image);
          doc.querySelector('meta[property="og:image"]')?.setAttribute('content',selectedImage);
          doc.querySelector('meta[name="twitter:image"]')?.setAttribute('content',selectedImage);
          doc.querySelector('meta[property="og:image:type"]')?.setAttribute('content','image/webp');
          for (const name of ['og:image:width','og:image:height']) doc.querySelector('meta[property="'+name+'"]')?.remove();
        }
        write(rule.destination,dom.serialize());
      } finally { dom.window.close(); }
    }
  }
  const views=[...plan.values()].map(entry=>entry.viewer.source);
  const viewerHeader={source:'/product/:productSlug/view',headers:[{key:'X-Robots-Tag',value:'noindex, follow'}]};
  const directHeader={...viewerHeader,source:'/__pure_viewer/:path*'};
  config.headers=[...(config.headers||[]).filter(row=>![viewerHeader.source,directHeader.source].includes(row.source)),viewerHeader,directHeader];
  // Do not add viewer routes to sitemap or alternate relationships.
  if(views.some(route=>fs.readFileSync(path.join(out,'sitemap.xml'),'utf8').includes(origin+route+'</loc>')))
    throw Error('Viewer must not enter the sitemap');
  for (const asset of ['us-product-entry.js','shared-product.css'])
    fs.copyFileSync(path.join(__dirname,asset),path.join(out,'assets',asset));
}
module.exports={cohort,routesFor,publish,attachOfferNavigation,attachLotLookup};
