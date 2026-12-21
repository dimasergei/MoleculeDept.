'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {header,publicHeader,isPrivateShell,page}=require('../lib/plain-shell.cjs');
const navigation=require('../nextzy-app/lib/public-navigation.json');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
test('collection searches recognize the permanent slugs and present the short names',async()=>{
 const {JSDOM}=require('jsdom');
 const dom=new JSDOM(publicHeader,{url:'https://getpurelabs.com/series/shop',runScripts:'outside-only'});
 const w=dom.window;
 w.matchMedia=()=>({matches:false,addEventListener(){}});
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 const url='/product/ghk-cu-face-cream-snap-8';
 w.fetch=async()=>({ok:true,json:async()=>[{title:'Veil⁸',url}]});
 w.eval(read('scripts/collection/chrome.js'));
 w.document.querySelector('.pure-actions a[href="/search"]').click();
 const input=w.document.querySelector('dialog.pc-search input');
 for(const [name,path] of [...navigation.slice(5,9),['Veil⁸',url]]){
  for(const term of [name,path===url?'Veil8':path.split('/').pop()]){
   input.value=term;
   await input.oninput();
   const links=[...w.document.querySelectorAll('dialog.pc-search nav a')];
   assert.equal(links.find(a=>a.pathname===path)?.textContent,name,term);
  }
 }
 w.close();
});
test('public server masthead shares the homepage mark and complete desktop/mobile navigation',()=>{
 const home=read('scripts/series/frame.html');
 const mark=home.match(/id="PureMark" d="([^"]+)"/)[1];
 assert(publicHeader.includes('d="'+mark+'"'));
 assert.match(publicHeader,/pure-public-header/);
 for(const [,href] of navigation){
  assert.equal(publicHeader.split('data-primary-link href="'+href+'"').length-1,2,href);
 }
 assert.match(publicHeader,/<details class="pure-public-menu">/);
 assert.doesNotMatch(publicHeader,/data-plain-back|class="pure-account"/);
 assert.match(header,/data-plain-back|class="pure-account"/);
 assert.match(publicHeader,/aria-label="Show Support links"[\s\S]*href="\/my-account">Your Account<\/a>/);
 assert.match(publicHeader,/href="\/cart" aria-label="Open checkout" data-plain-bag/);
 const client=read('nextzy-app/components/store-shell.tsx');
 assert.match(client,/<PureMark home\/>/);
 assert.match(client,/<StoreNavigation\/>/);
 assert.match(client,/<StoreMobileNavigation\/>/);
 const shared=read('nextzy-app/components/public-store-navigation.tsx');
 assert.match(shared,/publicNavigation\.map/);
 assert.match(shared,/storeLinks\("desktop"\)/);
 assert.match(shared,/storeLinks\("mobile"\)/);
 assert.match(client,/inert=\{viewerOnly\|\|undefined\}/);
});
test('private and stateful routes keep existing native navigation and isolated processor shell',()=>{
 for(const name of ['account.html','checkout-result.html','pay.html','cart.html','guest-interac-pay.html','monthly-orders.html','__pure_design/pages/my-account/index.html','admin-studio.html'])assert(isPrivateShell(name),name);
 for(const name of ['subscribe-and-save.html','delivery.html','shipping-policy.html','coas.html','__pure_design/pages/research-documentation/reading-a-coa/index.html','__pure_design/pages/ca/product/example/index.html'])assert(!isPrivateShell(name),name);
 assert.doesNotMatch(header,/pure-public-header/);
 assert.doesNotMatch(page('Private receipt','<p>Fixture</p>'),/pure-public-header/);
 assert.match(read('scripts/plain-pages.cjs'),/isPrivateShell\(name\)\?header:publicHeader/);
});

test('full screen viewer has one masthead, shared links, preserved back/bag and keyboard behavior',()=>{
 const src=read('nextzy-app/components/product-drawer.tsx');
 const headers=[...src.matchAll(/<header\b[^>]*>[\s\S]*?<\/header>/g)];
 assert.equal(headers.length,1);
 const header=headers[0][0];
 for(const marker of ['pure-public-header','<StoreNavigation/>','<StoreMobileNavigation/>','<PureMark home/>','onClick={openBag}','href="/search"']) assert(header.includes(marker),marker);
 assert.match(src,/viewer-header \.pure-public-menu\[open\]/);
 assert.match(src,/menu\.open=false;\s*menu\.querySelector\("summary"\)\?\.focus\(\);\s*return;/);
 assert.match(src,/if\(canRotate&&galleryFocus/);
 assert.match(src,/querySelectorAll<HTMLElement>\("a\[href\],button:not\(:disabled\),input:not\(:disabled\),select:not\(:disabled\),summary"\)/);
 assert.match(src,/window\.location\.assign\("\/cart"\)/);
});

test('public footer keeps useful links but has no duplicate mobile docking controls',()=>{
 const shell=require('../lib/plain-shell.cjs');
 assert.doesNotMatch(shell.publicFooter,/pure-dock|data-plain-bag/);
 assert.match(shell.publicFooter,/href="\/customer-care"/);
 assert.match(shell.footer,/pure-dock/,'Private/legacy shell remains unchanged');
 assert.match(shell.publicHeader,/href="\/cart" aria-label="Open checkout" data-plain-bag/);
 assert.doesNotMatch(read('nextzy-app/components/store-shell.tsx'),/className="pure-dock"/);
 assert.match(read('scripts/home/start.js'),/dock\?\.addEventListener/);
 assert.match(read('scripts/plain-pages.cjs'),/isPrivateShell\(name\)\?footer:publicFooter/);
});
test('restored branded menus share normal links, disclosure groups and safe panel targets',()=>{
 const submenus=require('../nextzy-app/lib/public-navigation-submenus.json');
 const labels=['Shop','Peptides','GLP-1','BluCu','Pen','Stack','Mist','Caps','Veil','Accessories','Verify','Journal','Support'];
 assert.deepEqual(Object.keys(submenus),labels);
 assert.deepEqual(navigation.map(([label])=>label),labels);
 const shop=submenus.Shop[0].links.filter(([,link])=>link.startsWith('/series/')&&link!=='/series/shop');
 assert.deepEqual(shop,navigation.filter(([,link])=>link.startsWith('/series/')&&link!=='/series/shop'));
 const landingPages={BluCu:'blucu',Pen:'pen',Stack:'corestack',Mist:'neuromist',Caps:'biocaps',Veil:'hydraveil'};
 for(const [label,slug] of Object.entries(landingPages)){
  const route='/series/'+slug;
  assert.equal(new Map(navigation).get(label),route);
  assert(submenus[label].flatMap(group=>group.links).some(([,href])=>href===route),label);
 }
 assert.deepEqual(submenus.Veil[0].links.slice(1).map(([name])=>name),['Veil','Veil⁸']);
 const allowed=new Set(['PeptideOverview','Compare','StackInfo','CreamCompare','Metabolic peptides','Stack','Vials','Blends','Pens','Nasal sprays','Capsules','Creams','Supplies']);
 for(const [label,groups] of Object.entries(submenus)){
  assert.equal(groups.length,3,label);
  for(const group of groups){
   assert(group.heading&&group.links.length,label+' '+group.heading);
   for(const [name,href] of group.links){
    assert(name&&href.startsWith('/')&&!href.startsWith('//'),href);
    if(href.startsWith('/?panel='))assert(allowed.has(decodeURIComponent(href.slice('/?panel='.length))),href);
    assert(!href.startsWith('/product/format-'),href);
   }
  }
 }
 const desktop=publicHeader.slice(publicHeader.indexOf('<nav class="pure-links"'),publicHeader.indexOf('<div class="pure-actions"'));
 assert.equal((desktop.match(/class="pure-submenu-panel"/g)||[]).length,navigation.length);
 assert.doesNotMatch(desktop,/<summary|<details|<button/);
 assert.equal((publicHeader.match(/name="pure-submenu-mobile"/g)||[]).length,navigation.filter(([key])=>Object.hasOwn(submenus,key)).length);
});

test('the product mark does not overlay the restored desktop navigation',()=>{
 const css=read('nextzy-app/app/globals.css');
 assert.doesNotMatch(css,/\.pure-viewer\s+\.pure-wordmark\s*[,\{]/);
 assert.match(css,/\.pure-bar\s+\.pure-wordmark\s*\{[^}]*position:absolute/);
});

test('desktop reveals groups on pointer hover and focus without a dedicated control',()=>{
 const css=read('scripts/pure-light.css');
 assert.match(css,/:focus-within > \.pure-submenu-panel/);
 assert.match(css,/:hover > \.pure-submenu-panel/);
 const {JSDOM}=require('jsdom');
 const dom=new JSDOM(publicHeader,{runScripts:'outside-only'});
 const {window:w}=dom;
 try{
  w.eval(read('scripts/public-store-nav.js'));
  const item=w.document.querySelector('.pure-links .pure-public-nav-item');
  const link=item.querySelector('.pure-submenu-panel a');
  link.focus();
  const event=new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true});
  link.dispatchEvent(event);
  assert(event.defaultPrevented);
  assert(item.hasAttribute('data-menu-dismissed'));
  assert.equal(w.document.activeElement,item.querySelector('[data-primary-link]'));
 }finally{w.close();}
});
