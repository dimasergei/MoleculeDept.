'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../lib/public-catalog-view.cjs'),'utf8');
const supplier=require('../supplier-coas.js');
const library=require('../lib/coa-library.js');
const site={origin:'https://www.moleculedept.com',testing:{scope:'Tested samples only.'},ruo:'Laboratory research only.'};
const products=[{id:'alpha',name:'Alpha',variants:[{size:'2 mg'}]},{id:'other',name:'Other',variants:[{size:'2 mg'}]}];
const date='2026-11-20';
const verified=(id,product_id,lot,extra={})=>({
  id,product_id,lot,sku_key:product_id+'-2mg',report_id:'Inventory '+id,lab_name:'Public lab',
  report_date:date,review_date:date,reviewer:'PRIVATE-REVIEWER',evidence_reference:'PRIVATE-EVIDENCE',
  status:'verified',publication_approved:true,document_url:'https://www.moleculedept.com/reports/'+id+'.pdf',...extra
});
const supplied=(id,product_id,lot)=>({
  id,product_id,lot,scope:'supplier_reference',inventory_lot_linked:false,report_id:'Supplier '+id,
  product:product_id,size:'2 mg',lab_name:'Supplier lab',report_client:'Submitted sample',supplier:'Supplier Nine',
  document_url:'https://api.purityanalytics.com/'+id+'.pdf',document_type:'pdf',report_date:date
});
const published=[
  verified('inventory-match','alpha',' Lot-010 '),
  verified('inventory-overlap','alpha','LOT-0109'),
  verified('inventory-other','other','LOT-010'),
  verified('inventory-hidden','alpha','LOT-010',{publication_approved:false})
];
const references=[
  supplied('supplier-match','alpha','LoT-010'),
  supplied('supplier-overlap','alpha','LOT-0109'),
  supplied('supplier-other','other','LOT-010'),
  {...supplied('supplier-untrusted','alpha','LOT-010'),document_url:'javascript:alert(1)'}
];
function run(pairs,method='GET') {
  const module={exports:{}},headers={};
  const modules={
    'node:fs':{readFileSync:()=>'<html><head><title>Catalog</title></head><body><input name="returnTo" value="/"><!-- public-catalog-results --></body></html>'},
    'node:path':require('node:path'),
    '../display-pricing.js':{currencyForCountry:()=> 'USD'},
    '../storefront-v2.js':{},
    './product-availability.cjs':{},
    './public-price-markup.cjs':{},
    '../supplier-coas.js':supplier,
    '../data/supplier-coas.json':{reports:references},
    '../data/coa-results.json':{},
    './supplier-report-media.cjs':{},
    './coa-library.js':library,
    './commerce-eligibility.js':{skuKey:id=>id+'-2mg'},
    '../data/verified-coas.json':published,
    './catalog.json':products,
    './public-site.cjs':{site},
    './display-locale':{country:()=>({country:'US'})}
  };
  const requireFixture=id=>{assert.ok(Object.hasOwn(modules,id),'Unexpected dependency: '+id);return modules[id];};
  vm.runInNewContext(source,{module,require:requireFixture,__dirname:'/fixture/lib',URLSearchParams});
  const res={status(n){this.statusCode=n;return this;},setHeader(k,v){headers[k.toLowerCase()]=v;},end(body){this.body=body;}};
  module.exports.handle({method},res,new URLSearchParams([['catalog_view','coas'],...pairs]));
  return {res,headers};
}
const exact=(product,lot)=>[['view','lot'],['product',product],['lot',lot]];
test('exact lookup matches normalized full lot and product in distinct public report scopes',()=>{
  const {res,headers}=run(exact('alpha','  lOt-010  '));
  assert.equal(res.statusCode,200);
  const h=res.body;
  assert.match(h,/Exact lot records found/);
  assert.match(h,/Published PURE inventory lot reports/);
  assert.match(h,/Matching supplier reference reports/);
  assert.match(h,/not verified PURE inventory lots/);
  assert.match(h,/does not verify which lot was supplied/);
  assert.match(h,/reports\/inventory-match\.pdf/);
  assert.match(h,/supplier-match\.pdf/);
  assert.match(h,/name="lot"[^>]+value="LOT-010"/);
  assert.match(h,/<meta name="robots" content="noindex,follow">/);
  assert.match(h,/name="returnTo" value="\/coas\?product=alpha&amp;lot=lOt-010"/);
  assert.doesNotMatch(h,/overlap|inventory-other|supplier-other|inventory-hidden|PRIVATE-|javascript:/);
  assert.equal(headers['cache-control'],'private, no-store');
  assert.equal(headers['referrer-policy'],'no-referrer');
});
test('no partial matches; missing, duplicate, control-character and unknown input is invalid',()=>{
  const no=run(exact('alpha','LOT-01')).res.body;
  assert.match(no,/No exact lot match/);
  assert.match(no,/href="\/contact"/);
  assert.doesNotMatch(no,/inventory-match|supplier-match/);
  for(const p of [exact('alpha',''),exact('unknown','LOT-010'),exact('alpha','A'.repeat(181)),
    exact('alpha','LOT-\u0000'),[...exact('alpha','LOT-010'),['lot','LOT-010']]]){
    assert.match(run(p).res.body,/Check the product and lot/);
  }
  const bad=run(exact('alpha','"><svg/onload=alert(1)>')).res.body;
  assert.doesNotMatch(bad,/<svg|onload="/i);
  assert.match(bad,/&lt;SVG/i);
});
test('archive filters remain fuzzy without the exact view and HEAD is bodyless',()=>{
  const result=run([['product','alpha'],['lot','LOT-01']]).res.body;
  assert.match(result,/inventory-match\.pdf/);
  assert.match(result,/inventory-overlap\.pdf/);
  assert.match(result,/supplier-match\.pdf/);
  assert.match(result,/supplier-overlap\.pdf/);
  assert.equal(run(exact('alpha','lot-010'),'HEAD').res.body,undefined);
});