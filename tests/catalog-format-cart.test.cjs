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

test('retired formats cannot be added and a saved one carries no price',()=>{
 const app=cartRuntime();
 const schedule=require('../nextzy-app/lib/supply-pack-schedule.json');
 let retired=0;
 for(const group of app.formatNames)for(const row of app.formats[group])for(const label of row.variants){
  if(row.sizes?.[label]||app.catalogPacks.some(p=>p.name===row.name&&p.label===label))continue;
  const id=app.formatId(group,row.name);
  assert.throws(()=>app.addFormatLine(id,label),/Unknown option/);
  retired++;
 }
 assert.equal(retired,298);
 assert.throws(()=>app.addFormatLine('format-missing','invalid'));
 app.writeCart([{id:'bac-3',size:'3 mL',qty:2},{id:schedule[0].id,size:schedule[0].size,qty:1,price:1,cadCents:1}]);
 const [current,saved]=app.readCart();
 assert.deepEqual([current.qty,current.price],[2,9.08]);
 assert.equal(saved.price,null);
 assert.equal(app.cartSubtotal([current,saved]),null);
 assert.equal(app.cartSubtotal(app.removeLine([current,saved],saved.key)),18.16);
});
