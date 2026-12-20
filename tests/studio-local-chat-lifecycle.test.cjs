'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { JSDOM } = require('jsdom');
const source = readFileSync(require.resolve('../admin-studio-local-chat.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const reply = 'The selected device opened the page.';
const request = 'Open the page on the paired browser.';
const clone = value => JSON.parse(JSON.stringify(value));

function fixture(t) {
  const dom = new JSDOM('<main></main>', { url:'https://getpurelabs.com', runScripts:'outside-only' });
  const w = dom.window;
  w.TextEncoder = TextEncoder;
  w.eval(source);
  const thread = {id:'10000000-0000-4000-8000-000000000001', title:'Local test', version:1, model:'local/test:1b', messages:[]};
  const f = { w, thread, calls:[], closed:0, completed:0, runs:0, options:{}, $:selector=>w.document.querySelector(selector) };
  f.api = async (name, body, options) => {
    f.calls.push({ name, body:body && clone(body), signal:options?.signal });
    if (name === 'threads') return {threads:[clone(thread)]};
    if (name.startsWith('thread&id=')) return {thread:clone(thread)};
    if (name === 'thread_save') return {thread:clone(thread)};
    if (name === 'local_context') return {};
    if (name === 'local_work_close') return f.close ? f.close(body) : {closed:true};
    if (name === 'local_save') {
      if (f.save) return f.save(body);
      if (!thread.messages.some(m => m.request_id === body.request_id)) {
        thread.messages.push(
          {role:'user',status:'completed',request_id:body.request_id,content:body.user},
          {role:'assistant',status:'completed',request_id:body.request_id,content:body.assistant,tools:body.tools,elapsed_ms:body.elapsed_ms});
        thread.version += 2;
      }
      return {thread:clone(thread)};
    }
    throw Error('Unexpected request ' + name);
  };
  w.PureStudioLocalWork = {
    labels:{computer_action:'Computer',browser_action:'Browser'},
    async run(model, req, hooks) {
      f.runs++;
      f.req = req; f.hooks = hooks;
      hooks.onSession(hooks.taskId, hooks.threadId);
      if (f.run) return f.run(req, hooks);
      hooks.onTools(['computer_action']);
      return reply;
    }
  };
  f.open = () => {
    f.session?.();
    f.session = w.PureStudioLocalChat.open({container:f.$('main'), model:{id:'test:1b'}, api:f.api, service:{}, identity:'owner',
      workOptions:()=>({ onSessionClosed:()=>f.closed++, complete:()=>f.completed++, ...f.options })});
  };
  f.send = () => {
    f.$('textarea').value = request;
    f.session.refresh();
    return f.session.submit();
  };
  f.named = name => f.calls.filter(c => c.name === name);
  f.retry = async () => {
    [...w.document.querySelectorAll('button')].find(el => el.textContent === 'Retry saving reply').click();
    await tick();
  };
  f.open();
  t.after(() => { f.session(); w.close(); });
  return f;
}

test('activity keeps existing icons when adding steps, grouping repeats and trimming history', async t => {
  const f = fixture(t);
  let marks = 0, release, first;
  f.w.PureStudioModules = { activity: { icon(row, doc) { marks++; return doc.createElement('span'); } } };
  f.run = (req, hooks) => {
    const names = [];
    for (let i=0; i<300; i++) {
      const name = i%2 ? 'browser_action' : 'computer_action';
      hooks.onActivity({name});
      names.push(name);
      hooks.onTools(names.slice(-256));
      if (i===45) first = f.$('.st-activity-steps').lastElementChild;
    }
    hooks.onActivity({name:names.at(-1)});
    hooks.onTools([...names.slice(-255),names.at(-1)]);
    return new Promise(resolve => { release = resolve; });
  };
  const sent = f.send();
  await tick();
  const list = f.$('.st-activity-steps');
  assert.equal(list.childElementCount,255);
  assert.equal(list.firstElementChild,first);
  assert.equal(list.lastElementChild.textContent,'Browser×2');
  assert.equal(marks,300);
  release(reply);
  assert.equal(await sent,reply);
});

test('local Work buffers speculative tokens and ignores late tool, source and rendering callbacks', async t => {
  const f = fixture(t);
  let release;
  f.run = (req, hooks) => {
    req.onText('Published 80 posts');
    hooks.onTools(['computer_action']);
    return new Promise(resolve => { release = resolve; });
  };
  const sent = f.send();
  await tick();
  assert.doesNotMatch(f.$('main').textContent, /Published/);
  release(reply);
  assert.equal(await sent, reply);
  f.req.onText('Published 80 posts');
  f.hooks.onTools(['browser_action']);
  assert.equal(f.thread.messages[1].content,reply);
  assert.deepEqual(clone(f.thread.messages[1].tools),['computer_action']);
  assert.doesNotMatch(f.$('main').textContent, /Published/);
});

test('the session callback follows the positive close receipt and submit stays locked while closing', async t => {
  const f = fixture(t);
  let release;
  f.close = () => new Promise(resolve => { release = resolve; });
  const sent = f.send();
  await tick();
  assert.equal(f.closed,0);
  assert.equal(f.session.snapshot().busy,true);
  assert.equal(f.named('local_save').length,1);
  assert.equal(f.named('local_work_close').length,1);
  assert.deepEqual(f.named('local_work_close')[0].body,{task_id:f.hooks.taskId,thread_id:f.thread.id});
  release({closed:true});
  assert.equal(await sent,reply);
  assert.equal(f.closed,1);
  assert.equal(f.session.snapshot().busy,false);
});

for (const [kind, close] of [['empty',()=>({})], ['negative',()=>({closed:false})], ['rejected',()=>Promise.reject(Error('private details'))]]) {
  test(kind+' close receipt cannot turn a confirmed save into a retry or imply successful closure', async t => {
    const f = fixture(t);
    f.close = close;
    assert.equal(await f.send(), reply);
    assert.equal(f.session.snapshot().unsaved,false);
    assert.equal(f.closed,0);
    assert.equal(f.runs,1);
    assert.equal(f.named('local_save').length,1);
    assert.match(f.$('main').textContent,/could not confirm.*session closed/i);
    assert.doesNotMatch(f.$('main').textContent,/private details/);
  });
}

test('a stale save acknowledgement retains the draft and retry only resends the same save, with close warning intact', async t => {
  const f = fixture(t);
  f.save = () => ({thread:clone(f.thread)});
  f.close = () => ({closed:false});
  await f.send();
  assert.equal(f.session.snapshot().unsaved,true);
  assert.match(f.$('main').textContent,/reply not saved/i);
  assert.match(f.$('main').textContent,/could not confirm.*session closed/i);
  assert.match(f.$('main').textContent,/selected device/);
  f.save = null;
  await f.retry();
  assert.equal(f.session.snapshot().unsaved,false);
  assert.deepEqual(f.named('local_save')[0].body,f.named('local_save')[1].body);
  assert.equal(f.named('local_work_close').length,1);
  assert.equal(f.runs,1);
  assert.equal(f.completed,1);
  assert.match(f.$('main').textContent,/could not confirm.*session closed/i);
});

test('a lost save acknowledgement can be reconciled from a remounted draft without replaying Work', async t => {
  const f = fixture(t);
  f.save = async body => {
    f.save = null;
    await f.api('local_save',body);
    throw Error('Acknowledgement lost');
  };
  await f.send();
  assert.equal(f.session.snapshot().unsaved,true);
  f.open(); await tick();
  await f.retry();
  assert.equal(f.thread.messages.length,2);
  assert.equal(f.session.snapshot().unsaved,false);
  assert.equal(f.runs,1);
  assert.equal(f.closed,1);
  assert.equal(f.completed,1);
});

test('an observer exception cannot suppress save, close or unlock the composer incorrectly', async t => {
  const f = fixture(t);
  f.options.complete = () => { throw Error('attachment callback'); };
  f.options.onSessionClosed = () => { throw Error('panel callback'); };
  assert.equal(await f.send(), reply);
  assert.equal(f.thread.messages.length,2);
  assert.equal(f.named('local_work_close').length,1);
  assert.equal(f.session.snapshot().busy,false);
  assert.equal(f.session.snapshot().unsaved,false);
  assert.match(f.$('main').textContent,/refresh/i);
  assert.doesNotMatch(f.$('main').textContent,/attachment callback|panel callback/);
});

test('Stop immediately closes an in-flight session once, independently of the stopped signal', async t => {
  const f = fixture(t);
  let release;
  f.run = () => new Promise(resolve => { release = resolve; });
  const sent = f.send(); await tick();
  f.session.stop(); await tick();
  assert.equal(f.named('local_work_close').length,1);
  assert.notEqual(f.named('local_work_close')[0].signal?.aborted,true);
  release(reply);
  assert.equal(await sent,undefined);
  assert.equal(f.named('local_work_close').length,1);
  assert.equal(f.named('local_save').length,0);
  assert.equal(f.closed,1);
  assert.equal(f.completed,0);
  assert.equal(f.$('textarea').value,'');
  assert.match(f.$('main').textContent,/Check the activity/i);
});

test('detaching the owner view closes its pending task and suppresses stale completion callbacks', async t => {
  const f = fixture(t);
  let release;
  f.run = () => new Promise(resolve => { release = resolve; });
  const sent = f.send(); await tick();
  f.session(); await tick();
  assert.equal(f.named('local_work_close').length,1);
  release(reply);
  assert.equal(await sent,undefined);
  assert.equal(f.named('local_work_close').length,1);
  assert.equal(f.closed,0);
  assert.equal(f.completed,0);
  assert.equal(f.named('local_save').length,0);
});

test('older action claims remain intact on reload with visible unverified status', async t => {
  const f = fixture(t);
  await f.send();
  f.open(); await tick();
  assert.match(f.$('.st-local-assistant').textContent,/unverified/i);
  assert.equal(f.$('.st-local-answer').textContent,reply);
  assert.equal(f.thread.messages[1].content,reply);
  assert.equal(f.named('local_save').length,1);
});
