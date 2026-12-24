'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { EventEmitter } = require('node:events'), { createHmac } = require('node:crypto');
const studio = require('../lib/admin-studio'), voice = require('../lib/studio-voice'), auth = require('../lib/admin-auth');
const env = { SITE_URL: 'https://www.moleculedept.com', ADMIN_AUTH_EMAIL: 'owner@example.test', ADMIN_AUTH_SIGNING_SECRET: 'voice-test-signing-secret-'.repeat(3), ADMIN_ORDERS_PASSWORD: 'voice-test-legacy-password-'.repeat(3), OPENAI_API_KEY: 'synthetic-private-voice-credential', VENICE_API_KEY: 'synthetic-private-chat-credential' };
const token = 'v'.repeat(43), signing = createHmac('sha256', env.ADMIN_AUTH_SIGNING_SECRET).update('PURE admin authentication v1').digest();
const sessionHash = createHmac('sha256', signing).update('session-v2\n' + token).digest('hex');
const csrf = createHmac('sha256', signing).update('csrf\n' + token).digest('base64url');
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function fixture(options = {}) {
  const state = { sockets: [], calls: [], requests: [], role: 'ADMIN', acting: false };
  class VoiceWebSocket extends EventEmitter {
    constructor(url, init) { super(); this.url = url; this.init = init; this.readyState = 0; this.sent = []; state.sockets.push(this); queueMicrotask(() => { this.readyState = 1; this.emit('open'); }); }
    send(raw) {
      const event = JSON.parse(raw); this.sent.push(event);
      if (event.type === 'session.update') queueMicrotask(() => this.event({ type: 'session.updated', session: event.session }));
      if (event.type === 'response.create') queueMicrotask(() => {
        if (options.respond) return options.respond(this, state);
        this.event({ type: 'response.created', response: { id: 'response-test' } });
        this.event({ type: 'response.output_audio.delta', response_id: 'response-test', delta: Buffer.from([0, 1, 2, 3]).toString('base64') });
        this.event({ type: 'response.output_audio.delta', response_id: 'response-test', delta: Buffer.from([4, 5]).toString('base64') });
        this.event({ type: 'response.done', response: { id: 'response-test', status: 'completed' } });
      });
    }
    event(event) { this.emit('message', Buffer.from(JSON.stringify(event))); }
    terminate() { this.terminated = true; this.readyState = 3; }
  }
  const db = { async rpc(name, args) {
    state.calls.push({ name, args });
    if(name==='pure_admin_studio_service_begin')return options.rejectBudget?{error:{code:'PST01'}}:
      {data:{id:require('node:crypto').randomUUID(),basis:'reserved'}};
    if(name==='pure_admin_studio_service_end')return {data:{accepted:true,overrun:false}};
    assert.equal(name, 'pure_admin_resolve_workspace_session');
    return { data: args.p_session_hash === sessionHash ? [{ expires_at: new Date(Date.now() + 60000).toISOString(), owner_hash: auth.ownerHash(env), username: 'owner_test', role: state.role,
      ...(state.acting ? { acting_as_id: '11111111-1111-4111-8111-111111111111', acting_as_owner_hash: 'b'.repeat(64), acting_as_username: 'team_test' } : {}) }] : [] };
  } };
  return { state, deps: { env: { ...env, ...options.env }, db, VoiceWebSocket, voiceLimits: new Map(), ...options.deps } };
}
function reviewed(patch={}){
  const {randomUUID}=require('node:crypto');
  return {text:'The orders are ready.',allow_paid:true,session_id:randomUUID(),request_id:randomUUID(),
    model:voice.MODEL,maximum_usd:0.16,session_usd:0.80,...patch};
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
  for (const secret of [env.OPENAI_API_KEY, env.VENICE_API_KEY, env.ADMIN_AUTH_SIGNING_SECRET, env.ADMIN_ORDERS_PASSWORD, token, 'raw-provider-detail']) assert.ok(!publicValue.includes(secret), 'private material stays out of public errors');
  return { req, res };
}
test('natural speech uses the fixed current model and Cedar on a server-only authenticated WebSocket', async () => {
  const f = fixture(), { res } = await call(f); assert.equal(res.statusCode, 200); assert.equal(f.state.sockets.length, 1);
  const socket = f.state.sockets[0]; assert.equal(socket.url, 'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini');
  assert.equal(socket.init.headers.Authorization, 'Bearer ' + env.OPENAI_API_KEY); assert.equal(socket.init.followRedirects, false); assert.equal(socket.init.handshakeTimeout, 12000);
  assert.equal(socket.init.headers['OpenAI-Safety-Identifier'], auth.ownerHash(env));
  const config = socket.sent.find(event => event.type === 'session.update').session;
  assert.equal(config.audio.output.voice, 'cedar'); assert.equal(config.audio.output.format.type, 'audio/pcm'); assert.equal(config.audio.output.format.rate, 24000);
  assert.equal(config.tool_choice, 'none'); assert.deepEqual(config.tools, []); assert.equal(config.audio.input.turn_detection, null);
  assert.match(config.instructions, /Read the supplied text aloud exactly/);
  const response = socket.sent.find(event => event.type === 'response.create').response;
  assert.equal(response.conversation, 'none'); assert.deepEqual(response.output_modalities, ['audio']); assert.equal(response.max_output_tokens, 4096);
  assert.equal(response.input[0].content[0].text, 'The orders are ready.'); assert.equal(socket.terminated, true);
  assert.equal(res.headers['content-type'], 'audio/wav'); assert.match(res.headers['cache-control'], /private, no-store/);
  assert.equal(res.headers['content-length'], '50'); assert.equal(res.buffer.subarray(0, 4).toString(), 'RIFF'); assert.equal(res.buffer.readUInt32LE(24), 24000);
  assert.equal(res.buffer.readUInt32LE(40), 6); assert.deepEqual(res.buffer.subarray(44), Buffer.from([0, 1, 2, 3, 4, 5]));
});
test('anonymous, legacy-password, TEAM and impersonated requests cannot reach paid voice', async () => {
  for (const option of [{ headers: { cookie: '' } }, { headers: { cookie: '', 'x-admin-password': env.ADMIN_ORDERS_PASSWORD } }, { role: 'TEAM' }, { acting: true }]) {
    const f = fixture(); if (option.role) f.state.role = option.role; if (option.acting) f.state.acting = true;
    const { res } = await call(f, undefined, option); assert.ok([401, 403].includes(res.statusCode)); assert.equal(f.state.sockets.length, 0);
  }
});
test('cross-origin and missing or invalid CSRF are rejected before synthesis', async () => {
  for (const headers of [{ origin: 'https://attacker.example' }, { 'sec-fetch-site': 'cross-site' }, { 'x-pure-admin-csrf': '' }, { 'x-pure-admin-csrf': 'wrong' }]) {
    const f = fixture(), { res } = await call(f, undefined, { headers }); assert.equal(res.statusCode, 403); assert.equal(f.state.sockets.length, 0);
  }
});
test('voice status is authenticated and reports missing credentials without provider calls', async () => {
  const f = fixture({ env: { OPENAI_API_KEY: '' } }), { res } = await call(f, undefined, { action: 'voice_status', method: 'GET' });
  assert.equal(res.statusCode, 200); assert.equal(res.body.state, 'needs_connection'); assert.equal(f.state.sockets.length, 0);
  const denied = await call(f, undefined, { action: 'voice_status', method: 'GET', headers: { cookie: '' } }); assert.equal(denied.res.statusCode, 401);
});
test('missing OpenAI credentials do not fall back to a chat provider or browser voice', async () => {
  const f = fixture({ env: { OPENAI_API_KEY: '' } }), { res } = await call(f); assert.equal(res.statusCode, 503); assert.equal(res.body.code, 'VOICE_NOT_CONFIGURED'); assert.equal(f.state.sockets.length, 0);
});
test('input limits, JSON type, controls, extra fields and method are enforced before network use', async () => {
  for (const [body, options, status] of [[{ text: 'a'.repeat(voice.MAX_TEXT + 1) }, {}, 400], [{ text: 'a'.repeat(9000) }, {}, 413], [{ text: '' }, {}, 400], [{ text: 'hello\u0000' }, {}, 400], [{ text: 'hello', voice: 'custom' }, {}, 400], ['{bad', {}, 400], [[], {}, 400], [{ text: 'hello' }, { headers: { 'content-type': 'text/plain' } }, 415], [{ text: 'hello' }, { method: 'GET' }, 405]]) {
    const f = fixture(), { res } = await call(f, body, options); assert.equal(res.statusCode, status); assert.equal(f.state.sockets.length, 0);
  }
});
test('provider errors and handshake failures are sanitized and close the socket', async () => {
  for (const [code, expected] of [['invalid_api_key', 'VOICE_CONNECTION'], ['model_not_found', 'VOICE_ACCESS'], ['insufficient_quota', 'VOICE_CREDITS'], ['rate_limit_exceeded', 'VOICE_BUSY'], ['unknown', 'VOICE_UNAVAILABLE']]) {
    const f = fixture({ respond: socket => socket.event({ type: 'error', error: { code, message: env.OPENAI_API_KEY + ' raw-provider-detail' } }) }), { res } = await call(f);
    assert.equal(res.body.code, expected); assert.equal(f.state.sockets[0].terminated, true); assert.ok(f.state.sockets[0].sent.some(event => event.type === 'response.cancel'));
  }
  const f = fixture({ respond: socket => socket.emit('unexpected-response', { destroy() {} }, { statusCode: 429, destroy() {} }) }), { res } = await call(f);
  assert.equal(res.statusCode, 429); assert.equal(res.headers['retry-after'], '5'); assert.equal(res.body.code, 'VOICE_BUSY');
});
test('invalid, empty, incomplete, mismatched and overlong provider output never becomes audio', async () => {
  const cases = [
    socket => socket.emit('message', Buffer.from('null')),
    socket => socket.emit('message', Buffer.from('{bad')),
    socket => socket.event({ type: 'response.done', response: { status: 'completed' } }),
    socket => { socket.event({ type: 'response.output_audio.delta', delta: 'AAABAA==' }); socket.event({ type: 'response.done', response: { status: 'incomplete' } }); },
    socket => { socket.event({ type: 'response.created', response: { id: 'first' } }); socket.event({ type: 'response.output_audio.delta', response_id: 'other', delta: 'AAABAA==' }); },
    socket => socket.event({ type: 'response.output_audio.delta', delta: '<script>' }),
    socket => { for (let i = 0; i < 7; i++) socket.event({ type: 'response.output_audio.delta', delta: Buffer.alloc(480000).toString('base64') }); }
  ];
  for (const respond of cases) { const f = fixture({ respond }), { res } = await call(f); assert.equal(res.statusCode, 503); assert.equal(res.buffer, undefined); assert.equal(f.state.sockets[0].terminated, true); }
});
test('client disconnection cancels generation and releases the concurrency reservation', async () => {
  const f = fixture({ respond: (socket, state) => { socket.event({ type: 'response.output_audio.delta', delta: 'AAABAA==' }); state.requests[0].res.destroyed = true; state.requests[0].res.emit('close'); } });
  const { res, req } = await call(f); assert.equal(res.buffer, undefined); assert.equal(res.body, undefined); assert.equal(f.state.sockets[0].terminated, true);
  assert.ok(f.state.sockets[0].sent.some(event => event.type === 'response.cancel')); assert.equal(f.deps.voiceLimits.get(auth.ownerHash(env)).active, 0);
  assert.equal(req.listenerCount('aborted'), 0); assert.equal(res.listenerCount('close'), 0);
});
test('a normal request close after the POST body does not abort audio generation', async () => {
  const f = fixture({ respond: (socket, state) => { state.requests[0].req.emit('close'); socket.event({ type: 'response.output_audio.delta', delta: 'AAABAA==' }); socket.event({ type: 'response.done', response: { status: 'completed' } }); } });
  const { res } = await call(f); assert.equal(res.statusCode, 200); assert.ok(Buffer.isBuffer(res.buffer));
});
test('upstream deadline bounds a silent WebSocket and returns a recoverable error', async t => {
  const keepAlive = setTimeout(() => {}, 1000); t.after(() => clearTimeout(keepAlive));
  const f = fixture({ respond: () => {}, deps: { voiceTimeoutMs: 5 } }), { res } = await call(f);
  assert.equal(res.statusCode, 504); assert.equal(res.body.code, 'VOICE_TIMEOUT'); assert.equal(f.state.sockets[0].terminated, true); assert.equal(f.deps.voiceLimits.get(auth.ownerHash(env)).active, 0);
});
test('only two concurrent private voice requests are admitted and rate limits precede provider calls', async () => {
  const f = fixture({ respond: () => {} }); const first = call(f), second = call(f); await settle();
  assert.equal(f.state.sockets.length, 2); const third = await call(f); assert.equal(third.res.statusCode, 429); assert.equal(f.state.sockets.length, 2);
  for (const { req } of f.state.requests.slice(0, 2)) req.emit('aborted'); await Promise.all([first, second]);
  assert.equal(f.deps.voiceLimits.get(auth.ownerHash(env)).active, 0);
  f.deps.voiceLimits.set(auth.ownerHash(env), { started: Date.now(), count: 24, active: 0 }); const limited = await call(f);
  assert.equal(limited.res.statusCode, 429); assert.equal(f.state.sockets.length, 2);
});

test('configured natural playback requires this model, a fresh ID and a bounded paid session',async()=>{
  for(const data of [{text:'A regular passage.'},reviewed({allow_paid:false}),reviewed({session_id:null}),
    reviewed({request_id:'wrong'}),reviewed({model:'other'}),reviewed({maximum_usd:0.1}),
    reviewed({session_usd:0.10}),reviewed({session_usd:1.003}),reviewed({session_usd:101})]){
    const f=fixture(),{res}=await call(f,data);
    assert.equal(res.statusCode,409);
    assert.equal(res.body.code,'VOICE_REVIEW');
    assert.equal(f.state.sockets.length,0);
    assert.equal(f.state.calls.some(c=>c.name.endsWith('service_begin')),false);
  }
  const f=fixture({rejectBudget:true});
  const {res}=await call(f);
  assert.equal(res.body.code,'VOICE_LIMIT');
  assert.equal(f.state.sockets.length,0);
  assert.equal(f.deps.voiceLimits.get(auth.ownerHash(env)).active,0);
});

test('natural voice reserves before dispatch and records only measured counts and an estimated cost',async()=>{
  const f=fixture({respond:socket=>{
    assert.equal(f.state.calls.at(-1).name,'pure_admin_studio_service_begin');
    socket.event({type:'response.output_audio.delta',delta:'AAABAA=='});
    socket.event({type:'response.done',response:{status:'completed',usage:{
      input_tokens:1000,output_tokens:250,total_tokens:1250,
      input_token_details:{text_tokens:1000,cached_tokens:100},
      output_token_details:{text_tokens:50,audio_tokens:200}
    }}});
  }});
  const body=reviewed();
  const {res}=await call(f,body);
  assert.equal(res.statusCode,200);
  const charges=f.state.calls.filter(c=>c.name.includes('service_')).map(c=>c.args);
  assert.equal(charges[0].p_reserve_usd,0.16);
  assert.equal(charges[0].p_authorized_usd,0.8);
  assert.equal(charges[1].p_basis,'estimate');
  assert.equal(charges[1].p_amount_usd,0.004666);
  assert.equal(charges[1].p_counters.audio_tokens,200);
  assert.equal(charges[1].p_counters.output_bytes,48);
  assert.ok(!JSON.stringify(charges).includes(body.text));
});

test('a dropped stream holds the full voice reservation and a known pre-dispatch rejection releases it',async()=>{
  for(const started of [true,false]){
    const f=fixture({respond:socket=>socket.emit('close')});
    if(!started)f.deps.VoiceWebSocket=class{constructor(){throw Error('Cannot start.');}};
    assert.equal((await call(f)).res.statusCode,503);
    const settled=f.state.calls.filter(c=>c.name.endsWith('service_end'));
    assert.equal(settled.length,1);
    assert.equal(settled[0].args.p_basis,started?'unresolved':'free');
    assert.equal(settled[0].args.p_amount_usd,started?null:0);
  }
});
