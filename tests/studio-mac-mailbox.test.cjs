'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac, randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { ownerHash } = require('../lib/admin-auth');
const { handle } = require('../lib/admin-studio');
const { createStudioStore } = require('../lib/studio-store');
const { fixture } = require('./helpers/studio-storage-fixture.cjs');

const env = { SITE_URL: 'https://www.moleculedept.com', ADMIN_AUTH_EMAIL: 'owner@example.test',
  ADMIN_AUTH_SIGNING_SECRET: 'mac-fixture-signing-'.repeat(3), ADMIN_ORDERS_PASSWORD: 'legacy-fixture-'.repeat(3) };
const owner = ownerHash(env);
const signing = createHmac('sha256', env.ADMIN_AUTH_SIGNING_SECRET).update('PURE admin authentication v1').digest();
const mac = (label, token, encoding) => createHmac('sha256', signing).update(label+'\n'+token).digest(encoding);
const phone = 'p'.repeat(43), desktop = 'd'.repeat(43), team = 't'.repeat(43), foreign = 'f'.repeat(43), acting = 'a'.repeat(43);
const slot = 'ab'.repeat(32), packet = randomBytes(30).toString('base64url');
const ref = { namespace: 'oauth', key: 'mac-' + slot };
let f, db;

test.before(async () => {
  f = await fixture({ actorOwnerHash: owner });
  await f.pg.exec('reset role');
  await f.pg.exec(readFileSync(join(__dirname, '../supabase/migrations/20261130020000_studio_remove_computer_job_record_cap.sql'), 'utf8'));
  for (const [token, hash, as] of [[phone,owner],[desktop,owner],[team,f.team],[foreign,f.other],[acting,owner,f.team]]) {
    await f.pg.query("insert into pure_admin.sessions (session_hash,owner_hash,acting_as_owner_hash,expires_at) values ($1,$2,$3,now()+interval '1 hour')",
      [mac('session-v2', token, 'hex'), hash, as || null]);
  }
  await f.pg.exec('set role service_role');
  db = { async rpc(name, args) {
    if (name !== 'pure_admin_resolve_workspace_session') return f.db.rpc(name,args);
    return { data: (await f.pg.query('select * from public.pure_admin_resolve_workspace_session($1)', [args.p_session_hash])).rows };
  } };
});
test.after(async () => f?.pg.close());

async function call(action, body, { token = phone, headers = {}, now = Date.now } = {}) {
  const req = { method: body === undefined ? 'GET' : 'POST', url: '/api/customer-config?studio=' + action, body,
    headers: { cookie: '__Host-pure_admin=' + token, origin: env.SITE_URL, 'sec-fetch-site': 'same-origin',
      'content-type': 'application/json', 'x-pure-admin-csrf': mac('csrf',token,'base64url'), ...headers } };
  const res = { headers: {}, setHeader(k,v) { this.headers[k] = v; }, status(code) { this.code = code; return this; }, json(data) { this.body = data; } };
  await handle(req, res, null, { db, env, now });
  assert.equal(res.headers['Cache-Control'], 'private, no-store');
  return res;
}

test('Mac mailbox requires an authenticated owner POST with the correct origin and CSRF token on both actions', async () => {
  for (const [action, body] of [['mac_send', {slot,packet}], ['mac_take', {slot}]]) {
    const wrongMethod = await call(action, undefined);
    assert.equal(wrongMethod.code, 405);
    assert.equal(wrongMethod.headers.Allow, 'POST');
    for (const [opts, status] of [[{headers:{cookie:''}},401], [{headers:{cookie:'','x-admin-password':env.ADMIN_ORDERS_PASSWORD}},401],
      [{token:team},403], [{token:acting},403], [{token:foreign},401], [{headers:{origin:'https://untrusted.example'}},403],
      [{headers:{'x-pure-admin-csrf':''}},403], [{headers:{'content-type':'text/plain'}},415]]) {
      const res = await call(action,body,opts);
      assert.equal(res.code,status);
      assert.ok(!JSON.stringify(res.body).includes(packet));
    }
  }
  assert.equal(await f.store.recordGet(ref),null);
});

test('Mac mailbox rejects invalid slots, noncanonical packets and extra fields before accessing a record', async () => {
  for (const bad of [null,undefined,1,[slot],slot.toUpperCase(),slot+'\n',slot.slice(1),'mac-'+slot,'refresh:'+slot]) {
    assert.equal((await call('mac_send',{slot:bad,packet})).code,400);
    assert.equal((await call('mac_take',{slot:bad})).code,400);
  }
  for (const bad of [null,undefined,[packet],{},'A'.repeat(39),'A'.repeat(62001),packet+'=',packet+'A',packet+'AB',packet+'\n','+'.repeat(40)]) {
    assert.equal((await call('mac_send',{slot,packet:bad})).code,400);
  }
  for (const extra of [{namespace:'job'},{key:slot},{owner_hash:f.other},{expiresAt:'forever'},{version:1},{prompt:'private'}]) {
    assert.equal((await call('mac_take',{slot,...extra})).code,400);
    assert.equal((await call('mac_send',{slot,packet,...extra})).code,400);
  }
  assert.equal((await call('mac_take',{slot,packet})).code,400);
  assert.equal((await call('mac_send',{slot,packet:'a'.repeat(131072)})).code,413);
  assert.equal(await f.store.recordGet(ref),null);
});

test('Mac mailbox transfers opaque min/max packets once across sessions, with owner isolation, expiry and no overwrite', async () => {
  const other = createStudioStore({db,ownerHash:f.other});
  const now = Date.now();
  await f.store.recordPut({namespace:'oauth',key:slot,value:{secret:'unrelated'},expiresAt:new Date(now+600000).toISOString()});
  await f.store.recordPut({...ref,namespace:'job',value:{secret:'unrelated'}});
  for (const value of [packet,randomBytes(46500).toString('base64url')]) {
    assert.deepEqual((await call('mac_take',{slot})).body,{packet:null});
    const sent = await call('mac_send',{slot,packet:value},{now:()=>now});
    assert.equal(sent.code,200);
    assert.deepEqual(sent.body,{ok:true});
    const row = await f.store.recordGet(ref);
    assert.deepEqual(row.value,{packet:value});
    assert.equal(Date.parse(row.expires_at),now+75000);
    assert.equal(await other.recordTake(ref),null);
    assert.equal((await call('mac_send',{slot,packet})).code,409);
    const taken = await Promise.all([desktop,phone].map(token=>call('mac_take',{slot},{token})));
    assert.equal(taken.filter(r=>r.code===200 && r.body.packet===value).length,1);
    assert.equal(taken.filter(r=>r.code===200 && r.body.packet===null).length,1);
    assert.deepEqual((await call('mac_take',{slot})).body,{packet:null});
    assert.equal(await f.store.recordGet(ref),null);
  }
  assert.deepEqual((await f.store.recordGet({...ref,key:slot})).value,{secret:'unrelated'});
  assert.deepEqual((await f.store.recordGet({...ref,namespace:'job'})).value,{secret:'unrelated'});
});

test('Expired or malformed mailbox records cannot return expired data or storage metadata', async () => {
  assert.deepEqual((await call('mac_send',{slot,packet})).body,{ok:true});
  await f.pg.exec("reset role; update pure_admin.studio_records set expires_at=now()-interval '1 second' where namespace='oauth' and key like 'mac-%'; set role service_role");
  assert.deepEqual((await call('mac_take',{slot})).body,{packet:null});
  await f.store.recordPut({...ref,value:{packet:'malformed',secret:'unrelated'},expiresAt:new Date(Date.now()+75000).toISOString()});
  const failed=await call('mac_take',{slot});
  assert.equal(failed.code,503);
  assert.doesNotMatch(JSON.stringify(failed.body),/unrelated|malformed/);
  assert.deepEqual((await call('mac_take',{slot})).body,{packet:null});
});
