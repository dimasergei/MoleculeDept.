'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const script=fs.readFileSync(require.resolve('../scripts/collection/cinema.js'),'utf8');

const products={
 Shop:['ghk-cu','semax-nasal-spray','bpc-157-capsules'],
 HydraVeil:['ghk-cu-face-cream','ghk-cu-face-cream-snap-8'],
 Accessories:['vial-organizer','insulated-travel-pouch'],
 BioCaps:['bpc-157-capsules','kpv-capsules','bpc-157-kpv-capsules']
};
function screening(family,width,height){
 const names=products[family];
 const data=Object.fromEntries(names.map(id=>[id,{options:[{size:'50mg'}]}]));
 const cards=names.map(id=>'<article data-item="'+id+'"><h3>'+id+'</h3><span class="pure-catalog-photo"></span></article>').join('');
 const dom=new JSDOM('<div id="series"><main class="family-main" data-family="'+family+'"><nav class="family-shortcuts"></nav>'+
  '<script id="family-options" type="application/json">'+JSON.stringify(data)+'</script>'+cards+'</main></div>',
  {runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,q=s=>w.document.querySelector(s),motion=new w.EventTarget();
 motion.matches=false;w.matchMedia=()=>motion;
 let frame,scroll=0;
 w.requestAnimationFrame=fn=>{frame=fn;return 1};
 w.HTMLCanvasElement.prototype.getContext=()=>null;
 w.getComputedStyle=()=>({top:'0px'});
 w.innerWidth=width;w.innerHeight=height+48;
 Object.defineProperties(w.HTMLElement.prototype,{
  clientWidth:{get:()=>width},clientHeight:{get:()=>height},
  offsetHeight:{get(){return height+(this.classList.contains('family-cinema')?1200:0)}}
 });
 w.HTMLElement.prototype.getBoundingClientRect=function(){
  return {top:this.classList.contains('family-cinema')?-scroll:0,bottom:height+1200-scroll};
 };
 const layers=new Map();
 w.PureOrbit={mount(canvas,model){
  layers.set(canvas.parentElement,model.id);
  return {setPose(pose){assert(Number.isFinite(pose.angle+pose.tilt))},destroy(){layers.delete(canvas.parentElement)}};
 }};
 let phase;
 w.PureAtmosphere={mount(){return {draw(t){phase=t},destroy(){}}}};
 w.eval(script);
 function render(now){
  assert(frame,'scheduled film frame');
  const run=frame;frame=null;run(now);
  assert.equal(Number(q('.fc-controls input').value),Math.round(phase*1200));
 }
 function seek(t){
  scroll=t*1200;
  w.dispatchEvent(new w.Event('scroll'));render(t*12000);
  assert(Math.abs(phase-t)<1e-6);
 }
 return {w,q,motion,layers,render,seek};
}

// Conservative half widths of the solid parts on their square canvases.
// A film can have perfect first and last frames but still cut the shoulders
// off the packages or composite two partly opaque jars during the entrance.
const half={
 'ghk-cu':.158,'semax-nasal-spray':.11,'bpc-157-capsules':.255,
 'kpv-capsules':.255,'bpc-157-kpv-capsules':.255,
 'ghk-cu-face-cream':.395,'ghk-cu-face-cream-snap-8':.395,
 'vial-organizer':.34,'insulated-travel-pouch':.33
};
test('Incoming jars, cases, capsules and vials stay separate and inside the phone through the cut',()=>{
 for(const family of Object.keys(products)){
  const {w,q,seek,layers}=screening(family,390,796);
  try{
   for(let frame=360;frame<=720;frame+=4){
    seek(frame/720);
    const bounds=[];
    for(const [node,id] of layers){
     if(+node.style.opacity<=.001)continue;
     const x=parseFloat(node.style.transform.split('translate3d(')[1]);
     const radius=parseFloat(node.style.width)*parseFloat(node.style.transform.split('scale(')[1])*half[id];
     assert(x-radius>=6&&x+radius<=384,family+' clipped at frame '+frame);
     for(const [a,b] of bounds)assert(x+radius<a||x-radius>b,family+' collision at frame '+frame);
     bounds.push([x-radius,x+radius]);
    }
    if(frame===720)assert.equal(bounds.length,products[family].length);
   }
   for(const t of [.305,.625,.305]){
    seek(t);assert.equal(+q('.fc-copy').style.opacity,0);
   }
  }finally{w.close()}
 }
});

test('Twelve second film reaches the final frame from a zero clock and supports recovery and reduced motion',()=>{
 const {w,q,motion,layers,seek,render}=screening('Shop',1470,635);
 try{
  seek(0);
  const play=q('.fc-play'),replay=q('.fc-replay'),slider=q('input');
  assert(replay.hidden);
  play.click();render(0);render(6000);
  assert.equal(slider.value,'600');assert(!replay.hidden);
  render(12000);
  assert.equal(slider.value,'1200');assert.equal(play.getAttribute('aria-label'),'Replay film');
  assert(replay.hidden);assert.equal(layers.size,3);
  const model=q('.fc-model');
  const event=new w.Event('webglcontextlost',{cancelable:true});
  model.dispatchEvent(event);render(12100);
  assert(event.defaultPrevented);assert(model.hidden);assert.equal(layers.size,2);
  model.dispatchEvent(new w.Event('webglcontextrestored'));render(12200);
  assert(!model.hidden);assert.equal(layers.size,3);
  q('.fc-scroll').click();seek(.35);
  motion.matches=true;motion.dispatchEvent(new w.Event('change'));render(12300);
  assert.equal(q('.family-cinema').style.getPropertyValue('--fc-run'),'0px');
  assert.equal(slider.value,'1200');assert.equal(layers.size,0);assert(q('.fc-scroll').hidden);
 }finally{w.close()}
});
