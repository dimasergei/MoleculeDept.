'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { fixture, id } = require('./helpers/admin-studio-work-fixture.cjs');
const { groups } = require('../scripts/build-studio-assets.cjs');
const read = file => fs.readFileSync(require.resolve('../' + file), 'utf8');
const settle = async () => { for (let i=0; i<12; i++) await new Promise(resolve => setImmediate(resolve)); };

async function setup(t, count = 0) {
  const { window:w } = new JSDOM(read('admin-studio.html'), {
    url:'https://getpurelabs.com/admin-studio.html', runScripts:'outside-only', pretendToBeVisual:true
  });
  t.after(() => { w.dispatchEvent(new w.Event('pagehide')); w.close(); });
  const api = fixture();
  api.threads = Array.from({length:count}, (_,index) => ({
    id:id(index + 100), version:1, title:'Chat ' + index, messages:[],
    active_run_id:index === 1 ? id(900) : null
  }));
  Object.assign(w,{TextEncoder,TextDecoder,Headers,AbortController,fetch:api.fetch,
    matchMedia:()=>({matches:false,addEventListener(){}})});
  w.eval(read('admin-theme.js'));
  w.eval(read('admin-auth.js')); await w.PureAdminAuth.ready();
  for (const file of groups.js) w.eval(read(file));
  await settle();
  const el = key => w.document.getElementById('st-' + key);
  const input = (key,value) => {
    el(key).value = value;
    el(key).dispatchEvent(new w.Event('input',{bubbles:true}));
  };
  return {w, api, el, input};
}

test('the theme does not reinstall a second layout or notification handler after startup', async t => {
  const {w} = await setup(t);
  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  await settle();
  const overrides = [...w.document.querySelectorAll('link[href*="admin-studio-parity"], script[src*="admin-studio-parity"]')];
  assert.equal(overrides.length,1);
  assert.equal(overrides[0].tagName,'LINK');
  assert.equal(groups.css.filter(file => file === 'admin-studio-parity.css').length,1);
});

test('attachment menu respects the header, visual keyboard and orientation changes', async t => {
  const {w,el} = await setup(t);
  const frames = async () => new Promise(resolve => w.requestAnimationFrame(() => w.requestAnimationFrame(resolve)));
  const menu = el('add-menu'), open = el('add-open'), root = w.document.documentElement;
  let triggerY = 241;
  el('conversation').getBoundingClientRect = () => ({ top:56 });
  open.getBoundingClientRect = () => ({ top:triggerY });
  open.click();
  assert.equal(open.getAttribute('aria-expanded'),'true');
  assert.equal(menu.style.getPropertyValue('--st-menu-space'),'169px');
  triggerY = 159;
  w.dispatchEvent(new w.Event('resize'));
  await frames();
  assert.equal(menu.style.getPropertyValue('--st-menu-space'),'87px');
  open.click();
  assert.equal(menu.hidden,true);
  w.visualViewport = {scale:1,offsetTop:72,height:330};
  el('input').focus();
  await frames();
  assert.equal(root.style.getPropertyValue('--st-viewport-height'),'330px');
  assert.equal(root.style.getPropertyValue('--st-viewport-top'),'72px');
  el('input').blur();
  await frames();
  assert.equal(root.style.getPropertyValue('--st-viewport-height'),w.innerHeight+'px');
  assert.equal(root.style.getPropertyValue('--st-viewport-top'),'0px');
});

test('composer input skips history scans and preserves locks across search, pin and unlock', async t => {
  const {api, el, input} = await setup(t,64);
  const list = el('thread-list'), rows = list.querySelectorAll('.st-thread-row');
  assert.equal(rows.length,api.threads.length);
  const all = list.querySelectorAll.bind(list);
  let visits = 0;
  list.querySelectorAll = selector => {
    const matches = all(selector);
    if (selector === '.st-thread-row') visits += matches.length;
    return matches;
  };
  for (let i=1; i<=12; i++) input('input','x'.repeat(i));
  assert.equal(visits,0,'typing must not walk the sidebar');
  assert.equal(el('send').disabled,false);
  assert.equal(rows[1].nextElementSibling.disabled,true);
  rows[0].nextElementSibling.click();
  assert.ok(rows[0].disabled && rows[0].nextElementSibling.disabled);
  el('search-toggle').click();
  input('history-search','Chat 1');
  assert.ok(list.querySelector('.st-thread-row').disabled,'new rows inherit the pending operation');
  await settle();
  const active = list.querySelector('[data-thread-id="' + id(101) + '"]').parentElement;
  assert.ok(!active.querySelector('.st-thread-row').disabled);
  assert.ok(active.querySelector('.st-chat-pin').disabled && active.querySelector('.st-chat-more').disabled);
  assert.ok(list.querySelector('.st-chat-entry:not([data-running]) .st-chat-pin:enabled'));
  assert.equal(api.threads[0].pinned,true);
  assert.equal(el('input').value,'x'.repeat(12));
});

test('short drafts use one height read, wrapped drafts expand, and resizing honors new CSS limits', async t => {
  const {w,el,input} = await setup(t);
  const field = el('input'), expanded = () => el('composer').classList.contains('is-expanded');
  let minimum = 36, compact = 36, wide = 36, cap = 180, styleReads = 0, heightReads = 0;
  const original = w.getComputedStyle.bind(w);
  w.getComputedStyle = node => {
    if (node !== field) return original(node);
    styleReads++;
    return {minHeight:minimum+'px'};
  };
  Object.defineProperties(field, {
    scrollHeight:{get(){ heightReads++; return expanded() ? wide : compact; }},
    clientHeight:{get(){ return Math.min(cap,parseFloat(field.style.height)); }}
  });
  input('input','a');
  styleReads = heightReads = 0;
  input('input','ab');
  assert.equal(styleReads,0);
  assert.equal(heightReads,1);
  assert.equal(field.style.height,'36px');
  assert.equal(expanded(),false);
  compact = 108; wide = 60;
  input('input','a wrapped draft');
  assert.equal(expanded(),true);
  assert.equal(field.style.height,'60px');
  assert.equal(field.style.overflowY,'hidden');
  wide = 256;
  input('input','multiple\nlines');
  assert.equal(field.style.height,'180px');
  assert.equal(field.style.overflowY,'auto');
  minimum = 44; cap = 72; wide = 96;
  w.dispatchEvent(new w.Event('resize'));
  assert.equal(field.style.overflowY,'auto');
  assert.equal(expanded(),true);
  compact = 44;
  input('input','short again');
  assert.equal(field.style.height,'44px');
  assert.equal(field.style.overflowY,'hidden');
  assert.equal(expanded(),false);
});
