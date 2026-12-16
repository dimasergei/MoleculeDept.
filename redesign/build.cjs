'use strict';

const fs = require('node:fs');
const {marketPath,prepareOffer,selectOffer}=require('./integration/regional-offers.cjs');
const path = require('node:path');
const {digest, assetVersions, navigationFiles} = require('../lib/storefront-asset-versions.cjs');
const {JSDOM} = require('jsdom');
const {publishResponsiveMedia,optimizeImages} = require('./integration/responsive-media.cjs');
const {createPublicAssetPublisher, restoreDelivery, prefix:deliveryPrefix} = require('./integration/public-assets.cjs');
const {usGuide, languageForRoute} = require('../lib/public-markets.cjs');
const {profiles} = require('../config/business-profile.json');
const {renderUSGuide, publishMarket} = require('./integration/market-publication.cjs');
const {assetRoot, esc, installShell} = require('./integration/shell.cjs');
const {polishReleaseCopy} = require('./integration/release-copy.cjs');
const {transformPresentation} = require('./integration/presentation.cjs');
const {refineReading} = require('./integration/reading-refinement.cjs');
const {normalizeGuideGraph} = require('./integration/article-schema.cjs');
const {retiredRoutes} = require('./integration/catalog-retirement.cjs');
const {refineDetail,prepareCatalog} = require('./integration/detail-refinement.cjs');
// The original black storefront renderer is retained by the native build.
const {transformNativePresentation} = require('./integration/native-presentation.cjs');
const {sitemap, publicResourceIndex, scienceLastModified} = require('./integration/resource-discovery.cjs');
const origin = 'https://getpurelabs.com';
const namespace = '/__pure_design';
const root = path.resolve(__dirname,'..');
const out = path.join(root,'public-build');
const bundle = path.join(__dirname,'package');
const read = file => fs.readFileSync(file,'utf8');
const json = file => JSON.parse(read(file));
const write = (file,value) => { fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value); };
const xml = value => String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const asRoute = value => new URL(value,origin).pathname.replace(/\/$/,'') || '/';
const localFile = route => path.join(out,route==='/'?'index.html':route.slice(1)+'.html');
const fallbackFile = route => path.join(out,route.slice(1),'index.html');
const nativeFile = route => fs.existsSync(localFile(route)) ? localFile(route) : fs.existsSync(fallbackFile(route)) ? fallbackFile(route) : null;
const protectedPage = route => /^\/(?:cart|checkout|account|my-account|track-order|bulk-orders|volume-pricing|gift-cards|partner-program|memberships|monthly-orders|subscribe-and-save|spin-and-save|contact)(?:\/|$)/.test(route);
const infoPage = route => route==='/about'||route==='/local'||/(?:-policy|-terms|-disclaimer|-conditions|-options|-protection)$/.test(route);
const legacyCanonicals = {'/bulk-orders':'/volume-pricing','/checkout':'/my-account','/account':'/my-account','/research-documentation/unit-converter':'/research-tools/unit-conversion','/tools/mass-concentration':'/research-tools/mass-concentration'};

function addScript(doc,src,{defer=true}={}) {
  if([...doc.scripts].some(script=>script.getAttribute('src')===src))return;
  const script=doc.createElement('script');script.src=src;if(defer)script.defer=true;doc.body.append(script);
}
function addCss(doc,href) { if([...doc.querySelectorAll('link[rel="stylesheet"]')].some(link=>link.getAttribute('href')===href))return; const link=doc.createElement('link');link.rel='stylesheet';link.href=href;doc.head.append(link); }
function stripDesignAssets(doc) {
  // Operational documents may already contain a previous design build. Replace
  // this layer as a unit so native handlers run once after repeated builds.
  for (const node of doc.querySelectorAll('script[src],link[rel="stylesheet"][href]')) {
    const value = node.getAttribute(node.tagName === 'SCRIPT' ? 'src' : 'href') || '';
    if (/^\/assets\/pure-design\/(?:navigation|motion|ambient-motion|site|reference-theme|native-theme)\.[a-f0-9]{16}\.(?:js|css)(?:\?|$)/.test(value)) node.remove();
  }
}
function setMeta(doc,key,value) { let node=doc.head.querySelector(`meta[${key.startsWith('og:')?'property':'name'}="${key}"]`);if(!node){node=doc.createElement('meta');node.setAttribute(key.startsWith('og:')?'property':'name',key);doc.head.append(node);}node.content=value; }
function copyHead(doc,native) {
  if(!native)return;
  const selectors=['title','meta[name="description"]','meta[name="robots"]','link[rel="canonical"]','meta[property^="og:"]','meta[name^="twitter:"]','script[type="application/ld+json"]'];
  for(const selector of selectors){const nodes=[...native.head.querySelectorAll(selector)];if(!nodes.length)continue;doc.head.querySelectorAll(selector).forEach(node=>node.remove());for(const node of nodes)doc.head.append(doc.importNode(node,true));}
  for(const node of native.head.querySelectorAll('meta[name$="verification"],meta[name="msvalidate.01"],meta[name="peptideslookup-verification"]'))if(!doc.head.querySelector(`meta[name="${node.name}"]`))doc.head.append(doc.importNode(node,true));
}
function cloneMain(doc,native) {
  const source=native?.querySelector('main');if(!source)return;
  const target=doc.querySelector('main');target.innerHTML=source.innerHTML;
  for(const name of source.classList)target.classList.add(name);
  if(source.getAttribute('aria-labelledby'))target.setAttribute('aria-labelledby',source.getAttribute('aria-labelledby'));
  for(const node of native.head.querySelectorAll('style'))doc.head.append(doc.importNode(node,true));
}
function adaptPackage(source) {
  return polishReleaseCopy(source).replaceAll('/assets/',assetRoot+'/').replace(/(<a\b[^>]*?\bhref=["'])https?:\/\/(?:www\.)?getpurelabs\.com(?=\/|["'])/gi,'$1');
}
function cleanLinks(doc,aliases,routeSet) {
  for(const link of doc.querySelectorAll('a[href],form[action]')){
    const attribute=link.tagName==='FORM'?'action':'href';let value=link.getAttribute(attribute);if(!value)continue;
    if(value.startsWith('#/'))value=value.slice(1);
    let url;try{url=new URL(value,origin);}catch{continue;}
    if(![origin,'https://www.getpurelabs.com'].includes(url.origin))continue;
    let pathname=url.pathname.replace(/\/$/,'')||'/';
    if(pathname.endsWith('.html') && routeSet.has(pathname.slice(0,-5)))pathname=pathname.slice(0,-5);
    if(pathname==='/account')pathname='/my-account';
    if(pathname==='/shop/browse')pathname='/shop';
    if(pathname==='/coas/search')pathname='/coas';
    if(aliases[pathname])pathname=aliases[pathname];
    if(pathname==='/account')pathname='/my-account';
    if(value.startsWith('#')&&!value.startsWith('#/'))continue;
    link.setAttribute(attribute,pathname+url.search+url.hash);
  }
  for(const link of doc.querySelectorAll('a[target="_blank"]'))link.rel=[...new Set((link.rel+' noopener noreferrer').trim().split(/\s+/))].join(' ');
}
async function productArtwork() {
  const records=new Map();
  for(const {file} of json(path.join(root,'assets/products-pure/manifest.json'))){
    // Supply renders are already raster images, without a separate Merchant PNG.
    if(file.endsWith('.webp')){
      const image='/'+file;
      const destination=path.join(out,file);
      fs.mkdirSync(path.dirname(destination),{recursive:true});
      fs.copyFileSync(path.join(root,file),destination);
      const {format,width,height}=await require('sharp')(destination).metadata();
      if(format!=='webp'||!width||!height)throw Error('Invalid product render for '+file);
      records.set(image,{image,width,height});
      continue;
    }
    const image='/assets/merchant-center/2026-12-09/'+path.basename(file,'.svg')+'.png';
    const bytes=fs.readFileSync(path.join(out,image));
    if(bytes.toString('ascii',1,4)!=='PNG'||bytes.toString('ascii',12,16)!=='IHDR')throw Error('Missing product preview dimensions for '+file);
    records.set('/'+file,{image,width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)});
  }
  return records;
}
function applyImageDimensions(doc,dimensions,artwork) {
  for(const img of doc.images){
    let source=img.getAttribute('src')||'';
    const filename=source.split('/').at(-1)?.split('?')[0];
    if(/^\/assets\/[^/]+$/.test(source)&&dimensions[filename]){
      source=assetRoot+'/'+filename;
      img.setAttribute('src',source);
    }
    const product=artwork.get(source);
    const size=product?[product.width,product.height]:source.startsWith(assetRoot+'/')?dimensions[filename]:null;
    if(size){
      if(!img.hasAttribute('width'))img.width=size[0];
      if(!img.hasAttribute('height'))img.height=size[1];
    }
    if(!img.hasAttribute('decoding'))img.decoding='async';
  }
}
function pageRecord(route,doc,{indexable=true,canonical=route}={}) {
  // The Dec 10 edition changes public identity, shipping information and navigation
  // throughout. This fixed revision never advances on a rebuild. Use the reviewed
  // article revision first and keep separate publication and review dates intact.
  const lastModified = canonical === route && indexable
    ? scienceLastModified(doc, origin + canonical) || '2026-12-10' : null;
  return {...(lastModified ? {lastModified} : {}), url:route,canonical,title:doc.title,description:doc.querySelector('meta[name="description"]')?.content||'',heading:doc.querySelector('main h1')?.textContent.trim()||'',indexable:indexable&&canonical===route&&!/noindex/.test(doc.querySelector('meta[name="robots"]')?.content||''),language:doc.documentElement.lang||languageForRoute(route)};
}
function nativeHomepageInput({root:projectRoot=root,out:output=out}={}) {
  const current=read(path.join(output,'index.html'));
  // Retain the native head when build:design is run repeatedly. A fresh native
  // build refreshes this ignored cache, whose key is private to this checkout.
  const snapshot=path.join(projectRoot,'node_modules','.cache','pure-redesign',digest(projectRoot),'native-index.html');
  const integrated=/\b(?:id=["']pure-hero-variants|data-storefront=["'](?:tesound|native-approved))["']/.test(current);
  if(integrated&&fs.existsSync(snapshot))return read(snapshot);
  write(snapshot,current);
  return current;
}
function publishHomepage(output=out) {
  const html=read(path.join(output,namespace.slice(1),'pages','index.html'));
  if(!/\bdata-storefront=["']native-approved["']/.test(html) || !html.includes('data-pure-home-hero'))throw Error('Refusing to publish an incomplete restored homepage.');
  // Vercel serves an existing root index.html before applying a root rewrite.
  write(path.join(output,'index.html'),html);
}
function searchPage(doc) {
  const main=doc.querySelector('main');main.innerHTML=`<section class="pure-full-search"><nav class="breadcrumbs" aria-label="Breadcrumb"><a href="/">Home</a><span aria-hidden="true">/</span><span>Search</span></nav><header class="page-intro"><p class="eyebrow">Find your next step</p><h1>Search PURE</h1><p class="lede">Find a research material, read a guide, or open a laboratory tool.</p></header><form action="/search" method="get" data-pure-full-search><label class="commerce-sr" for="full-search-query">Search products and resources</label><input id="full-search-query" name="q" type="search" placeholder="Compound, topic or calculator" autocomplete="off"><button class="button" type="submit">Search</button></form><p role="status" data-pure-full-count></p><ul data-pure-full-results></ul><p><a href="/shop">Browse all products</a> · <a href="/research-documentation">Open the research library</a> · <a href="/research-tools">Use a calculator</a></p></section>`;
  doc.title='Search Products & Research Resources | PURE';setMeta(doc,'description','Search PURE products, research guides, laboratory calculators, testing references and US and Canadian shipping information.');
}

async function build() {
  const sourceManifest=JSON.parse(polishReleaseCopy(read(path.join(bundle,'page-manifest.json'))));
  const manifest=sourceManifest.filter(row=>!retiredRoutes.has(row.clean));
  const aliases=Object.fromEntries(Object.entries(json(path.join(bundle,'redirects.json'))).filter(([from,to])=>!retiredRoutes.has(from)&&!retiredRoutes.has(to)));const baseConfig=json(path.join(__dirname,'native-vercel.json'));
  if(sourceManifest.length!==312||new Set(sourceManifest.map(row=>row.clean)).size!==312)throw Error('Expected every route from the 312-page source package.');
  const sourceSitemap=read(path.join(out,'sitemap.xml'));
  const nativeIndexed=[...sourceSitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match=>asRoute(match[1])).filter(route=>!retiredRoutes.has(route));
  const allNativeRoutes=new Set([...nativeIndexed,...manifest.map(row=>row.clean),'/my-account','/checkout','/cart','/contact','/track-order','/privacy-policy','/corrections-policy']);
  const previousRelease = path.join(__dirname,'release-manifest.json');
  const previousAssets = fs.existsSync(previousRelease) ? json(previousRelease).deliveryAssets : null;
  const publisher = createPublicAssetPublisher(out);
  const nativeDocuments=new Map();const nativeDoms=[];
  for(const route of allNativeRoutes){let file=nativeFile(route==='/volume-pricing'?'/bulk-orders':route);if(['/my-account','/checkout'].includes(route))file=path.join(out,'account.html');if(file&&fs.existsSync(file)){const dom=new JSDOM(route==='/'?nativeHomepageInput():read(file));restoreDelivery(dom.window.document,previousAssets);nativeDoms.push(dom);nativeDocuments.set(route,dom.window.document);}}
  const {createCommerceContext,transformCommerce}=require('./integration/commerce.cjs');
  const {transformResources}=require('./integration/resources.cjs');
  const editorial=require('./integration/editorial.cjs');
  const alternatives = new Map();
  const canonicalOverrides={...legacyCanonicals,...(editorial.canonicalOverrides||{})};
  const context=createCommerceContext({root,nativeDocuments,manifest});
  const dimensions=json(path.join(bundle,'image-dimensions.json'));
  const artwork=await productArtwork();
  const visual=JSON.parse(read(path.join(bundle,'site/assets/store.js')).match(/^const VISUAL = (.*);$/m)[1]);
  const routes=new Map(manifest.map(row=>[row.clean,row]));
  for(const route of nativeIndexed)if(!routes.has(route))routes.set(route,{clean:route,indexable:true,kind:'WebPage',lang:languageForRoute(route)});
  for(const route of ['/my-account','/search','/start'])if(!routes.has(route))routes.set(route,{clean:route,indexable:false,kind:'WebPage',lang:languageForRoute(route)});
  routes.set(usGuide,{clean:usGuide,indexable:true,kind:'WebPage',lang:'en-US'});
  for (const product of context.catalog) {
    const ca = marketPath(product.id,'CAD');
    routes.set(ca,{clean:ca,indexable:true,kind:'Product',lang:'en-CA'});
  }
  const {installSocialEntry,shortRedirects}=require('./integration/social-entry.cjs');
  const guides=require('./integration/guide-consolidation.cjs');
  const archive=new Map();
  for(const hub of guides.hubs)routes.set(hub.route,{clean:hub.route,indexable:true,kind:'CollectionPage',lang:'en-US'});
  const routeSet=new Set(routes.keys());
  const eligibleRoutes = new Set();
  for (const [route, row] of routes) {
    const operational = protectedPage(route) && nativeDocuments.has(route);
    if (!guides.redirects[route] && route !== '/bulk-orders' && row.indexable !== false &&
        (!operational || route === '/volume-pricing' || nativeIndexed.includes(route))) eligibleRoutes.add(route);
  }
  // Keep the existing consent, event scrubbing and first-party analytics implementation.
  // Only its explicit public-path allowlist expands to the newly published pages.
  const analyticsSource=read(path.join(out,'marketing-analytics.js'));
  const canonicalPaths = [...eligibleRoutes].filter(route => !canonicalOverrides[route] || canonicalOverrides[route] === route);
  const allowlist = [...new Set([...canonicalPaths, '/privacy-policy'])].sort();
  const patchedAnalytics=analyticsSource.replace(/const publicPaths = new Set\(\[[^\n]*?\]\);/,'const publicPaths = new Set('+JSON.stringify(allowlist)+');');
  if(patchedAnalytics===analyticsSource&&!analyticsSource.includes(JSON.stringify(allowlist)))throw Error('Public analytics allowlist build marker changed.');
  write(path.join(out,'marketing-analytics.js'),patchedAnalytics);
  const assetDir=path.join(out,assetRoot.slice(1));fs.mkdirSync(assetDir,{recursive:true});
  for(const file of fs.readdirSync(path.join(bundle,'site/assets'))){if(['store.js','search.js'].includes(file))continue;const data=fs.readFileSync(path.join(bundle,'site/assets',file));write(path.join(assetDir,file),file.endsWith('.css')?data.toString().replaceAll('/assets/',assetRoot+'/')
      .replace('7b59b332d90f1d1b.woff) format("woff")','fonts/archivo.e07a7a1ac6cd7e26.woff2) format("woff2")'):data);}
  // Design-only rebuilds may start with output from a release that sold these SKUs.
  // Restore the unaugmented browser catalog and remove only obsolete generated pages.
  fs.copyFileSync(path.join(root,'products.js'),path.join(out,'products.js'));
  for(const route of retiredRoutes){
    const previous=path.join(out,namespace.slice(1),'pages',route.slice(1),'index.html');
    if(fs.existsSync(previous))fs.unlinkSync(previous);
  }
  for(const file of ['glass-loop.mp4','glass-still.webp',...Array.from({length:5},(_,i)=>['area-'+(i+1)+'.mp4','area-'+(i+1)+'.webp']).flat()]){
    fs.copyFileSync(path.join(__dirname,'media',file),path.join(assetDir,file));
  }
  const portrait=path.join(__dirname,'media/founder.webp');
  if(fs.existsSync(portrait)) fs.copyFileSync(portrait,path.join(assetDir,'founder.webp'));
  // Serve the same locked browser SDK as our server dependency on public native pages.
  // Preserve its position in the script chain and leave private payment clients alone.
  const supabaseBrowser = '/assets/vendor/supabase.js';
  write(path.join(out, supabaseBrowser), fs.readFileSync(path.join(root, 'node_modules/@supabase/supabase-js/dist/umd/supabase.js')));
  const imageCandidates=await publishResponsiveMedia({out,assetDir,artwork,visual});
  const assets={};
  // Fingerprint the related styles as one resource. Native pages can be rebuilt
  // from an earlier release and must never accumulate stale stylesheet links.
  const client=path.join(__dirname,'client');
  const layers=['detail-refinement.css','reading-refinement.css','home-refinement.css','parity.css','labs.css'];
  for(const file of fs.readdirSync(client)){
    if(!/\.(css|js)$/.test(file) || layers.includes(file))continue;
    const inputs=file==='ambient-motion.css'?[file,...layers]:[file];
    const data=inputs.map(name=>read(path.join(client,name))).join('\n');
    const [name,extension]=file.split('.');
    const output=name+'.'+digest(data)+'.'+extension;
    write(path.join(assetDir,output),data);
    assets[file]=assetRoot+'/'+output;
  }
  // Reading styles are scoped to this server-rendered layout. Keep the cascade
  // order intact for reading pages and omit those bytes everywhere else.
  const generalMotion = ['ambient-motion.css', ...layers.filter(name => name !== 'reading-refinement.css')]
    .map(file => read(path.join(client, file))).join('\n');
  const generalFilename = 'ambient-motion.' + digest(generalMotion) + '.css';
  write(path.join(assetDir, generalFilename), generalMotion);
  assets['general-motion.css'] = assetRoot + '/' + generalFilename;
  const nativeShop=nativeDocuments.get('/shop');if(!nativeShop)throw Error('Current native shop missing.');
  const nativeScriptSources=[...nativeShop.querySelectorAll('script[src]')].map(node=>node.getAttribute('src'));
  const coreScripts=['products.js','display-pricing.js','locale.js','quantity-pricing.js','storefront-v2.js'].map(name=>{const value=nativeScriptSources.find(source=>source.split('?')[0]==='/'+name);if(!value)throw Error('Missing native storefront dependency '+name);return value;});
  const versions = assetVersions(out,[...navigationFiles,'products.js','storefront-v2.js','workspace-v2.js','conversion-ui.js','account-experience.js','checkout-reference.js','cart-reference.js','direct-checkout-client.js']);
  const storefrontSource = nativeDocuments.get('/')?.documentElement.outerHTML;
  if(!storefrontSource)throw Error('Native homepage source missing');
  const records=[];const rewriteRules=[];const nativeOutput=new Set();
  const template=read(path.join(bundle,'site/support/index.html'));
  for(const [route,row] of routes){
    const sourceRoute=route.startsWith('/ca/product/')?route.slice(3):route;
    const regional=sourceRoute.startsWith('/product/')?context.byId.get(sourceRoute.slice('/product/'.length)):null;
    const currency=route.startsWith('/ca/product/')?'CAD':'USD';
    const native=nativeDocuments.get(sourceRoute);
    const operational=protectedPage(route)&&!!native;
    const source=route==='/'?storefrontSource:operational?native.documentElement.outerHTML:adaptPackage(fs.existsSync(path.join(bundle,'site',sourceRoute.slice(1),'index.html'))?read(path.join(bundle,'site',sourceRoute.slice(1),'index.html')):template);
    const dom=new JSDOM(source);const document=dom.window.document;
    if (route === '/') {
      // Restore the retained native presentation, without changing the store,
      // catalog, checkout, payment handlers or the canonical publication pipeline.
      const main=document.getElementById('ap-main');
      if(!main?.querySelector('.nl-hero[data-pure-home-hero]') ||
         main.querySelectorAll('.nl-hero .nl-vial img').length!==5) {
        throw Error('Native homepage does not contain the approved five-vial hero');
      }
      document.documentElement.dataset.storefront='native-approved';
      // Keep historical fragments as invisible, zero-layout-change link IDs.
      const fragments={catalog:'/shop',coas:'/coas',subscribe:'/subscribe-and-save',memberships:'/memberships',bulk:'/volume-pricing',pickup:'/shipping-policy'};
      for(const [id,href] of Object.entries(fragments)){
        if(document.getElementById(id))continue;
        const anchor=document.querySelector('footer a[href="'+href+'"]');
        if(!anchor)throw Error('Homepage destination missing: '+href);
        const marker=document.createElement('span');marker.id=id;marker.setAttribute('aria-hidden','true');anchor.before(marker);
      }
      // Keep the retained native footer aligned with the Organization.sameAs graph.
      const connect=[...document.querySelectorAll('footer details')].find(section=>
        section.querySelector('summary')?.textContent.trim()==='Connect');
      const socialLinks=connect?.querySelector(':scope > div');
      if(!socialLinks)throw Error('Native homepage Connect footer missing.');
      for(const profile of profiles){
        if([...socialLinks.querySelectorAll('a[href]')].some(link=>link.getAttribute('href')===profile.url))continue;
        const link=document.createElement('a');
        link.href=profile.url;
        link.textContent=profile.name;
        link.target='_blank';
        link.rel='me noopener noreferrer';
        socialLinks.append(link);
      }
    } else {
      if(operational)stripDesignAssets(document);
      if(route==='/volume-pricing'){
        document.title='Volume Pricing | PURE';
        for(const script of document.querySelectorAll('script[type="application/ld+json"]')){
          // The native input is the historical /bulk-orders document.
          script.textContent=script.textContent.replaceAll(origin+'/bulk-orders',origin+'/volume-pricing');
        }
      }
      if(!operational){
        for(const script of document.querySelectorAll('script[src]'))script.remove();
        document.documentElement.lang=languageForRoute(route);
        if(native||nativeDocuments.get(canonicalOverrides[route]))copyHead(document,native||nativeDocuments.get(canonicalOverrides[route]));
        if(native&&infoPage(route))cloneMain(document,native);
        if(route==='/search')searchPage(document);
        if(route===usGuide)renderUSGuide(document);
        transformResources({document,route,nativeDocument:native,root,manifest,nativeDocuments});
        transformCommerce({document,route:sourceRoute,nativeDocument:native,context});
        editorial.transformEditorial({document,route,nativeDocument:native,root,manifest,nativeDocuments});
        guides.renderHub(document,route,archive);
        prepareCatalog(document,route);
        const needsStore=route==='/search'||!!document.querySelector('[data-shop-card],[data-detail-product],#report-results');
        if(needsStore){
          for(const selector of ['#ap-age-dialog','#ap-toast']){const node=nativeShop.querySelector(selector);if(!node)throw Error('Native store entry missing '+selector);if(!document.querySelector(selector))document.body.append(document.importNode(node,true));}
          for(const source of coreScripts)addScript(document,source);
          addScript(document,assets['commerce.js']);
        }else if(route==='/collections/peptide-blends'||document.querySelector('[data-usd-cents],[data-cad-cents]'))for(const source of coreScripts.filter(src=>/\/(?:display-pricing|locale)\.js/.test(src)))addScript(document,source);
        if(assets['editorial.js'] && document.querySelector('[data-ed-jump],[data-ed-filter],[data-ed-contact],[data-svc-postal],[data-svc-tier]'))addScript(document,assets['editorial.js']);
        if(assets['resources.js']&&/^\/(?:research-(?:documentation|tools|glossary)|faq|tools)(?:\/|$)/.test(route))addScript(document,assets['resources.js']);
        if(assets['commerce.css'])addCss(document,assets['commerce.css']);
        if(assets['resources.css'] && document.querySelector('#view.pure-resource-view'))addCss(document,assets['resources.css']);
      }
      installShell(document,route,{native:operational});
      transformPresentation(document,sourceRoute);
      if (!operational) {
        refineReading(document,route);
        refineDetail(document,sourceRoute,native);
        require('./integration/comparisons.cjs').enhanceReading(document,route,context);
      }
      if(operational)transformNativePresentation({document,route});
      if(route==='/search'||document.querySelector('[data-product-rating],[data-product-reviews]')){
        addCss(document,assets['product-reviews.css']);
        addScript(document,assets['product-reviews.js']);
      }
      addCss(document,assets['site.css']);
      addCss(document,assets['reference-theme.css']);
      if(operational && assets['native-theme.css'])addCss(document,assets['native-theme.css']);
      addCss(document,assets[document.querySelector('#view[data-reading-layout]') ? 'ambient-motion.css' : 'general-motion.css']);
      addScript(document,assets['navigation.js']);
      addScript(document,assets['motion.js']);
      addScript(document,assets['ambient-motion.js']);
    }
    // A returning shopper must hydrate their cart with the same price data
    // and native clients used to render the current release.
    for(const node of document.querySelectorAll('script[src],link[rel="stylesheet"][href]')){
      const attribute=node.tagName==='SCRIPT'?'src':'href';
      const file=node.getAttribute(attribute).split('?')[0];
      if(versions.has(file))node.setAttribute(attribute,file+'?v='+versions.get(file));
    }
    if (route !== '/') installSocialEntry(document, route, context, assets, imageCandidates);
    if(!operational)cleanLinks(document,aliases,routeSet);
    // Keep valid fragments and attribution when linking to the primary collection.
    for (const anchor of document.querySelectorAll('a[href]')) {
      const href = anchor.getAttribute('href');
      if (href.startsWith('#')) continue;
      const url = new URL(href,origin);
      const preferred = editorial.canonicalOverrides[url.pathname];
      if (url.origin === origin && preferred) anchor.setAttribute('href', preferred+url.search+url.hash);
    }
    // Archived pages and native templates can contain older absolute or preview links.
    for(const link of document.querySelectorAll('a[href]')){
      const url=new URL(link.getAttribute('href'),origin);
      if(url.origin!==origin || !/^\/(?:bulk-orders|wholesale(?:-bulk-orders)?|volume-pricing)(?:\.html|\/)?$/.test(url.pathname))continue;
      link.setAttribute('href','/volume-pricing'+url.search+url.hash);
      link.removeAttribute('target');
      if(url.searchParams.has('product') || !link.closest('main'))continue;
      const label=link.querySelector('strong') || link;
      if(label.childElementCount===0){
        label.textContent=route.startsWith('/fr/')?'Tarification au volume (en anglais)':'Volume Pricing';
      }
    }
    applyImageDimensions(document,dimensions,artwork);
    optimizeImages(document,imageCandidates,assetDir);
    publishMarket(document,route,eligibleRoutes);
    setMeta(document,'theme-color',route==='/'?'#000000':'#000e15');
    const canonical=canonicalOverrides[route]||route;
    let canonicalNode=document.querySelector('link[rel="canonical"]');if(!canonicalNode){canonicalNode=document.createElement('link');canonicalNode.rel='canonical';document.head.append(canonicalNode);}canonicalNode.href=origin+canonical;
    const existingRobots=document.querySelector('meta[name="robots"]')?.content||'';
    const eligible=eligibleRoutes.has(route);
    setMeta(document,'robots',eligible?'index,follow,max-image-preview:large':'noindex,follow');
    setMeta(document,'og:url',origin+canonical);
    const {applyBrand} = require('./integration/labs.cjs');
    applyBrand(document, route);
    setMeta(document,'og:site_name','PURE Labs');
    const finalDescription=(document.querySelector('meta[name="description"]')?.content||(/^\/(?:checkout|account|my-account)$/.test(route)?'Manage your PURE account, orders, delivery details and checkout.':'')).replace(/\bUSD (?:unit )?prices?\b/g,'current prices');
    for(const key of ['description','og:description','twitter:description'])setMeta(document,key,finalDescription);
    for(const key of ['og:title','twitter:title'])setMeta(document,key,document.title);
    if (eligible) {
      setMeta(document,'og:locale',document.documentElement.lang.replace('-', '_'));
      const photo = regional && document.querySelector('.detail-image img');
      const preview=artwork.get(photo?.getAttribute?.('src'));
      if(photo && !preview)throw Error('Missing catalog artwork for '+route);
      if(preview && photo.alt){
        for(const prefix of ['og','twitter']){
          setMeta(document,prefix+':image',new URL(preview.image,origin).href);
          setMeta(document,prefix+':image:alt',photo.alt);
        }
        setMeta(document,'og:image:type',preview.image.endsWith('.webp')?'image/webp':'image/png');
        setMeta(document,'og:image:width',String(preview.width));
        setMeta(document,'og:image:height',String(preview.height));
        setMeta(document,'twitter:card','summary');
      }
    }
    for(const script of document.querySelectorAll('script[type="application/ld+json"]')){
      const graph=JSON.parse(script.textContent);
      const nodes=Array.isArray(graph)?graph:graph['@graph']||[graph];
      if (route === '/' && graph['@graph'] && !nodes.some(node=>node['@type']==='WebPage')) {
        nodes.push({'@type':'WebPage','@id':origin+'/#webpage',url:origin+'/',name:document.title,
          description:finalDescription,inLanguage:document.documentElement.lang,
          isPartOf:{'@id':origin+'/#website'},about:{'@id':origin+'/#organization'}});
      }
      for(const node of nodes){
        const types=[node['@type']].flat();
        if (types.includes('Organization') && node['@id']===origin+'/#organization') node.name='PURE Labs';
        if(types.includes('WebSite')) {
          node.inLanguage=['en-US','en-CA','fr-CA'];
          node.name='PURE Labs';
          node.alternateName=['PURE',new URL(origin).hostname];
        }
        else if(types.some(type => ['WebPage','ItemPage','AboutPage','ContactPage','CollectionPage','Article','FAQPage','TechArticle','MedicalWebPage'].includes(type)) || Object.hasOwn(node,'inLanguage')) node.inLanguage=document.documentElement.lang;
        if(types.some(type=>['WebPage','CollectionPage','Article','FAQPage'].includes(type))&&(node.url===origin+route||String(node['@id']||'').startsWith(origin+route+'#'))){
          node.description=finalDescription;
          if(node.name)node.name=document.title.replace(/\s*[|—]\s*PURE(?: Labs)?$/,'');
          if(node.headline&&document.querySelector('main h1'))node.headline=document.querySelector('main h1').textContent.trim();
          if(node.url)node.url=origin+canonical;
          if(node['@id'])node['@id']=node['@id'].replace(origin+route,origin+canonical);
        }
        if(types.includes('WebSite')&&node.potentialAction){node.potentialAction={'@type':'SearchAction',target:{'@type':'EntryPoint',urlTemplate:origin+'/search?q={search_term_string}'},'query-input':'required name=search_term_string'};}
      }
      if(Array.isArray(graph['@graph']))normalizeGuideGraph(nodes,canonical,origin);
      script.textContent=JSON.stringify(graph).replaceAll('<','\\u003c');
    }
    if(regional){
      prepareOffer(document,regional,currency,context,origin);
      selectOffer(document,regional,regional.variants[0],currency,{...context,artwork});
    }
    if(route==='/search')document.head.querySelectorAll('script[type="application/ld+json"]').forEach(node=>node.remove());
    if(eligible){const node=document.createElement('script');node.src='/marketing-analytics.js';node.defer=true;if(![...document.scripts].some(s=>s.getAttribute('src')==='/marketing-analytics.js'))document.head.append(node);}
    require('./integration/buy-box.cjs').enhanceCommerce(document,route,context);
    if(!document.head.querySelector('link[rel="alternate"][type="application/rss+xml"]')){const rss=document.createElement('link');rss.rel='alternate';rss.type='application/rss+xml';rss.title='PURE research guides';rss.href='/research-guides.xml';document.head.append(rss);}
    const localized = [...document.head.querySelectorAll('link[rel~="alternate"][hreflang]')];
    if (eligible && localized.length) alternatives.set(route, localized.map(link => ({language: link.hreflang, href: link.getAttribute('href')})));
    if(document.querySelector('script[src^="/locale.js"]')) {
      const tools=document.querySelector('.pure-footer-tools');
      if(tools && !tools.querySelector('[data-currency-select]'))tools.insertAdjacentHTML('beforeend','<label class="pure-currency-control" hidden>Display currency <select data-currency-select aria-label="Display currency"><option value="auto">Automatic</option><option value="USD">USD</option><option value="CAD">CAD</option></select></label>');
    }
    guides.rewriteLinks(document);
    if(guides.redirects[route]) {
      const citations=[...document.querySelectorAll('script[type="application/ld+json"]')].flatMap(script=>
        (JSON.parse(script.textContent)['@graph']||[]).flatMap(node=>node.citation||[]));
      archive.set(route,{...pageRecord(route,document),html:document.querySelector('main').innerHTML,citations});
      fs.rmSync(path.join(out,namespace.slice(1),'pages',route.slice(1),'index.html'),{force:true});
      dom.window.close();
      continue;
    }
    // Only the public document delivery changes. Private native flows keep their dedicated clients.
    if (operational && eligible) {
      for (const sdk of document.querySelectorAll('script[src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"]')) {
        sdk.src = supabaseBrowser;
      }
    }
    if (!operational || eligible) await publisher.publish(document);
    if(regional) {
      for (const [i,variant] of regional.variants.entries()){
        if(!i)continue;
        selectOffer(document,regional,variant,currency,{...context,artwork});
        const destination=namespace+'/variants'+route+'/'+i+'.html';
        write(path.join(out,destination),'<!doctype html>\n'+document.documentElement.outerHTML+'\n');
        rewriteRules.push({source:route,has:[{type:'query',key:'size',value:variant.size.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}],destination});
      }
      selectOffer(document,regional,regional.variants[0],currency,{...context,artwork});
    }
    const target=operational?(route==='/my-account'||route==='/checkout'?path.join(out,'account.html'):route==='/volume-pricing'?localFile(route):nativeFile(route)):path.join(out,namespace.slice(1),'pages',route.slice(1),'index.html');
    if(operational){if(!nativeOutput.has(target)){write(target,'<!doctype html>\n'+document.documentElement.outerHTML+'\n');nativeOutput.add(target);}}
    else {write(target,'<!doctype html>\n'+document.documentElement.outerHTML+'\n');rewriteRules.push({source:route,destination:namespace+'/pages'+(route==='/'?'':route)+'/index.html'});}
    records.push({...pageRecord(route,document,{indexable:eligible,canonical}),kind:row.kind||'WebPage',owner:operational?'native':'integrated',sourcePackage:manifest.some(page=>page.clean===route)});
    dom.window.close();
  }
  const canonicalRecords=records.filter(row=>row.indexable);
  write(path.join(out,'sitemap.xml'), sitemap(canonicalRecords, alternatives, origin, xml));
  write(path.join(out,'llms.txt'), publicResourceIndex(canonicalRecords, origin));
  const searchIndex=canonicalRecords.filter(row=>!row.url.startsWith('/ca/product/')).map(row=>({url:row.url,title:row.heading||row.title.replace(/\s*\|\s*PURE$/,''),description:row.description,type:(row.url.startsWith('/product/') || row.url.startsWith('/assortment/'))?'Product':row.url.startsWith('/research-tools')?'Calculator':row.url==='/research-glossary'?'Glossary':row.url.startsWith('/research-documentation/')?'Guide':row.url.startsWith('/shop')||row.url.startsWith('/collections')?'Collection':'Page',keywords:row.url.replaceAll('/',' ').replaceAll('-',' ')}));
  write(path.join(assetDir,'search-index.json'),JSON.stringify(searchIndex)+'\n');
  const feed = guides.researchFeed(read(path.join(out,'research-guides.xml')), [...canonicalRecords,...archive.values()]);
  write(path.join(out,'research-guides.xml'),feed.xml);
  const knownSource=new Set((baseConfig.redirects||[]).map(rule=>rule.source));
  const aliasRules=Object.entries(aliases).map(([from,to])=>[from,to==='/bulk-orders'?'/volume-pricing':to]).filter(([from,to])=>from!==to&&!routeSet.has(from)&&routeSet.has(to)&&!knownSource.has(from)&&!nativeFile(from)).map(([source,destination])=>({source,destination,statusCode:301}));
  const publicGroups=new Map();for(const row of records.filter(row=>row.owner==='integrated'&&row.url!=='/')){const slash=row.url.lastIndexOf('/');const parent=row.url.slice(0,slash);if(!publicGroups.has(parent))publicGroups.set(parent,[]);publicGroups.get(parent).push(row.url.slice(slash+1));}
  const canonicalRedirects=[];
  for(const [parent,leaves] of publicGroups){
    let group=[];let length=parent.length+16;
    const flush=()=>{if(!group.length)return;const source=parent+'/:page('+group.join('|')+')';canonicalRedirects.push({source:source+'/',destination:parent+'/:page',statusCode:301},{source:source+'.html',destination:parent+'/:page',statusCode:301});group=[];length=parent.length+16;};
    for(const leaf of leaves){const safe=leaf.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');if(length+safe.length+1>3500)flush();group.push(safe);length+=safe.length+1;}
    flush();
  }
  const immutable = [{key:'Cache-Control',value:'public, max-age=31536000, immutable'}];
  const headers=[...(baseConfig.headers||[]),{source:assetRoot+'/media/:revision([a-f0-9]{16})/:file',headers:immutable},{source:assetRoot+'/fonts/:file([a-z-]+\\.[a-f0-9]{16}\\.woff2)',headers:immutable},{source:namespace+'/:path*',headers:[{key:'X-Robots-Tag',value:'noindex, nofollow'}]},{source:assetRoot+'/:name([a-z-]+\\.[a-f0-9]{16}\\.(?:css|js))',headers:[{key:'Cache-Control',value:'public, max-age=31536000, immutable'}]}];
  // Static delivery negotiates Brotli/gzip at the CDN; the digest covers decoded bytes.
  headers.push({source:deliveryPrefix+':name([a-zA-Z0-9_-]+\\.[a-f0-9]{16}\\.(?:css|js))',headers:[{key:'Cache-Control',value:'public, max-age=31536000, immutable'},{key:'Vary',value:'Accept-Encoding'}]});
  for(const key of ['q','query','search','sort','category','product','size','topic','tag','filter'])headers.push({source:'/:path*',has:[{type:'query',key}],headers:[{key:'X-Robots-Tag',value:'noindex, follow'}]});
  const moved=Object.entries(guides.redirects).map(([source,destination])=>({source,destination,statusCode:301}));
  for (const hub of guides.hubs) {
    const source='/research-documentation/:page('+hub.slugs.join('|')+')';
    for(const suffix of ['/', '.html'])moved.push({source:source+suffix,destination:hub.route+'#:page',statusCode:301});
  }
  for(const rule of aliasRules)rule.destination=guides.destination(rule.destination);
  headers.push({source:'/design-preview.html',headers:[{key:'X-Robots-Tag',value:'noindex, nofollow'},{key:'Cache-Control',value:'public, max-age=0, must-revalidate'}]});
  const config={...baseConfig,git:{...baseConfig.git,deploymentEnabled:false},rewrites:[...rewriteRules,...(baseConfig.rewrites||[])],redirects:[...(baseConfig.redirects||[]),...shortRedirects(context.catalog),...moved,...canonicalRedirects,...aliasRules],headers};
  write(path.join(root,'vercel.json'),JSON.stringify(config,null,2)+'\n');
  publishHomepage();
  require('./preview-review.cjs')(out);
  // Publish the standalone non-transactional design reference without replacing the storefront.
  write(path.join(out,'design-preview.html'),read(path.join(__dirname,'tesound','original-photo-preview.html')));
  const report={deliveryAssets:publisher.inputs,sourceArchiveSha256:'e38b0609287f0ea811959889cd4c2b05c3ec8eece8e85f87338fdf2909641e28',preservedPackageRoutes:manifest.length,totalRoutes:records.length,indexableCanonicalPages:canonicalRecords.length,rssItems:feed.count,aliases:aliasRules.length,canonicalOverrides,assets,pages:records};
  write(path.join(__dirname,'release-manifest.json'),JSON.stringify(report,null,2)+'\n');
  for(const dom of nativeDoms)dom.window.close();
  console.log(JSON.stringify({preservedPackageRoutes:manifest.length,totalRoutes:records.length,indexableCanonicalPages:canonicalRecords.length,rssItems:report.rssItems,aliases:aliasRules.length}));
  return report;
}
if(require.main===module)build().catch(error=>{console.error(error);process.exitCode=1;});
module.exports={build,nativeHomepageInput,publishHomepage,stripDesignAssets};
