'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const {manifest,certificateIndex,serverIndex,match}=require('../scripts/collection/lot.cjs');
const {handle}=require('../lib/public-catalog-view.cjs');
const client=fs.readFileSync(require.resolve('../scripts/collection/lot.js'),'utf8');
const products=[{id:'bpc-157',name:'BPC-157',options:['5mg','10mg']},
  {id:'glow-pen',name:'GLOW Pen',options:['10mg / 3 Pens','10mg / 5 Pens']}];
const example={id:'test-01',product_id:'bpc-157',sku_key:'bpc-157-5mg',lot:'Ab-0001/A',
  status:'verified',publication_approved:true,lab_name:'Test lab',report_id:'Test document',
  report_date:'2026-01-01',review_date:'2026-01-02',reviewer:'Private review',evidence_reference:'Private evidence',
  document_url:'https://getpurelabs.com/verified-coas/example.pdf'};
const pack={...example,id:'test-pack',product_id:'glow-pen',sku_key:'glow-pen-10mg-3-pens'};
const query=(options={})=>new URLSearchParams({product:example.product_id,size:'5mg',lot:example.lot,...options});

test('only individually approved inventory certificates for an exact public SKU are eligible',()=>{
  const index=certificateIndex(products,[example]);
  assert.equal(index.certificates.length,1);
  assert.doesNotMatch(JSON.stringify(index),/reviewer|Private|evidence_reference/);
  for (const fields of [{status:'pending'},{publication_approved:false},{scope:'supplier_reference'},
    {inventory_lot_linked:false},{sku_key:'bpc-157-15mg'},{product_id:'glow-pen'},
    {document_url:'https://example.org/example.pdf'},{reviewer:''},{evidence_reference:''},{lot:'UNKNOWN'}])
    assert.deepEqual(certificateIndex(products,[{...example,...fields}]).certificates,[]);
  assert.deepEqual(certificateIndex(products,[example,{...example,lot:'different'}]).certificates,[]);
  const colliding=[{...products[1],options:['10mg / 3 Pens','10mg-3-Pens']}];
  assert.deepEqual(certificateIndex(colliding,[pack]).certificates,[]);
});

test('match keeps the full printed lot, variant and pack together',()=>{
  const index=certificateIndex(products,[example,pack,{...example,id:'test-02',sku_key:'bpc-157-10mg'}]);
  assert.equal(match(index,query({lot:' ab-0001/a '})).state,'matched');
  assert.equal(match(index,query({size:''})).state,'ambiguous');
  assert.equal(match(index,new URLSearchParams({lot:example.lot})).state,'ambiguous');
  for (const lot of ['Ab-0001','Ab0001/A','Ab-1/A','Ab-0001/ A','Ab-0001/A\u200b','Ab-0001/A\n','A'.repeat(181)])
    assert.deepEqual(match(index,query({lot})).rows,[]);
  const correct=query({product:'glow-pen',size:'10mg / 3 Pens'});
  assert.equal(match(index,correct).rows[0].id,pack.id);
  assert.equal(match(index,query({product:'glow-pen',size:'10mg / 5 Pens'})).state,'missing');
  for(const key of ['product','lot','size']){
    const repeated=query();repeated.append(key,repeated.get(key));
    assert.equal(match(index,repeated).state,'invalid');
  }
});

test('generated product options and server index agree without trusting client records',()=>{
  const list=products.map(p=>['Type',p.name,p.id]);
  const opts=Object.fromEntries(products.map(p=>[p.id,{options:p.options.map(size=>({size}))}]));
  const script=(id,data)=>'<script type="application/json" id="'+id+'">'+JSON.stringify(data)+'</script>';
  const html=manifest(script('series-data',{catalog:list}),script('family-options',opts));
  assert.deepEqual(serverIndex(html).products,products);
  const injected=script('pure-lot-index',{products,certificates:[example]});
  assert.deepEqual(serverIndex(injected),certificateIndex(products));
});

function open(t,body,url='/coas') {
  const index=JSON.stringify(certificateIndex(products,[example,pack]));
  const dom=new JSDOM('<!doctype html><script id="pure-lot-index" type="application/json">'+index+'</script><body>'+body,
    {runScripts:'outside-only',url:'https://getpurelabs.com'+url});
  t.after(()=>dom.window.close());
  const {window:w}=dom;
  w.eval(client);
  const q=selector=>w.document.querySelector(selector);
  const change=(selector,value,event='input')=>{
    const el=q(selector);el.value=value;el.dispatchEvent(new w.Event(event,{bubbles:true}));
  };
  return {w,q,change};
}
test('verification dialog refreshes after a size change and never falls back to the previous one',async t=>{
  const {q,change}=open(t,'<dialog><div data-pure-lot data-product="bpc-157" data-size="5mg"></div></dialog>','/product/bpc-157');
  q('dialog').open=true;
  await Promise.resolve();
  change('[name=lot]','ab-0001/a');
  assert.equal(q('.lot-response a').href,example.document_url);
  q('[data-pure-lot]').dataset.size='10mg';
  await Promise.resolve();
  assert.equal(q('[name=lot]').value,'');
  change('[name=lot]',example.lot);
  assert.match(q('.lot-response').textContent,/No verified/);
  assert.equal(q('.lot-response a').pathname,'/customer-care');
});

test('Verify auto-matches complete typed, pasted and linked lots, preserving the full pack choice',t=>{
  const {q,change}=open(t,'<main id="view"><form class="report-filters"></form></main>',
    '/coas?'+query({product:'glow-pen',size:'10mg / 3 Pens'}));
  assert.equal(q('.lot-response a').href,pack.document_url);
  change('[name=size]','10mg / 5 Pens','change');
  assert.match(q('.lot-response').textContent,/No verified/);
  change('[name=product]','','change');
  assert.match(q('.lot-response').textContent,/Several labels/);
  change('[name=product]','bpc-157','change');
  assert.equal(q('.lot-response a').href,example.document_url);
  change('[name=lot]','');
  assert.equal(q('.lot-response').textContent,'');
});

test('a QR link for a real supplier-only lot distinguishes it from an inventory certificate',()=>{
  const reference=require('../data/supplier-coas.json').reports.find(r=>r.product_id==='bpc-157'&&r.size==='5mg');
  function lookup(size){
    let page;
    const params=query({size,lot:reference.lot,view:'lot',catalog_view:'coas'});
    const headers={};
    handle({method:'GET'},{setHeader(k,v){headers[k]=v},status(n){assert.equal(n,200);return this},end(html){page=html}},params);
    assert.equal(headers['Referrer-Policy'],'no-referrer');
    assert.match(headers['Cache-Control'],/no-store/);
    return page;
  }
  const html=lookup('5mg');
  assert.match(html,/No verified Pure inventory certificate/);
  assert.match(html,/Supplier reference reports/);
  assert.ok(html.includes(reference.report_id));
  assert.ok(!lookup('10mg').includes('<small>'+reference.report_id+'</small>'));
});
