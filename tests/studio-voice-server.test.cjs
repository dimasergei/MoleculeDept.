'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { EventEmitter } = require('node:events'), { createHmac } = require('node:crypto');
const studio = require('../lib/admin-studio'), voice = require('../lib/studio-voice'), auth = require('../lib/admin-auth');
const env = { SITE_URL: 'https://www.moleculedept.com', ADMIN_AUTH_EMAIL: 'owner@example.test', ADMIN_AUTH_SIGNING_SECRET: 'voice-test-signing-secret-'.repeat(3), ADMIN_ORDERS_PASSWORD: 'voice-test-legacy-password-'.repeat(3), VENICE_API_KEY: 'synthetic-private-voice-credential' };
const token = 'v'.repeat(43), signing = createHmac('sha256', env.ADMIN_AUTH_SIGNING_SECRET).update('PURE admin authentication v1').digest();
const sessionHash = createHmac('sha256', signing).update('session-v2\n' + token).digest('hex');
const csrf = createHmac('sha256', signing).update('csrf\n' + token).digest('base64url');
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
// Two samples of sound with a chunk in between, and the made-up lengths a streaming server writes.
function sound(pcm = Buffer.from([0, 1, 2, 3, 4, 5]), rate = 24000) {
  const head = Buffer.alloc(36), list = Buffer.from('LIST\x04\0\0\0abcd', 'latin1'), data = Buffer.from('data\xff\xff\xff\xff', 'latin1');
  head.write('RIFF', 0); head.writeUInt32LE(0xffffffff, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  return Buffer.concat([head, list, data, pcm]);
}
// Behaves like fetch: it ends with an error when the request is given up.
const silent = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
function fixture(options = {}) {
  const state = { speech: [], calls: [], requests: [], role: 'ADMIN', acting: false };
  const fetchImpl = async (url, init) => { state.speech.push({ url, ...init }); return options.respond ? options.respond(init.signal, state) : new Response(sound()); };
  const db = { async rpc(name, args) {
    state.calls.push({ name, args });
    if(name==='pure_admin_studio_service_begin')return options.rejectBudget?{error:{code:'PST01'}}:
      {data:{id:require('node:crypto').randomUUID(),basis:'reserved'}};
    if(name==='pure_admin_studio_service_end')return {data:{accepted:true,overrun:false}};
    assert.equal(name, 'pure_admin_resolve_workspace_session');
    return { data: args.p_session_hash === sessionHash ? [{ expires_at: new Date(Date.now() + 60000).toISOString(), owner_hash: auth.ownerHash(env), username: 'owner_test', role: state.role,
      ...(state.acting ? { acting_as_id: '11111111-1111-4111-8111-111111111111', acting_as_owner_hash: 'b'.repeat(64), acting_as_username: 'team_test' } : {}) }] : [] };
  } };
  return { state, deps: { env: { ...env, ...options.env }, db, fetchImpl, voiceLimits: new Map(), ...options.deps } };
}
function reviewed(patch={}){
  const {randomUUID}=require('node:crypto');
  return {text:'The orders are ready.',allow_paid:true,session_id:randomUUID(),request_id:randomUUID(),
    model:voice.MODEL,maximum_usd:0.01,session_usd:0.25,...patch};
}
async function call(f, body = reviewed(), options = {}) {
  const action = options.action || 'voice_speech';
  const req = Object.assign(new EventEmitter(), { method: options.method || 'POST', url: '/api/customer-config?studio=' + action, body,
    headers: { cookie: '__Host-pure_admin=' + token, origin: env.SITE_URL, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'x-pure-admin-csrf': csrf, ...options.headers } });
  const res = Object.assign(new EventEmitter(), { statusCode: 200, headers: {}, writableEnded: false, destroyed: false,
    status(value) { this.statusCode = value; return this; }, setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    json(value) { this.body = value; this.writableEnded = true; return this; }, end(value) { this.buffer = value; this.writableEnded = true; return this; } });
  f.state.requests.push({ req, res }); options.prepare?.(req, res);
  await studio.handle(req, res, new URL(req.url, env.SITE_URL).searchParams, f.deps);
  const publicValue = JSON.stringify({ body: res.body, headers: res.headers });
  for (const secret of [env.VENICE_API_KEY, env.ADMIN_AUTH_SIGNING_SECRET, env.ADMIN_ORDERS_PASSWORD, token, 'raw-provider-detail']) assert.ok(!publicValue.includes(secret), 'private material stays out of public errors');
  return { req, res };
}
test('natural speech uses the fixed Venice voice from the server and returns a WAV with true lengths', async () => {
  const f = fixture(), { res } = await call(f); assert.equal(res.statusCode, 200); assert.equal(f.state.speech.length, 1);
  const [sent] = f.state.speech; assert.equal(sent.url, 'https://api.venice.ai/api/v1/audio/speech'); assert.equal(sent.method, 'POST'); assert.equal(sent.redirect, 'error');
  assert.equal(sent.headers.Authorization, 'Bearer ' + env.VENICE_API_KEY);
  assert.deepEqual(JSON.parse(sent.body), { model: 'tts-kokoro', voice: 'am_michael', input: 'The orders are ready.', response_format: 'wav', streaming: false });
  assert.equal(res.headers['content-type'], 'audio/wav'); assert.match(res.headers['cache-control'], /private, no-store/);
  assert.equal(res.headers['content-length'], '50'); assert.equal(res.buffer.subarray(0, 4).toString(), 'RIFF'); assert.equal(res.buffer.readUInt32LE(4), 42); assert.equal(res.buffer.readUInt32LE(24), 24000);
  assert.equal(res.buffer.readUInt32LE(40), 6); assert.deepEqual(res.buffer.subarray(44), Buffer.from([0, 1, 2, 3, 4, 5]));
});
test('anonymous, legacy-password, TEAM and impersonated requests cannot reach paid voice', async () => {
  for (const option of [{ headers: { cookie: '' } }, { headers: { cookie: '', 'x-admin-password': env.ADMIN_ORDERS_PASSWORD } }, { role: 'TEAM' }, { acting: true }]) {
    const f = fixture(); if (option.role) f.state.role = option.role; if (option.acting) f.state.acting = true;
    const { res } = await call(f, undefined, option); assert.ok([401, 403].includes(res.statusCode)); assert.equal(f.state.speech.length, 0);
  }
});
test('cross-origin and missing or invalid CSRF are rejected before synthesis', async () => {
  for (const headers of [{ origin: 'https://attacker.example' }, { 'sec-fetch-site': 'cross-site' }, { 'x-pure-admin-csrf': '' }, { 'x-pure-admin-csrf': 'wrong' }]) {
    const f = fixture(), { res } = await call(f, undefined, { headers }); assert.equal(res.statusCode, 403); assert.equal(f.state.speech.length, 0);
  }
});
test('voice status is authenticated and reports missing credentials without provider calls', async () => {
  const f = fixture({ env: { VENICE_API_KEY: '' } }), { res } = await call(f, undefined, { action: 'voice_status', method: 'GET' });
  assert.equal(res.statusCode, 200); assert.equal(res.body.state, 'needs_connection'); assert.equal(f.state.speech.length, 0);
  const denied = await call(f, undefined, { action: 'voice_status', method: 'GET', headers: { cookie: '' } }); assert.equal(denied.res.statusCode, 401);
});
test('missing Venice credentials do not fall back to a chat provider or browser voice', async () => {
  const f = fixture({ env: { VENICE_API_KEY: '' } }), { res } = await call(f); assert.equal(res.statusCode, 503); assert.equal(res.body.code, 'VOICE_NOT_CONFIGURED'); assert.equal(f.state.speech.length, 0);
});
test('input limits, JSON type, controls, extra fields and method are enforced before network use', async () => {
  for (const [body, options, status] of [[{ text: 'a'.repeat(voice.MAX_TEXT + 1) }, {}, 400], [{ text: 'a'.repeat(9000) }, {}, 413], [{ text: '' }, {}, 400], [{ text: 'hello\u0000' }, {}, 400], [{ text: 'hello', voice: 'custom' }, {}, 400], ['{bad', {}, 400], [[], {}, 400], [{ text: 'hello' }, { headers: { 'content-type': 'text/plain' } }, 415], [{ text: 'hello' }, { method: 'GET' }, 405]]) {
    const f = fixture(), { res } = await call(f, body, options); assert.equal(res.statusCode, status); assert.equal(f.state.speech.length, 0);
  }
});
test('provider errors are explained without repeating what the provider said', async () => {
  for (const [status, expected, answer] of [[401, 'VOICE_CONNECTION', 503], [404, 'VOICE_ACCESS', 503], [402, 'VOICE_CREDITS', 503], [429, 'VOICE_BUSY', 429], [500, 'VOICE_UNAVAILABLE', 503]]) {
    const f = fixture({ respond: () => Response.json({ error: env.VENICE_API_KEY + ' raw-provider-detail' }, { status }) }), { res } = await call(f);
    assert.equal(res.body.code, expected); assert.equal(res.statusCode, answer); if (status === 429) assert.equal(res.headers['retry-after'], '5');
  }
  const f = fixture({ respond: () => { throw Error('raw-provider-detail'); } }); assert.equal((await call(f)).res.body.code, 'VOICE_UNAVAILABLE');
});
test('empty, damaged, stereo, foreign and overlong provider output never becomes audio', async () => {
  const stereo = sound(); stereo.writeUInt16LE(2, 22);
  for (const bytes of [Buffer.alloc(0), Buffer.from('<script>'.repeat(20)), Buffer.from('{"error":"raw-provider-detail"}'), sound(Buffer.alloc(0)), sound(Buffer.alloc(3)), stereo, sound(undefined, 7), sound(Buffer.alloc(voice.MAX_AUDIO + 2)), Buffer.alloc(voice.MAX_AUDIO + 9000)]) {
    const f = fixture({ respond: () => new Response(bytes) }), { res } = await call(f); assert.equal(res.statusCode, 503); assert.equal(res.buffer, undefined);
  }
});
test('client disconnection cancels generation and releases the concurrency reservation', async () => {
  const f = fixture({ respond: (signal, state) => { queueMicrotask(() => { state.requests[0].res.destroyed = true; state.requests[0].res.emit('close'); }); return silent(signal); } });
  const { res, req } = await call(f); assert.equal(res.buffer, undefined); assert.equal(res.body, undefined); assert.equal(f.state.speech[0].signal.aborted, true);
  assert.equal(f.deps.voiceLimits.get(auth.ownerHash(env)).active, 0);
  assert.equal(req.listenerCount('aborted'), 0); assert.equal(res.listenerCount('close'), 0);
});
test('a normal request close after the POST body does not abort audio generation', async () => {
  const f = fixture({ respond: (signal, state) => { state.requests[0].req.emit('close'); assert.equal(signal.aborted, false); return new Response(sound()); } });
  const { res } = await call(f); assert.equal(res.statusCode, 200); assert.ok(Buffer.isBuffer(res.buffer));
});
test('the deadline bounds a silent provider and returns a recoverable error', async t => {
  const keepAlive = setTimeout(() => {}, 1000); t.after(() => clearTimeout(keepAlive));
  const f = fixture({ respond: silent, deps: { voiceTimeoutMs: 5 } }), { res } = await call(f);
  assert.equal(res.statusCode, 504); assert.equal(res.body.code, 'VOICE_TIMEOUT'); assert.equal(f.deps.voiceLimits.get(auth.ownerHash(env)).active, 0);
});
test('only two concurrent private voice requests are admitted and rate limits precede provider calls', async () => {
  const f = fixture({ respond: silent }); const first = call(f), second = call(f); await settle();
  assert.equal(f.state.speech.length, 2); const third = await call(f); assert.equal(third.res.statusCode, 429); assert.equal(f.state.speech.length, 2);
  for (const { req } of f.state.requests.slice(0, 2)) req.emit('aborted'); await Promise.all([first, second]);
  assert.equal(f.deps.voiceLimits.get(auth.ownerHash(env)).active, 0);
  f.deps.voiceLimits.set(auth.ownerHash(env), { started: Date.now(), count: 24, active: 0 }); const limited = await call(f);
  assert.equal(limited.res.statusCode, 429); assert.equal(f.state.speech.length, 2);
});

test('configured natural playback requires this model, a fresh ID and a bounded paid session',async()=>{
  for(const data of [{text:'A regular passage.'},reviewed({allow_paid:false}),reviewed({session_id:null}),
    reviewed({request_id:'wrong'}),reviewed({model:'other'}),reviewed({maximum_usd:0.16}),
    reviewed({session_usd:0.009}),reviewed({session_usd:1.003}),reviewed({session_usd:101})]){
    const f=fixture(),{res}=await call(f,data);
    assert.equal(res.statusCode,409);
    assert.equal(res.body.code,'VOICE_REVIEW');
    assert.equal(f.state.speech.length,0);
    assert.equal(f.state.calls.some(c=>c.name.endsWith('service_begin')),false);
  }
  const f=fixture({rejectBudget:true});
  const {res}=await call(f);
  assert.equal(res.body.code,'VOICE_LIMIT');
  assert.equal(f.state.speech.length,0);
  assert.equal(f.deps.voiceLimits.get(auth.ownerHash(env)).active,0);
});

test('natural voice reserves before dispatch and records an estimated cost from the length of the text',async()=>{
  const f=fixture({respond:()=>{
    assert.equal(f.state.calls.at(-1).name,'pure_admin_studio_service_begin');
    return new Response(sound());
  }});
  const body=reviewed({text:'The orders are ready. '.repeat(20).trim()});
  const {res}=await call(f,body);
  assert.equal(res.statusCode,200);
  const charges=f.state.calls.filter(c=>c.name.includes('service_')).map(c=>c.args);
  assert.equal(charges[0].p_reserve_usd,0.01);
  assert.equal(charges[0].p_authorized_usd,0.25);
  assert.equal(charges[1].p_basis,'estimate');
  assert.equal(charges[1].p_amount_usd,0.001537);
  assert.equal(charges[1].p_counters.output_bytes,50);
  assert.ok(!JSON.stringify(charges).includes(body.text));
});

test('a passage that got no answer holds its full reservation, and one that never left costs nothing',async()=>{
  for(const started of [true,false]){
    const f=fixture({respond:()=>Promise.reject(Error('Dropped.'))});
    if(!started)f.deps.fetchImpl=()=>{throw Error('Cannot start.');};
    assert.equal((await call(f)).res.statusCode,503);
    const settled=f.state.calls.filter(c=>c.name.endsWith('service_end'));
    assert.equal(settled.length,1);
    assert.equal(settled[0].args.p_basis,started?'unresolved':'free');
    assert.equal(settled[0].args.p_amount_usd,started?null:0);
  }
});
