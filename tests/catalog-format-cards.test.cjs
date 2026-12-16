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
 const bundle=buildSync({stdin:{contents:'export {default as Storefront} from "./nextzy-app/components/storefront";export * from "./nextzy-app/lib/format-options";export * from "./nextzy-app/lib/catalog-packs";export * from "./nextzy-app/lib/products";',resolveDir:root,loader:'tsx'},bundle:true,platform:'node',format:'cjs',write:false,external:['react','react/*','react-dom','next/*','lucide-react'],tsconfig:path.join(root,'nextzy-app/tsconfig.json'),jsx:'automatic',loader:{'.css':'empty'}});
 const box={exports:{}};
 Function('module','require',bundle.outputFiles[0].text)(box,id=>id==='next/navigation'?{useRouter:()=>({back(){}})}:require(id));
 const {Storefront,formatNames,formats,formatId,catalogPacks,getProduct}=box.exports;
 const dom=new JSDOM(renderToStaticMarkup(React.createElement(Storefront)));
 const doc=dom.window.document;
 const grids=[...doc.querySelectorAll('.pure-catalog-grid')];
 assert.equal(grids.length,6);
 assert.equal(grids.filter(g=>!g.hidden).length,1);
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
   count+=select.options.length;
  }
 }
 assert(count>0);
 assert.equal(doc.querySelectorAll('h1').length,1);
 dom.window.close();
});
