'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { groups } = require('../scripts/build-studio-assets.cjs');
const read = file => fs.readFileSync(require.resolve('../' + file), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const sections = ['General', 'Models', 'Memory and context', 'Plugins', 'Computer'];

async function setup(t, {devices, mobile = false, holdStatus = false} = {}) {
  const {window:w} = new JSDOM(read('admin-studio.html'), {
    url:'https://getpurelabs.com/admin-studio.html', runScripts:'outside-only', pretendToBeVisual:true
  });
  const doc = w.document, errors = [], writes = [], calls = [];
  const one = selector => doc.querySelector(selector);
  const all = selector => Array.from(doc.querySelectorAll(selector));
  w.addEventListener('error', e => errors.push(e.message));
  Object.assign(w, {TextEncoder,TextDecoder,Headers,Response,
    matchMedia:query=>({matches:mobile && query.includes('max-width'),addEventListener(){}})});
  w.HTMLDialogElement.prototype.showModal = function() { this.open = true; };
  w.HTMLDialogElement.prototype.close = function() { this.open = false; this.dispatchEvent(new w.Event('close')); };
  w.HTMLElement.prototype.scrollTo = w.HTMLElement.prototype.scrollIntoView = function(){};
  let ready,finishStatus;
  const statusGate=new Promise(resolve=>{finishStatus=resolve;});
  w.PureAdminAuth = {
    authenticated:true, role:'ADMIN', username:'test', canAccess:()=>true,
    bindForm(opts) { ready = opts.onAuthenticated; },
    async fetch(input, opts = {}) {
      const action = new URL(input, w.location.href).searchParams.get('studio');
      calls.push({action,method:opts.method || 'GET'});
      if ((opts.body && opts.body !== '{}') || /_(save|add|remove|delete|pair_start)$/.test(action)) writes.push(action);
      if (action === 'status' && holdStatus) await statusGate;
      if (action === 'devices' && devices) return Response.json(await devices());
      return Response.json({
        status:{configured:true,connected:true,capabilities:{agent:{state:'ready'}}},
        settings:{settings:{version:1,value:{}}},
        external_model_runpod_status:{enabled:false,saved:false,configured:false,version:0,health:'missing'},
        models:{models:[],configured:true}, threads:{threads:[]}, projects:{projects:[]},
        connections:{connections:[]}, devices:{devices:[]}, external_models:{models:[]}
      }[action] || {});
    }
  };
  t.after(() => {
    w.close();
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, [], 'navigating settings must not submit changes');
  });
  for (const file of groups.js) w.eval(read(file));
  const connected=ready();
  if(!holdStatus)await connected;
  await tick();
  const byText = (selector,text) => all('#st-dialog ' + selector).find(el => el.textContent.trim() === text);
  const click = async text => {
    const target = byText('button',text);
    assert.ok(target && !target.disabled,'Missing or disabled ' + text);
    target.click();
    await tick();
  };
  function active(text) {
    assert.ok(one('#st-dialog').open);
    assert.equal(one('#st-dialog-title').textContent,'Settings');
    assert.equal(all('#st-dialog [role="tablist"]').length,1);
    assert.equal(one('#st-dialog .st-workspace-tabs'),null);
    const tabs = all('#st-dialog [role="tab"]');
    assert.deepEqual(tabs.map(tab => tab.textContent.trim()),sections);
    const panel = one('#st-dialog [role="tabpanel"]');
    assert.ok(panel?.id);
    if (text !== 'Plugins') {
      assert.equal(one('#st-dialog [data-plugin="runpod"]'),null);
      assert.equal(one('#st-dialog [aria-label="RunPod GPU"]'),null);
    }
    for (const tab of tabs) {
      const selected = tab.textContent.trim() === text;
      assert.equal(tab.getAttribute('aria-controls'),panel.id);
      if (selected) assert.equal(panel.getAttribute('aria-labelledby'),tab.id);
      assert.equal(tab.getAttribute('aria-selected'),String(selected));
      assert.equal(tab.tabIndex, selected ? 0 : -1);
    }
    return byText('[role="tab"]',text);
  }
  return {w,doc,one,all,click,active,calls,finishStatus,connected};
}

test('one Settings button follows the sidebar and all five sections share a dialog', async t => {
  const {doc,one,all,click,active,calls} = await setup(t);
  const settings = one('#st-rail-settings');
  assert.equal(all('#st-rail-settings').length,1);
  assert.equal(one('#st-header-settings'),null);
  assert.ok(one('#st-history').contains(settings));
  one('#st-history-close').click();
  assert.ok(one('#st-rail').contains(settings));
  one('#st-rail-toggle').click();
  assert.ok(one('#st-history').contains(settings));
  settings.click();
  await tick();
  active('General');
  assert.match(one('#st-dialog').textContent,/Appearance/);
  assert.ok(one('#st-dialog [aria-label="Theme"]'));
  await click('Models');
  active('Models');
  await click('Add model');
  active('Models');
  const key = one('.st-external-form input[type=password]');
  key.value = 'fake-secret';
  await click('Cancel');
  active('Models');
  assert.equal(one('.st-external-form'),null);
  assert.equal(key.isConnected,false);
  await click('Memory and context');
  active('Memory and context');
  assert.match(one('#st-dialog').textContent,/Temporary chat/);
  await click('Manage saved memory');
  active('Memory and context');
  await click('New memory');
  assert.ok(one('#st-dialog textarea[name=content]'));
  await click('Cancel');
  await click('Back');
  active('Memory and context');
  await click('Conversation instructions');
  assert.ok(one('#st-dialog textarea[name=context]'));
  await click('Back');
  active('Memory and context');
  const beforePlugins = calls.length;
  await click('Plugins');
  active('Plugins');
  assert.equal(all('#st-dialog [data-plugin]').length,20);
  assert.equal(all('#st-dialog [data-plugin="runpod"]').length,1);
  const gpu = one('#st-dialog [data-plugin="runpod"] [role="switch"]');
  assert.ok(gpu && !gpu.disabled);
  assert.equal(gpu.getAttribute('aria-checked'),'false');
  const reads = calls.slice(beforePlugins);
  assert.ok(reads.some(call => call.action === 'external_model_runpod_status'));
  assert.ok(reads.every(({action,method}) => method === 'GET' &&
    ['connections','settings','external_model_runpod_status'].includes(action)), JSON.stringify(reads));
  assert.equal(one('#st-dialog .st-local-settings'),null);
  await click('Computer');
  active('Computer');
  assert.equal(one('#st-dialog [data-plugin]'),null);
  assert.match(one('#st-dialog').textContent,/Pair Chrome/);
  await click('General');
  active('General');
  assert.equal(one('#st-workspace-panel'),null);
  assert.doesNotMatch(one('#st-dialog').textContent,/Pair Chrome|fake-secret/);
  one('#st-dialog-close').click();
  assert.equal(one('#st-dialog').open,false);
  assert.equal(doc.activeElement,settings);
});

test('the mobile drawer keeps navigation without a second row of shortcuts', async t => {
  const {one} = await setup(t,{mobile:true});
  one('#st-history-open').click();
  assert.equal(one('.st-mobile-shortcuts, #st-mobile-chat, #st-mobile-projects, #st-mobile-files'),null);
  assert.ok(one('#st-workspace-links [data-st-workspace="projects"]'));
  assert.ok(one('#st-workspace-links [data-st-files]'));
  assert.ok(one('#st-workspace-open > #st-rail-settings'));
  assert.ok(one('#st-history .st-sidebar-account, #st-history .st-sidebar-administration'));
  one('#st-history-close').click();
  assert.ok(one('#st-history').hidden);
});

test('mobile settings replace the open drawer and return focus to the sidebar button', async t => {
  const {doc,one,active,click} = await setup(t,{mobile:true});
  assert.ok(one('#st-history').hidden);
  one('#st-history-open').click();
  assert.ok(!one('#st-history').hidden);
  one('#st-rail-settings').click();
  await tick();
  active('General');
  assert.ok(one('#st-history').hidden);
  assert.equal(one('#st-dialog [role="tablist"]').getAttribute('aria-orientation'),'horizontal');
  await click('Computer');
  active('Computer');
  one('#st-dialog-close').click();
  assert.equal(doc.activeElement,one('#st-history-open'));
});

test('keyboard selection takes focus and ignores a late Computer response', async t => {
  let release;
  const {w,doc,one,active} = await setup(t,{devices:()=>new Promise(resolve => {release=resolve;})});
  one('#st-rail-settings').click();
  await tick();
  async function key(from,name,to) {
    const tab = active(from);
    tab.focus();
    tab.dispatchEvent(new w.KeyboardEvent('keydown',{key:name,bubbles:true,cancelable:true}));
    await tick();
    assert.equal(doc.activeElement,active(to),'focus after ' + name);
  }
  await key('General','ArrowRight','Models');
  await key('Models','End','Computer');
  assert.equal(typeof release,'function');
  await key('Computer','ArrowLeft','Plugins');
  release({devices:[{name:'stale-device',state:'online'}]});
  await tick();
  active('Plugins');
  assert.doesNotMatch(one('#st-dialog').textContent,/stale-device|Pair Chrome/);
  await key('Plugins','Home','General');
  await key('General','ArrowDown','Models');
  await key('Models','ArrowUp','General');
});

test('Plugins, Computer and memory stay available while provider health loads', async t=>{
  const {one,click,active,finishStatus,connected}=await setup(t,{holdStatus:true});
  one('#st-rail-settings').click();active('General');
  await click('Computer');active('Computer');
  await click('Memory and context');await click('Manage saved memory');active('Memory and context');
  await click('Plugins');active('Plugins');
  const gpu=one('[data-plugin="runpod"] [role="switch"]');
  gpu.click();
  const key=one('[aria-label="RunPod API key"]');
  assert.ok(key);key.value='setup-in-progress';
  finishStatus();await connected;await tick();
  active('Plugins');
  assert.equal(one('[aria-label="RunPod API key"]'),key);
  assert.equal(key.value,'setup-in-progress');
});
