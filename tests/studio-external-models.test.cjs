'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');
const { readFileSync } = require('node:fs');
const { compileFunction } = require('node:vm');
const { randomBytes } = require('node:crypto');
const owner = 'a'.repeat(64);
const key = 'key-for-fixture-only';
const setup = { name: 'Example', base_url: 'https://models.example.com/v1/', model: 'org/example:chat', api_key: key };
const messages = [{ role: 'system', content: 'Be brief' }, { role: 'user', content: 'Hello' }];
const runpodRoot = 'https://api.runpod.ai/v2/qwen3-32b-awq';
const runpod = {
  id:'external-764a9453-d3e3-4fd1-8ca0-b98bfbb98816:chat', runpod:true,
  name:'Qwen3 32B · RunPod', model:'Qwen/Qwen3-32B-AWQ', base_url:runpodRoot + '/openai/v1'
};
const runpodKey = 'fixture-runpod-owner-only', envKey = 'fixture-runpod-environment-only';
const runpodStatus = 'external_model_runpod_status', runpodUpdate = 'external_model_runpod';

// Exercise the real admin dispatcher, store, vault, DNS checks and HTTPS
// transport. Substitute session resolution and unrelated provider modules.
function dispatcher() {
  const path = require.resolve('../lib/admin-studio');
  const local = createRequire(path), mod = {};
  const stubs = {
    './admin-auth': { assertAdmin: async (req, deps) => deps.testActor, ownerHash: () => owner },
    './studio-connections': { PUBLIC_ACTIONS: new Set() }, './studio-devices': { PUBLIC_ACTIONS: new Set() },
    './studio-provider': {}, './studio-project-context': {}
  };
  compileFunction(readFileSync(path, 'utf8'), ['require', 'module'], { filename: path })(
    id => stubs[id] || local(id), mod
  );
  return mod.exports.handle;
}
const handle = dispatcher();
function fixture() {
  const requests = [], records = new Map();
  const f = {
    requests, records, reply: { data: [{ id: setup.model }] }, status: 200,
    health: { status:200, reply:{ data:[{id:runpod.model}] } },
    testActor: { method: 'session', actor_role: 'ADMIN', role: 'ADMIN', owner_hash: owner },
    env: { STUDIO_ENCRYPTION_KEY: randomBytes(32).toString('base64url') },
    lookup: async () => [{ address:'93.184.216.34', family:4 }],
    httpsRequest(url, options, done) {
      const req = new EventEmitter(), res = new EventEmitter();
      const entry = { url:url.href, ...options };
      requests.push(entry);
      req.destroy = res.destroy = () => {};
      req.write = buf => { entry.body = JSON.parse(buf.toString()); };
      req.end = () => queueMicrotask(() => {
        const response = entry.url === runpod.base_url + '/models' ? f.health : f;
        res.statusCode = response.status;
        res.headers = { 'content-type':'application/json', location:'https://other.example.com/redirect' };
        done(res);
        res.emit('data', Buffer.from(JSON.stringify(response.reply)));
        res.emit('end');
      });
      return req;
    },
    db: { async rpc(name, args) {
      assert.equal(args.p_actor_owner_hash, owner);
      assert.equal(args.p_namespace, 'job');
      const k = args.p_key;
      if (name === 'pure_admin_studio_record_list') {
        assert.equal(args.p_prefix, 'external-model:');
        return { data: [...records.values()].filter(row=>row.key.startsWith(args.p_prefix)) };
      }
      assert.match(k, /^external-model:[a-f0-9-]{36}$/);
      if (name === 'pure_admin_studio_record_get') return { data: records.get(k) || null };
      if (name === 'pure_admin_studio_record_delete') {
        assert.equal(records.get(k)?.version, args.p_expected_version);
        return { data: records.delete(k) };
      }
      assert.equal(name, 'pure_admin_studio_record_put');
      const old = records.get(k);
      if ((old?.version ?? null) !== args.p_expected_version) return {error:{code:'40001'}};
      const row = { key:k, version:(old?.version || 0)+1, value:args.p_value };
      records.set(k, row);
      return { data: row };
    } }
  };
  f.call = async (action, body, method = body === undefined ? 'GET' : 'POST') => {
    const req = Object.assign(new EventEmitter(), { url:'/?studio=' + action, method, body, headers:{ 'content-type':'application/json' } });
    const res = Object.assign(new EventEmitter(), {
      setHeader() {}, status(status) { this.code = status; return this; },
      json(data) { return { status:this.code, data }; }
    });
    const result = await handle(req, res, null, f);
    assert.equal(req.listenerCount('aborted'), 0);
    assert.equal(res.listenerCount('close'), 0);
    assert.ok(!JSON.stringify(result).includes(key));
    for (const token of [runpodKey,envKey]) {
      assert.ok(!JSON.stringify(result).includes(token), 'RunPod key leaked in a response');
      assert.ok(!JSON.stringify([...records.values()]).includes(token), 'RunPod key stored as plaintext');
    }
    return result;
  };
  f.add = async (input = setup) => {
    const result = await f.call('external_model_add', input);
    assert.equal(result.status, 200, JSON.stringify(result.data));
    return result.data.model;
  };
  return f;
}

test('save, test, chat, remove use one encrypted owner record and never generate during setup', async () => {
  const f = fixture();
  const model = await f.add();
  assert.match(model.id, /^external-[0-9a-f-]{36}:chat$/);
  assert.deepEqual(model, { id:model.id, name:setup.name, base_url:setup.base_url.slice(0,-1), model:setup.model });
  const [row] = f.records.values();
  assert.deepEqual(Object.keys(row.value), ['secret']);
  for (const field of Object.values(setup)) assert.equal(row.value.secret.includes(field), false);
  assert.deepEqual((await f.call('external_models')).data, { models:[model] });
  const { id } = model;
  assert.equal((await f.call('external_model_test', { id })).data.verified, true);
  f.reply = { data: [] };
  assert.equal((await f.call('external_model_test', { id })).data.verified, false);
  assert.equal(f.requests.length, 3);
  for (const req of f.requests) {
    assert.equal(req.method, 'GET');
    assert.equal(req.url, setup.base_url + 'models');
    assert.equal(req.headers.Authorization, 'Bearer ' + key);
    assert.equal(req.body, undefined);
  }
  f.reply = { choices:[{ message:{ content:'Hello!' } }], private:key };
  const chat = await f.call('external_model_chat', { id, messages, max_tokens:512 });
  assert.deepEqual(chat, { status:200, data:{ text:'Hello!' } });
  const sent = f.requests.at(-1);
  assert.equal(sent.method, 'POST');
  assert.equal(sent.url, setup.base_url + 'chat/completions');
  assert.equal(sent.headers.Authorization, 'Bearer ' + key);
  assert.deepEqual(sent.body, { model:setup.model, messages, stream:false, max_tokens:512 });
  assert.deepEqual((await f.call('external_model_remove', { id })).data, { removed:true });
  assert.equal(f.records.size, 0);
  assert.equal((await f.call('external_model_chat', { id, messages })).status, 404);
  assert.equal(f.requests.length, 4);
});

test('reject non-owner, legacy and impersonated sessions, wrong methods, unexpected fields and large requests', async () => {
  const f = fixture(), admin = f.testActor;
  for (const change of [{method:'legacy'}, {role:'TEAM'}, {actor_role:'TEAM'}, {impersonating:{}}, {owner_hash:'b'.repeat(64)}]) {
    f.testActor = { ...admin, ...change };
    assert.ok([401,403].includes((await f.call('external_model_add', setup)).status));
  }
  f.testActor = admin;
  assert.equal((await f.call('external_model_add')).status, 405);
  assert.equal((await f.call('external_models', {})).status, 405);
  assert.equal((await f.call('external_model_add', { ...setup, headers:{ Authorization:'n/a' } })).status, 400);
  assert.equal((await f.call('external_model_chat', { id:'foo', messages:['x'.repeat(132000)] })).status, 413);
  assert.equal(f.requests.length, 0);
  assert.equal(f.records.size, 0);
});

test('reject private targets, credential injection, unlisted models and redirects before storing anything', async () => {
  const f = fixture();
  for (const base_url of ['http://models.example.com', 'https://127.0.0.1', 'https://models.local', 'https://u:k@example.org',
    'https://example.org/?api_key=x', 'https://example.org:444/v1', 'https://example.org/#key', 'https://example.org/%2e%2e']) {
    assert.equal((await f.call('external_model_add', { ...setup, base_url })).status, 400);
  }
  assert.equal((await f.call('external_model_add', { ...setup, api_key:'test\r\nCookie: leaked' })).status, 400);
  const normal = f.lookup;
  f.lookup = async () => [...await normal(), { address:'169.254.169.254', family:4 }];
  assert.equal((await f.call('external_model_add', setup)).data.code, 'PRIVATE_ADDRESS');
  assert.equal(f.requests.length, 0);
  f.lookup = normal;
  f.reply = { data:[{id:'other'}], error:key };
  assert.equal((await f.call('external_model_add', setup)).data.code, 'MODEL_UNAVAILABLE');
  f.status = 307;
  assert.equal((await f.call('external_model_add', setup)).data.code, 'PROVIDER_REDIRECT');
  assert.equal(f.requests.length, 2);
  assert.equal(f.records.size, 0);
});

test('model requests are text-only, bounded and use the encrypted destination and key', async () => {
  const f = fixture();
  const { id } = await f.add();
  for (const invalid of [{messages:[]}, {messages:[{role:'tool', content:'run'}]}, {messages:[{...messages[0], tools:[]}]},
    {max_tokens:0}, {max_tokens:16385}, {model:'other'}, {api_key:'other'}, {base_url:'https://other.example.com'}, {confirm_runpod:true}]) {
    assert.equal((await f.call('external_model_chat', { id, messages, ...invalid })).status, 400);
  }
  assert.equal(f.requests.length, 1);
  for (const message of [{content:key}, {content:'no',tool_calls:[{}]}, {content:'x'.repeat(64001)}, {content:{text:'no'}}]) {
    f.reply = {choices:[{message}]};
    assert.equal((await f.call('external_model_chat', {id, messages})).status, 502);
  }
  f.reply = { error:key };
  f.status = 401;
  assert.equal((await f.call('external_model_chat', {id, messages})).data.code, 'PROVIDER_AUTH');
  f.status = 200;
  f.reply = { choices:[{ message:{content:'x'.repeat(1100000)} }] };
  assert.equal((await f.call('external_model_chat', {id, messages})).data.code, 'RESPONSE_TOO_LARGE');
  f.signal = AbortSignal.abort();
  assert.equal((await f.call('external_model_chat', {id, messages})).data.code, 'STOPPED');
});

test('root URLs default to /v1, keys are never inherited and records cannot be swapped', async () => {
  const f = fixture();
  f.env.OPENAI_API_KEY = key;
  const { id } = await f.add({ ...setup, base_url:'https://api.example.com', api_key:'' });
  assert.equal(f.requests[0].url, 'https://api.example.com/v1/models');
  assert.equal(f.requests[0].headers.Authorization, undefined);
  await f.add({ ...setup, base_url:'https://api.example.com/path/v1' });
  assert.equal(f.requests[1].url, 'https://api.example.com/path/v1/models');
  const [a,b] = f.records.values();
  a.value = b.value;
  assert.equal((await f.call('external_model_test', { id })).data.code, 'CONNECTION_KEY_CHANGED');
  assert.equal(f.requests.length, 2);
});

function checkHealth(request,token) {
  assert.equal(request.url,runpod.base_url + '/models');
  assert.equal(request.method,'GET');
  assert.equal(request.body,undefined);
  assert.equal(request.headers.Authorization,'Bearer ' + token);
}
const runpodRow = 'external-model:764a9453-d3e3-4fd1-8ca0-b98bfbb98816';
const setupRunpod = {enabled:true,version:0,api_key:runpodKey};
const runpodChat = {id:runpod.id,messages,max_tokens:512,confirm_runpod:true};

test('RunPod health and enabling expose only the fixed model, with no generation or provisioning', async () => {
  const f = fixture();
  assert.deepEqual(await f.call(runpodStatus),{status:200,data:{
    enabled:false,configured:false,saved:false,version:0,health:'missing'
  }});
  assert.equal((await f.call(runpodUpdate,{enabled:true,version:0})).status,400);
  assert.deepEqual((await f.call('external_models')).data.models,[]);
  assert.equal(f.requests.length,0);
  assert.equal(f.records.size,0);
  const enabled = {enabled:true,configured:true,saved:true,version:1,health:'ok'};
  assert.deepEqual(await f.call(runpodUpdate,setupRunpod),{status:200,data:enabled});
  const row = f.records.get(runpodRow);
  assert.equal(row.version,1);
  assert.match(row.value.secret,/^v1\./);
  assert.deepEqual((await f.call(runpodStatus)).data,enabled);
  assert.deepEqual((await f.call('external_models')).data.models,[runpod]);
  assert.equal((await f.call('external_model_test',{id:runpod.id})).data.verified,true);
  assert.equal(f.requests.length,3);
  for (const req of f.requests) checkHealth(req,runpodKey);
  assert.equal((await f.call('external_model_remove',{id:runpod.id})).status,409);
  assert.deepEqual((await f.call('external_models')).data.models,[runpod]);
});

test('RunPod chat needs explicit per-call consent and cannot override its destination or credentials', async () => {
  const f = fixture();
  assert.equal((await f.call(runpodUpdate,setupRunpod)).status,200);
  const before = f.requests.length;
  for (const patch of [{confirm_runpod:undefined},{confirm_runpod:false},{confirm_runpod:'true'},
    {base_url:'https://other.example.org/v1'},{model:'other'},{api_key:'wrong'},{headers:{}}]) {
    const response = await f.call('external_model_chat',{...runpodChat,...patch});
    assert.ok([400,403,409].includes(response.status),JSON.stringify(response));
  }
  assert.equal(f.requests.length,before);
  f.reply = {choices:[{message:{content:'<think>Internal</think>Verified reply'}}]};
  assert.deepEqual(await f.call('external_model_chat',runpodChat),{status:200,data:{text:'Verified reply'}});
  assert.equal(f.requests.length,before+1);
  const req = f.requests.at(-1);
  assert.equal(req.method,'POST');
  assert.equal(req.url,runpod.base_url + '/chat/completions');
  assert.equal(req.headers.Authorization,'Bearer ' + runpodKey);
  assert.deepEqual(req.body,{model:runpod.model,messages,max_tokens:512,stream:false});
  f.reply = {choices:[{message:{content:runpodKey}}]};
  assert.equal((await f.call('external_model_chat',runpodChat)).status,502);
  f.status = 401;
  f.reply = {error:runpodKey};
  assert.equal((await f.call('external_model_chat',runpodChat)).status,403);
  assert.equal(f.requests.length,before+3,'No automatic paid retries');
});

test('RunPod reads an environment key without persisting it and rejects failed or misleading health responses', async () => {
  const f = fixture();
  f.env.RUNPOD_API_KEY = envKey;
  const policy = {enabled:false,configured:true,saved:false,version:0,health:'ok'};
  assert.deepEqual((await f.call(runpodStatus)).data,policy);
  assert.deepEqual((await f.call('external_models')).data.models,[]);
  for (const [status,reply,health,code] of [
    [401,{error:envKey},'unauthorized',403], [403,{},'unauthorized',403],
    [307,{},'unavailable',502], [503,{error:envKey},'unavailable',502],
    [200,{unexpected:true},'unavailable',502],
    [200,{jobs:{inQueue:0},workers:{idle:1}},'unavailable',502],
    [200,{data:[{id:'Other/Qwen'}]},'unavailable',502]
  ]) {
    f.health = {status,reply};
    assert.deepEqual((await f.call(runpodStatus)).data,{...policy,health});
    assert.equal((await f.call(runpodUpdate,{enabled:true,version:0})).status,code);
    assert.equal(f.records.size,0);
  }
  f.health = {status:200,reply:{data:[{id:runpod.model}]}};
  assert.deepEqual((await f.call(runpodUpdate,{enabled:true,version:0})).data,{...policy,enabled:true,version:1});
  assert.ok(!f.records.get(runpodRow).value.secret);
  for (const req of f.requests) checkHealth(req,envKey);
});

test('RunPod rejects stale edits and disabling or forgetting never contacts the provider', async () => {
  const f = fixture();
  assert.equal((await f.call(runpodUpdate,setupRunpod)).status,200);
  const saved = f.records.get(runpodRow);
  assert.equal((await f.call(runpodUpdate,{enabled:false,version:0,forget:true})).status,409);
  assert.equal(f.records.get(runpodRow),saved);
  const before = f.requests.length;
  assert.deepEqual((await f.call(runpodUpdate,{enabled:false,version:1})).data,{
    enabled:false,configured:true,saved:true,version:2,health:'unavailable'
  });
  assert.deepEqual((await f.call('external_models')).data.models,[]);
  const attempt = await f.call('external_model_chat',runpodChat);
  assert.equal(attempt.status,409);
  assert.equal(f.requests.length,before);
  assert.equal((await f.call(runpodUpdate,{enabled:true,version:2})).status,200);
  checkHealth(f.requests.at(-1),runpodKey);
  const after = f.requests.length;
  assert.deepEqual((await f.call(runpodUpdate,{enabled:false,version:3,forget:true})).data,{
    enabled:false,configured:false,saved:false,version:4,health:'missing'
  });
  assert.ok(!f.records.get(runpodRow).value.secret);
  assert.equal((await f.call(runpodStatus)).data.health,'missing');
  assert.equal(f.requests.length,after);
});

test('RunPod status and toggles reject non-owner access, wrong methods and user-supplied endpoints', async () => {
  const f = fixture(), admin = f.testActor;
  f.env.RUNPOD_API_KEY = envKey;
  for (const change of [{method:'legacy'},{role:'TEAM'},{actor_role:'TEAM'},{impersonating:{}},{owner_hash:'b'.repeat(64)}]) {
    f.testActor = {...admin,...change};
    assert.ok([401,403].includes((await f.call(runpodStatus)).status));
    assert.ok([401,403].includes((await f.call(runpodUpdate,setupRunpod)).status));
  }
  f.testActor = admin;
  assert.equal((await f.call(runpodStatus,{})).status,405);
  assert.equal((await f.call(runpodUpdate)).status,405);
  for (const patch of [{version:-1},{version:'0'},{enabled:1},{enabled:'yes'},{forget:true},
    {base_url:'https://other.example.org'},{api_key:'test\r\nCookie: bad'},{model:'new-model'}]) {
    assert.equal((await f.call(runpodUpdate,{...setupRunpod,...patch})).status,400);
  }
  assert.equal(f.requests.length,0);
  assert.equal(f.records.size,0);
});

test('a concurrent disable wins over a RunPod enable still checking health', async () => {
  const f = fixture();
  assert.equal((await f.call(runpodUpdate,setupRunpod)).status,200);
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  const lookup = f.lookup;
  let notify;
  const started = new Promise(resolve => { notify = resolve; });
  f.lookup = async (...args) => { notify(); await waiting; return lookup(...args); };
  const enabling = f.call(runpodUpdate,{enabled:true,version:1});
  await started;
  const disabled = await f.call(runpodUpdate,{enabled:false,version:1});
  release();
  assert.equal(disabled.status,200);
  assert.equal((await enabling).status,409);
  assert.deepEqual((await f.call('external_models')).data.models,[]);
  assert.equal(f.records.get(runpodRow).version,2);
});

test('RunPod never falls back to another key when the saved secret cannot be opened', async () => {
  const f = fixture();
  f.env.RUNPOD_API_KEY = envKey;
  assert.equal((await f.call(runpodUpdate,setupRunpod)).status,200);
  checkHealth(f.requests[0],runpodKey);
  f.env.STUDIO_ENCRYPTION_KEY = randomBytes(32).toString('base64url');
  assert.equal((await f.call(runpodStatus)).data.health,'unavailable');
  assert.equal((await f.call('external_model_chat',runpodChat)).status,409);
  const reset = await f.call(runpodUpdate,{version:1,enabled:false,forget:true});
  assert.deepEqual(reset.data,{version:2,enabled:false,saved:false,configured:true,health:'unavailable'});
  assert.equal(f.requests.length,1);
  assert.equal((await f.call(runpodStatus)).data.health,'ok');
  checkHealth(f.requests.at(-1),envKey);
});
