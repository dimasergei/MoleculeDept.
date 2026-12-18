'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {JSDOM}=require('jsdom');
const esbuild=require('esbuild');
const {restoreHomeAnalytics}=require('./home/analytics.cjs');
const root=path.resolve(__dirname,'..');
const tsconfig=path.join(root,'nextzy-app/tsconfig.json');

function priceLists(){
 const [built]=esbuild.buildSync({entryPoints:[path.join(__dirname,'home/offers.ts')],
  bundle:true,platform:'node',format:'cjs',tsconfig,write:false}).outputFiles;
 const mod={exports:{}};
 Function('module','require',built.text)(mod,require);
 return [mod.exports.offers('USD'),mod.exports.offers('CAD')];
}

function prepare(doc){
 const catalog=doc.querySelector('#catalog');
 const [usd,cad]=priceLists();
 const prices=catalog.querySelectorAll('.pure-card-price,.pure-format-price');
 assert.equal(prices.length,usd.size);
 const seen=new Set();
 for(const price of prices){
  const card=price.closest('a')||price.closest('article').querySelector('h2 a');
  const url=card.getAttribute('href');
  const a=usd.get(url),b=cad.get(url);
  assert(a&&b&&!seen.has(url),'Missing or duplicate label for '+url);
  assert.equal(a.size,b.size,'Regional photo must match the opening size for '+url);
  seen.add(url);
  price.dataset.usd=a.text;
  price.dataset.cad=b.text;
  // The small client reads the displayed name to build the accessible label.
  const name=(card.querySelector(':scope > strong')||card).textContent;
  assert(name && a.label.includes(name) && b.label.includes(name),'Missing card heading for '+url);
 }
 const groups=catalog.querySelectorAll('.pure-catalog-grid');
 assert.equal(groups.length,6);
 assert.equal(doc.querySelectorAll('.pure-scene[data-item][data-size][data-label]').length,3);
 assert.equal(doc.querySelectorAll('.pure-featured button[data-item][data-size]').length,3);
 assert(doc.querySelector('#pure-us-notice').content.querySelector('[aria-labelledby="gate-title"] button'));
 assert(doc.querySelector('.pure-header [aria-label^="Open checkout"]'));
 // The exported HTML and CSS are the UI. Only this document uses the small
 // controller. Direct product pages still run the full Next application.
 let removed=0;
 for(const node of doc.querySelectorAll('script,link[as="script"]')){
  const url=node.getAttribute('src')||node.getAttribute('href')||'';
  if(url.startsWith('/_next/')||url==='/locale.js'||url==='/display-pricing.js'||
    /^(?:\()?self\.__next_[fs]\b/.test(node.textContent.trim())){
   node.remove();removed++;
  }
 }
 assert(removed>0&&doc.querySelector('link[href^="/_next/static/css/"]'));
 assert.equal(doc.querySelectorAll('script[src^="/_next/"]').length,0);
 return prices.length;
}

// Keep the original classic-script semantics. The first file publishes
// window.PureDisplayPricing, which locale.js reads during initialization.
function compactLocale(out){
 const source=['display-pricing.js','locale.js'].map(file=>fs.readFileSync(path.join(out,file),'utf8')).join('\n;\n');
 const {code}=esbuild.transformSync(source,{target:'es2020',minify:true,charset:'utf8',legalComments:'inline'});
 const hash=createHash('sha256').update(code).digest('hex').slice(0,16);
 const file='/assets/home/region-'+hash+'.js';
 fs.mkdirSync(path.dirname(path.join(out,file)),{recursive:true});
 fs.writeFileSync(path.join(out,file),code);
 return file;
}

async function publish(out){
 const home=path.join(out,'index.html');
 const dom=new JSDOM(fs.readFileSync(home,'utf8'));
 try{
  const doc=dom.window.document;
  const count=prepare(doc);
  const region=compactLocale(out);
  const bundle=await esbuild.build({
   absWorkingDir:root,entryPoints:['scripts/home/start.js'],outdir:path.join(out,'assets/home'),
   entryNames:'[name]-[hash]',chunkNames:'[name]-[hash]',bundle:true,splitting:true,format:'esm',
   tsconfig,jsx:'automatic',platform:'browser',target:'es2020',metafile:true,minify:true,
   define:{'process.env.NODE_ENV':'"production"'},loader:{'.module.css':'local-css'},
   alias:{'next/image':path.join(__dirname,'home/photo.jsx')}
  });
  const outputs=bundle.metafile.outputs;
  const entry=Object.keys(outputs).find(key=>outputs[key].entryPoint==='scripts/home/start.js');
  assert(entry&&!outputs[entry].imports.some(i=>i.kind==='import-statement'),'Keep React and catalog data out of startup');
  const url=file=>'/assets/home/'+path.basename(file);
  const css=outputs[entry].cssBundle;
  assert(css,'Missing panel styles');
  const styles=doc.createElement('link');
  styles.rel='stylesheet';styles.href=url(css);doc.head.append(styles);
  for(const src of [region,url(entry)]){
   const script=doc.createElement('script');
   if(src===url(entry))script.type='module';
   else script.defer=true;
   script.src=src;
   doc.head.append(script);
  }
  require('./series/publish.cjs').publish(doc,out);
  assert(fs.existsSync(path.join(out,'marketing-analytics.js')),'Missing previously built public analytics loader');
  restoreHomeAnalytics(doc);
  fs.writeFileSync(home,dom.serialize());
  console.log('Verified '+count+' paired homepage prices and '+outputs[entry].bytes+' bytes of startup UI JavaScript.');
 }finally{dom.window.close();}
}
module.exports={publish,priceLists,prepare,compactLocale};
