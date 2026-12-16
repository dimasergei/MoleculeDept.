'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {buildSync} = require('esbuild');

function cartRuntime(){
 const root=path.resolve(__dirname,'..');
 const output=buildSync({
  stdin:{contents:'export * from "./nextzy-app/lib/cart";export * from "./nextzy-app/lib/format-options";export * from "./nextzy-app/lib/catalog-packs";',resolveDir:root,loader:'ts'},
  tsconfig:path.join(root,'nextzy-app','tsconfig.json'),bundle:true,platform:'node',format:'cjs',write:false
 });
 const box={exports:{}};
 const saved=new Map();
 const browser={localStorage:{getItem:key=>saved.get(key),setItem:(k,v)=>saved.set(k,v)},dispatchEvent(){}};
 Function('module','window',output.outputFiles[0].text)(box,browser);
 return box.exports;
}

test('all formats preserve exact identities and quantities without applying stored prices to unpriced items',()=>{
 const app=cartRuntime();
 const seen=new Set();
 const schedule=require('../nextzy-app/lib/supply-pack-schedule.json');
 let singles=0,packs=0,priced=0;
 for(const group of app.formatNames){
  for(const row of app.formats[group])for(const label of row.variants){
   if(row.sizes?.[label]){singles++;continue;}
   if(app.catalogPacks.some(p=>p.name===row.name&&p.label===label)){packs++;continue;}
   const id=app.formatId(group,row.name);
   app.writeCart([{id:'bac-3',size:'3 mL',qty:2}]);
   app.addFormatLine(id,label);
   app.addFormatLine(id,label);
   const lines=app.readCart();
   assert.equal(lines.length,2);
   const [unit,saved]=lines;
   assert.deepEqual([unit.qty,unit.price],[2,9.08]);
   const pack=schedule.find(p=>p.id===id&&p.size===label);
   if(pack)priced++;
   const expected=pack?pack.usdCents/100:null;
   assert.deepEqual([saved.name,saved.size,saved.qty,saved.price],[row.name,label,2,expected]);
   assert.equal(app.cartSubtotal(lines),pack?(1816+2*pack.usdCents)/100:null);
   assert.equal(app.normalizeCart([{...saved,price:1,cadCents:1}])[0].price,expected);
   assert.equal(app.cartSubtotal(app.removeLine(lines,saved.key)),18.16);
   assert(!seen.has(saved.key));
   seen.add(saved.key);
  }
 }
 assert.deepEqual([singles,packs,seen.size],[54,160,298]);
 assert.equal(priced,schedule.length);
 assert.throws(()=>app.addFormatLine('format-missing','invalid'));
});
