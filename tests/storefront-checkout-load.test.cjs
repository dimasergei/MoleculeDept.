'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {build}=require('esbuild');
const {JSDOM}=require('jsdom');

test('load checkout only when requested and retain the same drawer after closing',async t=>{
 const root=path.resolve(__dirname,'..');
 const {window}=new JSDOM('<div id="app"></div>',{url:'https://example.test/',pretendToBeVisual:true});
 const original=new Map();
 function install(key,value){
  original.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
  Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
 }
 for(const key of ['window','document','Element','HTMLElement','Node','Event','StorageEvent','CustomEvent','location','history','localStorage','MutationObserver']){
  install(key,window[key]);
 }
 window.HTMLElement.prototype.scrollTo=window.HTMLElement.prototype.scrollIntoView=()=>{};
 window.AltaLocale={country:'CA',effectiveCurrency:'CAD'};
 install('IS_REACT_ACT_ENVIRONMENT',true);
 const React=require('react'),{createElement:h}=React;
 const act=React.act??(async task=>{await require('react-dom').flushSync(task);await new Promise(done=>setTimeout(done,165));});
 const app=require('react-dom/client').createRoot(document.getElementById('app'));
 t.after(async()=>{
  await act(async()=>app.unmount());
  window.close();
  for(const [key,desc] of original){
   if(desc)Object.defineProperty(globalThis,key,desc);
   else delete globalThis[key];
  }
 });

 // Only substitute framework presentation and the network. Use the real
 // storefront, viewer, bag storage, drawer, summary and address controls.
 const context=React.createContext(null);
 const dialog={
  Root:props=>h(context.Provider,{value:props},props.children),
  Trigger:({children})=>{const d=React.useContext(context);return React.cloneElement(children,{onClick:()=>d.onOpenChange(true)});},
  Portal:({children})=>React.useContext(context).open?children:null,
  Close:props=>{const d=React.useContext(context);return h('button',{...props,onClick:()=>d.onOpenChange(false)});},
  Content:({children,ref})=>h('section',{ref,role:'dialog'},children),
  Overlay:()=>null,Title:'h2',Description:'p'
 };
 const {outputFiles}=await build({
  absWorkingDir:root,entryPoints:['nextzy-app/components/storefront.tsx','nextzy-app/components/cart-drawer.tsx'],
  tsconfig:'nextzy-app/tsconfig.json',jsx:'automatic',platform:'node',format:'cjs',bundle:true,
  write:false,outdir:'out',supported:{'dynamic-import':false},
  external:['react','react-dom','next/*','lucide-react','@radix-ui/react-dialog','@stripe/*'],
  plugins:[{name:'checkout-boundary',setup(b){
   b.onResolve({filter:/^\.\/cart-drawer$/},()=>({path:'./cart-drawer',external:true}));
   b.onResolve({filter:/\.css$/},a=>({path:a.path,namespace:'css'}));
   b.onLoad({filter:/.*/,namespace:'css'},()=>({contents:'export default {}'}));
  }}]
 });
 let imports=0,fail=false,calls=0;
 function dependency(id){
  if(id==='./cart-drawer'){
   imports++;
   if(fail)throw Error('Chunk unavailable');
   return drawer;
  }
  if(id==='next/image')return ()=>null;
  if(id==='next/navigation')return {useRouter:()=>({})};
  if(id==='lucide-react')return new Proxy({},{get:()=>()=>null});
  if(id==='@radix-ui/react-dialog')return dialog;
  return require(id);
 }
 function compile(name){
  const mod={exports:{}};
  const file=outputFiles.find(file=>path.basename(file.path)===name+'.js');
  new Function('module','require','fetch',file.text)(mod,dependency,async url=>{
   assert.match(url,/checkout=public/);
   calls++;
   return Response.json({config:{shipping_countries:['US','CA']},methods:[],guest_methods:[]});
  });
  return mod.exports;
 }
 const drawer=compile('cart-drawer'),Store=compile('storefront').default;
 const get=selector=>document.querySelector(selector);
 const button='.pure-header [aria-label^="Open checkout"]';
 const trigger=()=>window.dispatchEvent(new Event('pure:open-cart'));
 const click=async selector=>{assert.ok(get(selector),selector);await act(async()=>get(selector).click());};
 const tick=()=>act(async()=>new Promise(resolve=>window.setTimeout(resolve,0)));
 const mount=async (url,initialProductId)=>{
  history.replaceState(null,'',url);
  await act(async()=>app.render(h(Store,{key:url,initialProductId})));
  await tick();
 };
 const close=()=>click('[aria-label="Back to store"]');
 await mount('/');
 const labels=document.querySelectorAll('.pure-label');
 assert.ok(labels.length>=4);
 for(const label of labels){
  assert.ok(label.querySelector('strong > .pure-label-mark:first-child'));
  assert.equal(label.querySelector('strong').textContent,'Pure');
  assert.equal(label.querySelector('.pure-label-strength .pure-label-mark'),null);
 }
 assert.equal(imports,0);
 assert.equal(calls,0);
 assert.equal(get(button).getAttribute('aria-label'),'Open checkout, 0 items');
 const line={id:'bpc-157',size:'10mg',qty:2};
 localStorage.setItem('pp-cart',JSON.stringify([line]));
 await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key:'pp-cart'})));
 assert.equal(get(button).getAttribute('aria-label'),'Open checkout, 2 items');
 assert.equal(imports,0);

 fail=true;
 await act(async()=>{get(button).click();trigger();});
 assert.equal(imports,1);
 assert.equal(calls,0);
 assert.ok(get('[role="alert"] a[href="/checkout"]'));
 let settleLocale;
 window.AltaLocale.ready=new Promise(resolve=>{settleLocale=resolve;});
 fail=false;
 await click('[role="alert"] button');
 assert.equal(imports,2);
 assert.equal(get('.pure-qty span').textContent,'2');
 assert.equal(calls,0);
 await act(async()=>settleLocale());
 assert.equal(calls,1);
 assert.equal(get('[autocomplete="shipping country"]').value,'CA');
 assert.equal(get('[autocomplete="billing country"]').value,'CA');
 // The hero pair is absolutely positioned. Reusing it in the form stacks
 // addresses on top of one another, including the hidden billing form.
 assert.equal(get('.pure-checkout .pure-pair'),null);
 for(const section of ['shipping','billing']){
  for(const field of ['country','address-level2','postal-code']){
   const input=get('[autocomplete="'+section+' '+field+'"]');
   assert.ok(input?.closest('.pure-field-pair'),section+' '+field);
  }
 }
 await click('[aria-label^="Increase "]');
 assert.equal(get('.pure-qty span').textContent,'3');
 await close();
 assert.equal(get('#pure-summary'),null);
 assert.equal(get(button).getAttribute('aria-label'),'Open checkout, 3 items');
 assert.equal(get('.pure-dock'),null,'The top bag is the only storefront shortcut');
 await click(button);
 assert.ok(get('#pure-summary'));
 await close();
 await click(button);
 assert.equal(imports,2);
 assert.equal(calls,1);
 assert.equal(get('.pure-qty span').textContent,'3');

 localStorage.clear();
 for(const url of ['/checkout','/cart']){
  const previous=imports;
  await mount(url);
  assert.equal(imports,previous+1);
  assert.ok(get('#pure-summary .pure-empty'));
 }
 window.AltaLocale={country:'US',effectiveCurrency:'USD'};
 await mount('/product/bpc-157','bpc-157');
 assert.equal(imports,4);
 for(const [arrow,face] of [['Next','back'],['Next','front'],['Previous','back'],['Next','front']]){
  await click('[aria-label="'+arrow+' product image"]');
  assert.equal(get('[aria-label="Show '+face+' view"]').getAttribute('aria-pressed'),'true');
 }
 assert.ok(get('.pure-viewer canvas').hidden);
 await click('.pure-viewer .pure-select-size');
 await tick();
 assert.equal(imports,5);
 assert.equal(get('.pure-viewer'),null);
 assert.equal(get('.pure-qty span').textContent,'1');
 assert.equal(location.pathname,'/');
 assert.ok(get('#catalog'));
 assert.equal(calls,2);
 assert.equal(get('[autocomplete="shipping country"]').value,'US');
 assert.equal(get('[autocomplete="billing country"]').value,'US');
});
