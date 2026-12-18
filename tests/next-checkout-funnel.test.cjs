'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {stripTypeScriptTypes}=require('node:module');
const {runInNewContext}=require('node:vm');
const root=path.join(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const day='2026-12-18';
class TestDate extends Date {
 constructor(){super(day+'T12:00:00Z');}
}
function loadTypescript(file,globals){
 const ts=read(file);
 const code=stripTypeScriptTypes(ts.replace(/^import.*\n/gm,'')).replace(/\bexport (?=(?:async )?function\b)/g,'');
 return runInNewContext(code+'\n'+(file.endsWith('checkout-funnel.ts')
  ? '({markCheckoutFunnel,checkoutFunnelDay})':'({quoteGuestOrder,placeGuestOrder,checkoutTotals})'),globals);
}

test('coarse tracker degrades safely when unavailable and ignores malformed or stale day',()=>{
 const win={};
 const bridge=loadTypescript('nextzy-app/lib/checkout-funnel.ts',{Date:TestDate,window:win});
 assert.doesNotThrow(()=>bridge.markCheckoutFunnel('cart'));
 assert.equal(bridge.checkoutFunnelDay(),undefined);
 const stages=[];
 win.PureFunnel={mark(stage){stages.push(stage);},cohort(){return day;}};
 bridge.markCheckoutFunnel('cart');bridge.markCheckoutFunnel('checkout');
 assert.deepEqual(stages,['cart','checkout']);
 assert.equal(bridge.checkoutFunnelDay(),day);
 for(const invalid of ['2026-12-17','customer@example.test','',null]){
  win.PureFunnel.cohort=()=>invalid;
  assert.equal(bridge.checkoutFunnelDay(),undefined);
 }
 win.PureFunnel={mark(){throw Error('storage blocked');},cohort(){throw Error('storage blocked');}};
 assert.doesNotThrow(()=>bridge.markCheckoutFunnel('checkout'));
 assert.equal(bridge.checkoutFunnelDay(),undefined);
});

test('shared placement sends only the existing cohort field; synthetic supply quote is unchanged',async()=>{
 let cohort;
 const request={items:[{id:'vial-organizer',size:'fixture size',qty:1}]};
 const calls=[];
 const fetch=async(url,options)=>{
  calls.push({url,body:JSON.parse(options.body)});
  return {ok:true,json:async()=>({fixture:true})};
 };
 const client=loadTypescript('nextzy-app/lib/checkout.ts',{fetch,checkoutFunnelDay:()=>cohort});
 await client.placeGuestOrder(request,{quote:'fixture quote',shipping_fx_quote:'fixture fx'});
 cohort=day;
 await client.quoteGuestOrder(request);
 await client.placeGuestOrder(request,{quote:'fixture quote',shipping_fx_quote:'fixture fx'});
 assert.deepEqual(calls[0].body,{...request,shipping_fx_quote:'fixture fx',action:'place',quote:'fixture quote'});
 assert.deepEqual(calls[1].body,{...request,action:'quote'});
 assert.deepEqual(calls[2].body,{...calls[0].body,funnel_day:day});
 assert.deepEqual(request,{items:[{id:'vial-organizer',size:'fixture size',qty:1}]});
});

test('both real submit interfaces share placement; milestones only fire on nonempty drawer, form entry or accepted wallet',()=>{
 const drawer=read('nextzy-app/components/cart-drawer.tsx'),wallet=read('nextzy-app/components/express-wallets.tsx');
 const shell=read('nextzy-app/app/layout.tsx');
 assert.match(shell,/src="\/mobile-funnel\.js" strategy="beforeInteractive"/);
 assert.match(drawer,/if\(open&&hasItems&&!recovery\)markCheckoutFunnel\("cart"\)/);
 assert.match(drawer,/onInputCapture=\{e=>\{if\(e\.nativeEvent\.isTrusted&&open&&hasItems&&!recovery\)markCheckoutFunnel\("checkout"\)/);
 assert.match(wallet,/opened=true;\s*markCheckoutFunnel\("checkout"\);\s*event\.resolve/);
 for(const source of [drawer,wallet])assert.match(source,/placeGuestOrder\(request,quote\)/);
 const tracker=read('mobile-funnel.js');
 assert.match(tracker,/globalPrivacyControl/);
 assert.match(tracker,/credentials: 'omit'/);
 assert.match(tracker,/JSON\.stringify\(\{ stage \}\)/);
});

test('the existing tracker remains same-origin, stage-only, and honors Global Privacy Control',async()=>{
 const window={},store=new Map(),posts=[],navigator={};
 const sessionStorage={getItem:key=>store.get(key),setItem:(key,val)=>store.set(key,val),removeItem:key=>store.delete(key)};
 runInNewContext(read('mobile-funnel.js'),{
  Date:TestDate,location:{origin:'https://getpurelabs.com'},window,navigator,sessionStorage,
  fetch:async(url,options)=>{posts.push({url,...options});return {ok:true};}
 });
 const bridge=loadTypescript('nextzy-app/lib/checkout-funnel.ts',{Date:TestDate,window});
 navigator.globalPrivacyControl=true;
 bridge.markCheckoutFunnel('checkout');
 assert.equal(posts.length,0);
 assert.equal(bridge.checkoutFunnelDay(),undefined);
 navigator.globalPrivacyControl=false;
 bridge.markCheckoutFunnel('cart');bridge.markCheckoutFunnel('cart');bridge.markCheckoutFunnel('checkout');
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(posts.length,2);
 assert.deepEqual(posts.map(x=>JSON.parse(x.body)),[{stage:'cart'},{stage:'checkout'}]);
 assert(posts.every(x=>x.url==='/api/customer-config?mobile_funnel=event'&&x.credentials==='omit'&&x.referrerPolicy==='no-referrer'));
 assert.equal(bridge.checkoutFunnelDay(),day);
 navigator.globalPrivacyControl=true;
 assert.equal(bridge.checkoutFunnelDay(),undefined);
});
