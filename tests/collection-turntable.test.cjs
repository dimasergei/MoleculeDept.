'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../scripts/collection/turntable.js'),'utf8');
function stage(live=true,js=true){
 const dom=new JSDOM('<section class="pure-viewer"><nav aria-label="Product navigation"></nav><section data-pure-turntable data-id="semaglutide" data-name="Semaglutide" data-size="5mg" data-image="/sample.webp"></section><section></section></section>',{runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window, q=s=>w.document.querySelector(s),host=q('[data-pure-turntable]');
 let near=false;
 host.getBoundingClientRect=()=>({top:near?96:1500,bottom:near?920:2450,height:near?824:950});
 const events=[];
 const flags=new w.EventTarget();
 flags.matches=false;
 w.matchMedia=()=>flags;
 let onscreen;
 w.IntersectionObserver=class{constructor(cb){onscreen=cb}observe(){ }disconnect(){events.push('disconnected')}};
 w.PureOrbit={mount(canvas,settings){
  events.push(['mount',settings.id,settings.size]);
  if(!live)return null;
  return {setPose(p){events.push(['pose',p.angle,p.zoom])},update(p){events.push(['size',p.size])},destroy(){events.push('destroy')}};
 }};
 if(!js)host.dataset.ptReady='';
 w.eval(source);
 if(js)w.document.dispatchEvent(new w.Event('pure:turntable'));
 const tick=()=>new Promise(resolve=>w.requestAnimationFrame(resolve));
 return {dom,events,host,flags,q,w,tick,show(value=true){near=value;onscreen([{isIntersecting:value}]);return tick()}};
}
test('Turntable mounts once after hydration and respects the active size, motion preferences and disposal',async()=>{
 const {w,events,host,q,show,flags,tick}=stage();
 try{
  assert.equal(q('.pt-product h2').textContent,'Semaglutide');assert.equal(events.length,0);
  await show();assert.deepEqual(events[0],['mount','semaglutide','5mg']);
  const slider=q('input');slider.value=180;slider.dispatchEvent(new w.Event('input'));
  assert.deepEqual(events.at(-1),['pose',180,1]);
  q('.pt-zero').click();assert.equal(slider.value,'0');
  const button=q('.pt-play');
  button.click();assert.equal(button.ariaLabel,'Pause rotation');
  await show(false);assert.equal(button.ariaLabel,'Play one rotation');
  host.dataset.size='10mg';await tick();
  assert.equal(q('.pt-product p').textContent,'10 mg');assert.deepEqual(events.at(-1),['size','10mg']);
  flags.matches=true;flags.dispatchEvent(new w.Event('change'));await show();
  assert.deepEqual(events.at(-1),['pose',0,1]);
  w.document.dispatchEvent(new w.Event('pure:turntable'));
  assert.equal(events.filter(e=>e[0]==='mount').length,1);
  host.remove();w.document.dispatchEvent(new w.Event('pure:turntable'));
  assert.equal(events.at(-1),'destroy');
 }finally{w.close()}
});
test('A non-WebGL device gets the correct selected image and no dead rotation controls',async()=>{
 const {w,q,host,tick,show}=stage(false,false);
 try{
  await show();
  assert.equal(q('.pt-bar').hidden,true);
  assert.equal(q('.pt-still img').getAttribute('src'),'/sample.webp');
  host.dataset.image='/alternate.webp';await tick();
  assert.equal(q('.pt-still img').getAttribute('src'),'/alternate.webp');
 }finally{w.close()}
});
