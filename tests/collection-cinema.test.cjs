'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const script=fs.readFileSync(require.resolve('../scripts/collection/cinema.js'),'utf8');

test('Each Journal issue has its own scalable cover with self-contained artwork',()=>{
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'journal-test-'));
 try{
  require('../scripts/collection/covers.cjs')(out);
  const covers=require('../scripts/collection/issues.json').map(p=>p.art);
  assert.equal(new Set(covers).size,12);
  for(const name of covers){
   const source=fs.readFileSync(path.join(out,name+'.svg'),'utf8');
   assert.match(source,/viewBox="0 0 1600 1200"/);
   assert.doesNotMatch(source,/<(?:image|script|foreignObject)|href="(?!#)/);
   for(const [,id] of source.matchAll(/(?:url\(#|href="#)([\w-]+)/g))assert(source.includes('id="'+id+'"'),id);
  }
 }finally{fs.rmSync(out,{recursive:true,force:true})}
});

for(const [w,h,dpr] of [[390,796,3],[1470,635,2]]){
 test('Focus, camera continuity, re-entry and reduced motion at '+w+' CSS pixels',()=>{
  const names=['ghk-cu','semax-nasal-spray','bpc-157-capsules'];
  const data=Object.fromEntries(names.map(id=>[id,{options:[{size:'50mg'}]}]));
  const dom=new JSDOM('<div id="series"><main data-family="Shop" class="family-main"><nav class="family-shortcuts"></nav><script type="application/json" id="family-options">'+JSON.stringify(data)+'</script>'+
    names.map(id=>'<article data-item="'+id+'"><h3>'+id+'</h3><span class="pure-catalog-photo"></span></article>').join('')+'</main></div>',
    {runScripts:'outside-only',pretendToBeVisual:true});
  const win=dom.window,d=win.document,q=s=>d.querySelector(s),flags=new win.EventTarget();
  flags.matches=false;win.matchMedia=()=>flags;
  let frame,scroll=0,count=0,destroyed=0;
  win.requestAnimationFrame=fn=>{frame=fn;return 1};
  win.devicePixelRatio=dpr;
  win.HTMLCanvasElement.prototype.getContext=()=>null;
  Object.defineProperties(win.HTMLElement.prototype,{
   clientWidth:{get:()=>w},clientHeight:{get:()=>h},
   offsetHeight:{get(){return h+(this.classList.contains('family-cinema')?1000:0)}}
  });
  win.HTMLElement.prototype.getBoundingClientRect=function(){return {top:this.classList.contains('family-cinema')?-scroll:0,bottom:h+1000-scroll}};
  win.PureOrbit={mount(el,opts){
   count++;
   assert(names.includes(opts.id));
   return {setPose({angle,tilt}){assert(Number.isFinite(angle)&&Number.isFinite(tilt))},destroy(){destroyed++}};
  }};
  try{
   win.eval(script);
   function pose(value){
    scroll=value;win.dispatchEvent(new win.Event('scroll'));frame(value);
    assert.equal(+q('.fc-controls input').value,value*1.2);
   }
   pose(0);
   const lead=q('.fc-turntable canvas');
   assert(lead);
   const back=q('.fc-back');
   assert.equal(back.width,w*dpr);assert.equal(back.height,h*dpr);
   for(const v of [390,540,585,725,1000,615,0,1000]){
    pose(v);assert.equal(q('.fc-turntable canvas'),lead);
   }
   assert.equal(count,3);
   assert.equal(d.querySelectorAll('.fc-turntable').length,3);
   const positions=Array.from(d.querySelectorAll('.fc-actor'),node=>{
    const [,x]=node.style.transform.match(/translate3d\(([.0-9]+)px/);
    return parseFloat(x);
   });
   assert.equal(positions[0],w*(w<h?.5:.698));
   assert(positions[1]<positions[0] && positions[0]<positions[2]);
   flags.matches=true;flags.dispatchEvent(new win.Event('change'));frame(1400);
   assert.equal(destroyed,3);
   assert.equal(d.querySelectorAll('.fc-turntable').length,0);
   assert(q('.fc-scroll').hidden);
   assert.equal(d.querySelectorAll('.fc-world .pure-catalog-photo').length,3);
  }finally{win.close()}
 });
}
