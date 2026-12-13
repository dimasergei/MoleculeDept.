'use strict';

const fs=require('node:fs');
const path=require('node:path');

const root=path.resolve(__dirname,'..');
const out=path.join(root,'public-build');
const exported=path.join(root,'nextzy-app','out');
const configPath=path.join(root,'vercel.json');
const origin='https://getpurelabs.com';
const releaseDay='2026-12-13';
const indexNowKey='d43cdbd3f36ffcbc1f392bbf1e745cbb';

const read=file=>fs.readFileSync(file,'utf8');
const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);};
const copy=(source,target)=>{if(!fs.existsSync(source))throw Error('Missing search-release artifact: '+path.relative(root,source));fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(source,target);};
const firstExisting=files=>files.find(file=>fs.existsSync(file))||null;

function idsFromProducts(kind){
 const source=read(path.join(root,'nextzy-app','lib','products.ts'));
 const pattern=new RegExp('\\b'+kind+'\\(\\s*"([^"]+)"','g');
 return [...source.matchAll(pattern)].map(match=>match[1]);
}

const compoundIds=idsFromProducts('compound');
const supplyIds=idsFromProducts('supply');
const currentIds=[...compoundIds,...supplyIds];
const currentSet=new Set(currentIds);
if(compoundIds.length!==12||supplyIds.length!==8||currentSet.size!==20){
 throw Error(`Expected the curated 12-compound / 8-supply catalog; found ${compoundIds.length} / ${supplyIds.length}.`);
}

function exportedRoute(route){
 const clean=route.replace(/^\//,'');
 return firstExisting([
  path.join(exported,clean+'.html'),
  path.join(exported,clean,'index.html')
 ]);
}

function publicRouteFiles(route){
 const clean=route.replace(/^\//,'');
 return [path.join(out,clean+'.html'),path.join(out,clean,'index.html')];
}

function installCuratedHub(){
 const source=exportedRoute('/shop/research-peptides');
 if(!source)throw Error('Curated research-peptides route was not exported.');
 for(const target of publicRouteFiles('/shop/research-peptides'))copy(source,target);
 const html=read(source);
 const linked=new Set([...html.matchAll(/href=["']\/product\/([^"'?#/]+)["']/g)].map(match=>match[1]));
 if(compoundIds.some(id=>!linked.has(id))||[...linked].some(id=>!currentSet.has(id))){
  throw Error('Curated research-peptides hub does not match the current catalog.');
 }
 if(linked.size!==compoundIds.length)throw Error(`Expected ${compoundIds.length} compound links on the curated hub; found ${linked.size}.`);
}

function replaceRobots(html,value='noindex,follow'){
 const tag=`<meta name="robots" content="${value}">`;
 const pattern=/<meta\s+[^>]*name=["']robots["'][^>]*>/i;
 return pattern.test(html)?html.replace(pattern,tag):html.replace(/<head(?:\s[^>]*)?>/i,match=>match+tag);
}

function removeCommerceSchema(html){
 return html.replace(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi,block=>
  /"@type"\s*:\s*"(?:Product|ProductGroup|Offer)"/.test(block)?'':block);
}

function archivedProductPage(id,name){
 const safeName=String(name||id).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,follow"><link rel="canonical" href="${origin}/shop/research-peptides"><title>${safeName} — Archived Catalog Record | PURE</title><meta name="description" content="${safeName} is not part of PURE's current curated catalog. Browse the current research catalog."></head><body style="margin:0;background:#fff;color:#000;font-family:Arial,sans-serif"><main style="max-width:760px;margin:0 auto;padding:64px 24px"><p style="font:12px monospace;text-transform:uppercase;letter-spacing:.08em;opacity:.55">Archived catalog record</p><h1 style="font-size:42px;letter-spacing:-.04em;margin:20px 0">${safeName}</h1><p style="font-size:17px;line-height:1.7">This material is not part of PURE's current curated catalog. The archived URL remains available for record continuity and is excluded from search indexing and ordering.</p><p style="margin-top:32px"><a href="/shop/research-peptides" style="color:#000;font-weight:700">Browse the current research catalog →</a></p><p style="margin-top:48px;font:12px monospace;text-transform:uppercase;letter-spacing:.06em;opacity:.55">Laboratory research only · Not for human or animal use</p></main></body></html>`;
}

function retireLegacyProducts(){
 const legacyCatalog=JSON.parse(read(path.join(root,'lib','catalog.json')));
 const names=new Map(legacyCatalog.map(item=>[item.id,item.name]));
 const productDir=path.join(out,'product');
 const ids=new Set();
 if(fs.existsSync(productDir)){
  for(const entry of fs.readdirSync(productDir,{withFileTypes:true})){
   if(entry.isFile()&&entry.name.endsWith('.html'))ids.add(entry.name.slice(0,-5));
   if(entry.isDirectory())ids.add(entry.name);
  }
 }
 let retired=0;
 for(const id of ids){
  if(currentSet.has(id))continue;
  const archive=archivedProductPage(id,names.get(id));
  for(const file of publicRouteFiles('/product/'+id))if(fs.existsSync(file))write(file,archive);
  retired++;
 }
 return retired;
}

function routeFromUrlBlock(block){
 const match=block.match(/<loc>([^<]+)<\/loc>/);
 if(!match)return null;
 try{return new URL(match[1]).pathname.replace(/\/$/,'')||'/';}catch{return null;}
}

const staleShopRoutes=new Set([
 '/shop/metabolic-research','/shop/tissue-research','/shop/skin-research',
 '/shop/growth-hormone-research','/shop/neuroscience-research',
 '/shop/cellular-research','/shop/endocrine-research','/shop/supplies','/shop/blends'
]);
const rewrittenLegacyRoutes=new Set(['/shop','/contact','/terms-and-conditions','/privacy-policy','/data-privacy-request']);
const staleExactRoutes=new Set([
 '/local','/locations','/service-directory','/collection-directory','/skin-research',
 '/research-library/cosmetic-labels','/research-library/cosmetic-studies'
]);

function dropFromSearch(pathname){
 if(!pathname)return false;
 if(pathname.startsWith('/product/'))return true;
 if(pathname.startsWith('/ca/product/'))return true;
 if(staleShopRoutes.has(pathname)||rewrittenLegacyRoutes.has(pathname)||staleExactRoutes.has(pathname))return true;
 if(pathname.startsWith('/collections/'))return true;
 if(pathname.startsWith('/locations/'))return true;
 if(pathname.startsWith('/delivery/'))return true;
 return false;
}

function markRouteNoindex(route){
 for(const file of publicRouteFiles(route)){
  if(!fs.existsSync(file))continue;
  let html=read(file);
  html=replaceRobots(removeCommerceSchema(html));
  write(file,html);
 }
}

function rewriteSitemap(){
 const sitemapPath=path.join(out,'sitemap.xml');
 const source=read(sitemapPath);
 const rootMatch=source.match(/^[\s\S]*?<urlset\b[^>]*>\s*/);
 if(!rootMatch)throw Error('Sitemap root not found.');
 const blocks=[...source.matchAll(/<url>[\s\S]*?<\/url>/g)].map(match=>match[0]);
 const kept=[];
 const dropped=[];
 for(const block of blocks){
  const route=routeFromUrlBlock(block);
  if(route==='/'||route==='/shop/research-peptides'||route?.startsWith('/product/')||dropFromSearch(route)){
   if(route&&dropFromSearch(route))dropped.push(route);
   continue;
  }
  kept.push(block);
 }
 for(const route of new Set(dropped))markRouteNoindex(route);
 const canonicalRoutes=['/','/shop/research-peptides',...currentIds.map(id=>'/product/'+id)];
 const fresh=canonicalRoutes.map(route=>`  <url><loc>${origin}${route}</loc><lastmod>${releaseDay}</lastmod></url>`);
 const output=rootMatch[0]+fresh.join('\n')+'\n'+kept.map(block=>'  '+block.trim()).join('\n')+'\n</urlset>\n';
 write(sitemapPath,output);
 const finalBlocks=[...output.matchAll(/<url>[\s\S]*?<\/url>/g)].map(match=>routeFromUrlBlock(match[0]));
 const productRoutes=finalBlocks.filter(route=>route?.startsWith('/product/'));
 if(productRoutes.length!==currentIds.length||productRoutes.some(route=>!currentSet.has(route.split('/').pop()))){
  throw Error('Sitemap product set does not match the curated catalog.');
 }
 if(finalBlocks.some(route=>route?.startsWith('/ca/product/')))throw Error('Regional legacy product duplicates survived in the sitemap.');
 return {before:blocks.length,after:finalBlocks.length,dropped:new Set(dropped).size};
}

function patchRedirectsAndRewrites(){
 const config=JSON.parse(read(configPath));
 const rewrite={source:'/shop/research-peptides',destination:'/shop/research-peptides/index.html'};
 config.rewrites=[rewrite,...(Array.isArray(config.rewrites)?config.rewrites.filter(item=>item.source!==rewrite.source):[])];
 const redirects=[
  {source:'/shop',destination:'/',permanent:true},
  {source:'/contact',destination:'/customer-care',permanent:true},
  {source:'/terms-and-conditions',destination:'/store-terms',permanent:true},
  {source:'/privacy-policy',destination:'/store-privacy',permanent:true},
  {source:'/data-privacy-request',destination:'/privacy-choices',permanent:true},
  {source:'/ca/product/:id',destination:'/product/:id',permanent:true},
  {source:'/product/bac-3',destination:'/product/bacteriostatic-water',permanent:true},
  {source:'/product/bac-10',destination:'/product/bacteriostatic-water',permanent:true},
  ...[...staleShopRoutes].map(source=>({source,destination:'/shop/research-peptides',permanent:true})),
  {source:'/collections/:path*',destination:'/shop/research-peptides',permanent:true},
  {source:'/collection-directory',destination:'/shop/research-peptides',permanent:true},
  {source:'/skin-research',destination:'/shop/research-peptides',permanent:true},
  {source:'/local',destination:'/buying-in-canada',permanent:true},
  {source:'/locations',destination:'/buying-in-canada',permanent:true},
  {source:'/locations/:path*',destination:'/buying-in-canada',permanent:true},
  {source:'/delivery/:path*',destination:'/buying-in-canada',permanent:true},
  {source:'/service-directory',destination:'/buying-in-canada',permanent:true}
 ];
 const owned=new Set(redirects.map(item=>item.source));
 config.redirects=[...redirects,...(Array.isArray(config.redirects)?config.redirects.filter(item=>!owned.has(item.source)):[])];
 write(configPath,JSON.stringify(config,null,2)+'\n');
}

function productSchema(id){
 const file=exportedRoute('/product/'+id);
 if(!file)throw Error('Missing exported product page for feed: '+id);
 const html=read(file);
 for(const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){
  let data;try{data=JSON.parse(match[1]);}catch{continue;}
  const nodes=Array.isArray(data)?data:(data['@graph']||[data]);
  const group=nodes.find(node=>node&&node['@type']==='ProductGroup');
  if(group)return {name:group.name,variants:group.hasVariant||[]};
  const product=nodes.find(node=>node&&node['@type']==='Product'&&node.offers);
  if(product)return {name:String(product.name||id).replace(/\s+[^\s]+$/,''),variants:[product]};
 }
 throw Error('No Product schema found for feed: '+id);
}

function regenerateCatalogFeed(){
 const feed=[];
 for(const id of currentIds){
  const schema=productSchema(id);
  for(const variant of schema.variants){
   const offer=Array.isArray(variant.offers)?variant.offers[0]:variant.offers;
   const size=String(variant.size||variant.name||'').trim();
   if(!offer||!size||!Number.isFinite(Number(offer.price)))throw Error('Incomplete exported offer for '+id);
   feed.push({
    variant_id:id+':'+size,
    brand:'PURE',
    product_name:schema.name,
    strength_or_pack:size,
    list_price_usd:Number(offer.price),
    product_url:`${origin}/product/${id}`,
    testing_page_url:compoundIds.includes(id)?`${origin}/coas?product=${encodeURIComponent(id)}&size=${encodeURIComponent(size)}`:null
   });
  }
 }
 const file=path.join(out,'feeds','catalog.json');
 write(file,JSON.stringify(feed,null,2)+'\n');
 if(feed.some(item=>!currentSet.has(item.variant_id.split(':')[0])))throw Error('Retired product survived in catalog feed.');
 return feed.length;
}

function regenerateLlmIndex(){
 const catalog=JSON.parse(read(path.join(root,'lib','catalog.json')));
 const byId=new Map(catalog.map(item=>[item.id,item]));
 const lines=[
  '# PURE',
  '',
  `> PURE (getpurelabs.com) publishes a curated catalog of ${compoundIds.length} research compounds and ${supplyIds.length} laboratory supplies. Product pages show the current catalog selection and link to public documentation. Laboratory research only. Not for human or animal use.`,
  '',
  'Supplier-report references describe the submitted sample unless a fulfilled inventory lot is explicitly matched. Scientific guides identify their sources, and laboratory calculators show their assumptions and units.',
  '',
  '## Curated catalog',
  '',
  `- [Research peptides and compounds](${origin}/shop/research-peptides): Compare the ${compoundIds.length} core research materials by name, category and listed size.`,
  `- [Current storefront](${origin}/): Browse the complete current PURE catalog of research compounds and laboratory supplies.`
 ];
 for(const id of currentIds){
  const item=byId.get(id);
  const name=item?.name||id;
  const description=String(item?.blurb||item?.description||'Open the canonical product page for current details.').replace(/\s+/g,' ').trim();
  lines.push(`- [${name}](${origin}/product/${id}): ${description}`);
 }
 lines.push(
  '',
  '## Documentation and direct answers',
  '',
  `- [Testing and supplier reports](${origin}/coas): Search public supplier-report references and inspect the named sample, report and lot fields.`,
  `- [Research library](${origin}/research-documentation): Read source-linked guides on analytical records, terminology, measurements and traceability.`,
  `- [Frequently asked questions](${origin}/faq): Read direct answers about the catalog, reports, ordering information and research-use limits.`,
  `- [Research tools](${origin}/research-tools): Use laboratory calculators with visible formulas, units and assumptions.`,
  '',
  '## Market and store information',
  '',
  `- [Canada guide](${origin}/buying-in-canada): Review current Canadian currency, destination and shipping information.`,
  `- [United States guide](${origin}/buying-in-the-united-states): Review current US currency, destination and shipping information.`,
  `- [Shipping information](${origin}/shipping-policy): Review current destination, service and tracking information.`,
  `- [Customer care](${origin}/customer-care): Contact PURE about the current catalog or an order.`,
  '',
  '## Discovery',
  '',
  `- [XML sitemap](${origin}/sitemap.xml): Canonical indexable pages in the current release.`,
  `- [Research guide RSS feed](${origin}/research-guides.xml): Research-library updates.`,
  ''
 );
 const content=lines.join('\n');
 if(/Waterloo|complete PURE Labs catalog|43 products|84 variants/i.test(content))throw Error('Stale catalog or local-market language survived in llms.txt.');
 write(path.join(out,'llms.txt'),content);
}

function filterSearchIndexes(){
 const matches=[];
 function walk(directory){
  if(!fs.existsSync(directory))return;
  for(const entry of fs.readdirSync(directory,{withFileTypes:true})){
   const file=path.join(directory,entry.name);
   if(entry.isDirectory())walk(file);
   else if(entry.name==='search-index.json')matches.push(file);
  }
 }
 walk(out);
 for(const file of matches){
  let rows;try{rows=JSON.parse(read(file));}catch{continue;}
  if(!Array.isArray(rows))continue;
  rows=rows.filter(row=>{
   const route=String(row?.url||'');
   if(route.startsWith('/product/'))return currentSet.has(route.split('/').pop());
   return !dropFromSearch(route);
  });
  write(file,JSON.stringify(rows)+'\n');
 }
 return matches.length;
}

function installIndexNowKey(){
 const source=path.join(exported,indexNowKey+'.txt');
 const target=path.join(out,indexNowKey+'.txt');
 copy(source,target);
 if(read(target).trim()!==indexNowKey)throw Error('IndexNow key file contents do not match the key.');
}

installCuratedHub();
installIndexNowKey();
const retiredProducts=retireLegacyProducts();
const sitemap=rewriteSitemap();
patchRedirectsAndRewrites();
const feedVariants=regenerateCatalogFeed();
regenerateLlmIndex();
const searchIndexes=filterSearchIndexes();

console.log(JSON.stringify({
 compounds:compoundIds.length,
 supplies:supplyIds.length,
 feedVariants,
 retiredProducts,
 sitemap,
 searchIndexes,
 indexNowKeyInstalled:true
},null,2));
