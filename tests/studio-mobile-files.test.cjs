'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const source = fs.readFileSync(path.join(__dirname, '..', 'admin-studio-files.js'), 'utf8');
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };
const artifact = { id: 'file-1', thread_id: 'thread-1', kind: 'artifact', name: 'report.csv', mime: 'text/csv', size: 4, status: 'ready', version: 1, extraction: { status: 'ready' } };
function harness(t, options = {}) {
  const errors = [], console = new VirtualConsole(); console.on('jsdomError', error => { if (!/navigation/.test(error.message)) errors.push(error.message); });
  const dom = new JSDOM('<button id="st-add-open">Add</button><div id="attachments"></div><div id="artifacts"></div><div id="dialog"></div>', { url: 'https://getpurelabs.com/admin-studio.html', runScripts: 'outside-only', virtualConsole: console });
  const { window } = dom, document = window.document;
  window.Blob = Blob; window.File = File; window.AbortController = AbortController;
  Object.defineProperty(window.navigator, 'userAgent', { value: 'iPhone' });
  const h = { window, document, identity: 'owner', threadId: 'thread-1', epoch: 1, files: [structuredClone(artifact)], calls: [], fetches: [], notices: [], blobs: [], revoked: [], cleanups: [], inputs: [] };
  const node = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text != null) n.textContent = text; return n; };
  const button = (text, className, action) => { const n = node('button', className, text); n.type = 'button'; if (action) n.onclick = action; return n; };
  window.URL.createObjectURL = blob => { h.blobs.push(blob); return 'blob:fixture/' + h.blobs.length; }; window.URL.revokeObjectURL = url => h.revoked.push(url);
  window.HTMLInputElement.prototype.click = function () { h.inputs.push(this); };
  const defaultApi = async (action, body) => {
    h.calls.push({ action, body });
    if (action.startsWith('files')) return { files: h.files.map(file => ({ ...file })) };
    if (action === 'file_download') return { url: 'https://storage.example.test/file?token=fixture' };
    if (action === 'upload_init') { const file = { ...body, id: 'upload-' + h.calls.length, kind: 'upload', status: 'pending', thread_id: body.thread_id, extraction: {} }; h.files.push(file); return { file: { ...file }, upload: { url: 'https://storage.example.test/upload' } }; }
    if (action === 'upload_complete') { const file = h.files.find(file => file.id === body.id); file.status = 'ready'; file.extraction = { status: 'ready' }; return { file: { ...file } }; }
    throw Error('Unexpected API ' + action);
  };
  h.api = defaultApi;
  h.fetch = async (_url, args) => new Response(args?.method === 'PUT' ? 'ok' : 'a,b\n', { headers: { 'Content-Type': 'text/csv' } });
  window.fetch = async (url, args) => { h.fetches.push({ url, args }); return h.fetch(url, args); };
  let cleanup = null;
  h.context = { node, button, api: (...args) => h.api(...args), attachments: document.getElementById('attachments'), artifacts: document.getElementById('artifacts'), thread: () => ({ id: h.threadId }), identity: () => h.identity, epoch: () => h.epoch, alive: epoch => epoch === h.epoch, projectId: () => null, status: () => ({}), controls() {}, notice: (...args) => h.notices.push(args), locked: () => false, ensureThread: async () => ({ id: h.threadId }), openDialog: () => { cleanup?.(); cleanup = null; const content = document.getElementById('dialog'); content.replaceChildren(); return content; }, setDialogCleanup: value => { cleanup = value; }, closeDialog: () => { cleanup?.(); cleanup = null; document.getElementById('dialog').replaceChildren(); } };
  window.eval(source); h.module = window.PureStudioModules.files(h.context);
  h.buttons = () => [...document.getElementById('dialog').querySelectorAll('button')];
  t.after(() => { h.context.closeDialog(); h.module.reset(); window.close(); assert.deepEqual(errors, []); });
  return h;
}

test('closing an artifact hides it across reloads without removing its saved file; Files can restore it', async t => {
  const h = harness(t); await h.module.load();
  h.context.artifacts.querySelector('.st-artifact-dismiss').click();
  assert.equal(h.context.artifacts.hidden, true); assert.equal(h.files.length, 1);
  assert.equal(h.calls.some(call => call.action === 'file_delete'), false);
  h.module.reset(); h.module = h.window.PureStudioModules.files(h.context); await h.module.load();
  assert.equal(h.context.artifacts.hidden, true, 'dismissal survives module recreation');
  h.module.open(); await settle();
  assert.match(h.document.getElementById('dialog').textContent, /report.csv/);
  h.buttons().find(button => button.textContent === 'Show in chat').click();
  assert.equal(h.context.artifacts.hidden, false); assert.equal(h.files.length, 1);
  h.context.artifacts.querySelector('.st-artifact-dismiss').click();
  h.identity = 'another-owner'; h.module.reset(); await h.module.load();
  assert.equal(h.context.artifacts.hidden, false, 'one account cannot hide another account’s files');
  h.identity = 'owner'; h.threadId = 'thread-2'; h.files = [{ ...artifact, thread_id: 'thread-2' }]; h.module.clearSelection(); await h.module.load();
  assert.equal(h.context.artifacts.hidden, false, 'dismissal is scoped to the conversation');
});

test('native download shares exact fetched bytes and filename without opening a signed URL', async t => {
  const h = harness(t), saved = [];
  h.window.PureNativeFiles = { async save(value) { saved.push(value); return { presented: true }; } };
  await h.module.download(artifact);
  assert.equal(saved.length, 1); assert.equal(saved[0].name, 'report.csv'); assert.equal(saved[0].mime, 'text/csv');
  assert.equal(Buffer.from(saved[0].base64, 'base64').toString(), 'a,b\n');
  assert.equal(h.fetches[0].args.credentials, 'omit'); assert.equal(h.fetches[0].args.referrerPolicy, 'no-referrer');
  assert.equal(h.document.querySelector('a'), null); assert.equal(h.blobs.length, 0);
});

test('browser file sharing waits for a fresh user tap after bytes finish loading', async t => {
  const h = harness(t), shares = [];
  Object.defineProperty(h.window.navigator, 'canShare', { value: value => value.files[0] instanceof File });
  Object.defineProperty(h.window.navigator, 'share', { value: value => { shares.push(value); return Promise.resolve(); } });
  await h.module.download(artifact);
  assert.equal(shares.length, 0);
  const save = h.buttons().find(button => button.textContent === 'Save to device'); assert.ok(save); save.click();
  assert.equal(shares.length, 1, 'share dispatch is synchronous with the button event');
  assert.equal(await shares[0].files[0].text(), 'a,b\n');
  assert.equal(shares[0].files[0].name, 'report.csv');
  const link = h.document.querySelector('a'); assert.equal(link.download, 'report.csv'); assert.match(link.href, /^blob:/); assert.equal(link.target, '');
  assert.equal(h.blobs[0].type, 'application/octet-stream', 'fallback cannot execute HTML in the Studio origin');
  h.context.closeDialog(); assert.deepEqual(h.revoked, ['blob:fixture/1']);
});

test('cancelled share remains ready to save and denied sharing exposes a usable download fallback', async t => {
  const h = harness(t); let errorName = 'AbortError';
  Object.defineProperty(h.window.navigator, 'canShare', { value: () => true });
  Object.defineProperty(h.window.navigator, 'share', { value: () => Promise.reject(Object.assign(new Error('Cancelled'), { name: errorName })) });
  await h.module.download(artifact); const save = h.buttons().find(button => button.textContent === 'Save to device');
  save.click(); await settle(); assert.equal(save.disabled, false); assert.match(h.document.getElementById('dialog').textContent, /Ready to save/);
  errorName = 'NotAllowedError'; save.click(); await settle(); assert.equal(save.disabled, false); assert.match(h.document.getElementById('dialog').textContent, /Download instead/);
  assert.match(h.document.querySelector('a').href, /^blob:/);
});

test('downloads stop at the byte limit and a stale session never opens the native share sheet', async t => {
  const h = harness(t), saved = []; h.window.PureNativeFiles = { async save(value) { saved.push(value); } };
  h.fetch = async () => new Response('oversize', { headers: { 'Content-Length': String(20 * 1024 * 1024 + 1) } });
  await h.module.download(artifact); assert.equal(saved.length, 0); assert.match(h.notices.at(-1)[0], /20 MB/);
  let release; h.api = () => new Promise(resolve => { release = resolve; });
  const pending = h.module.download(artifact); h.epoch++; h.module.reset(); release({ url: 'https://storage.example.test/stale' }); await pending;
  assert.equal(saved.length, 0); assert.equal(h.fetches.length, 1);
});

test('camera, photos and files invoke distinct browser inputs immediately', t => {
  const h = harness(t);
  h.module.pick('camera'); assert.equal(h.inputs.length, 1); assert.equal(h.inputs[0].accept, 'image/*'); assert.equal(h.inputs[0].getAttribute('capture'), 'environment'); assert.equal(h.inputs[0].multiple, false);
  h.module.pick('photos'); assert.equal(h.inputs.length, 2); assert.equal(h.inputs[1].accept, 'image/*'); assert.equal(h.inputs[1].hasAttribute('capture'), false); assert.equal(h.inputs[1].multiple, true);
  h.module.pick('files'); assert.equal(h.inputs.length, 3); assert.equal(h.inputs[2].accept, ''); assert.equal(h.inputs[2].hasAttribute('capture'), false);
  h.inputs[0].dispatchEvent(new h.window.Event('cancel')); assert.equal(h.inputs[0].isConnected, false);
  h.module.clearSelection(); assert.equal(h.document.querySelector('input[data-picker]'), null); assert.equal(h.calls.length, 0);
});

test('native pickers receive the exact source, attach uploaded bytes, and ignore cancelled or stale selections', async t => {
  const h = harness(t), kinds = []; let response = [{ name: 'photo.jpg', mime: 'image/jpeg', size: 4, base64: Buffer.from('jpeg').toString('base64') }];
  h.window.PureNativeFiles = { pick(kind) { kinds.push(kind); return Promise.resolve(response); } };
  h.module.pick('photos'); assert.deepEqual(kinds, ['photos']); await settle();
  const upload = h.calls.find(call => call.action === 'upload_init'); assert.equal(upload.body.name, 'photo.jpg'); assert.equal(upload.body.mime, 'image/jpeg'); assert.equal(upload.body.thread_id, 'thread-1');
  const put = h.fetches.find(call => call.args.method === 'PUT'); assert.equal(await put.args.body.text(), 'jpeg'); assert.equal(h.module.selected().length, 1);
  const previous = h.calls.length; response = []; h.module.pick('files'); await settle(); assert.equal(h.calls.length, previous);
  let release; h.window.PureNativeFiles.pick = () => new Promise(resolve => { release = resolve; }); h.module.pick('camera'); h.module.clearSelection(); release([{ name: 'stale.jpg', mime: 'image/jpeg', base64: 'anBlZw==' }]); await settle();
  assert.equal(h.calls.length, previous); assert.equal(h.module.selected().length, 0);
});

const productionName='studio-2bf75196-4f1a-43de-a387-39ee7e1505d0.wav';
const audioResult={...artifact,name:productionName,run_id:'run-1',size:12,
  mime:'audio/wav',extraction:{status:'unsupported'}};
test('reusable private attachments stay separate from document extraction and arbitrary model files',async t=>{
  const h=harness(t);
  for(const [mime,kind,allowed] of [
    ['audio/wav','upload',true],['audio/webm','upload',true],['audio/mpeg','artifact',true],
    ['audio/flac','upload',true],['video/mp4','artifact',true],['application/pdf','upload',true],
    ['application/x-safetensors','artifact',true],['application/x-safetensors','upload',false],
    ['video/quicktime','upload',false],['application/octet-stream','upload',false]
  ]){
    h.files=[{...audioResult,kind,mime}];
    h.module.open();await settle();
    const attach=h.buttons().find(b=>b.textContent==='Attach');
    assert.equal(attach.disabled,!allowed,mime+' '+kind);
    attach.click();
    assert.equal(h.module.requiresWorker(),allowed);
    assert.equal(h.module.selected().length,allowed?1:0);
    if(allowed){
      assert.equal(h.module.busy(),false);
      assert.match(h.context.attachments.textContent,/Ready for workers/);
      h.files[0].status='failed';
      await h.module.load();
      assert.equal(h.module.selected().length,0);
      assert.equal(h.module.busy(),true);
    }
    h.context.closeDialog();h.module.clearSelection();
  }
});
test('worker private playback checks the digest, MIME and bytes, closes the player and keeps the signed URL out of the DOM',async t=>{
  const h=harness(t),{createHash,webcrypto}=require('node:crypto');
  Object.defineProperty(h.window.crypto,'subtle',{value:webcrypto.subtle});
  const closed=[];
  h.window.HTMLMediaElement.prototype.pause=function(){closed.push('pause');};
  h.window.HTMLMediaElement.prototype.load=function(){assert(!this.hasAttribute('src'));closed.push('load');};
  h.files=[{...audioResult}];
  const data=Buffer.from('RIFF\0\0\0\0WAVE','latin1');
  const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
  let sha256=digest(data),body=data,mime=audioResult.mime;
  const api=h.api;
  h.api=async(action,args)=>({...await api(action,args),...(action==='file_download'?{sha256}:{})});
  h.fetch=async()=>new Response(body,{headers:{'Content-Type':mime}});
  await h.module.load();
  const card=()=>h.context.artifacts.querySelector('.st-worker-artifact');
  assert.equal(card().querySelector('strong').textContent,'Audio · WAV');
  assert.equal(card().querySelector('strong').title,productionName);
  card().querySelector('[aria-pressed]').click();
  assert.equal(h.module.selected()[0].id,audioResult.id);
  assert.equal(card().querySelector('[aria-pressed]').getAttribute('aria-pressed'),'true');
  card().querySelector('[aria-pressed]').click();
  assert.equal(h.module.requiresWorker(),false);
  const preview=async()=>{
    [...card().querySelectorAll('button')].find(b=>b.textContent==='Preview').click();
    // WebCrypto runs outside the JS event loop. A fixed number of immediates
    // can finish before the digest is delivered on a busy runner.
    // jsdom never fires loadedmetadata. Player creation itself marks a
    // verified file, while rejected files change the status text instead.
    const pending=()=>!h.document.querySelector('audio')&&/Loading preview/.test(h.document.body.textContent);
    if(pending())await new Promise((resolve,reject)=>{
      const watch=new h.window.MutationObserver(()=>{
        if(pending())return;
        watch.disconnect();clearTimeout(timer);resolve();
      });
      const timer=setTimeout(()=>{watch.disconnect();reject(Error('The file preview never settled.'));},5000);
      watch.observe(h.document.body,{childList:true,characterData:true,subtree:true});
    });
    assert.doesNotMatch(h.document.body.innerHTML,/token=fixture/);
    assert.equal(h.fetches.at(-1).args.credentials,'omit');
    assert.equal(h.fetches.at(-1).args.referrerPolicy,'no-referrer');
    assert.equal(h.fetches.at(-1).args.redirect,'error');
    return h.document.querySelector('audio');
  };
  const player=await preview();
  assert(player.controls&&!player.autoplay&&player.disableRemotePlayback);
  assert.equal(player.src,'blob:fixture/1');
  h.context.closeDialog();
  assert.deepEqual(closed,['pause','load']);
  assert.deepEqual(h.revoked,['blob:fixture/1']);
  assert(!player.isConnected);
  for(const [bytes,checksum,type,expected] of [
    [data,undefined,'audio/wav',/could not verify/],
    [data,digest('changed'),'audio/wav',/checksum changed/],
    [Buffer.alloc(12),digest(Buffer.alloc(12)),'audio/wav',/media format/],
    [Buffer.alloc(13),digest(data),'audio/wav',/size changed/],
    [data,digest(data),'text/html',/safely previewed/]
  ]){
    body=bytes;sha256=checksum;mime=type;
    assert.equal(await preview(),null);
    assert.match(h.document.body.textContent,expected);
    assert.equal(h.blobs.length,1);
    h.context.closeDialog();
  }
});
