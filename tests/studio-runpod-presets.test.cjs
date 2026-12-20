'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { presets, provision, verify, setReady } = require('../lib/studio-runpod-presets');

const key = 'fixture-only-api-key';
const id = '4m7x2k9q';
const supported = presets.filter(p => !p.unsupported);
const preset = supported.find(p => p.count === 1);
const list = (endpoints = [], nextCursor = null) => ({
  endpoints, pagination: { nextCursor, hasNextPage: nextCursor !== null }
});

// Only the DNS and HTTPS socket are substituted. All requests pass through
// the production transport, including its redirect and abort protections.
function fixture() {
  const f = {
    actor: { owner_hash:'1'.repeat(64) }, calls: [], lookup: async () => [{ address:'93.184.216.34' }],
    reply(call) {
      if (call.method === 'POST') {
        f.endpoint = { ...call.body, id, args:'', cmd:[], entrypoint:[], registry:null, ports:[],
          networkVolumes:[], mounts:{ network:[], global:[], external:[] },
          gpu:{ ...call.body.gpu, allowedCudaVersions:[], minCudaVersion:null },
          workers:{ initTimeout:null, ...call.body.workers },
          requestUrls:{ run:'https://ignore.example.com/' } };
        return [201, f.endpoint];
      }
      if (call.method === 'PATCH') {
        f.endpoint = { ...f.endpoint, workers:{ ...f.endpoint.workers, ...call.body.workers } };
        return [200, f.endpoint];
      }
      return [200, call.url.pathname.endsWith('/' + id) ? f.endpoint : list(f.endpoint ? [f.endpoint] : [])];
    },
    httpsRequest(url, { method, headers }, done) {
      const req = new EventEmitter(), res = new EventEmitter(), call = { url, method, headers };
      f.calls.push(call);
      req.destroy = res.destroy = () => {};
      req.write = bytes => { call.body = JSON.parse(bytes.toString()); };
      req.end = () => queueMicrotask(() => {
        const [status, data] = f.reply(call);
        res.statusCode = status;
        res.headers = { 'content-type':'application/json', location:'https://ignore.example.com/' };
        done(res);
        res.emit('data', Buffer.from(JSON.stringify(data)));
        res.emit('end');
      });
      return req;
    }
  };
  return f;
}

test('catalog creates only parked queue endpoints on the fixed v2 control plane', async () => {
  assert.equal(supported.length,13);
  const names = new Set();
  for (const p of supported) {
    const f = fixture();
    const forged = { ...p, model:'other/repo', image:'other:latest', count:99, env:{ TRUST_REMOTE_CODE:'true' } };
    assert.equal(await provision(forged, key, f), id);
    assert.deepEqual(f.calls.map(c => c.method), ['GET', 'POST']);
    for (const call of f.calls) {
      assert.equal(call.url.origin + call.url.pathname, 'https://api.runpod.io/v2/serverless');
      assert.equal(call.headers.Authorization, 'Bearer ' + key);
      assert.ok(!call.url.href.includes(key));
    }
    const { headers, body } = f.calls[1];
    assert.equal(headers['Idempotency-Key'], body.name);
    assert.match(body.name, /^pure-studio-[a-z0-9-]{1,64}$/);
    names.add(body.name);
    assert.ok(!JSON.stringify(body).includes(key));
    assert.ok(!JSON.stringify(body).includes(f.actor.owner_hash));
    assert.deepEqual(Object.keys(body).sort(), ['disk','env','flashboot','gpu','image','name','scaling','type','workers']);
    assert.equal(body.image, p.asyncJob ? 'runpod/worker-v1-vllm:v2.33.0' : 'runpod/worker-v1-vllm:v2.30.3');
    assert.equal(body.type, 'QUEUE');
    assert.equal(body.disk, p.disk);
    assert.deepEqual(body.gpu, { count:p.count, pools:p.pools });
    assert.deepEqual(body.workers, { min:0, max:0, idleTimeout:5, ...(p.asyncJob && {initTimeout:5400}) });
    assert.deepEqual(body.scaling, { type:'QUEUE_DELAY', queueDelay:1 });
    assert.equal(body.flashboot, 'OFF');
    assert.equal(body.env.MODEL_NAME, p.model);
    const isKimi = p.model==='OBLITERATUS/Kimi-K3.1-Pro-OBLITERATED';
    assert.equal(body.env.TRUST_REMOTE_CODE, String(isKimi));
    assert.equal(body.env.LOAD_FORMAT, isKimi?'fastsafetensors':'safetensors');
    assert.equal(body.env.HF_TOKEN, undefined);
    assert.equal(body.env.TENSOR_PARALLEL_SIZE, String(p.count));
    assert.equal(body.env.MAX_MODEL_LEN, String(p.maxModelLen));
    assert.equal(body.env.IGNORE_PATTERNS, p.ignorePatterns);
    assert.equal(body.env.TOKENIZER_MODE, p.tokenizerMode);
    if(!p.asyncJob)assert.equal(body.env.VLLM_EXTRA_ARGS, p.engramGpu ? '--engram-config.cpu_offload false' : undefined);
  }
  assert.equal(names.size, supported.length);
});

test('the two large checkpoints require an intact pinned configuration and a full B300 node',async()=>{
  const big=supported.filter(p=>p.asyncJob);
  assert.equal(big.length,2);
  for (const p of big) {
    const f=fixture();
    await provision(p,key,f);
    const {env,gpu,workers,disk}=f.endpoint;
    assert.deepEqual(gpu.pools,['BLACKWELL_288']);
    assert.equal(gpu.count,8);
    assert.ok(disk>=1800);
    assert.ok(env.VLLM_EXTRA_ARGS.includes('--revision '+p.revision+' --tokenizer-revision '+p.revision));
    if(p.runtime==='kimi_k3'){
      assert.match(env.VLLM_EXTRA_ARGS,/--code-revision 4d687428531a912639d702e57cdee2da3a15f0ca --disable-flashinfer-autotune/);
    }else{
      assert.equal(env.DTYPE,'bfloat16');
      assert.equal(env.TOKENIZER_MODE,'deepseek_v41');
      assert.match(env.VLLM_EXTRA_ARGS,/"model_type":"deepseek_v41"/);
    }
    assert.equal(await setReady(p,id,key,f,true),id);
    assert.equal(await verify(p,id,key,f),id);
    assert.equal(await setReady(p,id,key,f,false),id);
    assert.equal(f.endpoint.workers.max,0);
    assert.equal(f.endpoint.workers.initTimeout,workers.initTimeout);
    f.endpoint.env.VLLM_EXTRA_ARGS='';
    await assert.rejects(setReady(p,id,key,f,true),{code:'RUNPOD_CONFLICT'});
  }
});

test('unknown, unsupported, canceled and unauthenticated requests never reach RunPod', async () => {
  const f = fixture();
  await assert.rejects(provision({ ...preset, id:'unknown' }, key, f), { code:'INVALID_MODEL' });
  for (const p of presets.filter(p => p.unsupported)) {
    await assert.rejects(provision({ ...p, unsupported:null }, key, f), { code:'UNSUPPORTED_MODEL', message:p.unsupported });
  }
  for (const bad of ['', 'a\nb', 'Bearer ' + key]) await assert.rejects(provision(preset, bad, f), { code:'RUNPOD_KEY_REQUIRED' });
  for (const bad of ['../other', 'abc?redirect=true', 'https://other.example.com/', null]) {
    await assert.rejects(verify(preset, bad, key, f), { code:'PROVIDER_RESPONSE' });
    await assert.rejects(setReady(preset, bad, key, f, true), { code:'PROVIDER_RESPONSE' });
  }
  await assert.rejects(setReady(preset, id, key, f, 'true'), { code:'INVALID_REQUEST' });
  await assert.rejects(provision(preset, key, { ...f, signal:AbortSignal.abort() }), { code:'STOPPED' });
  assert.equal(f.calls.length, 0);
});

test('concurrent creation is coalesced and retries remain idempotent across key rotations', async () => {
  const f = fixture();
  const ids = await Promise.all(Array.from({length:8}, () => provision(preset, key, f)));
  assert.deepEqual(ids, Array(8).fill(id));
  assert.equal(f.calls.length, 2);
  assert.equal(await provision(preset, 'rotated-key', f), id);
  assert.equal(f.calls.length, 3);
  const retry = fixture();
  await provision(preset, 'rotated-key', retry);
  assert.deepEqual(retry.calls[1].body, f.calls[1].body);
  assert.equal(retry.calls[1].headers['Idempotency-Key'], f.calls[1].headers['Idempotency-Key']);
  const other = fixture();
  other.actor.owner_hash = '2'.repeat(64);
  await provision(preset, key, other);
  assert.notEqual(other.endpoint.name, f.endpoint.name);
});

test('paginated discovery tolerates equivalent defaults, fails closed on duplicates and cursor loops', async () => {
  const f = fixture();
  await provision(preset, key, f);
  const entry = f.endpoint;
  delete entry.gpu.count;
  entry.gpu.pools.reverse();
  entry.image = 'docker.io/' + entry.image;
  entry.mounts = null;
  const cursor = 'A/B+2?&limit=7=';
  f.reply = call => [200, call.url.searchParams.has('cursor') ? list([entry]) : list([{name:'unrelated'}], cursor)];
  assert.equal(await provision(preset, key, f), id);
  assert.equal(f.calls.at(-1).url.searchParams.get('cursor'), cursor);
  assert.equal(f.calls.at(-1).url.searchParams.get('limit'), '100');
  f.reply = () => [200, list([entry, { ...entry, id:'duplicate' }])];
  await assert.rejects(provision(preset, key, f), { code:'RUNPOD_CONFLICT' });
  f.reply = () => [200, list([], cursor)];
  await assert.rejects(provision(preset, key, f), { code:'PROVIDER_RESPONSE' });
  f.reply = () => [200, { endpoints:[] }];
  await assert.rejects(provision(preset, key, f), { code:'PROVIDER_RESPONSE' });
  assert.equal(f.calls.filter(c => c.method === 'POST').length, 1);
});

test('a compact create response requires a read-only config check, and saved endpoints are checked again before use', async () => {
  const f = fixture(), original = f.reply;
  f.reply = call => {
    const pair = original(call);
    return call.method === 'POST' ? [201, {id}] : pair;
  };
  assert.equal(await provision(preset, key, f), id);
  await assert.rejects(verify(preset, id, key, f), { code:'RUNPOD_CONFLICT' });
  assert.deepEqual(f.calls.slice(2).map(c => [c.method, c.url.href]), Array(2).fill(['GET', 'https://api.runpod.io/v2/serverless/' + id]));
  const e = f.endpoint;
  for (const patch of [
    {id:'other'}, {type:'LOAD_BALANCER'}, {image:'other:latest'}, {cmd:['unexpected']},
    {env:{...e.env, MODEL_NAME:'other/repo'}}, {env:{...e.env, TRUST_REMOTE_CODE:'true'}},
    {env:{...e.env, EXTRA:key}}, {mounts:{network:[{volumeId:'unwanted'}]}}, {networkVolumes:['other']},
    {gpu:{...e.gpu, count:8}}, {gpu:{...e.gpu, pools:['other']}}, {flashboot:'FLASHBOOT'},
    {workers:{...e.workers, min:1}}, {workers:{...e.workers, max:2}}, {workers:{...e.workers, idleTimeout:600}}
  ]) {
    f.endpoint = { ...e, ...patch };
    await assert.rejects(verify(preset, id, key, f), { code:'RUNPOD_CONFLICT' });
    await assert.rejects(setReady(preset, id, key, f, true), { code:'RUNPOD_CONFLICT' });
    await assert.rejects(setReady(preset, id, key, f, false), { code:'RUNPOD_CONFLICT' });
    if (!patch.id) await assert.rejects(provision(preset, key, f), { code:'RUNPOD_CONFLICT' });
  }
  assert.equal(f.calls.filter(c => c.method === 'PATCH').length, 0);
  assert.equal(f.calls.filter(c => c.method === 'POST').length, 1);
});

test('only a verified ready endpoint passes paid-use checks and transitions patch worker settings alone', async () => {
  const f = fixture();
  await provision(preset, key, f);
  assert.equal(await setReady(preset, id, key, f, false), id);
  assert.equal(await setReady(preset, id, key, f, true), id);
  assert.equal(await verify(preset, id, key, f), id);
  assert.equal(await setReady(preset, id, key, f, true), id);
  await assert.rejects(provision(preset, key, f), { code:'RUNPOD_CONFLICT' });
  assert.equal(await setReady(preset, id, key, f, false), id);
  await assert.rejects(verify(preset, id, key, f), { code:'RUNPOD_CONFLICT' });
  const patches = f.calls.filter(c => c.method === 'PATCH');
  assert.deepEqual(patches.map(c => c.body), [1,0].map(max => ({ workers:{min:0, max, idleTimeout:5} })));
  for (const call of patches) {
    assert.equal(call.url.href, 'https://api.runpod.io/v2/serverless/' + id);
    assert.equal(call.headers.Authorization, 'Bearer ' + key);
    assert.equal(call.headers['Idempotency-Key'], undefined);
    assert.equal(f.calls[f.calls.indexOf(call) - 1].method, 'GET');
  }
});

test('id-only PATCH responses require readback, and contradictory results never pass', async () => {
  const f = fixture(), original = f.reply;
  await provision(preset, key, f);
  f.reply = call => {
    const result = original(call);
    return call.method === 'PATCH' ? [200, {id}] : result;
  };
  assert.equal(await setReady(preset, id, key, f, true), id);
  assert.deepEqual(f.calls.slice(-3).map(c => c.method), ['GET', 'PATCH', 'GET']);
  for (const response of [{id}, {id:'different'}, { ...f.endpoint },
    { ...f.endpoint, workers:{min:0,max:0,idleTimeout:5}, env:{MODEL_NAME:'other'} }]) {
    f.reply = call => call.method === 'PATCH' ? [200, response] : original(call);
    await assert.rejects(setReady(preset, id, key, f, false), { code:'RUNPOD_CONFLICT' });
  }
});

test('creation must confirm parked settings and PATCH quota failures give safe, actionable errors', async () => {
  const f = fixture(), original = f.reply;
  f.reply = call => {
    const [status, body] = original(call);
    if (call.method === 'POST') body.workers.max = 1;
    return [status, body];
  };
  await assert.rejects(provision(preset, key, f), { code:'RUNPOD_CONFLICT' });
  f.endpoint.workers.max = 0;
  for (const [status, detail, code] of [
    [409, 'MAX_WORKERS_LIMIT_EXCEEDED', 'RUNPOD_WORKER_LIMIT'],
    [422, 'Account worker quota reached', 'RUNPOD_WORKER_LIMIT'],
    [403, 'Access denied', 'PROVIDER_AUTH'],
    [302, 'Redirect', 'PROVIDER_RESPONSE']
  ]) {
    f.reply = call => call.method === 'PATCH' ? [status, { detail:detail + ' ' + key + ' https://sensitive.example.com/' }] : original(call);
    await assert.rejects(setReady(preset, id, key, f, true), error => {
      assert.equal(error.code, code);
      assert.equal(error.studioSafe, true);
      if (code === 'RUNPOD_WORKER_LIMIT') assert.match(error.message, /Pause another model/);
      assert.doesNotMatch(error.message, /fixture-only|sensitive|https:/);
      return true;
    });
  }
  assert.equal(f.endpoint.workers.max, 0);
});

test('rejects unsafe create responses and never follows a provider redirect or relays credentials', async () => {
  for (const [phase, status, expected] of [
    ['GET', 401, /API key/], ['GET', 403, /read permission/], ['POST', 403, /write permission/],
    ['POST', 422, /GPU selection/], ['POST', 409, /limits/], ['GET', 429, /rate limiting/],
    ['GET', 302, /could not confirm/], ['POST', 500, /could not confirm/], ['POST', 201, /incomplete/]
  ]) {
    const f = fixture();
    f.reply = call => call.method === phase
      ? [status, { id:'../unsafe', detail:'invalid gpu pool ' + key + ' https://sensitive.example.com/' }]
      : [200, list()];
    await assert.rejects(provision(preset, key, f), error => {
      assert.equal(error.studioSafe, true);
      assert.match(error.message, expected);
      assert.doesNotMatch(error.message, /fixture-only|sensitive|https:|unsafe/);
      return true;
    });
    assert.equal(f.calls.length, phase === 'GET' ? 1 : 2);
  }
});
