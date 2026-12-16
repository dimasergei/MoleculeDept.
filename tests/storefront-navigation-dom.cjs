'use strict';
const {deliveryInputs} = require('../redesign/integration/public-assets.cjs');
const {deliveryAssets} = require('../redesign/release-manifest.json');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM}=require('jsdom');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const checkedIntegratedPages=new Set();
const {assetVersions,navigationFiles}=require('../lib/storefront-asset-versions.cjs');
const expectedAssets=assetVersions(path.join(__dirname,'../public-build'),navigationFiles);
function assertNavigationAssets(document,file){
 for(const [url,hash] of expectedAssets){
  const attribute=url.endsWith('.css')?'href':'src';
  const inputs = [...document.querySelectorAll('['+attribute+']')].flatMap(node => deliveryInputs(node, deliveryAssets));
  const matches = inputs.filter(source => source?.split('?')[0] === url);
  assert.deepEqual(matches,[url+'?v='+hash],file+' includes exactly one version matching published '+url);
 }
}
for(const file of ['public-build/storefront-v2.html','lib/public-catalog-shell.html']){
 const dom=new JSDOM(read(file));
 try{assertNavigationAssets(dom.window.document,file);}finally{dom.window.close();}
}
function assertIntegratedNavigation(page,file){
 const w=page.window,d=w.document,header=d.querySelector('[data-pure-site-header]');
 assert.ok(header,file+' emits the integrated shared header');
 assertNavigationAssets(d,file);
 if(checkedIntegratedPages.has(file))return;
 assert.equal(d.querySelectorAll('[data-pure-site-header]').length,1,file);
 const nav=header.querySelector('#pure-site-nav');
 assert.ok(nav,file+' has its primary navigation');
 assert.deepEqual([...nav.querySelectorAll(':scope > a,:scope > .pure-site-nav-group > a')].map(a=>[a.textContent,a.getAttribute('href')]),[
  ['Shop','/shop'],['Research Peptides','/shop/research-peptides'],['Volume Pricing','/volume-pricing'],
  ['Lab Results','/coas'],['Resources','/research-documentation'],['FAQ','/faq'],['Contact','/contact']
 ],file);
 for(const href of ['/testing-process','/shipping-policy','/volume-pricing'])assert.ok(nav.querySelector('a[href="'+href+'"]'),file+' keeps access to '+href);
 assert.ok(nav.querySelector('a[href="/research-documentation"]'),file+' links to Resources');
 for(const href of ['/research-tools','/research-glossary','/research-documentation#worksheets','/faq'])assert.ok(header.querySelector('#pure-site-resource-menu a[href="'+href+'"]'),file+' links to '+href);
 assert.equal(header.querySelector('.pure-site-account')?.getAttribute('href'),'/my-account',file+' retains the native account destination');
 assert.ok(header.querySelector('.pure-site-account')?.getAttribute('aria-label'),file+' labels the account icon');
 assert.equal(header.querySelector('#ap-nav,#ap-account-menu,#ap-more-menu'),null,file+' uses one header contract');
 const scripts = [...d.querySelectorAll('script[src]')];
 const source = scripts.find(node => deliveryInputs(node, deliveryAssets)
   .some(src => /^\/assets\/pure-design\/navigation\.[a-f0-9]+\.js$/.test(src)))?.getAttribute('src');
 assert.ok(source,file+' includes its emitted navigation client');
 const errors=[],requests=[];
 w.addEventListener('error',event=>errors.push(event.error?.message||event.message));
 w.matchMedia=()=>({matches:false});
 w.HTMLMediaElement.prototype.pause=()=>{};
 w.HTMLMediaElement.prototype.play=async()=>{};
 w.fetch=async(url,options)=>{requests.push({url:String(url),credentials:options?.credentials});return{ok:true,json:async()=>[]};};
 // Operational pages still load the guarded legacy client before their new
 // shared shell client. Exercise that coexistence without invoking app APIs.
 const legacy = scripts.find(node => deliveryInputs(node, deliveryAssets).some(src => src.startsWith('/storefront-navigation.js')));
 if(legacy)w.eval(read('public-build'+new URL(legacy.src).pathname));
 w.eval(read('public-build'+new URL(source,'https://getpurelabs.com').pathname));
 const menuToggle=header.querySelector('.pure-site-menu-toggle');
 const resourceToggle=header.querySelector('[aria-controls="pure-site-resource-menu"]');
 const resourceMenu=d.getElementById('pure-site-resource-menu');
 const shopToggle=header.querySelector('[aria-controls="pure-site-shop-menu"]');
 const shopMenu=d.getElementById('pure-site-shop-menu');
 const search=d.getElementById('pure-site-search');
 const searchToggle=header.querySelector('[data-pure-search-toggle]');
 const query=d.getElementById('pure-site-query');
 const escape=()=>d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
 const sheet=d.getElementById(menuToggle.getAttribute('aria-controls'));
 assert.equal(sheet.tagName,'DIALOG',file);
 assert.equal(menuToggle.getAttribute('aria-expanded'),'false',file);
 assert.equal(sheet.open,false,file);
 assert.equal(resourceMenu.hidden,true,file);
 assert.equal(shopMenu.hidden,true,file);
 assert.equal(search.hidden,true,file);
 menuToggle.click();
 assert.equal(sheet.open,true,file+' opens the mobile navigation');
 assert.equal(menuToggle.getAttribute('aria-label'),'Close navigation',file);
 assert.equal(menuToggle.getAttribute('aria-expanded'),'true',file);
 assert.equal(d.activeElement,sheet.querySelector('[data-mobile-menu-close]'),file+' focuses close');
 assert.ok(d.documentElement.classList.contains('pure-sheet-open'),file+' locks the page');
 const focusables=sheet.querySelectorAll('a[href],button');
 const last=focusables[focusables.length-1];
 last.focus(); last.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));
 assert.equal(d.activeElement,focusables[0]);
 d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true}));
 assert.equal(d.activeElement,last);
 escape();
 assert.equal(sheet.open,false,file+' Escape closes the sheet');
 assert.equal(d.documentElement.classList.contains('pure-sheet-open'),false,file+' unlocks the page');
 assert.equal(menuToggle.getAttribute('aria-label'),'Open navigation',file);
 assert.equal(menuToggle.getAttribute('aria-expanded'),'false',file);
 assert.equal(shopMenu.hidden,true,file);
 assert.equal(d.activeElement,menuToggle,file+' Escape restores mobile-toggle focus');
 // The same submenu can be used as a desktop disclosure without opening the
 // mobile container. Escape returns focus to that disclosure's own trigger.
 resourceToggle.click();resourceMenu.querySelector('a').focus();escape();
 assert.equal(resourceMenu.hidden,true,file);
 assert.equal(resourceToggle.getAttribute('aria-expanded'),'false',file);
 assert.equal(d.activeElement,resourceToggle,file+' Escape restores submenu focus');
 resourceToggle.click();searchToggle.click();
 assert.equal(search.hidden,false,file+' opens search');
 assert.equal(searchToggle.getAttribute('aria-expanded'),'true',file);
 assert.equal(d.activeElement,query,file+' search receives focus');
 assert.equal(sheet.open,false,file+' search closes mobile navigation');
 assert.equal(resourceMenu.hidden,true,file+' search closes other disclosures');
 assert.equal(search.querySelector('form').getAttribute('action'),'/search',file);
 assert.equal(search.querySelector('form').method,'get',file);
 escape();
 assert.equal(search.hidden,true,file+' Escape closes search');
 assert.equal(searchToggle.getAttribute('aria-expanded'),'false',file);
 assert.equal(d.activeElement,searchToggle,file+' Escape restores search-toggle focus');
 searchToggle.click();header.querySelector('[data-pure-search-close]').click();
 assert.equal(search.hidden,true,file+' close button dismisses search');
 assert.equal(d.activeElement,searchToggle,file+' close button restores focus');
 menuToggle.click();sheet.dispatchEvent(new w.MouseEvent('click',{clientX:500,bubbles:true}));
 assert.equal(sheet.open,false,file+' outside click dismisses navigation');
 assert.equal(resourceMenu.hidden,true,file+' outside click dismisses the submenu');
 assert.deepEqual(requests,[{url:'/assets/pure-design/search-index.json',credentials:'same-origin'}],file+' search uses only its isolated public index');
 assert.deepEqual(errors,[],file+' navigation has no DOM errors');
 checkedIntegratedPages.add(file);
}
// Keep the retained native disclosure implementation covered on its own shell.
// Separate checks below cover the published homepage and shared navigation.
const dom=new JSDOM(read('storefront-v2.html'),{url:'https://altapurelabs.test/',runScripts:'outside-only'}),w=dom.window,d=w.document;
w.matchMedia=()=>({matches:true});w.eval(read('storefront-navigation.js'));
const primaryLabels=['Products','Testing','Resources','Shipping','Volume Pricing'];
const categoryLabels=['Recovery','Metabolic & Endocrine','Longevity','Cellular Repair','Neurobiology','Reconstitution Solution','Best Sellers','Research Blends'];
const accountLabels=['Overview','Orders','Track','Profile'];
const labels=(root,selector='a')=>[...root.querySelectorAll(selector)].map(node=>node.textContent);
const nav=d.querySelector('#ap-nav'),panel=d.querySelector('#ap-account-menu');
const trigger=d.querySelector('[aria-controls="ap-account-menu"]'),group=trigger.parentElement;
assert.deepEqual(labels(nav),primaryLabels);
assert.deepEqual(labels(panel),accountLabels);
assert.equal(d.querySelector('#ap-more-menu'),null);
assert.equal(panel.hidden,true);
const enter=new w.Event('pointerenter');Object.defineProperty(enter,'pointerType',{value:'mouse'});
group.dispatchEvent(enter);assert.equal(panel.hidden,false);assert.equal(trigger.getAttribute('aria-expanded'),'true');
d.body.dispatchEvent(new w.Event('pointerdown',{bubbles:true}));assert.equal(panel.hidden,true);
w.matchMedia=()=>({matches:false});group.dispatchEvent(enter);assert.equal(panel.hidden,true);
w.matchMedia=()=>({matches:true});
trigger.focus();trigger.dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
assert.equal(d.activeElement,panel.querySelector('a'));assert.equal(d.activeElement.textContent,'Overview');
d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown',{key:'End',bubbles:true}));assert.equal(d.activeElement.textContent,'Profile');
d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
assert.equal(panel.hidden,true);assert.equal(d.activeElement,trigger);
for(const file of ['account.html','shop.html','coas.html','contact.html','partner-program.html','track-order.html','memberships.html','research-builder.html','membership-terms.html']){
 const page=new JSDOM(read('public-build/'+file),{url:'https://getpurelabs.com/',runScripts:'outside-only'}),document=page.window.document;
 const header=document.querySelector('header');
 if(header?.matches('[data-pure-site-header]')){assertIntegratedNavigation(page,file);page.window.close();continue;}
 assert.ok(header?.querySelector('#ap-account-menu'),file);
 assert.equal(header.querySelector('#ap-more-menu'),null,file);
 assert.equal(header.querySelectorAll('#ap-nav').length,1,file);
 assert.deepEqual(labels(header.querySelector('#ap-nav')),primaryLabels,file);
 const scripts=[...document.scripts].map(script=>script.getAttribute('src'));
 const navScript=scripts.findIndex(src=>src?.startsWith('/storefront-navigation.js'));
 assert.ok(navScript>=0&&navScript<scripts.findIndex(src=>src?.startsWith('/storefront-v2.js')),file+' handles submenu Escape before mobile navigation');
 page.window.close();
}
assert.match(read('public-build/storefront-v2.js'),/coas:'Testing'/);
assert.doesNotMatch(read('public-build/storefront-v2.js'),/FIND YOUR FOCUS/);
dom.window.close();

// Retained native headers keep their modal focus behavior. Integrated headers
// use their emitted disclosure/search client and are checked separately.
for(const file of ['storefront-v2.html','account.html','shop.html','subscribe-and-save.html','research-use-policy.html']){
 const page=new JSDOM(read('public-build/'+file),{url:'https://getpurelabs.com/',runScripts:'outside-only'});
 const w=page.window,d=w.document;
 if(d.querySelector('[data-pure-site-header]')){assertIntegratedNavigation(page,file);page.window.close();continue;}
 w.matchMedia=()=>({matches:false});
 w.HTMLMediaElement.prototype.pause=()=>{};
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;this.querySelector('[autofocus]').focus();};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
 w.eval(read('storefront-navigation.js'));
 const menu=d.getElementById('ap-mobile-menu'),toggle=d.querySelector('[aria-controls="ap-mobile-menu"]');
 assert.equal(menu.open,false,file);
 assert.equal(toggle.getAttribute('aria-expanded'),'false',file);
 assert.deepEqual(labels(menu.querySelector('.pure-shop-sheet-grid')),categoryLabels,file);
 assert.ok(menu.querySelector('a[href="/my-account"]'),file);
 assert.ok(menu.querySelector('a[href="/track-order"]'),file);
 assert.equal(menu.querySelector('[data-currency-select]'),null,file);
 toggle.click();
 assert.equal(menu.open,true,file);
 assert.equal(toggle.getAttribute('aria-expanded'),'true',file);
 const close=menu.querySelector('[data-mobile-menu-close]');
 assert.equal(d.activeElement,close,file);
 close.click();
 assert.equal(menu.open,false,file);
 assert.equal(toggle.getAttribute('aria-expanded'),'false',file);
 page.window.close();
}
// The static public storefront and research routes use the same integrated
// shell as operational pages, but are emitted through canonical rewrites.
for(const file of ['__pure_design/pages/shop/index.html','__pure_design/pages/research-documentation/index.html','__pure_design/pages/research-tools/index.html']){
 const page=new JSDOM(read('public-build/'+file),{url:'https://getpurelabs.com/',runScripts:'outside-only'});
 assertIntegratedNavigation(page,file);page.window.close();
}
// Both filesystem and rewrite entry points use the original native navigation.
for(const file of ['index.html','__pure_design/pages/index.html']){
 const page=new JSDOM(read('public-build/'+file),{url:'https://getpurelabs.com/',runScripts:'outside-only',pretendToBeVisual:true});
 try{
  const w=page.window,d=w.document,header=d.querySelector('.ap-header');
  assert.ok(header,file+' renders the native homepage navigation');
  assertNavigationAssets(d,file);
  assert.deepEqual(labels(header.querySelector('#ap-nav')),primaryLabels,file);
  assert.ok(header.querySelector('[data-action="cart"]'),file+' retains the existing cart control');
  const script=[...d.querySelectorAll('script[src]')].find(node=>deliveryInputs(node,deliveryAssets).some(src=>src.startsWith('/storefront-navigation.js')));
  assert.ok(script,file+' loads the native navigation controls');
  w.matchMedia=()=>({matches:false});
  w.HTMLMediaElement.prototype.pause=()=>{};
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;this.querySelector('[autofocus]').focus();};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
  w.eval(read('public-build'+new URL(script.src).pathname));
  const toggle=header.querySelector('[aria-controls="ap-mobile-menu"]');
  const menu=d.getElementById('ap-mobile-menu');
  assert.equal(toggle.getAttribute('aria-expanded'),'false');
  toggle.focus();toggle.click();
  assert.equal(menu.open,true);
  assert.equal(toggle.getAttribute('aria-expanded'),'true');
  menu.querySelector('[data-mobile-menu-close]').click();
  assert.equal(menu.open,false);
  assert.equal(toggle.getAttribute('aria-expanded'),'false');
  for(const href of ['/my-account','/coas','/track-order']){
   assert.ok(d.querySelector('a[href="'+href+'"]'),file+' retains access to '+href);
  }
 }finally{page.window.close();}
}
assert.ok(checkedIntegratedPages.has('account.html'),'native account uses the tested integrated shell');
console.log('PASS: retained legacy desktop/mobile menus and '+checkedIntegratedPages.size+' integrated headers with Resources/account links, disclosure/search Escape and focus restoration.');
