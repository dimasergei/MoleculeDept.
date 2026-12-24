'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { fixture } = require('./helpers/admin-studio-work-fixture.cjs');
const { packageMacSetup } = require('../studio-build.cjs');
const { groups } = require('../scripts/build-studio-assets.cjs');
const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)); };
const model = 'fredrezones55/Qwen3.5-Uncensored-HauhauCS-Aggressive:9b';

test('Mac downloads keep the executable setup and removal actions separate', async t => {
  const out = await fsp.mkdtemp(path.join(require('node:os').tmpdir(), 'studio-mac-'));
  t.after(() => fsp.rm(out, {recursive:true,force:true}));
  await fsp.mkdir(path.join(out, 'downloads'));
  await packageMacSetup(root, out);
  for (const [archive, name] of [['pure-studio-mac.zip', 'PURE-Studio-Setup.command'],
    ['pure-studio-mac-remove.zip', 'PURE-Studio-Remove.command']]) {
    const zip = await require('jszip').loadAsync(await fsp.readFile(path.join(out, 'downloads', archive)));
    assert.deepEqual(Object.keys(zip.files), [name]);
    assert.equal(zip.files[name].unixPermissions, 0o100755);
    assert.equal(await zip.files[name].async('string'), read('downloads/'+name));
  }
  const setup = read('downloads/PURE-Studio-Setup.command');
  for (const term of ['127.0.0.1:11435','https://www.moleculedept.com','OLLAMA_NO_CLOUD -string 1','KeepAlive -bool true','/usr/bin/codesign','/usr/sbin/spctl',
    'SockNodeName -string 127.0.0.1', 'SockServiceName -integer 11436', 'umask 077', '/bin/chmod 600', 'health_created', 'health_started']) assert.ok(setup.includes(term));
  assert.doesNotMatch(setup,/\bsudo\b|0\.0\.0\.0|\bxattr\b/);
});

test('owner deep link, one-time setup, verified download, private query routing and reconnect with no extra download',async t => {
  const dom = new JSDOM(read('admin-studio.html'),{url:'https://www.moleculedept.com/admin-studio.html#local',runScripts:'outside-only',pretendToBeVisual:true});
  const { window:w } = dom, d=w.document, api=fixture(), seen=[], searches=[];
  t.after(()=>{ w.dispatchEvent(new w.Event('pagehide')); w.close(); });
  Object.assign(w,{TextDecoder,TextEncoder,Headers,AbortController,matchMedia:()=>({matches:true,addEventListener(){}})});
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
  let connected=false, downloaded=false;
  w.fetch=async (input, options={})=>{
    const url=new URL(input,w.location.href);
    const body=options.body ? JSON.parse(options.body):null;
    if(url.hostname==='127.0.0.1') {
      if (url.port === '11436') {
        assert.equal(url.pathname,'/v1/status');
        if (!connected) throw new w.TypeError('unavailable');
        const report = JSON.stringify({ version:1, status:'ready', freeBytes:117610000000 });
        return new Response(report, {headers:{'Content-Type':'application/json','Content-Length':String(report.length)}});
      }
      assert.equal(url.origin,'http://127.0.0.1:11435');
      seen.push(url.pathname);
      if(!connected) throw new w.TypeError('unavailable');
      const record=w.PureStudioLocalModels.find(x=>x.id===model);
      if(url.pathname==='/api/status')return Response.json({cloud:{disabled:true}});
      if(url.pathname==='/api/tags')return Response.json({models:downloaded ? [{name:model,size:record.bytes,digest:record.digest}] : []});
      if(url.pathname==='/api/show')return Response.json({model_info:{'general.architecture':'qwen35','qwen35.context_length':262144}});
      if(url.pathname==='/api/pull'){assert.equal(body.model,model);downloaded=true;return Response.json({status:'success'});}
      if(url.pathname==='/api/chat'){
        assert.equal(body.model,model);
        const decision = searches.length
          ? {action:'finish', arguments:'{}'}
          : {action:'web_search', arguments:JSON.stringify({query:'Toronto forecast'})};
        const content=body.format ? JSON.stringify(decision) : 'Sunshine [1]';
        return Response.json({model,done:true,message:{role:'assistant',content}});
      }
      assert.fail('unexpected local action');
    }
    if(url.searchParams.get('studio')==='local_search'){
      assert.equal(new Headers(options.headers).get('x-pure-admin-csrf'),'fixture');
      searches.push(body);
      return Response.json({sources:[{title:'Forecast',url:'https://weather.gc.ca/',snippet:'Sunny'}]});
    }
    return api.fetch(input,options);
  };
  w.eval(read('admin-auth.js'));await w.PureAdminAuth.ready();
  w.eval(read('admin-experience.js'));d.dispatchEvent(new w.Event('DOMContentLoaded'));
  for(const file of groups.js)w.eval(read(file));
  await settle();
  const btn = name => [...d.querySelectorAll('button')].find(el=>el.textContent===name);
  const local=()=>d.querySelector('.st-local');
  assert.equal(d.querySelector('#st-dialog-title').textContent,'On this Mac');
  assert.ok(local().textContent.includes(model));
  assert.equal(local().querySelector('a[download]').download,'pure-studio-mac.zip');
  assert.equal(seen.length,1);
  assert.equal(downloaded,false);
  connected=true;
  local().querySelector('[data-build="'+model+'"]').click();
  btn('Retry').click();await settle();
  assert.match(local().textContent,/Connected/);
  assert.match(local().textContent,/117.61 GB free/);
  assert.equal(downloaded,false);
  btn('Download 6.54 GB').click();await settle();
  assert.ok(downloaded);
  assert.match(local().textContent,/262,144 tokens/);
  assert.equal(local().querySelector('textarea'),null);
  btn('Select model').click();await settle();
  assert.equal(d.getElementById('st-dialog').open,false);
  assert.equal(local(),null);
  const box = d.getElementById('st-input');
  box.value='What is the weather today in Toronto?';box.dispatchEvent(new w.Event('input'));
  d.getElementById('st-send').click();await settle();
  assert.deepEqual(searches,[{query:'Toronto forecast'}]);
  assert.equal(d.querySelector('#st-messages .is-assistant .st-message-content').textContent,'Sunshine [1]');
  assert.equal(d.querySelector('#st-messages .st-local-sources a').href,'https://weather.gc.ca/');
  assert.equal(d.querySelector('#st-messages .st-local-source-details').open,false);
  assert.equal(local(),null);
  d.getElementById('st-workspace-open').click();
  btn('Local models').click(); await settle();
  assert.equal(d.getElementById('st-dialog-title').textContent,'On this Mac');
  d.getElementById('st-dialog-close').click();
  d.getElementById('st-model-open').click(); await settle();
  assert.equal(d.getElementById('st-dialog-title').textContent,'Models');
  assert.equal(d.querySelector('.st-local-open'),null);
  d.querySelector('[data-local-model="'+model+'"]').click();await settle();
  assert.equal(d.getElementById('st-dialog').open,false);
  assert.ok(d.getElementById('st-input'));
  assert.match(d.getElementById('st-messages').textContent,/Sunshine/);
  assert.equal(seen.filter(p=>p==='/api/pull').length,1);
  assert.equal(searches.length,1);
});
