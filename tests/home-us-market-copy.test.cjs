'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {JSDOM}=require('jsdom');
const {render,gallery}=require('../scripts/series/render.cjs');
test('homepage frame keeps distinct market choices and does not point to dosing content',()=>{
 const frame=readFileSync('scripts/series/frame.html','utf8');
 const doc=new JSDOM(frame).window.document;
 render(doc);
 const hero=doc.querySelector('.hero');
 assert.match(hero.textContent,/Not for human or animal use/);
 assert.equal(doc.querySelectorAll('[data-home-market]').length,3);
 assert.match(doc.querySelector('#market-label').textContent,/United States.*USD/);
 assert(doc.querySelector('#directory a[href="/local"]'));
 assert(doc.querySelector('#directory a[href="/delivery"]'));
 const math=doc.querySelector('[data-issue="micro-dosing"]');
 for(const a of math.querySelectorAll('a'))assert.equal(a.getAttribute('href'),'/research-tools/molar-concentration');
 assert(gallery.some(row=>row[5]==='/guides/micro-dosing'));
 assert.equal(doc.querySelectorAll('#track a[href="/guides/reading-coa"],#directory a[href="/guides/reading-coa"]').length,2);
});
test('U.S. root metadata and catalog FAQ are separate from Canadian local routes',()=>{
 const home=readFileSync('nextzy-app/app/page.tsx','utf8');
 const storefront=readFileSync('nextzy-app/components/storefront.tsx','utf8');
 assert.match(home,/locale:"en_US"/);
 assert.doesNotMatch(home,/Waterloo/);
 assert.match(storefront,/No import charges apply to those domestic shipments/);
 assert.doesNotMatch(storefront,/PURE ships by carrier from/);
});
