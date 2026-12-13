'use strict';

const fs=require('node:fs');
const path=require('node:path');

const root=path.resolve(__dirname,'..');
const exported=path.join(root,'nextzy-app','out');
const out=path.join(root,'public-build');
const origin='https://getpurelabs.com';

const read=file=>fs.readFileSync(file,'utf8');
const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);};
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
if(compoundIds.length!==12||supplyIds.length!==8||currentSet.size!==20)throw Error('Curated catalog count changed unexpectedly.');

function exportedProduct(id){
 return firstExisting([
  path.join(exported,'product',id+'.html'),
  path.join(exported,'product',id,'index.html')
 ]);
}

for(const id of currentIds){
 const source=exportedProduct(id);
 if(!source)throw Error('Missing exported current product: '+id);
 const html=read(source);
 if(/<meta\s+[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(html))throw Error('Current product export is noindex: '+id);
 if(!html.includes(`${origin}/product/${id}`))throw Error('Current product canonical is missing: '+id);
 if(!/"@type"\s*:\s*"(?:Product|ProductGroup)"/.test(html))throw Error('Current product schema is missing: '+id);
 for(const target of [path.join(out,'product',id+'.html'),path.join(out,'product',id,'index.html')])write(target,html);
}

const sitemap=read(path.join(out,'sitemap.xml'));
const sitemapProducts=[...sitemap.matchAll(/<loc>https:\/\/getpurelabs\.com\/product\/([^<]+)<\/loc>/g)].map(match=>match[1]);
if(sitemapProducts.length!==currentIds.length||sitemapProducts.some(id=>!currentSet.has(id)))throw Error('Final sitemap does not contain exactly the current 20 product pages.');
if(/<loc>https:\/\/getpurelabs\.com\/ca\/product\//.test(sitemap))throw Error('Legacy Canadian product duplicates remain in the final sitemap.');

const hub=read(firstExisting([path.join(out,'shop','research-peptides.html'),path.join(out,'shop','research-peptides','index.html')]));
const hubIds=new Set([...hub.matchAll(/href=["']\/product\/([^"'?#/]+)["']/g)].map(match=>match[1]));
if(hubIds.size!==compoundIds.length||compoundIds.some(id=>!hubIds.has(id)))throw Error('Curated research hub does not contain exactly the 12 compounds.');

const feed=JSON.parse(read(path.join(out,'feeds','catalog.json')));
if(!Array.isArray(feed)||!feed.length||feed.some(item=>!currentSet.has(String(item.variant_id).split(':')[0])))throw Error('Machine-readable catalog feed contains a retired product.');

const llms=read(path.join(out,'llms.txt'));
if(!llms.includes('curated catalog of 12 research compounds and 8 laboratory supplies')||/Orders ship from Waterloo|43 products|84 variants/i.test(llms))throw Error('llms.txt does not describe the current curated catalog.');

const retiredExample=path.join(out,'product','5-amino-1mq.html');
if(fs.existsSync(retiredExample)){
 const html=read(retiredExample);
 if(!/name=["']robots["'][^>]*noindex/i.test(html)||!/Archived Catalog Record/.test(html))throw Error('Retired product archive is not safely noindexed.');
}

console.log(JSON.stringify({
 currentProducts:currentIds.length,
 compounds:compoundIds.length,
 supplies:supplyIds.length,
 sitemapProducts:sitemapProducts.length,
 feedVariants:feed.length,
 currentPagesRestoredAndVerified:true
},null,2));
