'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const rows=JSON.parse(read('lib/catalog.json'));
const browser=JSON.parse(vm.runInNewContext(read('products.js')+'\nJSON.stringify(CATALOG);',{}, {timeout:1000}));
const manifests=JSON.parse(read('assets/products-pure/manifest.json'));
const nav=JSON.parse(read('nextzy-app/lib/public-navigation-submenus.json'));
const old=/reconstitution solution|Recon Solution/i;
test('two Recon records have the same IDs, volumes, and catalog prices',()=>{
 for(const [id,size,price] of [['bac-3','3 mL',9.08],['bac-10','10 mL',13.99]]){
  for(const catalog of [rows,browser]){
   const item=catalog.find(x=>x.id===id);
   assert.equal(item.name,'Recon');
   assert.equal(item.group,'Recon & Supplies');
   assert.equal(item.variants.length,1);
   assert.equal(item.variants[0].size,size);
   assert.equal(item.variants[0].price,price);
   assert.doesNotMatch(item.blurb,old);
  }
 }
});
test('shared navigation and the homepage Featured menu use Recon at the current route',()=>{
 const links=Object.values(nav).flatMap(groups=>groups.flatMap(group=>group.links));
 const recon=links.filter(([,href])=>/^\/product\/bac-(?:3|10)$/.test(href));
 assert.equal(recon.length,4);
 for(const [label,href] of recon)assert.ok(['Recon',href.endsWith('bac-3')?'Recon 3 mL':'Recon 10 mL'].includes(label),href);
 const sections=nav.PrepKit;
 assert.deepEqual(sections.find(group=>group.heading==='Solutions').links,[['Recon 3 mL','/product/bac-3'],['Recon 10 mL','/product/bac-10']]);
 assert.deepEqual(sections.find(group=>group.heading==='Accessories').links[0],['Pen Tips (4 mm, 32G)','/product/pen-tips-4mm-32g']);
 const line=read('scripts/series/client.js').split('\n').find(l=>/^ Supplies:/.test(l));
 const home=vm.runInNewContext('({'+line+'}).Supplies', {pick:(id,label)=>[label||id,id]});
 assert.deepEqual(JSON.parse(JSON.stringify(home[1])),['Solutions',['Recon 3 mL','bac-3'],['Recon 10 mL','bac-10']]);
 assert.deepEqual(JSON.parse(JSON.stringify(home[2][1])),['Pen Tips (4 mm, 32G)','/product/pen-tips-4mm-32g']);
 assert.match(read('scripts/series/client.js'),/\['Featured',[^\n]*pick\('bac-10','Recon'\)\]/);
 assert.match(read('scripts/series/publish.cjs'),/'bac-10':'Recon 10 mL','bac-3':'Recon 3 mL'/);
});
test('both source vial labels are Recon and studio raster generator consumes the catalog name',()=>{
 for(const [id,size] of [['bac-3','3 mL'],['bac-10','10 mL']]){
  const manifest=manifests.find(item=>item.product_id===id);
  assert.equal(manifest.name,'Recon');
  assert.equal(manifest.size,size);
  const svg=read(manifest.file);
  assert.match(svg,/<text\b[^>]*>Recon<\/text>/);
  assert.doesNotMatch(svg,old);
 }
 assert.match(read('nextzy-app/lib/products.ts'),/\.\.\.supply\(id,code,product\.name,/);
 assert.match(read('scripts/generate-yeezy-renders.cjs'),/catalogInk\(shape,product\.name,strengthLabel\(product\),null\)/);
});
