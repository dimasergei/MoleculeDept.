'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM}=require('jsdom');
const root=path.join(__dirname,'..');
const script=fs.readFileSync(path.join(root,'admin-experience.js'),'utf8');
const css=fs.readFileSync(path.join(root,'admin-experience.css'),'utf8');
const violet=fs.readFileSync(path.join(root,'admin-violet.css'),'utf8');
function render(filename, mobile=false){
  const source=fs.readFileSync(path.join(root,filename),'utf8');
  const dom=new JSDOM(source,{runScripts:'outside-only',url:'https://altapurelabs.com/'+filename});
  dom.window.matchMedia=()=>({matches:mobile,addEventListener(){}});
  dom.window.eval(script);
  dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded',{bubbles:true}));
  return dom;
}
test('admin routes load complete structural experience after all older styles',()=>{
  for(const f of ['admin-home.html','admin-orders.html','admin-marketing.html','admin-inventory.html','admin-studio.html']){
    const html=fs.readFileSync(path.join(root,f),'utf8');
    assert.match(html,/admin-experience\.css\?v=[A-Za-z0-9-]+/);
    if(f!=='admin-home.html')assert.match(html,/admin-violet\.css\?v=[A-Za-z0-9-]+/);
    assert.match(html,/admin-experience\.js\?v=[A-Za-z0-9-]+/);
    assert.ok(html.lastIndexOf('/admin-experience.css')>html.lastIndexOf('/admin-ui-polish.css'));
    if(f!=='admin-home.html')assert.ok(html.lastIndexOf('/admin-violet.css')>html.lastIndexOf('/admin-experience.css'));
    assert.ok(html.lastIndexOf('/admin-workspace-shell.css')>html.lastIndexOf('/admin-experience.css'));
  }
});
test('Orders has Orders, Marketing, Inventory and Studio navigation, sidebar, main workbench and intact operational controls',()=>{
  const dom=render('admin-orders.html'),d=dom.window.document;
  assert.ok(d.querySelector('#login-view.ap-auth-layout'));
  assert.ok(d.querySelector('.ap-auth-visual .ap-auth-hero-title'));
  assert.ok(d.getElementById('login-form'));
  const root=d.querySelector('#orders-view.ap-workspace');
  assert.ok(root);
  assert.ok(root.querySelector(':scope > .ap-workspace-sidebar'));
  assert.ok(root.querySelector(':scope > .ap-workspace-body'));
  const links=[...root.querySelectorAll('.ap-primary-nav .admin-nav-link')].map(e=>e.textContent.trim());
  assert.deepEqual(links,['Home','Orders','Messages','Lab accounts','Partners','Inventory','Marketing','Card payments','Studio']);
  for(const link of root.querySelectorAll('[data-admin-owner]'))assert.equal(link.hidden,true,'owner pages stay hidden until the owner signs in');
  assert.equal(root.querySelector('.ap-primary-nav a[href="/admin-inventory.html"]').textContent.trim(),'Inventory');
  assert.ok(d.querySelector('#admin-orders-section .ap-orders-console #fulfillment-hub'));
  for(const id of ['refresh-button','logout-button','admin-batches-section','admin-notifications-section','admin-lotus-section']){
    assert.ok(d.getElementById(id),id+' must be preserved');
  }
  for(const control of root.querySelectorAll('.admin-utilities > button,.admin-utilities > a')){
    assert.ok(control.querySelector('svg'));
    assert.equal(control.querySelector('.ap-sidebar-tool-label')?.textContent,control.getAttribute('aria-label'));
  }
  assert.equal(d.querySelector('#admin-batches-section').hidden,true);
  dom.window.close();
});
test('Marketing has a real 2-level workbench and retained interactive prospect and Instagram controls',()=>{
  const dom=render('admin-marketing.html'),d=dom.window.document;
  assert.ok(d.querySelector('#mk-login.ap-auth-layout'));
  const app=d.querySelector('#mk-app.ap-workspace');
  assert.ok(app);
  assert.ok(app.querySelector('.ap-workspace-sidebar .ap-primary-nav'));
  assert.ok(app.querySelector('.ap-workspace-body .ap-workspace-topbar'));
  const sectionPicker=app.querySelector('.ap-marketing-workarea > .mk-section-picker select');
  assert.equal(sectionPicker.value,'outreach');
  assert.deepEqual([...sectionPicker.options].map(option=>option.label),[
    'Affiliate outreach','Instagram assistant','AI visibility','Prospects','Conversations','Email Inbox','Instagram Inbox','Analytics','Settings'
  ]);
  const panels=[...app.querySelectorAll('.ap-marketing-panel-container > .mk-panel')].map(e=>e.id);
  assert.deepEqual(panels,['mk-panel-outreach','mk-panel-assistant','mk-panel-visibility','mk-panel-pipeline','mk-panel-email','mk-panel-conversations','mk-panel-instagram','mk-panel-insights','mk-panel-settings']);
  assert.ok(d.querySelector('#mk-panel-pipeline .workspace-filters #mk-filter'));
  assert.equal(d.querySelector('#mk-panel-instagram').hidden,true);
  for(const id of ['mk-lead-form','mk-import-button','mk-add-button','mk-ig-connect','mk-ig-send','mk-draft-dialog']){
    assert.ok(d.getElementById(id),id+' must be preserved');
  }
  dom.window.close();
});
test('all admin routes use the same mobile drawer with focus and dismissal',()=>{
  for(const filename of ['admin-home.html','admin-orders.html','admin-marketing.html','admin-inventory.html','admin-studio.html']){
    const dom=render(filename,true),d=dom.window.document;
    const workspace=d.querySelector('.ap-workspace');
    const toggle=workspace.querySelector('.ap-sidebar-toggle');
    if(filename==='admin-studio.html'&&workspace.querySelector('#st-admin-toggle-slot'))assert.equal(toggle.parentElement.id,'st-admin-toggle-slot');
    else assert.equal(toggle.parentElement.classList.contains('ap-workspace-topbar'),true);
    const sidebar=d.getElementById(toggle.getAttribute('aria-controls'));
    const close=sidebar.querySelector('.ap-nav-dismiss');
    const body=workspace.querySelector('.ap-workspace-body');
    workspace.hidden=false;
    assert.ok(toggle.querySelector('.orders-menu-icon'));
    assert.equal(sidebar.inert,true);
    toggle.click();
    assert.equal(toggle.getAttribute('aria-expanded'),'true');
    assert.equal(workspace.classList.contains('ap-navigation-open'),true);
    assert.equal(sidebar.inert,false);
    assert.equal(body.inert,true);
    assert.equal(d.activeElement,close);
    close.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    assert.equal(toggle.getAttribute('aria-expanded'),'false');
    assert.equal(body.inert,false);
    assert.equal(d.activeElement,toggle);
    dom.window.close();
  }
});
test('new stylesheet replaces dark order console, keeps light form controls, supports mobile and reduced motion',()=>{
  for(const selector of ['.uc-order-row','.uc-dialog','.uc-input-field input','.ap-marketing-workarea','.ap-auth-layout','.ap-workspace-sidebar'])assert.ok(css.includes(selector),selector);
  assert.match(css,/background:#fff!important/);
  assert.match(css,/@media\(max-width:840px\)/);
  assert.match(css,/@media\(max-width:600px\)/);
  assert.match(css,/prefers-reduced-motion/);
  assert.ok(!/setInterval\s*\(/.test(script));
  assert.match(violet,/\.ap-workspace-sidebar/);
  assert.match(violet,/\.uc-order-row/);
  assert.match(violet,/\.uc-dialog/);
  assert.match(violet,/--ap-admin-text:#111/);
  assert.match(violet,/--ap-admin-surface:#fff/);
  assert.doesNotMatch(violet,/#4b218b|#6330a5/i);
});
