'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {itemsFromCatalog,priceLines}=require('../lib/manual-commerce');
const catalog=require('../lib/catalog.json');
const {FX_PPM}=require('../lib/storefront-fx');
const {randomUUID,createHash}=require('node:crypto');
const checkout=require('../lib/direct-checkout');
const config=require('../config/checkout.json');
const fxModule=require('../lib/storefront-fx');
const delivery=require('../lib/delivery-options');
const schedule=require('../nextzy-app/lib/supply-pack-schedule.json');
const sql=fs.readFileSync(require.resolve('../supabase/migrations/20261216004101_supply_pack_pricing.sql'),'utf8');

test('price compiler checks source, exact SKU and currency before updating either output',()=>{
 const {mergePrices,migration}=require('../scripts/compile-format-prices.cjs');
 const row={url:'https://polarpeptides.ca/products/alcohol-wipes/',name:'Alcohol Wipes',format:'supplies',variants:['20 Count','50 Count','100 Count']};
 const observed={url:row.url,name:row.name,format:row.format,label:'20 Count',cadCents:299};
 assert.deepEqual(mergePrices(schedule,[row],[observed,observed]),schedule);
 assert.equal(migration(sql,schedule),sql);
 for(const changed of [{url:'https://example.com/'},{name:'Unrelated'},{format:'capsules'},{label:'1 Count'},{label:'100 Count'},
  {cadCents:null},{cadCents:12.5},{cadCents:0},{cadCents:298}]){
  assert.throws(()=>mergePrices(schedule,[row],[{...observed,...changed}]));
 }
 assert.throws(()=>mergePrices([], [row,row],[observed]));
 assert.throws(()=>mergePrices([{...schedule[0],usdCents:0}],[],[]));
 assert.throws(()=>priceLines([{id:'format-unknown',qty:1,unit_price_usd_cents:1}]));
});
for(const [name,size,cad,usd] of [
 ['Pen Tips 4mm 32G','10 Count',1299,912],['Pen Tips 4mm 32G','20 Count',2399,1685],
 ['Alcohol Wipes','20 Count',299,210],['Alcohol Wipes','50 Count',499,350]
]){
 test(name+' '+size+' uses exact server pack prices',async()=>{
  const id='format-supplies-'+encodeURIComponent(name);
  const {supplyPrice}=await import('../nextzy-app/lib/supply-prices.ts');
  assert.deepEqual(supplyPrice(id,size),{id,name,size,cadCents:cad,usdCents:usd});
  assert.ok(sql.includes("('"+id+"','"+name+"','"+size+"',"+cad+","+usd+")"));
  const item={id,size,qty:3,price:.01,unit_price_usd_cents:1,cadCents:1,name:'forged'};
  const lines=itemsFromCatalog([item],catalog);
  assert.equal(priceLines(lines).subtotal_cents,usd*3);
  assert.equal(priceLines(lines,'member','CAD',FX_PPM).subtotal_cents,cad*3);
  assert.throws(()=>itemsFromCatalog([{...item,size:'wrong'}],catalog));
  assert.throws(()=>priceLines([{...lines[0],unit_price_usd_cents:1}]));
  assert.throws(()=>priceLines(lines,'member','CAD',FX_PPM+1));
 });
}

function regularOptions(){
 const {catalogPacks}=require('../nextzy-app/lib/catalog-packs.ts');
 const {products}=require('../nextzy-app/lib/products.ts');
 const singles=['vials','nasal-sprays','capsules','pens','creams','supplies'].flatMap(f=>
  require('../nextzy-app/lib/variants/'+f+'.json').flatMap(row=>
   Object.values(row.sizes||{}).map(size=>({id:row.productId,size,qty:1}))));
 assert.equal(singles.length,54);
 assert.equal(catalogPacks.length,160);
 return singles.concat(catalogPacks).map(({id,size,qty})=>{
  const variant=products.find(p=>p.id===id)?.variants.find(v=>v.size===size);
  assert.ok(variant,id+' '+size);
  const usdCents=Math.round(variant.priceUSD*100);
  return {id,size,qty,usdCents,cadCents:Math.round(usdCents*FX_PPM/1000000)};
 });
}

// A fresh checkout has the 45 base records. In that phase only, reproduce
// the eight accessory rows added by ensure-supplies-catalog.cjs in memory.
// After a build use the complete generated catalog without substitutions.
function orderCatalog(){
 if(catalog.length!==45)return catalog;
 const {products}=require('../nextzy-app/lib/products.ts');
 const added=products.filter(p=>p.group==='Supplies'&&!catalog.some(c=>c.id===p.id));
 assert.equal(added.length,8);
 return catalog.concat(added.map(({id,name,variants})=>({
  id,name,category:'supplies',variants:variants.map(({size,priceUSD})=>({size,price:priceUSD}))
 })));
}

test('checkout SQL accepts regular USD and CAD orders for every mapped option and rejects price tampering',{timeout:120000},async t=>{
 const activeCatalog=orderCatalog();
 const options=regularOptions().concat(schedule.map(p=>({...p,qty:1})));
 // Two choices for a single variant at different quantities belong in separate bags.
 const baskets=[];
 for(const item of options){
  let bag=baskets.find(rows=>rows.length<8&&!rows.some(r=>r.id===item.id&&r.size===item.size));
  if(!bag){bag=[];baskets.push(bag);}
  bag.push(item);
 }
 t.diagnostic('Testing '+options.length+' options per currency in '+baskets.length+' regular baskets.');
 const {PGlite}=require('@electric-sql/pglite');
 const fixture=require('./fixtures/cad-card-commerce-sql.cjs');
 const db=new PGlite();
 try{
  await fixture.current(db,{flatShipping:false});
  for(const file of ['20261209182500_card_gateway_cad_currency.sql','20261209234000_cad_card_checkout.sql','20261209234200_cad_member_stack.sql',
   '20261210101500_cosmetic_price_schedule.sql','20261210130100_retire_finished_cosmetics.sql','20261210235000_flat_shipping_thresholds.sql'])
   await db.exec(fixture.read(file));
  await db.exec(sql);
  const mid=randomUUID();
  await db.query("insert into commerce_payment_methods(id,kind,provider_key,label,currency,payee,instructions,allowed_host,acceptance_reference,active,sale_scope,native_provider) values($1,'hosted_link','custom','Fixture card','USD','Fixture business','Secure payment fixture','moleculedept.com','Isolated fixture',true,'goods','pure_gateway')",[mid]);
  await db.query("insert into commerce_gateway_accounts(method_id,provider,mode,account_tag,countries) values($1,'pure_gateway','live',$2,array['CA','US'])",[mid,'a'.repeat(64)]);
  const route=(await db.query('select * from commerce_payment_methods where id=$1',[mid])).rows[0];
  const fx=await fxModule.resolve({env:{CHECKOUT_RATE_LIMIT_SECRET:'catalog-pack-fixture-key-32-characters'}});
  const place=order=>db.query('select commerce_place_checkout($1::jsonb)',[JSON.stringify(order)]);
  for(const [currency,country,amount] of [['CAD','CA','cadCents'],['USD','US','usdCents']]){
   for(const rows of baskets){
    const items=rows.map(({id,size,qty})=>({id,size,qty}));
    const user={id:randomUUID(),email:randomUUID()+'@example.test'};
    const body={id:randomUUID(),kind:'goods',method_id:mid,checkout_version:config.version,consent:true,research_use:true,name:'Pack Fixture',items,
     address:{line1:'123 Fixture Street',city:'Fixture City',region:country==='CA'?'ON':'NY',postal_code:country==='CA'?'N2L 1A1':'10001',country},delivery:{shipping:'standard',extras:[]}};
    const record=await checkout.normalize({},user,body,activeCatalog);
    Object.assign(record.request.checkout,{currency,currency_country:country});
    delete record.digest;
    record.digest=createHash('sha256').update(JSON.stringify(record)).digest('hex');
    const quote=checkout.price(record,{...route,currency},null,{points:0,credit_cents:0},null,delivery.defaults,currency==='CAD'?fx:null,null,false,null,fx);
    const order={...record,...quote,checkout_version:config.version};
    const tampered=structuredClone(order);
    tampered.pricing.lines[0].unit_price_cents++;
    await assert.rejects(place(tampered));
    await place(order);
    const [saved]=(await db.query('select currency,pricing,subtotal_cents from commerce_invoices where id=$1',[order.id])).rows;
    assert.equal(saved.currency,currency);
    assert.equal(saved.subtotal_cents,rows.reduce((sum,row)=>sum+row[amount]*row.qty,0));
    assert.deepEqual(saved.pricing.lines.map(l=>[l.id,l.size,l.qty,l.unit_price_cents]),rows.map(r=>[r.id,r.size,r.qty,r[amount]]));
   }
  }
  const check=async(item,rate)=>(await db.query('select commerce_internal.supply_unit_cents($1::jsonb,$2::integer) as cents',[JSON.stringify(item),rate])).rows[0].cents;
  for(const {id,size,name,cadCents,usdCents} of schedule){
   const item={id,size,name,qty:2,unit_price_usd_cents:usdCents};
   assert.equal(await check(item,FX_PPM),cadCents);
   assert.equal(await check(item,1000000),usdCents);
   for(const patch of [{qty:0},{size:'wrong'},{unit_price_usd_cents:1},{name:'wrong'}])
    await assert.rejects(check({...item,...patch},FX_PPM),/Invalid format pack or price/);
  }
  assert.equal(await check({id:'unrelated'},FX_PPM),null);
  await assert.rejects(check({id:'format-unknown'},FX_PPM),/Invalid format pack or price/);
 }finally{await db.close();}
});
