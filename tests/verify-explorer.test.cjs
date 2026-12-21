'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const {generate}=require('../scripts/collection/verify.cjs');
const records=require('../data/supplier-coas.json').reports.filter(require('../supplier-coas.js').validReport);
const results=require('../data/coa-results.json');
const products=[...new Set(records.map(r=>r.product_id))].map(id=>({id,name:records.find(r=>r.product_id===id).product,
 options:[...new Set(records.filter(r=>r.product_id===id).map(r=>r.size))]}));
const lot='<script type="application/json" id="pure-lot-index">'+JSON.stringify({products,certificates:[]})+'</script>';
const page=generate('<head><link rel="canonical" href="/"></head><body><div id="series"><a class="brand"></a><main id="main"></main></div></body>',lot,lot);
test('Verify ties every transcription to its source and distinguishes supplier lots from inventory',t=>{
 const {window:w}=new JSDOM(page,{url:'https://getpurelabs.com/coas',runScripts:'outside-only',pretendToBeVisual:true});
 t.after(()=>w.close());
 const doc=w.document,find=q=>doc.querySelector(q);
 assert.equal(doc.querySelectorAll('[data-pure-report]').length,records.length);
 for(const r of records){
  const item=doc.getElementById('report-'+r.id);
  assert(item.querySelector('.vf-original').href.startsWith('https://'));
  const matched=results[r.id]?.document_sha256===r.sha256;
  assert.equal(item.dataset.testDate,matched?results[r.id].test_date||'':'');
  assert.equal(item.textContent.includes('Sample purity'),!!(matched&&results[r.id]?.purity));
 }
 for(const file of ['lot','verify'])w.eval(fs.readFileSync(require.resolve('../scripts/collection/'+file+'.js'),'utf8'));
 const form=find('[data-coa-lot-lookup] form');
 const sample=records.find(r=>r.lot&&r.lot.length>2&&r.lot!=='N/A');
 const edit=(field,value,event='input')=>{field.value=value;field.dispatchEvent(new w.Event(event,{bubbles:true}))};
 edit(form.elements.product,sample.product_id,'change');edit(form.elements.lot,sample.lot);
 assert.match(find('.lot-response').textContent,/No verified Pure certificate/);
 edit(find('#report-search'),sample.report_id);
 assert(!doc.getElementById('report-'+sample.id).hidden);
 edit(find('#report-search'),'impossibleterm-no-matching-reports');
 assert.equal(doc.querySelectorAll('[data-pure-report]:not([hidden])').length,0);
 find('[data-reset-reports]').click();assert.equal(doc.querySelectorAll('[data-pure-report]:not([hidden])').length,8);
});
