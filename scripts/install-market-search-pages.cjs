'use strict';

const fs=require('node:fs');
const path=require('node:path');

const root=path.resolve(__dirname,'..');
const exported=path.join(root,'nextzy-app','out');
const out=path.join(root,'public-build');
const configPath=path.join(root,'vercel.json');
const origin='https://getpurelabs.com';
const releaseDay='2026-12-13';

const markets=[
 {
  route:'/buying-in-the-united-states',
  locale:'en-US',
  title:'Research Peptides USA',
  alternate:'/buying-in-canada',
  alternateLocale:'en-CA'
 },
 {
  route:'/buying-in-canada',
  locale:'en-CA',
  title:'Research Peptides Canada',
  alternate:'/buying-in-the-united-states',
  alternateLocale:'en-US'
 }
];

const read=file=>fs.readFileSync(file,'utf8');
const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);};
const copy=(source,target)=>{fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(source,target);};
const firstExisting=files=>files.find(file=>fs.existsSync(file))||null;

function idsFromProducts(kind){
 const source=read(path.join(root,'nextzy-app','lib','products.ts'));
 const pattern=new RegExp('\\b'+kind+'\\(\\s*"([^"]+)"','g');
 return [...source.matchAll(pattern)].map(match=>match[1]);
}

const compoundIds=idsFromProducts('compound');
if(compoundIds.length!==12)throw Error(`Expected 12 current compounds; found ${compoundIds.length}.`);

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

function normalizeMarketHtml(html,market){
 return html.replace(/<html lang="en">/i,`<html lang="${market.locale}">`);
}

function assertMarketHtml(html,market){
 if(!html.includes(`<title>${market.title}`))throw Error(`${market.route} title is not market-specific.`);
 if(!html.includes(`${origin}${market.route}`))throw Error(`${market.route} canonical is missing.`);
 if(/<meta\s+[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(html))throw Error(`${market.route} is noindex.`);
 if(/Waterloo|48 of 84|84 product|43 products|complete PURE Labs catalog/i.test(html))throw Error(`${market.route} contains stale catalog or local-market language.`);
 if(!/"@type"\s*:\s*"FAQPage"/.test(html))throw Error(`${market.route} FAQ schema is missing.`);
 if(!/"@type"\s*:\s*"ItemList"/.test(html))throw Error(`${market.route} catalog schema is missing.`);
 const linked=new Set([...html.matchAll(/href=["']\/product\/([^"'?#/]+)["']/g)].map(match=>match[1]));
 if(linked.size!==compoundIds.length||compoundIds.some(id=>!linked.has(id)))throw Error(`${market.route} does not link exactly the 12 current compounds.`);
 if(!html.includes(`href="${market.alternate}"`))throw Error(`${market.route} does not link the alternate market guide.`);
}

for(const market of markets){
 const source=exportedRoute(market.route);
 if(!source)throw Error(`Missing exported market route: ${market.route}`);
 const html=normalizeMarketHtml(read(source),market);
 assertMarketHtml(html,market);
 for(const target of publicRouteFiles(market.route))write(target,html);
}

function markFrenchArchiveNoindex(){
 for(const file of publicRouteFiles('/fr/guide-achat-canada')){
  if(!fs.existsSync(file))continue;
  let html=read(file);
  const tag='<meta name="robots" content="noindex,follow">';
  const robots=/<meta\s+[^>]*name=["']robots["'][^>]*>/i;
  html=robots.test(html)?html.replace(robots,tag):html.replace(/<head(?:\s[^>]*)?>/i,match=>match+tag);
  html=html.replace(/<link\s+[^>]*rel=["']canonical["'][^>]*>/i,`<link rel="canonical" href="${origin}/buying-in-canada">`);
  write(file,html);
 }
}
markFrenchArchiveNoindex();

function updateVercelRoutes(){
 const config=JSON.parse(read(configPath));
 const marketRewrites=markets.map(market=>({source:market.route,destination:`${market.route}/index.html`}));
 const ownedRewrites=new Set(marketRewrites.map(item=>item.source));
 config.rewrites=[
  ...marketRewrites,
  ...(Array.isArray(config.rewrites)?config.rewrites.filter(item=>!ownedRewrites.has(item.source)):[])
 ];
 const redirects=[
  {source:'/fr/guide-achat-canada',destination:'/buying-in-canada',permanent:true},
  {source:'/us',destination:'/buying-in-the-united-states',permanent:true},
  {source:'/canada',destination:'/buying-in-canada',permanent:true}
 ];
 const ownedRedirects=new Set(redirects.map(item=>item.source));
 config.redirects=[
  ...redirects,
  ...(Array.isArray(config.redirects)?config.redirects.filter(item=>!ownedRedirects.has(item.source)):[])
 ];
 write(configPath,JSON.stringify(config,null,2)+'\n');
}
updateVercelRoutes();

function routeFromBlock(block){
 const match=block.match(/<loc>([^<]+)<\/loc>/);
 if(!match)return null;
 try{return new URL(match[1]).pathname.replace(/\/$/,'')||'/';}catch{return null;}
}

function sitemapBlock(market){
 const alternate=markets.find(item=>item.route===market.alternate);
 if(!alternate)throw Error(`Missing alternate-market definition for ${market.route}.`);
 return [
  '  <url>',
  `    <loc>${origin}${market.route}</loc>`,
  `    <lastmod>${releaseDay}</lastmod>`,
  `    <xhtml:link rel="alternate" hreflang="${market.locale}" href="${origin}${market.route}" />`,
  `    <xhtml:link rel="alternate" hreflang="${alternate.locale}" href="${origin}${alternate.route}" />`,
  `    <xhtml:link rel="alternate" hreflang="x-default" href="${origin}/buying-in-the-united-states" />`,
  '  </url>'
 ].join('\n');
}

function updateSitemap(){
 const file=path.join(out,'sitemap.xml');
 let xml=read(file);
 if(!/xmlns:xhtml=/.test(xml))xml=xml.replace(/<urlset\b/, '<urlset xmlns:xhtml="http://www.w3.org/1999/xhtml"');
 const opening=xml.match(/^[\s\S]*?<urlset\b[^>]*>\s*/)?.[0];
 if(!opening)throw Error('Sitemap opening element is missing.');
 const blocks=[...xml.matchAll(/<url>[\s\S]*?<\/url>/g)].map(match=>match[0]);
 const remove=new Set(['/buying-in-the-united-states','/buying-in-canada','/fr/guide-achat-canada']);
 const kept=blocks.filter(block=>!remove.has(routeFromBlock(block)));
 const output=opening+markets.map(sitemapBlock).join('\n')+'\n'+kept.map(block=>'  '+block.trim()).join('\n')+'\n</urlset>\n';
 write(file,output);
 const routes=[...output.matchAll(/<url>[\s\S]*?<\/url>/g)].map(match=>routeFromBlock(match[0]));
 for(const market of markets){
  if(routes.filter(route=>route===market.route).length!==1)throw Error(`${market.route} is not represented exactly once in the sitemap.`);
 }
 if(routes.includes('/fr/guide-achat-canada'))throw Error('Retired French market page remains in the sitemap.');
 const productRoutes=routes.filter(route=>route?.startsWith('/product/'));
 if(productRoutes.length!==20)throw Error(`Market sitemap update changed the 20-page product set to ${productRoutes.length}.`);
}
updateSitemap();

for(const market of markets){
 const installed=firstExisting(publicRouteFiles(market.route));
 if(!installed)throw Error(`Installed market route is missing: ${market.route}`);
 assertMarketHtml(read(installed),market);
}

console.log(JSON.stringify({
 installedMarkets:markets.map(market=>market.route),
 compoundLinksPerMarket:compoundIds.length,
 staleFrenchRouteRedirected:true,
 sitemapMarketPairsVerified:true
},null,2));
