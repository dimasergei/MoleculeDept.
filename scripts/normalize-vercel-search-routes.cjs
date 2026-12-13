'use strict';

const fs=require('node:fs');
const path=require('node:path');

const root=path.resolve(__dirname,'..');
const configPath=path.join(root,'vercel.json');
const productsPath=path.join(root,'nextzy-app','lib','products.ts');
const legacyCatalogPath=path.join(root,'lib','catalog.json');

const source=fs.readFileSync(productsPath,'utf8');
const ids=kind=>[...source.matchAll(new RegExp('\\b'+kind+'\\(\\s*"([^"]+)"','g'))].map(match=>match[1]);
const compoundIds=ids('compound');
const supplyIds=ids('supply');
const currentIds=[...compoundIds,...supplyIds];
const currentSet=new Set(currentIds);
if(compoundIds.length!==12||supplyIds.length!==8||currentSet.size!==20){
 throw new Error(`Expected 12 compounds and 8 supplies; found ${compoundIds.length} and ${supplyIds.length}.`);
}

const legacyCatalog=JSON.parse(fs.readFileSync(legacyCatalogPath,'utf8'));
const legacyIds=new Set(legacyCatalog.map(item=>item.id).filter(Boolean));
const config=JSON.parse(fs.readFileSync(configPath,'utf8'));

const staleShopRoutes=[
 '/shop/metabolic-research','/shop/tissue-research','/shop/skin-research',
 '/shop/growth-hormone-research','/shop/neuroscience-research',
 '/shop/cellular-research','/shop/endocrine-research','/shop/supplies','/shop/blends'
];
const directRedirects=[
 {source:'/contact',destination:'/customer-care',permanent:true},
 {source:'/terms-and-conditions',destination:'/store-terms',permanent:true},
 {source:'/privacy-policy',destination:'/store-privacy',permanent:true},
 {source:'/data-privacy-request',destination:'/privacy-choices',permanent:true},
 {source:'/product/bac-3',destination:'/product/bacteriostatic-water',permanent:true},
 {source:'/product/bac-10',destination:'/product/bacteriostatic-water',permanent:true},
 {source:'/ca/product/:id',destination:'/product/:id',permanent:true},
 {source:'/fr/guide-achat-canada',destination:'/buying-in-canada',permanent:true},
 {source:'/us',destination:'/buying-in-the-united-states',permanent:true},
 {source:'/canada',destination:'/buying-in-canada',permanent:true},
 ...staleShopRoutes.map(source=>({source,destination:'/shop/research-peptides',permanent:true})),
 {source:'/collections/:path*',destination:'/shop/research-peptides',permanent:true},
 {source:'/collection-directory',destination:'/shop/research-peptides',permanent:true},
 {source:'/skin-research',destination:'/shop/research-peptides',permanent:true},
 {source:'/local',destination:'/buying-in-canada',permanent:true},
 {source:'/locations',destination:'/buying-in-canada',permanent:true},
 {source:'/locations/:path*',destination:'/buying-in-canada',permanent:true},
 {source:'/delivery/:path*',destination:'/buying-in-canada',permanent:true},
 {source:'/service-directory',destination:'/buying-in-canada',permanent:true}
];

const shopGoneRoute={
 source:'/shop',
 statusCode:410,
 headers:{
  'Cache-Control':'no-store',
  'X-Robots-Tag':'noindex, nofollow'
 }
};
const existingRoutes=Array.isArray(config.routes)?config.routes:[];
config.routes=[
 shopGoneRoute,
 ...existingRoutes.filter(rule=>String(rule?.source||rule?.src||'')!=='/shop')
];

const rewriteSourcesToReplace=new Set([
 '/', '/shop/research-peptides', '/buying-in-the-united-states', '/buying-in-canada'
]);
const retainedRewrites=(Array.isArray(config.rewrites)?config.rewrites:[]).filter(rule=>{
 const source=String(rule?.source||'');
 if(rewriteSourcesToReplace.has(source))return false;
 if(source==='/shop')return false;
 if(source.startsWith('/product/'))return false;
 if(source.startsWith('/ca/product/'))return false;
 if(staleShopRoutes.includes(source))return false;
 if(source.startsWith('/collections/'))return false;
 if(['/collection-directory','/skin-research','/local','/locations','/service-directory'].includes(source))return false;
 if(source.startsWith('/locations/')||source.startsWith('/delivery/'))return false;
 return true;
});

const primaryRewrites=[
 {source:'/',destination:'/index.html'},
 {source:'/shop/research-peptides',destination:'/shop/research-peptides/index.html'},
 {source:'/buying-in-the-united-states',destination:'/buying-in-the-united-states/index.html'},
 {source:'/buying-in-canada',destination:'/buying-in-canada/index.html'},
 ...currentIds.map(id=>({source:`/product/${id}`,destination:`/product/${id}.html`}))
];
config.rewrites=[...primaryRewrites,...retainedRewrites];

const inferredRetired=new Set([
 ...legacyIds,
 ...(Array.isArray(config.redirects)?config.redirects:[])
   .map(rule=>String(rule?.source||''))
   .filter(source=>/^\/product\/[^/:*]+$/.test(source))
   .map(source=>source.slice('/product/'.length))
]);
for(const id of currentIds)inferredRetired.delete(id);
inferredRetired.delete('bac-3');
inferredRetired.delete('bac-10');
const retiredRedirects=[...inferredRetired].sort().map(id=>({
 source:`/product/${id}`,
 destination:'/shop/research-peptides',
 permanent:true
}));

const ownedSources=new Set([
 ...retiredRedirects.map(rule=>rule.source),
 ...directRedirects.map(rule=>rule.source),
 '/shop'
]);
const retainedRedirects=(Array.isArray(config.redirects)?config.redirects:[]).filter(rule=>{
 const source=String(rule?.source||'');
 if(ownedSources.has(source))return false;
 if(source.startsWith('/ca/product/'))return false;
 return true;
});
config.redirects=[...retiredRedirects,...directRedirects,...retainedRedirects];

const productRewrites=config.rewrites.filter(rule=>/^\/product\/[^/:*]+$/.test(String(rule?.source||'')));
const productRewriteIds=productRewrites.map(rule=>rule.source.slice('/product/'.length));
if(productRewrites.length!==20||productRewriteIds.some(id=>!currentSet.has(id))||currentIds.some(id=>!productRewriteIds.includes(id))){
 throw new Error('Vercel product rewrites do not match the exact 20-item current catalog.');
}
if(config.rewrites.some(rule=>String(rule?.source||'').startsWith('/ca/product/'))){
 throw new Error('Legacy Canadian product rewrites remain.');
}
if(config.rewrites.some(rule=>String(rule?.destination||'').includes('/__pure_design/pages/product/'))){
 throw new Error('Legacy product-page rewrite destinations remain.');
}
if(!config.rewrites.some(rule=>rule.source==='/shop/research-peptides'&&rule.destination==='/shop/research-peptides/index.html')){
 throw new Error('Curated search hub rewrite is missing.');
}
for(const route of ['/buying-in-the-united-states','/buying-in-canada']){
 if(!config.rewrites.some(rule=>rule.source===route&&rule.destination===route+'/index.html'))throw new Error(`Market rewrite missing: ${route}`);
}
for(const id of inferredRetired){
 if(!config.redirects.some(rule=>rule.source===`/product/${id}`&&rule.destination==='/shop/research-peptides'&&rule.permanent===true)){
  throw new Error(`Retired product redirect missing: ${id}`);
 }
}
const finalShopRoute=config.routes.find(rule=>String(rule?.source||rule?.src||'')==='/shop');
if(!finalShopRoute||Number(finalShopRoute.statusCode??finalShopRoute.status)!==410){
 throw new Error('Retired /shop route must return 410 Gone.');
}
if(config.rewrites.some(rule=>rule.source==='/shop')||config.redirects.some(rule=>rule.source==='/shop')){
 throw new Error('Retired /shop route must not rewrite or redirect.');
}

fs.writeFileSync(configPath,JSON.stringify(config,null,2)+'\n');
console.log(JSON.stringify({
 currentProductRewrites:productRewrites.length,
 retiredProductRedirects:retiredRedirects.length,
 marketRewrites:2,
 staleCategoryRedirects:staleShopRoutes.length,
 legacyProductRewriteDestinations:0,
 retiredShopStatus:410
},null,2));
