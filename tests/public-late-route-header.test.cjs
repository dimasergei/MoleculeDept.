'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const test=require('node:test');
const {publicHeader}=require('../lib/plain-shell.cjs');
const {publishPages}=require('../scripts/catalog-reference-pages.cjs');
const {publishIssues}=require('../scripts/series/journal.cjs');

function fixture(t) {
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'pure-public-late-route-'));
 t.after(()=>fs.rmSync(out,{recursive:true,force:true}));
 return out;
}
function assertChrome(html,fr=false) {
 assert.equal((html.match(/<header\b/g)||[]).length,1);
 assert.ok(html.includes(fr?publicHeader.replace('<header ','<header lang="en" '):publicHeader));
 assert.doesNotMatch(html,/data-plain-back|class="pure-dock"|aria-label="My account"/);
 assert.ok(html.includes('href="/assets/pure-light.css"'));
}
test('all 20 lab catalog utilities use the shared storefront header with no legacy dock',t=>{
 const out=fixture(t);
 fs.writeFileSync(path.join(out,'sitemap.xml'),'<urlset></urlset>');
 const ids=['bpc-157','tirzepatide','retatrutide','ghk-cu','kpv','nad','tb-500','cagrilintide','mots-c','ipamorelin'];
 const rows=ids.flatMap(id=>[5,10].map(size=>({url:'https://getpurelabs.com/product/'+id+'?size='+size,size:size+' mg',unit:'1.00',price:String(size),report:'/coas'})));
 const file=path.join(out,'product-fixture.html');
 fs.writeFileSync(file,'<main>Product fixture</main>');
 const config={rewrites:[]};
 assert.equal(publishPages(out,config,rows,()=>file),20);
 for(const {source,destination} of config.rewrites){
  const html=fs.readFileSync(path.join(out,destination),'utf8');
  assertChrome(html);
  assert.match(html,/<main\b/);
  assert.ok(html.includes('href="https://getpurelabs.com'+source+'"'));
  assert.match(html,/<table>/);
 }
});
test('English and French Journal issues keep localized article, footer and direct language link',t=>{
 const out=fixture(t);
 const issues=[['cold-chain','COLD CHAIN','Hardware','','','/guides/cold-chain']];
 publishIssues(out,issues,'/test-journal.css');
 for(const fr of [false,true]){
  const prefix=fr?'/fr':'';
  const html=fs.readFileSync(path.join(out,prefix,'guides/cold-chain.html'),'utf8');
  assertChrome(html,fr);
  assert.ok(html.includes('<html lang="'+(fr?'fr-CA':'en')+'">'));
  assert.ok(html.includes('hreflang="'+(fr?'en':'fr-CA')+'" lang="'+(fr?'en':'fr-CA')+'" href="'+(fr?'':'/fr')+'/guides/cold-chain">'+(fr?'English':'Français')));
  assert.match(html,/<main><article>/);
  assert.ok(html.includes(fr?'Tous droits réservés.':'All rights reserved.'));
 }
});

test('static format pages use the shared public header and omit the quick-link dock',()=>{
 const generator=fs.readFileSync(path.join(__dirname,'../scripts/new-format-pages.cjs'),'utf8');
 assert.match(generator,/\$\{productHeader\}/);
 assert.match(generator,/<\/main>\$\{publicFooter\}<\/body>/);
 assert.doesNotMatch(generator,/\$\{footer\}/);
});
