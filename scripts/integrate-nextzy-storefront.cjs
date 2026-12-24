'use strict';

const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const exported=path.join(root,'nextzy-app','out');
const destination=path.join(root,'public-build');
const configPath=path.join(root,'vercel.json');
const {products}=require('../nextzy-app/lib/products.ts');
const {isStandardSupply,standardSupplyIds}=require('../nextzy-app/lib/supply-detail.ts');
const supplyStandard=process.env.PURE_US_DETAIL_ROLLOUT!=='0';
const ids=products.map(p=>p.id);
const supplies=products.filter(p=>p.group==='Supplies').map(p=>p.id);
const owners=require('../config/catalog-availability-20261209.json').variants;
if(new Set(ids).size!==ids.length)throw Error('Duplicate storefront route');
for(const {product_id,size} of owners){
 if(!products.find(p=>p.id===product_id)?.variants.some(v=>v.size===size))throw Error('Missing confirmed variant: '+product_id+' '+size);
}
const textRoutes=['customer-care','store-terms','store-privacy','privacy-choices'];

function copyRequired(source,target){
 if(!fs.existsSync(source))throw new Error('Nextzy export artifact missing: '+path.relative(root,source));
 fs.mkdirSync(path.dirname(target),{recursive:true});
 fs.cpSync(source,target,{recursive:true,force:true});
}
function assertExists(file,label){if(!fs.existsSync(file))throw new Error('Required storefront integration route missing: '+label);}

assertExists(path.join(exported,'index.html'),'Pure homepage');
for(const id of ids){
 const flat=path.join(exported,'product',id+'.html'),nested=path.join(exported,'product',id,'index.html');
 if(!fs.existsSync(flat)&&!fs.existsSync(nested))throw new Error('Product route missing for '+id);
}
for(const route of textRoutes)assertExists(path.join(exported,route+'.html'),'plain text page /'+route);
assertExists(path.join(destination,'account.html'),'existing account handoff');

copyRequired(path.join(exported,'index.html'),path.join(destination,'index.html'));
copyRequired(path.join(exported,'packshots'),path.join(destination,'packshots'));
const pen=path.join(root,'images/studio/pen-cutout.webp');
copyRequired(pen,path.join(destination,'images/studio/pen-cutout.webp'));
copyRequired(pen,path.join(destination,'packshots/pen.webp'));
for(const shape of ['bottle','box','jar','pen','spray']){
 assertExists(path.join(destination,'packshots',shape+'.webp'),'packaging artwork '+shape);
}
for(const name of ['_next','product']){
 const source=path.join(exported,name);
 if(fs.existsSync(source))copyRequired(source,path.join(destination,name));
}
copyRequired(path.join(exported,'assets','yeezy-products'),path.join(destination,'assets','yeezy-products'));
copyRequired(path.join(exported,'assets','pure-variants'),path.join(destination,'assets','pure-variants'));
copyRequired(path.join(__dirname,'pure-light.css'),path.join(destination,'assets','pure-light.css'));
copyRequired(path.join(__dirname,'studio-products','vial.webp'),path.join(destination,'assets','pure-vial.webp'));
copyRequired(path.join(exported,'assets','pure-vial-mobile.webp'),path.join(destination,'assets','pure-vial-mobile.webp'));
const covers=path.join(destination,'images','journal');
require('./collection/covers.cjs')(covers);
for(const {art} of require('./collection/issues.json')){
 assertExists(path.join(covers,art+'.svg'),'Journal cover '+art);
}
for(const ext of ['css','js']){
 const name='admin-studio-journal.'+ext;
 copyRequired(path.join(root,name),path.join(destination,name));
}
copyRequired(path.join(root,'assets','pure-studio-mark.svg'),path.join(destination,'assets','pure-studio-mark.svg'));
for(const route of textRoutes){
 copyRequired(path.join(exported,route+'.html'),path.join(destination,route+'.html'));
 copyRequired(path.join(exported,route+'.html'),path.join(destination,route,'index.html'));
}
for(const id of ids){
 const flat=path.join(destination,'product',id+'.html'),nested=path.join(destination,'product',id,'index.html');
 if(!fs.existsSync(flat)&&fs.existsSync(nested))fs.copyFileSync(nested,flat);
 assertExists(flat,'public product route /product/'+id);
}
for(const entry of fs.readdirSync(exported,{withFileTypes:true})){
 if(['index.html','_next','product','assets',...textRoutes.map(route=>route+'.html')].includes(entry.name))continue;
 const source=path.join(exported,entry.name),target=path.join(destination,entry.name);
 if(!fs.existsSync(target))copyRequired(source,target);
}

const homepage=fs.readFileSync(path.join(destination,'index.html'),'utf8');
if (homepage.includes('class="pure-dock"')) throw Error('Legacy dock on the storefront homepage.');
for(const marker of ['Vials','Nasal sprays','Capsules','Pens','Creams','Supplies','Customer Care','Terms','Privacy','Do Not Sell or Share My Personal Information','Open checkout']){
 if(!homepage.includes(marker))throw new Error('Homepage marker missing: '+marker);
}
if(homepage.includes('Bag ('))throw new Error('Text BAG trigger survived the icon-only checkout refactor.');
for(const marker of ['pure-header','pure-links','pure-footer','/assets/pure-light.css','pure-hero','Shop Catalog','pure-catalog-grid','pure-vial-link','pure-label-mark']){
 if(!homepage.includes(marker))throw Error('Missing Pure storefront element: '+marker);
}
const labels=(homepage.match(/class="pure-label"/g)||[]).length;
const brands=(homepage.match(/<strong class="pure-print"><i class="pure-label-mark"><\/i><\/strong>/g)||[]).length;
if(!labels || brands<labels || brands!==(homepage.match(/class="pure-label-mark"/g)||[]).length ||
   (homepage.match(/class="pure-label"><strong class="pure-print">/g)||[]).length!==labels)
 throw Error('Each package needs an icon-only mark and none in the strength line.');
for(const id of ids){
 const supply=isStandardSupply(id);
 const viewer=path.join(destination,'product',id,'view.html');
 if(supply&&!fs.existsSync(viewer)){
  const nested=path.join(destination,'product',id,'view','index.html');
  assertExists(nested,'explicit viewer /product/'+id+'/view');
  fs.copyFileSync(nested,viewer);
 }
 if(supply&&supplyStandard){
  const standard=fs.readFileSync(path.join(destination,'product',id+'.html'),'utf8');
  if(!standard.includes('data-product-template="standard-us-supply"'))throw Error('Missing standard supply markup on '+id);
 }
 const html=fs.readFileSync(supplyStandard&&supply?viewer:path.join(destination,'product',id+'.html'),'utf8');
 if (html.includes('class="pure-dock"') || /aria-label="(?:Back to catalog|Go back|My account)"/.test(html)) throw Error('Legacy navigation control on public product '+id);
 for(const marker of ['pure-viewer','pure-header','/assets/pure-light.css','Open checkout','pure-public-header']){
  if(!html.includes(marker))throw Error('Product '+id+' is missing '+marker);
 }
}

const productPage=fs.readFileSync(path.join(destination,'product','retatrutide.html'),'utf8');
for(const marker of ['Full-screen product viewer','Previous product image','Next product image','Choose Retatrutide option','Open checkout']){
 if(!productPage.includes(marker))throw new Error('Rendered product viewer marker missing: '+marker);
}
const viewerSource=fs.readFileSync(path.join(root,'nextzy-app','components','product-drawer.tsx'),'utf8');
for(const marker of ['Select size','Show product information','addVariant(nextSize:string)','setPanel("information")','max-h-[620px]']){
 if(!viewerSource.includes(marker))throw new Error('Interactive product viewer control missing: '+marker);
}
for(const forbidden of ['Volume pricing','Supplier COA','COA archive','Test matrix','Laboratory research only. Not for human or animal use.']){
 if(viewerSource.includes(forbidden))throw new Error('Unrequested product-viewer content survived: '+forbidden);
}
if(viewerSource.includes('slide-in-from-right')||viewerSource.includes('sm:max-w-[620px]'))throw new Error('Legacy right-side product drawer survived.');

const checkoutSource=['cart-drawer','checkout-summary','checkout-address','express-wallets'].map(file=>
 fs.readFileSync(path.join(root,'nextzy-app','components',file+'.tsx'),'utf8')).join('\n');
for(const marker of ['Express checkout','Or continue below','applePay:"always"','googlePay:"always"','paypal:"never"',
 'Contact information','Shipping address','Payment details','Credit / Debit Card','Billing address','Order summary',
 'Subscribe to updates and notifications','PURE SMS marketing','PURE CODE','<dt>Subtotal','<dt>Shipping','<dt>Taxes',
 '<dt>Total','Submit order','pure-grid','totalsMatch(quote,totals)']){
 if(!checkoutSource.includes(marker))throw new Error('Storefront checkout control missing: '+marker);
}
for(const forbidden of ['crypto-network-options','Interac e-Transfer','Review total','PURE is the seller.', 'type="radio"',
 'chooseExpress(', 'aria-label="PayPal"','aria-label="Apple Pay"','aria-label="Google Pay"','Bag (','Review cart and checkout','href="/cart"','max-w-md flex-col border-l','href="/terms"','href="/privacy"']){
 if(checkoutSource.includes(forbidden))throw new Error('Legacy checkout control survived: '+forbidden);
}
const photos=path.join(destination,'assets','yeezy-products');
for(const file of fs.readdirSync(photos).filter(name=>name.endsWith('.webp')&&!name.endsWith('-back.webp'))){
 const back=path.join(photos,file.replace(/\.webp$/,'-back.webp'));
 assertExists(back,'rear product photo for '+file);
 if(fs.readFileSync(back).equals(fs.readFileSync(path.join(photos,file))))throw new Error('Duplicate front/back product photos for '+file);
}
for(const route of textRoutes){
 const html=fs.readFileSync(path.join(destination,route,'index.html'),'utf8');
 if (html.includes('class="pure-dock"')) throw Error('Legacy dock on the public reading page '+route);
 for(const marker of ['pure-public-header','Open checkout','pure-header','pure-footer','pure-reading','/assets/pure-light.css']){
  if(!html.includes(marker))throw Error('Missing '+marker+' on '+route);
 }
}
for(const file of ['retatrutide.webp','syringes.webp','portable-fridge.webp'])assertExists(path.join(destination,'assets','yeezy-products',file),'studio render '+file);

const catalog=JSON.parse(fs.readFileSync(path.join(root,'lib','catalog.json'),'utf8'));
for(const id of supplies)if(!catalog.some(item=>item&&item.id===id))throw new Error('Checkout catalog missing supply: '+id);
for(const product of products){
 const record=catalog.find(p=>p.id===product.id);
 for(const item of product.variants){
  const billable=record?.variants.find(v=>v.size===item.size);
  if(!billable || Math.round(billable.price*100)!==Math.round(item.priceUSD*100) || billable.stock_status && billable.stock_status!=='in_stock')throw Error('Checkout mismatch for '+product.id+' '+item.size);
 }
}
const browserCatalogPath=path.join(destination,'products.js');
assertExists(browserCatalogPath,'native browser product catalog');
const browserCatalog=fs.readFileSync(browserCatalogPath,'utf8');
for(const id of supplies)if(!browserCatalog.includes(`id: "${id}"`))throw new Error('Native cart browser catalog missing supply: '+id);

const config=JSON.parse(fs.readFileSync(configPath,'utf8'));
const sharedProducts=require('./shared-product-rollout.cjs');
const fullPlan=sharedProducts.routesFor(ids,config.rewrites||[],100);
sharedProducts.assertMirror(config,fullPlan);
const rollout=sharedProducts.routesFor(ids,config.rewrites||[],process.env.PURE_US_DETAIL_ROLLOUT);
const storefrontRewrites=[
 {source:'/',destination:'/index.html'},
 {source:'/cart',destination:'/index.html'},
 {source:'/checkout',destination:'/index.html'},
 {source:'/gifts',destination:'/gifts.html'},
 // The redesign build recreates vercel.json from its native route list.
 ...require('../nextzy-app/lib/public-navigation.json')
   .filter(([,url])=>url.startsWith('/series/')||url==='/journal')
   .map(([,source])=>({source,destination:source+'.html'})),
 ...ids.flatMap(id=>{
   const promoted=rollout.get(id);
   return promoted?[...promoted.variants,promoted.primary,promoted.viewer]:[{source:'/product/'+id,destination:'/product/'+id+'.html'}];
 }),
 ...standardSupplyIds.map(id=>({source:'/product/'+id+'/view',destination:'/product/'+id+'/view.html'})),
 ...textRoutes.map(route=>({source:'/'+route,destination:'/'+route+'/index.html'})),
 // Keep the sitemap's full contact, terms and privacy documents on their
 // existing rewrites. The shorter storefront pages have separate canonicals.
 {source:'/data-privacy-request',destination:'/privacy-choices/index.html'}
];
config.redirects=[{source:'/series/prepkit',destination:'/series/accessories',statusCode:301},
 ...(config.redirects||[]).filter(r=>r.source!=='/series/prepkit')];
const ownedSources=new Set(storefrontRewrites.map(route=>route.source));
const preserved=Array.isArray(config.rewrites)?config.rewrites.filter(route=>!ownedSources.has(route&&route.source)):[];
config.buildCommand='npm run build';
config.outputDirectory='public-build';
config.rewrites=[...storefrontRewrites,...preserved];
const catalogUrl=require('./catalog-url.cjs');
catalogUrl.canonicalRoutes(config);
fs.writeFileSync(configPath,JSON.stringify(config,null,2)+'\n');

for(const route of textRoutes){
 const rewrite=config.rewrites.find(entry=>entry.source==='/'+route);
 if(!rewrite||rewrite.destination!=='/'+route+'/index.html')throw new Error('Text-page rewrite missing for /'+route);
}
if(!config.rewrites.some(entry=>entry.source==='/'&&entry.destination==='/index.html'))throw new Error('Homepage rewrite is not pointed at the new storefront.');
if(!config.rewrites.some(entry=>entry.source==='/cart'&&entry.destination==='/index.html'))throw new Error('Legacy cart route is not folded into the bag checkout.');

console.log(`Pure storefront integration verified: ${ids.length} product pages, shared catalog and document navigation, icon-only bag, provider-hosted wallets and unified checkout.`);

require('./plain-pages.cjs').build({usProducts:new Set(rollout.keys())})
 .then(()=>require('./page-guides.cjs').publish(destination))
 .then(()=>require('./publish-search.cjs').publish(destination,products))
 .then(()=>require('./regional-artwork.cjs').publish(destination,products))
 .then(()=>require('./new-format-pages.cjs').publish(destination,products))
 .then(()=>require('./us-delivery-preview.cjs').verifyPublished(destination,config))
 .then(()=>require('./publish-home.cjs').publish(destination))
 .then(()=>{
   sharedProducts.publish(destination,config,rollout,products);
   if(rollout.size)fs.writeFileSync(configPath,JSON.stringify(config,null,2)+'\n');
 })
 .then(()=>{
   require('./public-route-consolidation.cjs').publish(destination,config);
   fs.writeFileSync(configPath,JSON.stringify(config,null,2)+'\n');
 })
 .then(()=>require('./publish-search-index.cjs').publish(destination))
 .then(()=>catalogUrl.publish(destination,config))
 .then(()=>require('./public-entity-graph.cjs').publish(destination,config))
 .then(()=>{
   require('./us-discovery-build.cjs').publish(destination,config);
   fs.writeFileSync(configPath,JSON.stringify(config,null,2)+'\n');
 })
 .then(()=>require('./check-catalog-export.cjs').check(destination,products))
 .then(()=>require('./single-product-viewer.cjs').publish(destination,rollout,supplyStandard?standardSupplyIds:[]))
 .then(()=>sharedProducts.publishRollback(destination,fullPlan,rollout))
 .then(()=>require('./collection/publish.cjs').publish(destination,config,products))
 .then(()=>require('./publish-favicons.cjs').publish(destination))
 .then(()=>require('./pure-brand.cjs').publish(destination))
 .then(()=>require('./research-feed-extras.cjs').publish(destination))
 .then(()=>require('./crawlable-links.cjs').publish(destination))
 // The current US storefront replaces the public pages built above.
 .then(()=>require('./lab-store/publish.cjs').publish(destination))
 .catch(error => { console.error(error); process.exitCode = 1; });
