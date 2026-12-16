'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const {enhance}=require('../scripts/waterloo-guides.cjs');
test('Waterloo answers reflect carrier shipping and match the visible material records',()=>{
 const dom=new JSDOM('<link rel="canonical" href="https://getpurelabs.com/local"><script type="application/ld+json">{"@graph":[{"@type":"FAQPage"}]}</script><section><h2 id="local-questions-title">Shipping questions</h2><details><summary>How?</summary><p>Carrier</p></details></section>');
 const doc=dom.window.document;
 enhance(doc);enhance(doc);
 const list=JSON.parse(doc.querySelector('script').textContent)['@graph'][0].mainEntity;
 assert.equal(list.length,3);
 assert.equal(list[0].acceptedAnswer.text,'Carrier');
 assert.equal(list[1].acceptedAnswer.text,doc.querySelector('#waterloo-records p').textContent);
 assert.ok(doc.querySelector('a[href$="#sample-reports"]'));
 assert.match(list[2].acceptedAnswer.text,/^No. PURE ships by carrier/);
 dom.window.close();
});
