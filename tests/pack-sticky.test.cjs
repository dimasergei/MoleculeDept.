'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const fs=require('node:fs');
const read=ext=>fs.readFileSync(require.resolve('../scripts/collection/detail.'+ext),'utf8');
test('the sticky photograph is bounded by the pack selector before the turntable',()=>{
 const {window:w}=new JSDOM(`<main class="pack-page">
 <section class="pack-intro"><p class="pack-category"><a href="/">Catalog</a> / Capsules</p>
 <h1>BPC-157 Capsules</h1><div class="pack-art"><div class="pack-shot pack-bottle"></div></div></section>
 <section class="pack-options"><table data-pack-table><tbody>
 <tr aria-current="true"><th><a href="?size=60">60 Caps (500 Mcg Each) / 1 Bottle</a></th></tr>
 </tbody></table></section><section class="pack-guide"><h2>Details</h2></section>
 </main>`,{url:'https://getpurelabs.com/product/bpc-157-capsules',runScripts:'outside-only'});
 try{
  const q=s=>w.document.querySelector(s),controls=q('.pack-options');
  w.eval(read('js'));
  const scope=q('.pd-configurator');
  assert(scope);
  assert.equal(scope.lastElementChild,controls);
  assert.equal(q('.pack-intro').parentElement,scope);
  assert.equal(scope.nextElementSibling,q('[data-pure-turntable]'));
  assert(!scope.querySelector('.pd-look,.pack-guide,.pd-reading'));
  assert.equal(q('.pd-buy').hash,'#'+controls.id);
  assert.match(read('css'),/\.pd-detail \.pd-configurator,\.pd-detail \.detail-copy \{ display:grid/);
  assert.match(read('css'),/\.pd-detail \.pd-configurator,\.pd-detail \.detail-copy \{ display:block/);
 }finally{w.close()}
});
