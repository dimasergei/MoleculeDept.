'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const source=name=>fs.readFileSync(require.resolve('../scripts/collection/'+name+'.js'),'utf8');
function setup(content){
 const dom=new JSDOM(content,{pretendToBeVisual:true,runScripts:'outside-only'});
 const w=dom.window,motion=new w.EventTarget();
 motion.matches=true;
 w.matchMedia=()=>motion;
 w.HTMLElement.prototype.scrollIntoView=function(opts){w.last=[this,opts.behavior]};
 w.HTMLCanvasElement.prototype.getContext=()=>null;
 w.eval(source('orbit'));w.eval(source('exposure'));
 return w;
}
test('Public product viewer waits for hydration, follows selection and removes the opening on unmount',async()=>{
 const w=setup('<div class="pure-viewer"><section data-family="Peptides" tabindex="-1"><h1>Product</h1></section><section data-pure-turntable id="view-360" tabindex="-1"></section></div>');
 const d=w.document,q=s=>d.querySelector(s),slot=q('#view-360');
 assert.equal(q('.px-opening'),null);
 slot.dataset.ptReady='';
 Object.assign(slot.dataset,{name:'Semaglutide',size:'10mg',id:'semaglutide'});
 for(let n=0;n<2;n++)d.dispatchEvent(new w.Event('pure:turntable'));
 assert.equal(d.querySelectorAll('.px-opening').length,1);
 assert.equal(q('.px-title').textContent,'Semaglutide');
 assert.match(q('.px-label').textContent,/10 mg/);
 assert(q('.px-toggle').hidden);
 assert.equal(q('.px-opening canvas').className,'');
 q('.px-link').click();assert.equal(w.last[0],slot);assert.equal(w.last[1],'instant');
 q('.px-primary').click();assert.equal(w.last[0],q('[data-family]'));
 slot.dataset.size='30mg';
 await Promise.resolve();
 assert.match(q('.px-label').textContent,/30 mg/);
 delete slot.dataset.ptReady;d.dispatchEvent(new w.Event('pure:turntable'));
 assert.equal(q('.px-opening'),null);w.close();
});
test('Format pages retain one heading, full identity and correct macro materials',async()=>{
 const w=setup('<main class="pd-detail"><h1>Product</h1><section data-pure-turntable id="view-360" data-id="ghk-cu-face-cream" data-name="HydraVeil" data-size="30ml / 1 Jar"></section></main>');
 const d=w.document,slot=d.querySelector('#view-360');
 for(const [id,name,plate,short] of [
  ['ghk-cu-face-cream','HydraVeil','jar'],
  ['ghk-cu-face-cream-snap-8','HydraVeil⁸','jar'],
  ['ghk-cu','GHK-Cu','blucu'],
  ['bpc-tb-500','Wolverine','stack'],
  ['vial-organizer','Clear Plastic Multi-Vial Case','case'],
  ['tirzepatide-pen','Tirzepatide Premixed Pen','carton','Tirzepatide'],
  ['selank-nasal-spray','Selank Nasal Spray','mist','Selank'],
  ['bpc-157-capsules','BPC-157 Capsules','caps','BPC-157'],
  ['mots-c','MOTS-c','glass']
 ]){
  Object.assign(slot.dataset,{id,name,size:id.startsWith('ghk-cu-face-cream')?'30ml / 1 Jar':''});await Promise.resolve();
  assert.equal(d.querySelector('.px-title').textContent,short||name);
  assert.equal(d.querySelector('.px-art img').getAttribute('src'),'/images/studio/'+plate+'-a.webp');
  assert.equal(d.querySelectorAll('.px-opening').length,1);
  assert.equal(d.querySelectorAll('h1').length,1);
  assert.equal(d.querySelectorAll('canvas').length,1);
  assert.equal(d.querySelector('.px-opening').nextElementSibling,d.querySelector('main'));
 }
 w.close();
});
test('Unavailable family art restores original group photography and controls',()=>{
 const w=setup('<div id="series"><section class="family-head px-opening" data-plate="jar"><div class="px-art"><img alt="" src="missing.webp"></div><div class="family-intro"><h1>HydraVeil</h1><a href="#lineup">Lineup</a></div><div class="family-portrait"></div></section></div>');
 const d=w.document;
 d.querySelector('img')?.dispatchEvent(new w.Event('error'));
 assert(!d.querySelector('.px-opening'));
 assert(d.querySelector('.family-portrait'));
 assert(d.querySelector('a[href="#lineup"]'));
 w.close();
});
test('The old pack stylesheet cannot hide active hero media or expose hidden stills',()=>{
 const css=fs.readFileSync(require.resolve('../scripts/collection/exposure.css'),'utf8');
 const dom=new JSDOM('<style>img,video,picture,canvas{display:none!important}</style><style>'+css+'</style><div class="px-opening"><div class="px-art"><img><canvas></canvas></div></div><img id="unrelated">');
 const w=dom.window,q=s=>w.document.querySelector(s);
 for(const s of ['.px-art img','canvas'])assert.equal(w.getComputedStyle(q(s)).display,'block');
 q('.px-art img').hidden=true;
 assert.equal(w.getComputedStyle(q('.px-art img')).display,'none');
 assert.equal(w.getComputedStyle(q('#unrelated')).display,'none');
 w.close();
});
