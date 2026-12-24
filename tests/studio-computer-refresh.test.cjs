'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const tick = () => new Promise(resolve => setImmediate(resolve));

// Minimal element tree for testing the controller without a running browser.
function node(tag, className, textContent) {
  const attributes = new Map();
  return {
    tag, className, textContent, children:[], dataset:{}, value:'', isConnected:true,
    classList:{add(){},toggle(){}}, style:{setProperty(){}},
    setAttribute:(key, value) => attributes.set(key, value),
    removeAttribute:key => attributes.delete(key),
    hasAttribute:key => attributes.has(key),
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    get firstChild() { return this.children[0]; },
    flatten() { return [this, ...this.children.flatMap(child => child.flatten())]; },
    querySelectorAll(names) { return this.flatten().filter(child => names.split(/, */).includes(child.tag)); },
    closest(){}, focus(){}, remove(){}, reportValidity:() => true
  };
}
function load(name) {
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), {createElement:node, body:node('body')});
  vm.runInNewContext(fs.readFileSync(require.resolve('../admin-studio-' + name + '.js'), 'utf8'), {
    window, document, location:{origin:'https://www.moleculedept.com'}, URL, AbortController, setTimeout, clearTimeout
  });
  return {modules:window.PureStudioModules, root:document.body};
}

test('refresh preserves pairing instructions, controls and permission choices', async () => {
  const {modules, root} = load('workspace');
  const calls = [];
  let reads = 0;
  const api = async (action, payload) => {
    if (action === 'devices') return {devices:[{name:'Mac', state: ++reads === 1 ? 'offline' : 'online'}]};
    assert.equal(action, 'device_pair_start');
    calls.push(payload);
    return {pairing_code:'pair-' + calls.length, expires_at:Date.now()+60000, command:'example'};
  };
  const panel = modules.workspace({
    node, button:(text, cls, click) => Object.assign(node('button', cls, text), {click}),
    api, openDialog:() => root, projectSelect:node('select'), epoch:() => 1, alive:() => true, setDialogCleanup(){}
  });
  panel.open('computer');
  await tick();
  const byText = label => root.flatten().find(child => child.textContent === label);
  assert.ok(byText('offline'));
  assert.ok(root.querySelectorAll('details').every(row => !row.open));
  const form = root.querySelectorAll('form')[0];
  const [, shell, browser] = form.querySelectorAll('input');
  assert.equal(shell.checked, false);
  assert.equal(browser.checked, false);
  shell.checked = true;
  await form.onsubmit({preventDefault(){}});
  await byText('Pair Chrome').click();
  await Promise.all([byText('Refresh').click(), byText('Refresh').click()]);
  assert.equal(reads, 2);
  assert.ok(byText('online'));
  assert.ok(byText('pair-1') && byText('pair-2') && byText('example'));
  assert.deepEqual({...calls[0]}, {name:'My computer', allow_shell:true, allow_files:true, allow_browser:false});
  assert.deepEqual({...calls[1]}, {name:'PURE Studio · Chrome', allow_files:true, allow_browser:true});
  form.oninput();
  assert.ok(!byText('example') && byText('pair-2'));
});

test('a late browser status cannot override a newer manual-control frame', async t => {
  const {modules, root} = load('browser');
  let resolveStatus, reads = 0;
  const browser = modules.browser({
    allowed:() => true, thread:() => '12345678-aaaa-aaaa-aaaa-123456789abc',
    api:async action => {
      if (action.startsWith('browser_frame&')) return {session:{state:'human'}, image:{mime:'image/png', base64:'aA=='}};
      assert.ok(action.startsWith('browser_status&'));
      reads++;
      return new Promise(resolve => { resolveStatus = resolve; });
    }
  });
  t.after(() => browser.destroy());
  const pending = browser.refresh();
  await browser.refresh();
  await browser.open();
  resolveStatus({session:null});
  await pending;
  assert.equal(reads, 1);
  assert.equal(browser.render(null).dataset.state, 'human');
  const image = root.querySelectorAll('img')[0];
  assert.equal(image.hidden, false);
  const ended = browser.refresh();
  resolveStatus({session:null});
  await ended;
  assert.equal(image.hidden, true);
});
