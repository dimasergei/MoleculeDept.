'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs');
const r=require('../lib/supplier-verification-rubric.cjs');
const {guides}=require('../lib/research-guides.cjs');
const {renderDocumentationPage}=require('../scripts/research-guides-build.cjs');
test('the existing supplier guide publishes exactly 12 evidence checks at 0–3 points',()=>{
  assert.equal(r.checks.length,12);
  assert.equal(new Set(r.checks.map(([name])=>name)).size,12);
  assert.equal(r.checks.length*(r.grades.length-1),36);
  assert.deepEqual(r.bands.map(([range])=>range),['0–12','13–24','25–36']);
  const page=guides.find(g=>g.route==='/research-documentation/supplier-checklist');
  assert.ok(page);
  assert.equal(page.body.match(/<th scope="row">/g).length,12);
  assert.match(page.body,/maximum of 36/);
  assert.ok(page.body.includes('href="'+r.pdf+'"'));
});
test('the guide renderer retains the scorecard and ungated link',()=>{
  const page=guides.find(g=>g.route==='/research-documentation/supplier-checklist');
  const html=renderDocumentationPage(page,{origin:'https://getpurelabs.com',name:'PURE Labs',support:{email:'test@example.test'}});
  assert.match(html,/id="12-check-supplier-rubric"/);
  assert.ok(html.includes('href="'+r.pdf+'"'));
  assert.ok(fs.readFileSync(require.resolve('..'+r.pdf)).subarray(0,5).equals(Buffer.from('%PDF-')));
  const builder=fs.readFileSync(require.resolve('../scripts/research-guides-build.cjs'),'utf8');
  assert.ok(builder.includes("'"+r.pdf.slice(1)+"'"));
});