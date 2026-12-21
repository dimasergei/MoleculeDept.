'use strict';
// The existing home controller owns country checks, cart state, format links,
// live prices and native product links. Only replace the public presentation.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const esbuild = require('esbuild');
const postcss = require('postcss');
const {render,gallery} = require('./render.cjs');
const read = file=>fs.readFileSync(path.join(__dirname,file),'utf8');

const retiredCoa = '/guides/reading-coa';
const liveCoa = '/research-documentation/reading-a-coa';
const frenchCoa = '/fr' + retiredCoa;
function verifyJournalRoutes(out, issues, exists = fs.existsSync, readFile = fs.readFileSync) {
 const config=JSON.parse(readFile(path.resolve(__dirname,'../../vercel.json'),'utf8'));
 for(const [slug,,,,,href] of issues){
  assert.equal(href,'/guides/'+slug);
  assert(exists(path.join(out,'/fr'+href+'.html')),'Missing French Journal article '+href);
  if(href!==retiredCoa) {
   assert(exists(path.join(out,href+'.html')),'Missing Journal article '+href);
   continue;
  }
  for(const source of [retiredCoa,retiredCoa+'/',retiredCoa+'.html']){
   assert.deepEqual(config.redirects.filter(r=>r.source===source),[
    {source,destination:liveCoa,statusCode:301}
   ],'The retired English COA guide must redirect directly to the new guide');
  }
  assert(!config.redirects.some(r=>r.source===liveCoa||r.source===frenchCoa),'A live COA guide must not redirect');
  const target=config.rewrites.find(r=>r.source===liveCoa&&!r.has?.length&&!r.missing?.length);
  assert.equal(target?.destination,'/__pure_design/pages'+liveCoa+'/index.html','Canonical COA rewrite missing');
  assert(exists(path.join(out,target.destination)),'Missing canonical COA guide '+liveCoa);
  assert(!exists(path.join(out,retiredCoa+'.html')),'The retired English COA document must not be published');
 }
}

function scopeStyles(css) {
 const root=postcss.parse(css);
 root.walkRules(rule=>{
  if(rule.parent.type==='atrule'&&rule.parent.name==='keyframes')return;
  rule.selectors=rule.selectors.map(sel=>{
   if(sel==='html')return 'html:has(#series)';
   if(sel.startsWith('body:has('))return sel;
   if(sel===':root'||sel==='body')return '#series';
   if(sel==='*'||sel==='*:before'||sel==='*:after')return '#series '+sel;
   return '#series '+sel;
  });
 });
 return root.toString();
}

// Keep large paths out of the initial document. The catalog is static here,
// so each distinct outline can be fetched once in a same-origin SVG sprite.
// Leave the paint, paper, accessible names and sizing on the original SVG.
function catalogLabels(catalog,asset){
 const outlines=new Map(), links=[];
 for(const path of catalog.querySelectorAll('svg[data-catalog-ink] path:not([fill])')){
  const d=path.getAttribute('d');
  assert(/^[MLQZ0-9 .-]+$/.test(d),'Invalid package outline');
  if(!outlines.has(d))outlines.set(d,'ink'+outlines.size);
  const use=path.ownerDocument.createElementNS(path.namespaceURI,'use');
  for(const {name,value} of path.attributes)if(name!=='d')use.setAttribute(name,value);
  use.append(...path.childNodes);
  path.replaceWith(use);
  links.push([use,outlines.get(d)]);
 }
 if(!links.length)return;
 const body=[...outlines].map(([d,id])=>'<path id="'+id+'" d="'+d+'"/>').join('');
 const url=asset('catalog-ink.svg','<svg xmlns="http://www.w3.org/2000/svg"><defs>'+body+'</defs></svg>');
 for(const [use,id] of links)use.setAttribute('href',url+'#'+id);
}

function publish(doc,out){
 const page=doc.querySelector('.pure-page');
 const native=doc.querySelector('#catalog');
 const help=doc.querySelector('.pure-catalog-help');
 const types=['Vials','Nasal sprays','Capsules','Pens','Creams','Supplies'];
 const grids=Array.from(native.querySelectorAll('.pure-catalog-grid'));
 assert.equal(grids.length,types.length);
 const catalog=grids.flatMap((grid,i)=>Array.from(grid.querySelectorAll('a[href^="/product/"]'),link=>{
  const id=link.getAttribute('href').split('/').pop();
  assert.match(id,/^[a-z0-9-]+$/);
  const name={'bac-10':'Recon 10 mL','bac-3':'Recon 3 mL'}[id]||
   (link.querySelector(':scope>strong')||link).textContent.trim();
  return [types[i],name,id];
 }));
 assert.equal(new Set(catalog.map(item=>item[2])).size,catalog.length);
 const blends=['bpc-tb-500','glow','klow','cjc-ipamorelin','tesa-ipa','semax-selank'];
 const root=doc.createElement('div');
 root.id='series';
 root.innerHTML=read('frame.html');
 render(root);
 const localizedCoaLinks=[...root.querySelectorAll('#track a[href="'+retiredCoa+'"],#directory a[href="'+retiredCoa+'"]')];
 assert.equal(localizedCoaLinks.length,2,'Expected the COA poster and directory links');
 for(const link of localizedCoaLinks){
  link.href=liveCoa;
  link.dataset.coaEnglish=liveCoa;
  link.dataset.coaFrench=frenchCoa;
 }
 // The public site is served from the generated build directory.
 const covers=path.join(out,'images','carousel');
 fs.mkdirSync(covers,{recursive:true});
 for(const [slug] of gallery){
  assert.match(slug,/^[a-z0-9-]+$/);
  const name=slug+'.webp';
  fs.copyFileSync(path.resolve(__dirname,'../../public/images/carousel',name),path.join(covers,name));
 }
 const products=path.join(out,'images','products');
 fs.mkdirSync(products,{recursive:true});
 for(const name of ['aeromist-hand.webp','pen-hand.webp']){
  fs.copyFileSync(path.resolve(__dirname,'../../public/images/products',name),path.join(products,name));
 }
 // Content-hash all new files, without changing the asset pipeline on other pages.
 const dir=path.join(out,'assets','series');
 fs.mkdirSync(dir,{recursive:true});
 function asset(name,bytes){
  const hash=createHash('sha256').update(bytes).digest('hex').slice(0,12);
  const file=hash+'-'+name;
  fs.writeFileSync(path.join(dir,file),bytes);
  return '/assets/series/'+file;
 }
 const journalCss=asset('journal.css',esbuild.transformSync(read('journal.css'),{loader:'css',minify:true,target:'es2020'}).code);
 require('./journal.cjs').publishIssues(out,gallery,journalCss);
 const source=path.join(__dirname,'assets');
 // The SVG supplies the entire label. Use the same unprinted glass as the
 // catalog, including in the preload, so there is no second label underneath.
 const glass=new Map([['retatrutide-3.webp','vial.webp'],['bac-water.webp','water.webp']]);
 const media=new Map();
 for(const file of fs.readdirSync(source)){
  if(!glass.has(file))media.set(file,asset(file,fs.readFileSync(path.join(source,file))));
 }
 for(const [key,file] of glass){
  media.set(key,asset(key,fs.readFileSync(path.join(__dirname,'../studio-products',file))));
 }
 const film=root.querySelector('#corestack video');
 for(const [attr,file] of [['src','corestack.mp4'],['poster','corestack-intro.webp'],['data-still','corestack-still.webp']]){
  assert(media.has(file),'Missing Stack asset '+file);
  film.setAttribute(attr,media.get(file));
 }
 // Keep overlaid artwork in sync with cached photos, including both layers of Mist.
 const versions=new Map();
 for(const img of root.querySelectorAll('#tiles .nasal img,#tiles #pen img')){
  const url=img.getAttribute('src');
  if(!versions.has(url))versions.set(url,createHash('sha256').update(fs.readFileSync(path.join(out,url))).digest('hex').slice(0,12));
  img.setAttribute('src',url+'?v='+versions.get(url));
  img.setAttribute('loading','lazy');
  img.setAttribute('decoding','async');
 }
 for(const image of root.querySelectorAll('image')){
  const file=image.getAttribute('href').match(/^@asset\((.+)\)$/)?.[1];
  assert(media.has(file),'Unknown series image '+file);
  image.setAttribute('href',media.get(file));
 }
 for(const hint of doc.querySelectorAll('link[rel=preload][as=image]'))hint.remove();
 const preload=doc.createElement('link');
 preload.rel='preload'; preload.href=media.get('retatrutide-3.webp');
 preload.setAttribute('as','image'); preload.setAttribute('fetchpriority','high');doc.head.append(preload);
 const css=scopeStyles(read('style.css')).replace(/url\(([\w.-]+)\)/g,(_,name)=>{
  assert(media.has(name),'Unknown stylesheet asset '+name);
  return 'url('+media.get(name)+')';
 });
 const sheet=doc.createElement('link');
 sheet.rel='stylesheet';
 sheet.href=asset('store.css',esbuild.transformSync(css,{loader:'css',minify:true,target:'es2020'}).code);
 doc.head.append(sheet);
 // Keep the one hidden native mount point for the top bag.
 const trigger=page.querySelector('.pure-header [aria-label^="Open checkout"]');
 assert(trigger,'Missing native top Bag checkout mount point');
 const bridge=doc.createElement('div');bridge.hidden=true;
 const checkoutMount=doc.createElement('div');checkoutMount.className='pure-header';
 checkoutMount.append(trigger);bridge.append(checkoutMount);
 catalogLabels(native,asset);
 root.querySelector('#main').append(native);
 if(help)root.querySelector('#main').append(help);
 const data=doc.createElement('script');data.id='series-data';data.type='application/json';
 data.textContent=JSON.stringify({catalog,blends,gallery,menus:require('../../nextzy-app/lib/public-navigation-submenus.json')}).replace(/</g,'\\u003c');
 root.append(data);
 page.replaceChildren(root,bridge);
 doc.body.id='top';
 const script=doc.createElement('script');script.type='module';
 script.src=asset('store.js',esbuild.transformSync(require('../pure-brand.cjs').javascript(read('client.js')),{format:'esm',target:'es2020',minify:true}).code);
 doc.head.append(script);
 assert.equal(root.querySelectorAll('#nav [data-primary-link]').length,require('../../nextzy-app/lib/public-navigation.json').length);
 assert.equal(root.querySelectorAll('.panel').length,9);
 assert.deepEqual([...root.querySelectorAll('#glp-1 [data-print]')].map(el=>el.dataset.print),
  ['Retatrutide','30 mg','Tirzepatide','30 mg','Semaglutide','10 mg']);
 for(const id of ['corestack','pen']){
  assert(root.querySelector('#'+id+' h2 > .mark:first-child[aria-hidden="true"] use[href="#PureMark"]'));
 }
 assert.equal(root.querySelectorAll('.panel .mark').length,2);
 assert.deepEqual([...root.querySelectorAll('#features > .panel')].map(el=>el.id),['','glp-1','blucu']);
 assert.deepEqual([...root.querySelectorAll('#tiles > .panel')].map(el=>el.id),
  ['pen','corestack','neuromist','biocaps','hydraveil','accessories']);
 assert(root.querySelector('#tiles #pen:first-child img[src^="/images/products/pen-hand.webp?v="]'));
 assert(root.querySelector('#tiles #accessories:last-child a.cover[href="/series/accessories"]'));
 for(const [id,label] of Object.entries({corestack:'Stack',neuromist:'Mist',biocaps:'Caps',hydraveil:'Veil',blucu:'BluCu'})){
  const href='/series/'+id;
  assert.equal(root.querySelector('#'+id+' h2').textContent,label);
  assert.equal(root.querySelector('#'+id+' a.cover').getAttribute('href'),href);
  assert.equal(root.querySelector('#navlinks a[href="'+href+'"]').textContent,label);
  assert.equal(root.querySelector('#directory a[href="'+href+'"]').textContent,label);
 }
 assert.equal(root.querySelector('#corestack .film-toggle').getAttribute('aria-label'),'Play Stack video');
 assert(root.querySelector('#neuromist #aeromist.cover'));
 for(const id of ['neuromist','pen']){
  const artwork=root.querySelectorAll('#tiles #'+id+' .hand-shot > .packaging-mark[aria-hidden="true"]');
  assert.equal(artwork.length,1,'Expected one decorative PURE mark on '+id);
  assert.equal(artwork[0].querySelector('use')?.getAttribute('href'),'#PureMark');
  assert.equal(artwork[0].textContent.trim(),'','Packshot branding must stay icon-only');
 }
 assert.equal(root.querySelectorAll('#tiles .packaging-mark').length,2,'Do not brand other packshots');
 assert.equal(root.querySelectorAll('#tiles #neuromist img[src^="/images/products/aeromist-hand.webp?v="]').length,2);
 assert.deepEqual([...root.querySelectorAll('#blucu [data-print]')].map(el=>el.dataset.print),['Glow','70 mg','GHK-Cu','50 mg']);
 assert(root.querySelector('#tiles #accessories image[href$="vial-organizer.webp"]'));
 assert.equal(new Set(gallery.map(([slug])=>slug)).size,9);
 assert.equal(root.querySelectorAll('#track article img').length,9);
 assert.equal(root.querySelectorAll('#track article img[loading="lazy"]').length,gallery.length);
 assert(root.querySelector('#directory a[href="/research-tools"]'));
 for(const line of root.querySelectorAll('g[data-print]')){
  assert(line.querySelector('path[d]')&&!line.querySelector('text'),'Labels must ship as complete outlines');
  assert.equal(line.textContent,line.dataset.print);
 }
 verifyJournalRoutes(out,gallery);
 assert.equal(root.querySelectorAll('.hero .mark,.hero .series,.hero .status').length,0);
 assert.equal(root.querySelectorAll('.hero a,.hero button').length,1);
 assert.equal(root.querySelector('.hero .actions a.pill:not(.alt)[href="/gifts"]').textContent,'Shop gifts');
 console.log('Series 01 storefront, '+catalog.length+' native product links.');
}
module.exports={publish,verifyJournalRoutes};
