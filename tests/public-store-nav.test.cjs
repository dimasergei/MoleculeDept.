'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {JSDOM}=require('jsdom');
const {publicHeader}=require('../lib/plain-shell.cjs');
test('static storefront desktop and mobile menus dismiss and restore keyboard focus',()=>{
  const dom=new JSDOM('<!doctype html>'+publicHeader,{runScripts:'outside-only'});
  try {
    const {window:w}=dom,d=w.document;
    w.eval(readFileSync(join(__dirname,'../scripts/public-store-nav.js'),'utf8'));
    const desktop=d.querySelector('nav.pure-links .pure-public-nav-item:has(.pure-submenu-panel)');
    const desktopLink=desktop.querySelector('[data-primary-link]'),panelLink=desktop.querySelector('.pure-submenu-panel a');
    panelLink.focus();panelLink.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    assert.equal(d.activeElement,desktopLink);
    assert.ok(desktop.hasAttribute('data-menu-dismissed'));
    desktop.dispatchEvent(new w.Event('pointerleave'));
    assert.ok(!desktop.hasAttribute('data-menu-dismissed'));
    const mobile=d.querySelector('details.pure-public-menu'),nested=mobile.querySelector('details.pure-submenu');
    mobile.open=nested.open=true;
    const item=nested.querySelector('a');item.focus();item.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    assert.equal(nested.open,false);assert.equal(mobile.open,true);assert.equal(d.activeElement,nested.querySelector('summary'));
    d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    assert.equal(mobile.open,false);assert.equal(d.activeElement,mobile.querySelector('summary'));
  }finally{dom.window.close();}
});
