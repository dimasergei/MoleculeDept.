'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {transformSync}=require('esbuild');
const rows=require('../nextzy-app/lib/supply-pack-schedule.json');

test('pack pricing preserves first matches, exact labels and regional display with two reusable formatters',()=>{
 const source=readFileSync(require.resolve('../nextzy-app/lib/supply-prices.ts'),'utf8');
 const js=transformSync(source,{loader:'ts',format:'cjs'}).code;
 const schedule=[...rows,{...rows[0],cadCents:1,usdCents:2}];
 const mod={exports:{}};
 let created=0;
 class Formatter extends Intl.NumberFormat{constructor(...args){super(...args);created++;}}
 Function('module','require','Intl',js)(mod,()=>schedule,{NumberFormat:Formatter});
 const {supplyPrice,packAmount,packDisplay,formatPackCents}=mod.exports;
 assert.equal(supplyPrice(rows[0].id,rows[0].size),rows[0]);
 assert.equal(supplyPrice('unknown',rows[0].size),undefined);
 assert.equal(packDisplay(rows[0].id,rows[0].size+' ','CAD'),null);
 assert.equal(packAmount('unknown','unknown','USD'),null);
 assert.equal(created,0);
 for(const currency of ['CAD','USD','other']){
  const cad=currency==='CAD';
  const money=new Intl.NumberFormat(cad?'en-CA':'en-US',{style:'currency',currency:cad?'CAD':'USD',currencyDisplay:'narrowSymbol'});
  for(const {id,size} of rows){
   const first=rows.find(item=>item.id===id&&item.size===size);
   const cents=cad?first.cadCents:first.usdCents;
   assert.equal(packAmount(id,size,currency),cents);
   assert.equal(packDisplay(id,size,currency),money.format(cents/100));
   assert.equal(formatPackCents(cents/3,currency),money.format(cents/3/100));
  }
 }
 assert.equal(created,2);
});
