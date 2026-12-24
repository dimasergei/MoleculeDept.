'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, createHmac } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const auth = require('../lib/admin-auth');
const env = {
  SITE_URL: 'https://www.moleculedept.com', ADMIN_ORDERS_PASSWORD: 'legacy-admin-secret-'.repeat(3),
  ADMIN_AUTH_SIGNING_SECRET: 'dedicated-admin-signing-secret-'.repeat(3),
  ADMIN_ORDER_EMAIL: 'owner@example.test', RESEND_API_KEY: 'test-only-resend-key',
  ORDER_CONFIRMATION_FROM: 'PURE <orders@example.test>'
};
const hash = value => createHash('sha256').update(value).digest('hex');
const keyedSessionHash = (value, settings = env) => createHmac('sha256',
  createHmac('sha256', settings.ADMIN_AUTH_SIGNING_SECRET || settings.ADMIN_ORDERS_PASSWORD)
    .update('PURE admin authentication v1').digest()).update('session-v2\n' + value).digest('hex');
function response() { return { headers: {}, statusCode: 200, setHeader(k, v) { this.headers[k] = v; }, status(n) { this.statusCode = n; return this; }, json(value) { this.body = value; return this; } }; }
function request(body, headers = {}) {
  return { method: body ? 'POST' : 'GET', url: '/api/customer-config?admin_auth=session',
    headers: { origin: env.SITE_URL, 'sec-fetch-site': 'same-origin', ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body };
}
function store(now) {
  const requests = new Map(), sessions = new Map(), credentials = new Map(), calls = [];
  const accounts = new Map([[auth.ownerHash(env), { owner_hash: auth.ownerHash(env), username: 'owner_admin', role: 'ADMIN', email: null, active: true }], [hash('team-account'), { owner_hash: hash('team-account'), username: 'fulfillment', role: 'TEAM', email: 'team@example.test', active: true }]]);
  return { requests, sessions, credentials, accounts, calls, limited: false, async rpc(name, p) {
    calls.push({ name, p });
    if (name === 'pure_admin_get_account') return { data: [...accounts.values()].filter(a => a.active && a.username === p.p_username) };
    if (name === 'pure_admin_get_account_by_owner') { const a = accounts.get(p.p_owner_hash); return { data: a?.active ? [a] : [] }; }
    if (['pure_admin_resolve_session', 'pure_admin_resolve_workspace_session'].includes(name)) { const s = sessions.get(p.p_session_hash), a = s && accounts.get(s.owner); return { data: s && !s.revoked && a?.active && Date.parse(s.expires_at) > now() ? [{ ...a, expires_at: s.expires_at }] : [] }; }
    if (['pure_admin_request_password_setup', 'pure_admin_request_account_password_setup'].includes(name)) {
      if (name === 'pure_admin_request_account_password_setup') { const a = accounts.get(p.p_owner_hash); if (!a?.active || a.username !== p.p_username || a.email !== p.p_email) return { data: 'account_changed' }; }
      if (this.limited) return { data: 'rate_limited' };
      requests.set(p.p_nonce_hash, { owner: p.p_owner_hash, expires: p.p_expires_at, consumed: false });
      return { data: 'created' };
    }
    if (name === 'pure_admin_password_status') return { data: credentials.has(p.p_owner_hash) };
    if (name === 'pure_admin_get_password') return { data: credentials.has(p.p_owner_hash) ? [{ password_hash: credentials.get(p.p_owner_hash) }] : [] };
    if (name === 'pure_admin_password_attempt') return { data: !this.limited };
    if (name === 'pure_admin_password_setup_valid') {
      const r = requests.get(p.p_nonce_hash);
      return { data: Boolean(r && !r.consumed && r.owner === p.p_owner_hash && Date.parse(r.expires) > now()) };
    }
    if (name === 'pure_admin_set_password') {
      const r = requests.get(p.p_nonce_hash);
      if (!r || r.consumed || r.owner !== p.p_owner_hash || Date.parse(r.expires) <= now()) return { data: false };
      credentials.set(p.p_owner_hash, p.p_password_hash);
      for (const record of requests.values()) if (record.owner === p.p_owner_hash) record.consumed = true;
      for (const session of sessions.values()) if (session.owner === p.p_owner_hash) session.revoked = true;
      sessions.set(p.p_session_hash, { owner: p.p_owner_hash, expires_at: p.p_expires_at, revoked: false });
      return { data: true };
    }
    if (name === 'pure_admin_create_account_password_session') {
      const a = accounts.get(p.p_owner_hash); if (!a?.active || a.username !== p.p_username) return { data: false };
      if (credentials.get(p.p_owner_hash) !== p.p_password_hash) return { data: false };
      sessions.set(p.p_session_hash, { owner: p.p_owner_hash, expires_at: p.p_expires_at, revoked: false });
      return { data: true };
    }
    if (name === 'pure_admin_create_session') {
      if (p.p_nonce_hash) {
        const r = requests.get(p.p_nonce_hash);
        if (!r || r.consumed || r.owner !== p.p_owner_hash || Date.parse(r.expires) <= now()) return { data: false };
        r.consumed = true;
      }
      sessions.set(p.p_session_hash, { owner: p.p_owner_hash, expires_at: p.p_expires_at, revoked: false });
      return { data: true };
    }
    if (name === 'pure_admin_get_session') {
      const s = sessions.get(p.p_session_hash);
      return { data: s && !s.revoked && s.owner === p.p_owner_hash && Date.parse(s.expires_at) > now() ? [{ expires_at: s.expires_at }] : [] };
    }
    if (name === 'pure_admin_revoke_session') { const s = sessions.get(p.p_session_hash); if (s) s.revoked = true; return { data: true }; }
    throw Error('Unexpected RPC: ' + name);
  } };
}
function setup() {
  let time = Date.parse('2026-11-17T12:00:00Z');
  const now = () => time, db = store(now), mail = [];
  const deps = { env, db, now, sendEmail: async (message, options) => { mail.push({ message, options }); return { id: 'test-email' }; } };
  return { db, mail, deps, advance(ms) { time += ms; }, async call(body, headers) { const res = response(); await auth.handle(request(body ? { username: 'owner_admin', ...body } : body, headers), res, deps); return res; } };
}
async function bootstrap(ctx) {
  const res = await ctx.call({ action: 'bootstrap' }, { 'x-admin-password': env.ADMIN_ORDERS_PASSWORD });
  assert.equal(res.statusCode, 200);
  return { res, cookie: res.headers['Set-Cookie'].split(';')[0], csrf: res.body.csrf_token };
}

test('owner password setup link is sent only by the explicit action, only to the server mailbox, with no recipient/proof disclosure', async () => {
  const ctx = setup();
  const status = await ctx.call();
  assert.deepEqual(status.body, { authenticated: false, password_configured: false });
  assert.equal(ctx.mail.length, 0);
  const sent = await ctx.call({ action: 'request_setup', return_to: 'marketing', email: 'attacker@example.test' });
  assert.equal(sent.statusCode, 202);
  assert.equal(ctx.mail.length, 1);
  assert.deepEqual(ctx.mail[0].message.to, ['owner@example.test']);
  assert.doesNotMatch(JSON.stringify(sent.body), /owner@example|pure_admin_setup=|v2\./);
  const link = ctx.mail[0].message.text.match(/https:\/\/[^\s]+/)[0];
  assert.equal(new URL(link).pathname, '/admin-marketing.html');
  assert.equal(new URL(link).search, '');
  const token = new URLSearchParams(new URL(link).hash.slice(1)).get('pure_admin_setup');
  const proof = auth.verifyLink(token, env, ctx.deps.now());
  assert.ok(ctx.db.requests.has(proof.nonce_hash));
  assert.doesNotMatch(JSON.stringify([...ctx.db.requests]), new RegExp(token.replaceAll('.', '\\.')));
});

test('mailbox lists, display names, malformed mailboxes and arbitrary return URLs fail closed', async () => {
  for (const email of ['', 'a@example.test,b@example.test', 'Owner <owner@example.test>', 'owner@example.test\r\nBcc:other@example.test', 'a..b@example.test', 'a@-bad.example']) {
    assert.throws(() => auth.ownerMailbox({ ...env, ADMIN_ORDER_EMAIL: email }), /unavailable/);
  }
  const ctx = setup();
  for (const return_to of ['https://evil.example/', '//evil.example', '/admin-orders.html', '__proto__']) {
    const res = await ctx.call({ action: 'request_setup', return_to });
    assert.equal(res.statusCode, 400);
  }
  assert.equal(ctx.mail.length, 0);
});

test('signed links reject tampering, expiry, future issue times, another owner, and another signing key', () => {
  const now = Date.parse('2026-11-17T12:00:00Z');
  const link = auth.makeLink(env, 'orders', now);
  assert.equal(auth.verifyLink(link.token, env, now).return_to, '/admin-orders.html');
  for (const token of [link.token.replace('.orders.', '.marketing.'), link.token.slice(0, -1) + (link.token.endsWith('A') ? 'B' : 'A'), 'x'.repeat(4096)]) {
    assert.throws(() => auth.verifyLink(token, env, now), /invalid or expired/);
  }
  assert.throws(() => auth.verifyLink(link.token, env, now + auth.LINK_SECONDS * 1000), /invalid or expired/);
  assert.throws(() => auth.verifyLink(link.token, env, now - 31000), /invalid or expired/);
  assert.throws(() => auth.verifyLink(link.token, { ...env, ADMIN_ORDER_EMAIL: 'other@example.test' }, now), /invalid or expired/);
  assert.throws(() => auth.verifyLink(link.token, { ...env, ADMIN_AUTH_SIGNING_SECRET: 'changed-secret-'.repeat(4) }, now), /invalid or expired/);
});

test('one-time password setup consumes the server nonce, rejects replay and issues only a hashed opaque secure session', async () => {
  const ctx = setup();
  await ctx.call({ action: 'request_setup', return_to: 'orders' });
  const url = new URL(ctx.mail[0].message.text.match(/https:\/\/[^\s]+/)[0]);
  const token = new URLSearchParams(url.hash.slice(1)).get('pure_admin_setup');
  const [a, b] = await Promise.all([ctx.call({ action: 'set_password', token, password: 'correct horse battery staple' }), ctx.call({ action: 'set_password', token, password: 'correct horse battery staple' })]);
  assert.deepEqual([a.statusCode, b.statusCode].sort(), [200, 401]);
  const ok = a.statusCode === 200 ? a : b;
  assert.match(ok.headers['Set-Cookie'], /^__Host-pure_admin=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=604800; Secure; HttpOnly; SameSite=Strict$/);
  assert.equal(ok.body.return_to, '/admin-orders.html');
  const cookieToken = ok.headers['Set-Cookie'].split(';')[0].split('=')[1];
  assert.ok(ctx.db.sessions.has(keyedSessionHash(cookieToken)));
  assert.equal(ctx.db.sessions.has(hash(cookieToken)), false);
  assert.equal(ctx.db.sessions.size, 1);
  assert.ok(!JSON.stringify(ok.body).includes(cookieToken));
  assert.equal((await ctx.call({ action: 'set_password', token, password: 'correct horse battery staple' })).statusCode, 401);
  assert.equal(ctx.mail.length, 1);
});

test('valid legacy header remains supported without cookie/owner settings; invalid or short credentials remain rejected', async () => {
  let touched = false;
  const deps = { env: { ADMIN_ORDERS_PASSWORD: env.ADMIN_ORDERS_PASSWORD }, db: { rpc() { touched = true; throw Error('Unexpected database call'); } } };
  assert.equal((await auth.assertAdmin(request({}, { 'x-admin-password': env.ADMIN_ORDERS_PASSWORD }), deps)).method, 'legacy');
  assert.equal(touched, false);
  await assert.rejects(auth.assertAdmin(request({}, { 'x-admin-password': 'wrong' }), deps), { status: 401 });
  assert.equal(auth.passwordMatches('short', 'short'), false);
  const ctx = setup();
  const session = await bootstrap(ctx);
  assert.equal(session.res.body.authenticated, true);
  assert.equal(ctx.mail.length, 0);
});

test('session GET verifies server state, grants both dashboards, and requires origin plus CSRF for mutations', async () => {
  const ctx = setup(), { cookie, csrf } = await bootstrap(ctx);
  const status = await ctx.call(undefined, { cookie });
  assert.equal(status.body.authenticated, true);
  assert.equal(status.body.csrf_token, csrf);
  for (const url of ['/api/admin-orders', '/api/customer-config?marketing=admin']) {
    const req = { ...request(undefined, { cookie }), url };
    assert.equal((await auth.assertAdmin(req, ctx.deps)).method, 'session');
  }
  for (const method of ['POST', 'PATCH', 'DELETE']) {
    await assert.rejects(auth.assertAdmin({ ...request({}, { cookie }), method }, ctx.deps), { status: 403 });
    await assert.rejects(auth.assertAdmin({ ...request({}, { cookie, 'x-pure-admin-csrf': csrf, origin: 'https://evil.example' }), method }, ctx.deps), { status: 403 });
    assert.equal((await auth.assertAdmin({ ...request({}, { cookie, 'x-pure-admin-csrf': csrf }), method }, ctx.deps)).method, 'session');
  }
  await assert.rejects(auth.assertAdmin(request(undefined, { cookie, 'sec-fetch-site': 'cross-site' }), ctx.deps), { status: 403 });
  const crossSiteRequest = await ctx.call({ action: 'request_setup' }, { origin: 'https://evil.example' });
  assert.equal(crossSiteRequest.statusCode, 403);
  assert.equal(ctx.mail.length, 0);
});

test('logout revokes the shared session; expiry and owner/signing-key changes also deny access', async () => {
  const ctx = setup(), { cookie, csrf } = await bootstrap(ctx);
  assert.equal((await ctx.call({ action: 'logout' }, { cookie })).statusCode, 403);
  assert.equal((await ctx.call(undefined, { cookie })).body.authenticated, true);
  const done = await ctx.call({ action: 'logout' }, { cookie, 'x-pure-admin-csrf': csrf });
  assert.equal(done.statusCode, 200);
  assert.match(done.headers['Set-Cookie'], /Max-Age=0/);
  await assert.rejects(auth.assertAdmin(request(undefined, { cookie }), ctx.deps), { status: 401 });
  const next = await bootstrap(ctx);
  for (const changes of [{ ADMIN_ORDER_EMAIL: 'other@example.test' }, { ADMIN_AUTH_SIGNING_SECRET: 'new-signing-secret-'.repeat(4) }]) {
    await assert.rejects(auth.assertAdmin(request(undefined, { cookie: next.cookie }), { ...ctx.deps, env: { ...env, ...changes } }), { status: 401 });
  }
  ctx.advance(auth.SESSION_SECONDS * 1000 + 1);
  assert.equal((await ctx.call(undefined, { cookie: next.cookie })).body.authenticated, false);
});

test('rate-limit and storage failures never send an email or expose a token', async () => {
  const ctx = setup(); ctx.db.limited = true;
  assert.equal((await ctx.call({ action: 'request_setup' })).statusCode, 429);
  assert.equal(ctx.mail.length, 0);
  ctx.db.rpc = async () => ({ error: { message: 'private storage detail' } });
  const res = await ctx.call({ action: 'request_setup' });
  assert.equal(res.statusCode, 503);
  assert.doesNotMatch(JSON.stringify(res.body), /private storage detail|owner@example/);
  assert.equal(ctx.mail.length, 0);
});

test('new admin links use the PURE domain even when the legacy production alias is configured', async () => {
  const ctx = setup(); ctx.deps.env = { ...env, SITE_URL: 'https://altapurelabs.com' };
  const result = await ctx.call({ action: 'request_setup', return_to: 'orders' });
  assert.equal(result.statusCode, 202);
  assert.match(ctx.mail[0].message.text, /https:\/\/www\.moleculedept\.com\/admin-orders\.html#pure_admin_setup=/);
  assert.doesNotMatch(ctx.mail[0].message.text, /https:\/\/altapurelabs\.com/);
});

test('Resend transport refuses redirects and bounds provider response bodies', async () => {
  const { sendEmail } = require('../lib/resend-email');
  let observed;
  const ok = await sendEmail({ to: ['test@example.test'], subject: 'Synthetic test only' }, {
    env, fetchImpl: async (url, options) => { observed = { url, options }; return new Response(JSON.stringify({ id: 'mock-provider-id' }), { status: 200 }); }
  });
  assert.equal(ok.id, 'mock-provider-id');
  assert.equal(observed.url, 'https://api.resend.com/emails');
  assert.equal(observed.options.redirect, 'error');
  await assert.rejects(sendEmail({}, { env, fetchImpl: async () => new Response('x'.repeat(20000), { status: 200 }) }), /unavailable/);
  await assert.rejects(sendEmail({}, { env, fetchImpl: async () => new Response('{}', { status: 302, headers: { location: 'https://evil.example' } }) }), /unavailable/);
});

test('all existing admin API entrypoints still refuse unauthenticated access', async () => {
  const previous = process.env.ADMIN_ORDERS_PASSWORD;
  process.env.ADMIN_ORDERS_PASSWORD = env.ADMIN_ORDERS_PASSWORD;
  const noDb = { rpc() { throw Error('Unauthenticated DB access'); }, from() { throw Error('Unauthenticated DB access'); } };
  try {
    for (const file of ['admin-orders','admin-suppliers','admin-supplier-batches','admin-supplier-batch-pdf','admin-notifications','admin-notification-retry']) {
      const res = response();
      await require('../api/' + file)({ method: 'GET', url: '/api/' + file, headers: {} }, res);
      assert.equal(res.statusCode, 401, file);
    }
    const cases = [
      ['admin-operations','admin_operations=requests'], ['lotus-admin','lotus=admin'],
      ['direct-checkout','checkout=admin'], ['multi-payment-commerce','commerce=admin&view=methods'],
      ['manual-commerce-integrated','commerce=admin&view=automation'], ['manual-commerce','commerce=admin'],
      ['native-gateway','native=admin'], ['partner-program','partner=admin']
    ];
    for (const [name, query] of cases) {
      const res = response();
      await require('../lib/' + name).handle({ method: 'GET', headers: {}, url: '/api/customer-config?' + query }, res, new URLSearchParams(query), { env, db: noDb });
      assert.equal(res.statusCode, 401, name);
    }
    const marketing = response();
    await require('../lib/admin-marketing')({ method: 'GET', headers: {} }, marketing, { env, db: noDb });
    assert.equal(marketing.statusCode, 401);
    const research = response();
    await require('../lib/research-builder-handler')({ method: 'GET', headers: {}, query: { scope: 'admin' } }, research);
    assert.equal(research.statusCode, 401);
  } finally {
    if (previous === undefined) delete process.env.ADMIN_ORDERS_PASSWORD;
    else process.env.ADMIN_ORDERS_PASSWORD = previous;
  }
});

test('authentication storage uses private RLS tables and service-role-only invoker functions', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261117192716_pure_passwordless_admin_sessions.sql'), 'utf8');
  assert.match(sql, /alter table pure_admin\.login_requests enable row level security/);
  assert.match(sql, /alter table pure_admin\.sessions enable row level security/);
  assert.doesNotMatch(sql, /security definer/i);
  for (const fn of ['request_login','create_session','get_session','revoke_session']) {
    assert.match(sql, new RegExp('revoke all on function public\\.pure_admin_' + fn + '[^;]+from public, anon, authenticated'));
    assert.match(sql, new RegExp('grant execute on function public\\.pure_admin_' + fn + '[^;]+to service_role'));
  }
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /consumed_at is null and expires_at > now\(\)/);
});

async function setupPassword(ctx, password = 'correct horse battery staple') {
  const requested = await ctx.call({ action: 'request_setup' });
  assert.equal(requested.statusCode, 202);
  const url = new URL(ctx.mail.at(-1).message.text.match(/https:\/\/[^\s]+/)[0]);
  const token = new URLSearchParams(url.hash.slice(1)).get('pure_admin_setup');
  return { token, response: await ctx.call({ action: 'set_password', token, password }) };
}

test('password setup recipient uses the server admin email override and never request data', async () => {
  const ctx = setup(); ctx.deps.env = { ...env, ADMIN_AUTH_EMAIL: 'override@example.test' };
  const owner = auth.ownerHash(ctx.deps.env); ctx.db.accounts.clear(); ctx.db.accounts.set(owner, { owner_hash: owner, username: 'owner_admin', role: 'ADMIN', email: null, active: true });
  const sent = await ctx.call({ action: 'request_setup', email: 'attacker@example.test', recipient: 'attacker@example.test' });
  assert.equal(sent.statusCode, 202);
  assert.deepEqual(ctx.mail[0].message.to, ['override@example.test']);
  assert.equal(ctx.mail[0].message.subject, 'Set your Molecule Dept. admin password');
  assert.match(ctx.mail[0].message.text, /30 minutes/);
  assert.doesNotMatch(JSON.stringify(sent.body), /override@example|attacker|v2\./);
  for (const action of ['exchange', 'request_link']) {
    assert.equal((await ctx.call({ action, token: 'old-sign-in-proof' })).statusCode, 400);
  }
});

test('chosen password signs in without email, rejects wrong passwords, and reset revokes existing sessions', async () => {
  const ctx = setup();
  const initial = await setupPassword(ctx);
  assert.equal(initial.response.statusCode, 200);
  assert.equal((await ctx.call()).body.password_configured, true);
  const oldCookie = initial.response.headers['Set-Cookie'].split(';')[0];
  const encoded = [...ctx.db.credentials.values()][0];
  assert.match(encoded, /^scrypt-v1\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  assert.doesNotMatch(JSON.stringify(initial.response.body), /scrypt|battery|password_hash/);
  const signed = await ctx.call({ action: 'password_login', password: 'correct horse battery staple' });
  assert.equal(signed.statusCode, 200);
  assert.equal(ctx.mail.length, 1, 'routine password login sends no email');
  assert.equal((await ctx.call({ action: 'password_login', password: 'wrong password' })).statusCode, 401);
  ctx.db.limited = true;
  assert.equal((await ctx.call({ action: 'password_login', password: 'correct horse battery staple' })).statusCode, 429);
  ctx.db.limited = false;
  const reset = await setupPassword(ctx, 'another long password phrase');
  assert.equal(reset.response.statusCode, 200);
  assert.equal((await ctx.call(undefined, { cookie: oldCookie })).body.authenticated, false);
  assert.equal((await ctx.call({ action: 'password_login', password: 'correct horse battery staple' })).statusCode, 401);
  assert.equal((await ctx.call({ action: 'password_login', password: 'another long password phrase' })).statusCode, 200);
});

test('password setup enforces length and explicit new password before consuming its proof', async () => {
  const ctx = setup();
  const start = await setupPassword(ctx, 'short');
  assert.equal(start.response.statusCode, 400);
  assert.equal(ctx.db.credentials.size, 0);
  assert.equal((await ctx.call({ action: 'set_password', token: start.token })).statusCode, 400);
  assert.equal((await ctx.call({ action: 'set_password', token: start.token, password: 'x'.repeat(129) })).statusCode, 400);
  assert.equal((await ctx.call({ action: 'set_password', token: start.token, password: 'twelve words and café 🔬' })).statusCode, 200);
  assert.equal((await ctx.call({ action: 'password_login', password: 'twelve words and café 🔬' })).statusCode, 200);
  assert.equal((await ctx.call({ action: 'password_login', password: 'twelve words and cafe 🔬' })).statusCode, 401);
});

test('a concurrent reset after password verification cannot mint a session from the stale hash', async () => {
  const ctx = setup(); await setupPassword(ctx);
  const original = ctx.db.rpc.bind(ctx.db);
  ctx.db.rpc = async (name, p) => {
    if (name === 'pure_admin_create_account_password_session') return { data: false };
    return original(name, p);
  };
  const result = await ctx.call({ action: 'password_login', password: 'correct horse battery staple' });
  assert.equal(result.statusCode, 401);
  assert.ok(!result.headers['Set-Cookie']);
});

test('named TEAM login has independent credentials and server-controlled workspace permissions', async () => {
  const ctx = setup();
  const { hashPassword } = require('../lib/admin-password');
  const team = ctx.db.accounts.get(hash('team-account'));
  ctx.db.credentials.set(team.owner_hash, await hashPassword('team test password only'));
  await setupPassword(ctx);
  const adminHash = ctx.db.credentials.get(auth.ownerHash(env));
  const login = await ctx.call({ action: 'password_login', username: '  FULFILLMENT ', password: 'team test password only', role: 'ADMIN', workspaces: ['marketing'] });
  assert.equal(login.statusCode, 200);
  assert.equal(login.body.username, 'fulfillment');
  assert.equal(login.body.role, 'TEAM');
  assert.deepEqual(login.body.workspaces, ['orders', 'inventory']);
  assert.doesNotMatch(JSON.stringify(login.body), /team@example|owner_hash|password_hash|scrypt/);
  const cookie = login.headers['Set-Cookie'].split(';')[0];
  const req = request(undefined, { cookie });
  for (const workspace of ['orders', 'inventory']) {
    assert.equal((await auth.assertAdmin(req, { ...ctx.deps, workspace })).role, 'TEAM');
  }
  for (const workspace of [undefined, 'home', 'marketing', 'studio', 'admin', '__proto__']) {
    await assert.rejects(auth.assertAdmin(req, { ...ctx.deps, workspace }), { status: 403 });
  }
  await assert.rejects(auth.assertAdmin(request({}, { cookie }), { ...ctx.deps, workspace: 'orders' }), { status: 403 });
  assert.equal((await auth.assertAdmin(request({}, { cookie, 'x-pure-admin-csrf': login.body.csrf_token }), { ...ctx.deps, workspace: 'orders' })).role, 'TEAM');
  assert.equal(ctx.db.credentials.get(auth.ownerHash(env)), adminHash);
  const admin = await ctx.call({ action: 'password_login', username: 'owner_admin', password: 'correct horse battery staple' });
  assert.equal(admin.body.role, 'ADMIN');
  assert.deepEqual(admin.body.workspaces, ['home', 'orders', 'marketing', 'inventory', 'studio']);
  assert.equal(ctx.mail.length, 1, 'password login does not email either account');
});

test('Studio password-setup destinations stay ADMIN-only and cannot expand TEAM access', async () => {
  const ctx = setup();
  const owner = ctx.db.accounts.get(auth.ownerHash(env));
  const team = ctx.db.accounts.get(hash('team-account'));
  const ownerLink = auth.makeAccountLink(env, owner, 'studio', ctx.deps.now());
  assert.equal(ownerLink.return_to, '/admin-studio.html');
  assert.equal(auth.verifyLink(ownerLink.token, env, ctx.deps.now()).return_to, '/admin-studio.html');
  const teamLink = auth.makeAccountLink(env, team, 'studio', ctx.deps.now());
  assert.equal(teamLink.return_to, '/admin-orders.html');
  assert.equal(auth.verifyLink(teamLink.token, env, ctx.deps.now()).return_to, '/admin-orders.html');
});

test('TEAM sessions are bound to the signing key and can sign in again after key rotation', async () => {
  const ctx = setup();
  const { hashPassword } = require('../lib/admin-password');
  const team = ctx.db.accounts.get(hash('team-account'));
  const password = 'team rotation fixture password';
  ctx.db.credentials.set(team.owner_hash, await hashPassword(password));
  const signed = await ctx.call({ action: 'password_login', username: team.username, password });
  assert.equal(signed.statusCode, 200);
  const cookie = signed.headers['Set-Cookie'].split(';')[0], token = cookie.split('=')[1];
  assert.ok(ctx.db.sessions.has(keyedSessionHash(token)));
  assert.equal(ctx.db.sessions.has(hash(token)), false);
  assert.equal((await auth.assertAdmin(request(undefined, { cookie }), { ...ctx.deps, workspace: 'orders' })).role, 'TEAM');

  const rotated = { ...env, ADMIN_AUTH_SIGNING_SECRET: 'rotated-team-signing-key-'.repeat(4) };
  await assert.rejects(auth.assertAdmin(request(undefined, { cookie }), { ...ctx.deps, env: rotated, workspace: 'orders' }), { status: 401 });
  ctx.deps.env = rotated;
  assert.equal((await ctx.call(undefined, { cookie })).body.authenticated, false);
  const next = await ctx.call({ action: 'password_login', username: team.username, password });
  assert.equal(next.statusCode, 200);
  const nextCookie = next.headers['Set-Cookie'].split(';')[0], nextToken = nextCookie.split('=')[1];
  assert.ok(ctx.db.sessions.has(keyedSessionHash(nextToken, rotated)));
  assert.equal((await ctx.call(undefined, { cookie: nextCookie })).body.role, 'TEAM');
  const logout = await ctx.call({ action: 'logout' }, { cookie: nextCookie, 'x-pure-admin-csrf': next.body.csrf_token });
  assert.equal(logout.statusCode, 200);
  assert.equal(ctx.db.sessions.get(keyedSessionHash(nextToken, rotated)).revoked, true);
  assert.equal((await ctx.call(undefined, { cookie: nextCookie })).body.authenticated, false);
  assert.ok(!JSON.stringify(next.body).includes(nextToken));
  assert.ok(!JSON.stringify(logout.body).includes(nextToken));
});

test('pre-existing unkeyed ADMIN sessions remain accepted and logout revokes them', async () => {
  const ctx = setup(), token = 'L'.repeat(43), cookie = auth.COOKIE + '=' + token;
  ctx.db.sessions.set(hash(token), { owner: auth.ownerHash(env), expires_at: new Date(ctx.deps.now() + 60000).toISOString(), revoked: false });
  const status = await ctx.call(undefined, { cookie });
  assert.equal(status.body.role, 'ADMIN');
  assert.equal(status.body.username, 'owner_admin');
  assert.equal((await auth.assertAdmin(request(undefined, { cookie }), ctx.deps)).role, 'ADMIN');
  assert.ok(!JSON.stringify(status.body).includes(token));
  const done = await ctx.call({ action: 'logout' }, { cookie, 'x-pure-admin-csrf': status.body.csrf_token });
  assert.equal(done.statusCode, 200);
  assert.equal(ctx.db.sessions.get(hash(token)).revoked, true);
  assert.equal((await ctx.call(undefined, { cookie })).body.authenticated, false);
});

test('unkeyed sessions can never authenticate TEAM, including downgraded legacy ADMIN accounts', async () => {
  const ctx = setup(), token = 'U'.repeat(43), cookie = auth.COOKIE + '=' + token;
  const legacy = { owner: hash('team-account'), expires_at: new Date(ctx.deps.now() + 60000).toISOString(), revoked: false };
  ctx.db.sessions.set(hash(token), legacy);
  await assert.rejects(auth.assertAdmin(request(undefined, { cookie }), { ...ctx.deps, workspace: 'orders' }), { status: 401 });
  assert.equal((await ctx.call(undefined, { cookie })).body.authenticated, false);
  legacy.owner = auth.ownerHash(env);
  ctx.db.accounts.get(legacy.owner).role = 'TEAM';
  await assert.rejects(auth.assertAdmin(request(undefined, { cookie }), { ...ctx.deps, workspace: 'inventory' }), { status: 401 });
});

test('logout revokes both keyed and supported legacy ADMIN rows for the presented cookie', async () => {
  const ctx = setup(), session = await bootstrap(ctx), token = session.cookie.split('=')[1];
  const keyed = ctx.db.sessions.get(keyedSessionHash(token));
  assert.ok(keyed);
  ctx.db.sessions.set(hash(token), { ...keyed });
  const logout = await ctx.call({ action: 'logout' }, { cookie: session.cookie, 'x-pure-admin-csrf': session.csrf });
  assert.equal(logout.statusCode, 200);
  assert.equal(ctx.db.sessions.get(keyedSessionHash(token)).revoked, true);
  assert.equal(ctx.db.sessions.get(hash(token)).revoked, true);
  assert.equal((await ctx.call(undefined, { cookie: session.cookie })).body.authenticated, false);
});

test('TEAM reset is bound to its account, registered mailbox and workspace; ADMIN sessions remain valid', async () => {
  const ctx = setup();
  const admin = await setupPassword(ctx);
  const adminCookie = admin.response.headers['Set-Cookie'].split(';')[0];
  const adminHash = ctx.db.credentials.get(auth.ownerHash(env));
  const requested = await ctx.call({ action: 'request_setup', username: 'fulfillment', email: 'attacker@example.test', recipient: 'attacker@example.test', return_to: 'marketing' });
  assert.equal(requested.statusCode, 202);
  const message = ctx.mail.at(-1).message;
  assert.deepEqual(message.to, ['team@example.test']);
  assert.equal(message.subject, 'Set your Molecule Dept. team password');
  assert.match(message.text, /Orders, Inventory/);
  assert.doesNotMatch(message.text, /Marketing/);
  const url = new URL(message.text.match(/https:\/\/[^\s]+/)[0]);
  assert.equal(url.pathname, '/admin-orders.html');
  const token = new URLSearchParams(url.hash.slice(1)).get('pure_admin_setup');
  assert.match(token, /^v3\./);
  const proof = auth.verifyLink(token, env, ctx.deps.now());
  assert.equal(proof.owner_hash, hash('team-account'));
  assert.throws(() => auth.verifyLink(token.replace(hash('team-account'), auth.ownerHash(env)), env, ctx.deps.now()), /invalid or expired/);
  const changed = await ctx.call({ action: 'set_password', token, username: 'owner_admin', role: 'ADMIN', password: 'new team password only' });
  assert.equal(changed.statusCode, 200);
  assert.equal(changed.body.role, 'TEAM');
  assert.equal(changed.body.return_to, '/admin-orders.html');
  const teamCookie = changed.headers['Set-Cookie'].split(';')[0], teamToken = teamCookie.split('=')[1];
  assert.ok(ctx.db.sessions.has(keyedSessionHash(teamToken)));
  assert.equal(ctx.db.sessions.has(hash(teamToken)), false);
  assert.equal((await ctx.call(undefined, { cookie: teamCookie })).body.role, 'TEAM');
  assert.equal(ctx.db.credentials.get(auth.ownerHash(env)), adminHash);
  assert.equal((await ctx.call(undefined, { cookie: adminCookie })).body.role, 'ADMIN');
  assert.equal((await ctx.call({ action: 'set_password', token, password: 'attempt replay password' })).statusCode, 401);
  assert.equal((await ctx.call({ action: 'password_login', username: 'owner_admin', password: 'new team password only' })).statusCode, 401);
});

test('unknown and disabled accounts cannot authenticate or send recovery email, and current role changes apply immediately', async () => {
  const ctx = setup();
  const { hashPassword } = require('../lib/admin-password');
  const team = ctx.db.accounts.get(hash('team-account'));
  ctx.db.credentials.set(team.owner_hash, await hashPassword('team test password only'));
  for (const name of [undefined, '', 'ab', '__proto__', 'x'.repeat(33)]) {
    const result = await ctx.call({ action: 'password_login', username: name, password: 'team test password only' });
    assert.equal(result.statusCode, 400);
  }
  const wrong = await ctx.call({ action: 'password_login', username: 'fulfillment', password: 'wrong password only' });
  const unknown = await ctx.call({ action: 'password_login', username: 'unregistered', password: 'team test password only' });
  assert.equal(unknown.statusCode, 401); assert.deepEqual(unknown.body, wrong.body);
  assert.equal((await ctx.call({ action: 'request_setup', username: 'unregistered' })).statusCode, 202);
  assert.equal(ctx.mail.length, 0);
  const login = await ctx.call({ action: 'password_login', username: 'fulfillment', password: 'team test password only' });
  const cookie = login.headers['Set-Cookie'].split(';')[0];
  team.active = false;
  assert.equal((await ctx.call(undefined, { cookie })).body.authenticated, false);
  assert.equal((await ctx.call({ action: 'password_login', username: 'fulfillment', password: 'team test password only' })).statusCode, 401);
  assert.equal((await ctx.call({ action: 'request_setup', username: 'fulfillment' })).statusCode, 202);
  assert.equal(ctx.mail.length, 0);
  team.active = true;
  const admin = await bootstrap(ctx);
  ctx.db.accounts.get(auth.ownerHash(env)).role = 'TEAM';
  const current = await ctx.call(undefined, { cookie: admin.cookie });
  assert.equal(current.body.role, 'TEAM');
  await assert.rejects(auth.assertAdmin(request(undefined, { cookie: admin.cookie }), ctx.deps), { status: 403 });
});
