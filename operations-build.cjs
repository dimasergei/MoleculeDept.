'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const root=process.cwd(),out=path.join(root,'public-build'),base='https://getpurelabs.com';
const catalog=JSON.parse(fs.readFileSync('lib/catalog.json','utf8'));
const {productIntro,productTitle}=require('./lib/product-static-content.cjs');
const {publicPriceMarkup}=require('./lib/public-price-markup.cjs');
const {coaStaticContent}=require('./lib/coa-static-content.cjs');
const productImageManifest=require('./assets/products-pure/manifest.json');
const productImages=new Map(productImageManifest.map(item=>[item.product_id+':'+item.size,item.file]));
const catalogCurrency=require('./config/site.ts').site.currency.defaultDisplay;
// Build-time integration preserves the existing account authentication and order logic.
let account=fs.readFileSync('account.js','utf8');
if(!account.includes('AltaOperationsUI.renderRequests')){
 const anchor="if(p==='/account/reset-password'";
 if(!account.includes(anchor))throw Error('Account route integration point missing.');
 account=account.replace(anchor,"if(p==='/account/requests'){if(!user)return go('/account/login?returnTo=%2Faccount%2Frequests');root.innerHTML=head('Your requests')+accountNav(p)+'<section id=\"ap-requests-panel\"></section>';document.getElementById('logout').onclick=logout;window.AltaOperationsUI.renderRequests(document.getElementById('ap-requests-panel'),auth);return;}"+anchor);
 account=account.replace("['Partner','/account/partner']","['Requests','/account/requests'],['Partner','/account/partner']");
 fs.writeFileSync('account.js',account);
}
let accountHtml=fs.readFileSync('account.html','utf8');
if(!accountHtml.includes('operations-client.js'))accountHtml=accountHtml.replace('<script src="/account.js">','<script src="/operations-client.js"></script><script src="/account.js">');
if(!accountHtml.includes('operations.css'))accountHtml=accountHtml.replace('</head>','<link rel="stylesheet" href="/operations.css"></head>');
fs.writeFileSync('account.html',accountHtml);
// Avoid claiming inbox delivery: submission is durable even when email is queued.
let workspace=fs.readFileSync('workspace-v2.js','utf8');
workspace=workspace.replace("'Request received by our email service. Reference: '+result.reference+'. The team will review it; no purchase or enrollment was created.'","'Request saved. Reference: '+result.reference+'. Team notification: '+(result.notification||'queued')+'. View account responses under My account → Requests. No purchase or enrollment was created.'");
fs.writeFileSync('workspace-v2.js',workspace);
// Extend navigation to the real operations inbox without modifying order workflows.
for(const file of ['admin-operations-overview.html']){let html=fs.readFileSync(file,'utf8');if(!html.includes('href="/admin-operations.html"'))html=html.replace('</main>','<p><a href="/admin-operations.html">Requests & operating readiness →</a></p></main>');fs.writeFileSync(file,html);}
fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(out,{recursive:true});
const retiredFiles=new Set(['offers.html']);
for(const entry of fs.readdirSync(root,{withFileTypes:true}))if(entry.isFile()&&!retiredFiles.has(entry.name)&&/\.(html|css|js)$/.test(entry.name))fs.copyFileSync(entry.name,path.join(out,entry.name));
function copyImages(dir){if(!fs.existsSync(dir))return;for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const src=path.join(dir,entry.name);if(entry.isDirectory())copyImages(src);else if(/\.(png|jpe?g|webp|svg|gif|ico)$/i.test(entry.name)){fs.mkdirSync(path.dirname(path.join(out,src)),{recursive:true});fs.copyFileSync(src,path.join(out,src));}}}
copyImages('assets');
fs.cpSync(path.join(root,'assets','fonts'),path.join(out,'assets','fonts'),{recursive:true});
fs.mkdirSync(path.join(out,'data'),{recursive:true});for(const file of ['verified-coas.json','coa-demo-samples.json','supplier-references.json','supplier-coas.json'])if(fs.existsSync('data/'+file))fs.copyFileSync('data/'+file,path.join(out,'data',file));
for(const file of ['monthly-orders.html','monthly-orders.js','monthly-orders.css']) fs.copyFileSync(file,path.join(out,file));
// Only the genuine provider-issued Apple Pay association file may be published here.
// Do not copy an entire hidden directory or generate a substitute verification file.
const appleAssociation='.well-known/apple-developer-merchantid-domain-association';
if(fs.existsSync(appleAssociation)){fs.mkdirSync(path.join(out,'.well-known'),{recursive:true});fs.copyFileSync(appleAssociation,path.join(out,appleAssociation));}
const shell=fs.readFileSync('storefront-v2.html','utf8').replace('</head>','<link rel="stylesheet" href="/supplier-coas.css"></head>').replace('<script src="/workspace-v2.js','<script src="/supplier-coas.js?v=2"></script><script src="/workspace-v2.js');
function page(html,url,title,description,main,structured){html=html.replace(/<title>[\s\S]*?<\/title>/,'<title>'+esc(title)+'</title>');html=html.replace(/<meta name="description"[^>]*>/,'<meta name="description" content="'+esc(description)+'">');html=html.replace('</head>','<link rel="canonical" href="'+esc(base+url)+'"><meta property="og:title" content="'+esc(title)+'"><meta property="og:description" content="'+esc(description)+'"><meta property="og:url" content="'+esc(base+url)+'"><meta property="og:type" content="website">'+(structured?'<script type="application/ld+json">'+JSON.stringify(structured).replace(/</g,'\\u003c')+'</script>':'')+'</head>');if(main)html=html.replace(/<main id="ap-main">[\s\S]*?<\/main>/,'<main id="ap-main">'+main+'</main>');return html;}
const routes={
 '/memberships':['PURE Memberships','Explore PURE WHITE and PURE BLACK prepaid memberships, with account benefits and clear terms.'],
 '/research-builder':['PURE Memberships','Member Stack is unlocked in a paid PURE membership account.'],
 '/research-checkout':['PURE Memberships','Member Stack is available in an active membership account.'],
 '/shop':['Research Peptides & Laboratory Supplies','Browse PURE’s catalog of compounds for in-vitro laboratory research. Select a product to see sizes, pricing and documentation.'],
 '/bulk-orders':['Bulk Orders','Choose strengths, combine units of the same compound and check out with volume pricing.'],
 '/rewards':['Rewards and Credit','Find the account workspaces for issued rewards and store credit.'],
 '/coas':['Certificates of Analysis','Browse COA reports by product, strength and reported lot. The original report sheets remain available.'],
 '/about':['About PURE','Learn about the connected PURE laboratory research workspace.'],
 '/contact':['Contact PURE','Submit a documented inquiry for support, product documentation or an existing order.'],
 '/partner-program':['Partner Program','Explore PURE’s referral program for laboratory research organizations, review commission and payout terms, and join through your account.'],
 '/track-order':['Track Your Order','Use your PURE order number and checkout email to request a private order status update.']
};
// The browser audit checks these no-script intros against their hydrated views.
const staticIntros = {
 '/contact': ['PURE / CONTACT',"LET'S TALK. <br><em>MAKE IT PURE.</em>"],
 '/bulk-orders': ['VOLUME PRICING','BUY IN BULK. SAVE UP TO <strong>60%</strong>.'],
 '/memberships': ['PURE MEMBERSHIPS',require('./membership-experience.js').heading]
};
const {renderHomeHero,renderShopCatalog} = require('./storefront-v2.js');
const shopEntry = renderShopCatalog(catalog,
 (product,size) => '/' + (productImages.get(product.id + ':' + size) || 'assets/research-vials-pure.webp'),
 amount => publicPriceMarkup(Math.round(amount * 100), {currency:catalogCurrency,trimWhole:true}));
const coaEntry = coaStaticContent(catalog,require('./data/supplier-coas.json'));
const quantityTiers=require('./quantity-pricing.js').TIERS.filter(tier=>tier.min>=10).sort((a,b)=>a.min-b.min);
const bulkReference='<section class="ap-container ap-section" data-workspace-reference aria-labelledby="bulk-order-details"><h2 id="bulk-order-details">Bulk research orders in Canada</h2><p>Combine strengths of the same compound to reach its quantity tier. Units from different compounds are counted separately. Select each strength and quantity in the builder to see its bulk-list price and final merchandise total.</p><table><caption>Quantity tiers per compound</caption><thead><tr><th scope="col">Units</th><th scope="col">Discount from bulk list</th></tr></thead><tbody>'+quantityTiers.map(tier=>'<tr><th scope="row">'+tier.min+' or more</th><td>'+tier.bps/100+'%</td></tr>').join('')+'</tbody></table><p>The minimum is 10 units per compound. These percentages apply to the bulk list shown in the builder. Review the actual per-unit total when comparing it with a regular cart. Bulk orders do not combine with other merchandise promotions.</p><p>Confirm the material, strength and available <a href="/coas">lot documentation</a> before ordering. Shipping services and transit estimates are shown in the <a href="/shipping-policy">shipping policy</a>; processing and carrier transit are separate.</p><p><a href="/research-documentation/supplier-checklist">Compare supplier documentation</a> · <a href="/shop">Browse individual products</a> · <a href="/contact">Ask about a bulk order</a></p></section>';
const homeEntry = renderHomeHero(catalog, (product, size) => '/' + (productImages.get(product.id + ':' + size) || 'assets/research-vials-pure.webp'));
fs.writeFileSync(path.join(out,'index.html'),page(shell,'/','PURE | Cutting Edge Purity','Research compounds, product documentation, and straightforward ordering for laboratories and research teams.',homeEntry));
for(const [url,[title,description]] of Object.entries(routes)){
 const links=url==='/track-order'?'<a href="/account/purchases">Sign in to view account orders</a><p>Enable JavaScript to request order status by email. For help with a guest order, <a href="/contact">contact support</a> with your order number and checkout email.</p>':url==='/coas'?'<a href="/research-documentation">Read the laboratory documentation guides</a>':'<a href="/shop">Explore the catalog</a>';
 const contact = url === '/contact' ? '<!-- business-contact -->' : '';
 const intro=staticIntros[url];
 const heading=intro?'<span class="ap-eyebrow">'+esc(intro[0])+'</span><h1>'+intro[1]+'</h1>':'<h1>'+esc(title)+'</h1>';
 const body=url==='/shop'?shopEntry:url==='/coas'?coaEntry:'<section class="ap-container ap-page-intro">'+heading+'<p>'+esc(description)+'</p>'+contact+links+'</section>'+(url==='/bulk-orders'?bulkReference:'');
 fs.writeFileSync(path.join(out,url.slice(1)+'.html'),page(shell,url,title+' | PURE',description,body));
}
fs.mkdirSync(path.join(out,'product'),{recursive:true});
for(const p of catalog){
 const url='/product/'+p.id,image=productImages.get(p.id+':'+p.variants[0].size);
 const main=productIntro(p,{currency:catalogCurrency,image:image&&fs.existsSync(path.join(out,image))?'/'+image:null});
 fs.writeFileSync(path.join(out,'product',p.id+'.html'),page(shell,url,productTitle(p),p.blurb+' Sizes: '+p.variants.map(v=>v.size).join(', ')+'.',main,{'@context':'https://schema.org','@type':'Product',name:p.name,description:p.blurb,sku:p.id,brand:{'@type':'Brand',name:'PURE'},url:base+url}));
}
const urls=['/',...Object.keys(routes).filter(url=>!['/research-checkout','/research-builder'].includes(url)),...catalog.map(p=>'/product/'+p.id)];
const feed = catalog.flatMap(product => product.variants.map(variant => ({
  variant_id: product.id + ':' + variant.size,
  brand: 'PURE',
  product_name: product.name,
  strength_or_pack: variant.size,
  list_price_usd: variant.price,
  product_url: base + '/product/' + encodeURIComponent(product.id) + '?size=' + encodeURIComponent(variant.size),
  testing_page_url: base + '/coas?product=' + encodeURIComponent(product.id) + '&size=' + encodeURIComponent(variant.size)
})));
fs.mkdirSync(path.join(out, 'feeds'), {recursive: true});
fs.writeFileSync(path.join(out, 'feeds', 'catalog.json'), JSON.stringify(feed, null, 2) + '\n');
fs.writeFileSync(path.join(out,'sitemap.xml'),'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+urls.map(url=>'<url><loc>'+base+url+'</loc></url>').join('')+'</urlset>');
fs.writeFileSync(path.join(out,'robots.txt'),"User-agent: *\nDisallow: /admin-\nDisallow: /account\nDisallow: /my-account\nDisallow: /api/\nDisallow: /checkout\nDisallow: /pay.html\nDisallow: /cart$\nDisallow: /invoice\nDisallow: /track-order\nDisallow: /bulk-checkout\nDisallow: /monthly-checkout\nDisallow: /monthly-orders\nDisallow: /bulk-orders/checkout\nDisallow: /subscribe-and-save/checkout\n\nSitemap: "+base+"/sitemap.xml\n");
fs.writeFileSync(path.join(out,'404.html'),'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>Page not found | PURE</title><link rel="stylesheet" href="/storefront-v2.css"></head><body class="ap-site"><main class="ap-container ap-page-intro"><h1>That page is not here.</h1><p>Browse the current catalog or contact our team.</p><a class="ap-button" href="/shop">Open the catalog</a> <a href="/contact">Contact support</a></main></body></html>');
for(const file of fs.readdirSync(out).filter(f=>f.startsWith('admin-')&&f.endsWith('.html'))){const p=path.join(out,file);let h=fs.readFileSync(p,'utf8');if(!h.includes('name="robots"'))h=h.replace('</head>','<meta name="robots" content="noindex,nofollow"></head>');fs.writeFileSync(p,h);}
console.log('Public-only build ready: '+urls.length+' canonical URLs; backend, migrations, tests and private operational requirements excluded.');
