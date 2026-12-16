'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildSync}=require('esbuild');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const {JSDOM}=require('jsdom');
const path=require('node:path');
test('all six formats render in the same grid with exact added options and no linked duplicate cards',()=>{
 const root=path.resolve(__dirname,'..');
 const bundle=buildSync({stdin:{contents:'export {default as FormatPhoto} from "./nextzy-app/components/format-photo";export {default as Storefront} from "./nextzy-app/components/storefront";export * from "./nextzy-app/lib/format-options";export * from "./nextzy-app/lib/catalog-packs";export * from "./nextzy-app/lib/products";',resolveDir:root,loader:'tsx'},bundle:true,platform:'node',format:'cjs',write:false,outdir:'test-output',external:['react','react/*','react-dom','next/*','lucide-react'],tsconfig:path.join(root,'nextzy-app/tsconfig.json'),jsx:'automatic',loader:{'.module.css':'local-css','.css':'empty'}});
 const box={exports:{}};
 Function('module','require',bundle.outputFiles.find(file=>file.path.endsWith('.js')).text)(box,id=>id==='next/navigation'?{useRouter:()=>({back(){}})}:require(id));
 const {Storefront,FormatPhoto,formatNames,formats,formatId,catalogPacks,getProduct}=box.exports;
 const dom=new JSDOM(renderToStaticMarkup(React.createElement(Storefront)));
 const doc=dom.window.document;
 const grids=[...doc.querySelectorAll('.pure-catalog-grid')];
 assert.equal(grids.length,6);
 assert.equal(grids.filter(g=>!g.hidden).length,1);
 const sample=doc.createElement('div');
 const covered=new Set();
 const normalize=value=>value.replace(/\s/g,'').toLowerCase();
 let count=0;
 for(const [index,group] of formatNames.entries()){
  for(const row of formats[group]){
   const linked=row.productId&&getProduct(row.productId);
   const packsOnly=row.variants.every(label=>catalogPacks.some(p=>p.name===row.name&&p.label===label));
   const select=doc.getElementById('option-'+formatId(group,row.name));
   if(linked||packsOnly){assert.equal(select,null,row.name);continue;}
   assert(select,row.name);
   assert(grids[index].contains(select),row.name);
   assert.deepEqual([...select.options].map(option=>option.value),row.variants);
   const article=select.closest('article');
   const photo=article.querySelector('.pure-catalog-photo');
   assert(photo && photo.getAttribute('aria-hidden')==='true',row.name);
   const target=article.querySelector('h2 a').getAttribute('href');
   assert.match(target,/^\/product\/format-[a-z0-9-]+$/);
   assert.equal(article.querySelector('h2 a').textContent,row.name);
   for(const selected of row.variants){
    sample.innerHTML=renderToStaticMarkup(React.createElement(FormatPhoto,{name:row.name,group,selected}));
    if(selected===select.value)assert.equal(photo.outerHTML,sample.firstElementChild.outerHTML);
    const [strength,pack]=selected.split(' / ');
    const expectedNames=pack==='1 Stack'?row.name.split(' + '):[row.name];
    const expectedSizes=pack==='1 Stack'?strength.split(' + '):[strength];
    const labels=[...sample.querySelectorAll('.pure-label')];
    assert.equal(labels.length,group==='Products'?expectedNames.length:0);
    const names=labels.length?labels.map(label=>label.querySelector('.pure-label-name').textContent):[sample.querySelector('strong + span').textContent];
    const sizes=labels.length?labels.map(label=>label.querySelector('.pure-label-strength').textContent):[sample.querySelector('small').textContent];
    assert.deepEqual(names,expectedNames,row.name);
    assert.deepEqual(sizes.map(normalize),expectedSizes.map(normalize),row.name+' '+selected);
    assert.equal(sample.querySelector('sup'),null);
    assert.equal(sample.querySelector('strong').textContent,'Pure');
   }
   covered.add(group);
   count+=select.options.length;
  }
 }
 assert.deepEqual([...covered],formatNames);
 assert.equal(count,245);
 assert.equal(doc.querySelectorAll('h1').length,1);
 dom.window.close();
});
