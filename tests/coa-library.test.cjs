'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {validateReport,publicReports}=require('../lib/coa-library');
const root=path.resolve(__dirname,'..');
const record={
 id:'bpc-157-lot-001',product_id:'bpc-157',sku_key:'bpc-157-10mg',
 lot:'LOT-001',lab_name:'Example laboratory',report_id:'REPORT-001',
 reviewer:'Quality reviewer',evidence_reference:'Internal verification record',
 report_date:'2026-11-01',review_date:'2026-11-02',status:'verified',
 publication_approved:true,
 document_url:'https://www.moleculedept.com/verified-coas/report-001.pdf',
 verification_url:null
};
test('empty registry publishes no fabricated COAs',()=>{
 const records=JSON.parse(fs.readFileSync(path.join(root,'data/verified-coas.json'),'utf8'));
 assert.deepEqual(records,[]);
 assert.deepEqual(publicReports(records),[]);
});
test('only individually reviewed and verified batch reports may be published',()=>{
 assert.equal(validateReport(record),true);
 assert.equal(validateReport({...record,document_url:'https://altapurelabs.com/verified-coas/report-001.pdf'}),false);
 for(const change of [
  {status:'pending'}, {publication_approved:false},{lot:''},
  {report_date:'2026-02-30'}, {reviewer:''},{evidence_reference:''},
  {document_url:'https://evil.example/report.pdf'},
  {document_url:'javascript:alert(1)'},
  {document_url:'https://altapurelabs.com.evil.example/report.pdf'},
  {document_url:'https://www.moleculedept.com.evil.example/report.pdf'},
  {document_url:'http://getpurelabs.com/report.pdf'},
  {verification_url:'javascript:alert(1)'}
 ])assert.equal(validateReport({...record,...change}),false,JSON.stringify(change));
 assert.equal(publicReports([record,{...record,id:'another-id',status:'pending'}]).length,1);
});
test('duplicate report ids are deduplicated and private review fields are excluded',()=>{
 const published=publicReports([record,record]);
 assert.equal(published.length,1);
 assert.equal(published[0].evidence_reference,undefined);
 assert.equal(published[0].reviewer,undefined);
 assert.equal(published[0].status,undefined);
});
test('COA page preserves branded styles, search and honest empty state',()=>{
 const shell=fs.readFileSync(path.join(root,'operations-build.cjs'),'utf8');
 const storefront=fs.readFileSync(path.join(root,'site-build.cjs'),'utf8');
 const page=fs.readFileSync(path.join(root,'workspace-v2.js'),'utf8');
 const supplier=fs.readFileSync(path.join(root,'supplier-coas.js'),'utf8');
 const js=fs.readFileSync(path.join(root,'coa-library.js'),'utf8');
 assert.match(shell,/href="\/supplier-coas\.css"/);
 assert.match(storefront,/href="\/research-use-policy"/);
 assert.match(page,/id="ap-coa-query" type="search"/);
 assert.match(page,/id="ap-supplier-references"/);
 assert.match(supplier,/No COA report matches these filters/);
 assert.match(supplier,/A matching product name does not confirm the lot supplied with your order/);
 assert.match(js,/No verified certificates have been published yet/);
 assert.match(js,/publication_approved===true/);
 assert.doesNotMatch(js,/innerHTML\s*=/);
});
