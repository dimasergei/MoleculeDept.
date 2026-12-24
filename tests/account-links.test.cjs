'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const links = require('../lib/account-links');
const returnPath = require('../lib/return-path');
const brand = require('../config/brand.json');

const env = {SITE_URL: brand.origin, CHECKOUT_RATE_LIMIT_SECRET: 'x'.repeat(40), ORDER_CONFIRMATION_FROM: 'PURE <orders@getpurelabs.com>', SUPABASE_URL: 'https://fixture.supabase.co', SUPABASE_ANON_KEY: 'anon'};
const user = (extra = {}) => ({id: '10000000-0000-4000-8000-000000000001', email: 'lab@example.test', email_confirmed_at: '2026-12-01T00:00:00Z', ...extra});

// Behaves like the login service: a new address gets a sign-up token, a known one a recovery token.
function service(found) {
  const calls = [];
  let count = 0, current = found;
  return {calls, auth: {admin: {
    async generateLink({type, email, options}) {
      calls.push(['link', type, email, options]);
      if (!current && type === 'recovery') return {data: null, error: {status: 404, code: 'user_not_found'}};
      const created = !current;
      current ||= user({email_confirmed_at: null});
      return {data: {user: current, properties: {hashed_token: 'token' + ++count, verification_type: created ? 'signup' : type}}, error: null};
    },
    async updateUserById(id, values) {calls.push(['update', id, values]); return {data: {}, error: null};}
  }}};
}
async function post(db, body, changes = {}) {
  const sent = [], limits = [], result = {headers: {}};
  const res = {setHeader(name, value) {result.headers[name] = value;}, status(code) {result.status = code; return this;}, json(value) {result.body = value; return this;}};
  const req = {method: 'POST', headers: {origin: brand.origin, 'content-type': 'application/json', 'x-real-ip': '203.0.113.9', ...changes.headers}, body, ...(changes.method ? {method: changes.method} : {})};
  await links.handle(req, res, new URLSearchParams(changes.query || 'account=link'), {db, env, pause: async () => {}, rateLimit: async (_, key) => {limits.push(key); if (changes.limited) throw Object.assign(Error('Too many checkout attempts.'), {status: 429});},
    sendEmail: async (message, options) => {if (changes.unsent) throw Error('provider'); sent.push({message, options});}, ...changes.deps});
  return {...result, sent, limits};
}
const create = {purpose: 'create', email: ' Lab@Example.test ', research: true, next: '/lab-accounts'};

test('a new address gets one branded email with a working link and the same neutral answer', async () => {
  const db = service(null), result = await post(db, create);
  assert.deepEqual([result.status, result.body], [200, {status: 'sent'}]);
  assert.equal(result.headers['Cache-Control'], 'private, no-store');
  assert.deepEqual(result.limits, ['account-link-address:203.0.113.9', 'account-link:lab@example.test']);
  assert.equal(result.sent.length, 1);
  const {message, options} = result.sent[0], url = new URL(/https:\/\/\S+token_hash=\S+/.exec(message.text)[0]);
  assert.deepEqual([message.from, message.to, message.reply_to], [`${brand.sender} <${brand.support}>`, ['lab@example.test'], brand.support]);
  assert.equal(message.subject, `Finish creating your ${brand.name} login`);
  assert.deepEqual([url.origin, url.pathname, url.searchParams.get('token_hash'), url.searchParams.get('next')], [brand.origin, '/account/password', 'token1', '/lab-accounts']);
  assert(message.html.includes(url.href.replace(/&/g, '&amp;')));
  assert.match(message.text, /works once, for one hour/);
  assert.doesNotMatch(message.html + message.text, /getpurelabs|\bPure\b/);
  assert.equal(options.idempotencyKey, 'account-link/token1');
  assert.match(db.calls[0][3].data.research_use_confirmed_at, /^20/);
  assert.equal(db.calls.length, 1);
});

test('an unfinished sign-up loses any earlier password before the link is sent', async () => {
  const db = service(user({email_confirmed_at: null})), result = await post(db, create);
  assert.deepEqual(db.calls.map(row => row[0]), ['link', 'update', 'link']);
  assert(db.calls[1][2].password.length > 40);
  assert.match(result.sent[0].message.text, /token2/);
  assert.equal(result.sent[0].message.subject, `Finish creating your ${brand.name} login`);
});

test('a known address is told it has a login, and a reset never reveals an unknown one', async () => {
  const known = await post(service(user()), create);
  assert.equal(known.sent[0].message.subject, `You already have a ${brand.name} login`);
  const reset = await post(service(user()), {purpose: 'reset', email: 'lab@example.test'});
  assert.equal(reset.sent[0].message.subject, `Choose a new ${brand.name} password`);
  assert.doesNotMatch(reset.sent[0].message.text, /next=/);
  const missing = await post(service(null), {purpose: 'reset', email: 'nobody@example.test'});
  assert.deepEqual([missing.status, missing.body, missing.sent.length], [200, {status: 'sent'}, 0]);
});

test('unsafe, incomplete and repeated requests send nothing', async () => {
  const cases = [
    [{...create, email: 'a@b.c,d@e.f'}, {}, 400], [{...create, email: 'nope'}, {}, 400], [{...create, research: undefined}, {}, 400], [{...create, purpose: 'other'}, {}, 400],
    [create, {headers: {origin: 'https://elsewhere.example'}}, 403], [create, {headers: {origin: 'https://getpurelabs.com'}}, 403], [create, {headers: {'content-type': 'text/plain'}}, 415],
    [create, {method: 'GET'}, 405], [create, {query: 'account=other'}, 404], [create, {limited: true}, 429], [create, {unsent: true}, 503]
  ];
  for (const [body, changes, status] of cases) {
    const result = await post(service(null), body, changes);
    assert.deepEqual([result.status, result.sent.length], [status, 0]);
    assert.doesNotMatch(result.body.error, /checkout|provider/i);
  }
  const trap = service(null), result = await post(trap, {...create, website: 'https://spam.example'});
  assert.deepEqual([result.status, result.body, result.sent.length, trap.calls.length], [200, {status: 'sent'}, 0, 0]);
});

test('Google is offered only when it can return to this store', async () => {
  const ask = async (location, enabled = true) => {
    links.resetGoogleCheck();
    const urls = [];
    const fetchImpl = async url => {
      urls.push(url);
      return url.endsWith('/settings') ? {json: async () => ({external: {google: enabled}})} : {headers: new Headers({location})};
    };
    const result = await post(null, undefined, {method: 'GET', query: 'account=options', deps: {fetchImpl, now: () => 1e12}});
    assert.equal(new URL(urls[1]).searchParams.get('redirect_to'), brand.origin + '/account');
    return result;
  };
  const ready = await ask(brand.origin + '/account#error=access_denied');
  assert.deepEqual([ready.status, ready.body], [200, {google: true}]);
  assert.match(ready.headers['Cache-Control'], /s-maxage=300/);
  assert.deepEqual((await ask('https://getpurelabs.com#error=access_denied')).body, {google: false});
  assert.deepEqual((await ask(brand.origin + '/account', false)).body, {google: false});
  assert.deepEqual((await ask('')).body, {google: false});
});

test('return addresses stay on this site and never loop back to a sign-in page', () => {
  for (const path of ['/lab-accounts', '/checkout?balance=1', '/account/purchases?id=1', '/pay?invoice=1#x']) assert.equal(returnPath(path), path);
  for (const path of ['//evil.example', '/\\evil.example', '/.//evil.example', '/a/..//evil.example', 'https://evil.example', 'javascript:alert(1)', '/ x', '', null, '/account/login?returnTo=%2F', '/account/../account/signup', '/account/password?token_hash=x'])
    assert.equal(returnPath(path), '/account');
});

test('the public API routes these requests before the store rules', () => {
  const source = readFileSync(require.resolve('../api/customer-config.js'), 'utf8');
  assert(source.indexOf("searchParams.has('account')") > 0 && source.indexOf("searchParams.has('account')") < source.indexOf("storefront-scope').allow"));
});
