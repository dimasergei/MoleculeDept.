'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildSync}=require('esbuild');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const {JSDOM}=require('jsdom');
const path=require('node:path');
function catalog(){
 const root=path.resolve(__dirname,'..');
 const bundle=buildSync({stdin:{contents:'export {default as FormatVariants} from "./nextzy-app/components/format-variants";export {default as FormatPhoto} from "./nextzy-app/components/format-photo";export {default as Storefront} from "./nextzy-app/components/storefront";export * from "./nextzy-app/lib/format-options";export * from "./nextzy-app/lib/catalog-packs";export * from "./nextzy-app/lib/products";',resolveDir:root,loader:'tsx'},bundle:true,platform:'node',format:'cjs',write:false,outdir:'test-output',external:['react','react/*','react-dom','next/*','lucide-react'],tsconfig:path.join(root,'nextzy-app/tsconfig.json'),jsx:'automatic',loader:{'.module.css':'local-css','.css':'empty'}});
 const box={exports:{}};
 Function('module','require',bundle.outputFiles.find(file=>file.path.endsWith('.js')).text)(box,id=>id==='next/navigation'?{useRouter:()=>({back(){}})}:require(id));
 return box.exports;
}
const prices=require('../nextzy-app/lib/supply-pack-schedule.json');
const publicSlugs=require('../config/format-public-slugs.json');
test('all six formats render in the same grid with exact added options and no linked duplicate cards',()=>{
 const {Storefront,FormatPhoto,formatNames,formats,formatId,catalogPacks,getProduct}=catalog();
 const dom=new JSDOM(renderToStaticMarkup(React.createElement(Storefront)));
 const doc=dom.window.document;
 const grids=[...doc.querySelectorAll('.pure-catalog-grid')];
 assert.equal(grids.length,6);
 assert.equal(grids.filter(g=>!g.hidden).length,1);
 const sample=doc.createElement('div');
 const shapes={'Nasal sprays':'spray',Capsules:'bottle',Pens:'pen',Creams:'jar',Supplies:'box'};
 const css=require('node:fs').readFileSync(path.join(__dirname,'../nextzy-app/app/globals.css'),'utf8');
 for(const shape of Object.values(shapes)){
  const rule=css.split('[data-packshot="'+shape+'"]::after')[1]?.split('}')[0];
  assert.ok(rule?.includes('url(/packshots/'+shape+'.webp)'),shape);
 }
 const covered=new Set();
 const normalize=value=>value.replace(/\s/g,'').toLowerCase();
 let count=0;
 for(const [index,group] of formatNames.entries()){
  for(const row of formats[group]){
   const linked=row.productId&&getProduct(row.productId);
   const packsOnly=row.variants.every(label=>catalogPacks.some(p=>p.name===row.name&&p.label===label));
   const id=formatId(group,row.name);
   const anchor=doc.getElementById('option-'+id);
   if(linked||packsOnly){assert.equal(anchor,null,row.name);continue;}
   assert(anchor,row.name);
   assert(grids[index].contains(anchor),row.name);
   assert.equal(anchor.getAttribute('aria-haspopup'),'dialog');
   const article=anchor.closest('article');
   assert(!article.querySelector('select,button'));
   const lowest=prices.filter(p=>p.id===id).sort((a,b)=>a.usdCents-b.usdCents)[0];
   assert(lowest,row.name);
   const photo=article.querySelector('.pure-catalog-photo');
   assert(photo && photo.getAttribute('aria-hidden')==='true',row.name);
   const target=article.querySelector('h2 a').getAttribute('href');
   const slug=row.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
   const identity='format-'+group.toLowerCase().replaceAll(' ','-')+'-'+slug;
   assert.equal(target,'/product/'+(publicSlugs[identity]??identity));
   assert.equal(article.querySelector('h2 a').textContent,row.name);
   for(const selected of row.variants){
    sample.innerHTML=renderToStaticMarkup(React.createElement(FormatPhoto,{name:row.name,group,selected}));
    if(selected===lowest.size)assert.equal(photo.outerHTML,sample.firstElementChild.outerHTML);
    const [strength,pack]=selected.split(' / ');
    const expectedNames=pack==='1 Stack'?row.name.split(' + '):[row.name];
    const expectedSizes=pack==='1 Stack'?strength.split(' + '):[strength];
    const labels=[...sample.querySelectorAll('.pure-label')];
    const bottle=group==='Products'&&['B12 (Cobalamin)','L-Carnitine'].includes(row.name);
    if(bottle){
     assert.match(pack,/^\d+ Bottles?$/,row.name);
    }
    assert.equal(sample.firstElementChild.dataset.packshot,bottle?'bottle':shapes[group],row.name);
    assert.equal(labels.length,group==='Products'&&!bottle?expectedNames.length:0,row.name);
    const names=labels.length?labels.map(label=>label.querySelector('.pure-label-name').textContent):[sample.querySelector('strong + span').textContent];
    const sizes=labels.length?labels.map(label=>label.querySelector('.pure-label-strength').textContent):[sample.querySelector('small').textContent];
    assert.deepEqual(names,expectedNames,row.name);
    assert.deepEqual(sizes.map(normalize),expectedSizes.map(normalize),row.name+' '+selected);
    assert.equal(sample.querySelector('sup'),null);
    assert.equal(sample.querySelector('strong').textContent,'Pure');
   }
   covered.add(group);
   count+=row.variants.length;
  }
 }
 assert.deepEqual([...covered],formatNames);
 assert.equal(count,245);
 assert.equal(doc.querySelectorAll('article.pure-format-card').length,53);
 assert.equal(doc.querySelectorAll('h1').length,1);
 dom.window.close();
});

test('all 245 links preview the exact CAD pack without modifying the bag until explicit Add',async t=>{
 const dom=new JSDOM('<main></main>',{url:'https://www.moleculedept.com/'});
 const {window}=dom;
 const {document,history,location}=window;
 // JSDOM lacks the native modal methods and top layer.
 window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 window.HTMLDialogElement.prototype.close=function(){this.open=false;};
 window.AltaLocale={country:'CA',effectiveCurrency:'CAD',countryReady:Promise.resolve()};
 const bindings={window,document,history,location,Event:window.Event,CustomEvent:window.CustomEvent,MutationObserver:window.MutationObserver,IS_REACT_ACT_ENVIRONMENT:true};
 const originals=Object.getOwnPropertyDescriptors(globalThis);
 Object.assign(globalThis,bindings);
 const root=require('react-dom/client').createRoot(document.querySelector('main'));
 t.after(async()=>{
  await React.act(()=>root.unmount());
  dom.window.close();
  for(const key of Object.keys(bindings)){
   if(originals[key])Object.defineProperty(globalThis,key,originals[key]);
   else delete globalThis[key];
  }
 });
 const {FormatVariants,formatNames,formats,formatId}=catalog();
 const money=cents=>new Intl.NumberFormat('en-CA',{style:'currency',currency:'CAD',currencyDisplay:'narrowSymbol'}).format(cents/100);
 const groupView=group=>React.createElement(FormatVariants,{group,key:group});
 const count=()=>window.localStorage.getItem('pp-cart');
 const viewer=()=>document.querySelector('dialog[open]');
 let seen=0;
 for(const group of formatNames){
  await React.act(async()=>root.render(groupView(group)));
  for(const row of formats[group]){
   const id=formatId(group,row.name);
   const anchor=document.getElementById('option-'+id);
   if(!anchor)continue;
   const amounts=prices.filter(p=>p.id===id);
   const lowest=Math.min(...amounts.map(p=>p.cadCents));
   assert.equal(anchor.closest('article').querySelector('.pure-format-price').textContent,
    (row.variants.length>1?'From ':'')+money(lowest));
   for(const label of row.variants){
    const url='/?size='+encodeURIComponent(label)+'#'+encodeURIComponent(anchor.id);
    history.replaceState(null,'',url);
    await React.act(()=>{window.dispatchEvent(new window.HashChangeEvent('hashchange'));});
    const current=viewer();
    assert(current,row.name);
    assert.equal(current.querySelector('h2').textContent,row.name);
    const link=new URL(current.querySelector('a[href*="?size="]').href);
    assert.equal(link.searchParams.get('size'),label);
    assert.equal(link.pathname,new URL(anchor.href).pathname);
    const quoted=amounts.find(p=>p.size===label);
    assert(current.querySelector('[aria-live]').textContent.includes(money(quoted.cadCents)),label);
    const [size,pack]=label.split(' / ');
    const options=[...current.querySelectorAll('fieldset button[aria-pressed=true]')].map(b=>b.textContent);
    if(new Set(row.variants.map(x=>x.split(' / ')[0])).size>1)assert(options.includes(size),label);
    if(row.variants.filter(x=>x.split(' / ')[0]===size).length>1)assert(options.includes(pack),label);
    const add=current.querySelector('.pure-select-size');
    assert.equal(add.textContent,'Add to bag');
    assert(!add.disabled);
    assert.equal(count(),null);
    seen++;
   }
  }
 }
 assert.equal(seen,245);
 // Exercise the regular click path, size changes and pack changes with a real saved cart.
 history.replaceState(null,'','/#catalog');
 await React.act(async()=>root.render(groupView('Capsules')));
 const link=document.getElementById('option-'+formatId('Capsules','BPC-157 Capsules'));
 await React.act(()=>link.click());
 const button=name=>[...viewer().querySelectorAll('button')].find(b=>b.textContent===name);
 await React.act(()=>button('90 Caps (500 Mcg Each)').click());
 await React.act(()=>button('3 Bottles').click());
 assert.equal(count(),null);
 assert.equal(new URL(location.href).searchParams.get('size'),'90 Caps (500 Mcg Each) / 3 Bottles');
 await React.act(()=>button('Add to bag').click());
 assert(!viewer());
 const saved=JSON.parse(count());
 assert.equal(saved.length,1);
 assert.equal(saved[0].size,'90 Caps (500 Mcg Each) / 3 Bottles');
 assert.equal(saved[0].qty,1);
});
