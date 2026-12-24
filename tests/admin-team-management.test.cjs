'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, createHmac } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const auth = require('../lib/admin-auth');
const { hashPassword, verifyPassword } = require('../lib/admin-password');

// The actual handler, scrypt and PostgreSQL RPCs run together; only email is stubbed.
const env = {
  SITE_URL: 'https://www.moleculedept.com', ADMIN_AUTH_EMAIL: 'owner@example.test',
  ADMIN_ORDERS_PASSWORD: 'management-fixture-legacy-secret-'.repeat(3),
  ADMIN_AUTH_SIGNING_SECRET: 'management-fixture-signing-secret-'.repeat(3),
  RESEND_API_KEY: 'synthetic-email-key', ORDER_CONFIRMATION_FROM: 'PURE <orders@example.test>'
};
const ownerId = '11111111-1111-4111-8111-111111111111';
const teamId = '22222222-2222-4222-8222-222222222222';
const otherId = '33333333-3333-4333-8333-333333333333';
const ownerToken = 'a'.repeat(43), teamToken = 'b'.repeat(43), otherToken = 'c'.repeat(43);
const ownerPassword = 'owner fixture password preserved', teamPassword = 'team fixture password initial';
const digest = value => createHash('sha256').update(value).digest('hex');
const ownerHash = auth.ownerHash(env), teamHash = digest('management-team-account'), otherHash = digest('management-other-team');
const signingKey = createHmac('sha256', env.ADMIN_AUTH_SIGNING_SECRET).update('PURE admin authentication v1').digest();
const keyedHash = token => createHmac('sha256', signingKey).update('session-v2\n' + token).digest('hex');
const csrf = token => createHmac('sha256', signingKey).update('csrf\n' + token).digest('base64url');
const scalarRpcs = new Set([
  'pure_admin_password_status', 'pure_admin_password_attempt', 'pure_admin_password_setup_valid',
  'pure_admin_create_session', 'pure_admin_create_password_session', 'pure_admin_create_account_password_session',
  'pure_admin_set_password', 'pure_admin_request_password_setup', 'pure_admin_request_account_password_setup',
  'pure_admin_revoke_session', 'pure_admin_set_team_view'
]);
let pg, ownerEncoded, teamEncoded, mails, beforeRpc, conflictCode;
const db = {
  async rpc(name, args) {
    assert.match(name, /^pure_admin_[a-z_]+$/);
    const entries = Object.entries(args);
    entries.forEach(([key]) => assert.match(key, /^p_[a-z_]+$/));
    if (beforeRpc) await beforeRpc(name, args);
    if (name === 'pure_admin_manage_team_account' && conflictCode) return { error: { code: conflictCode, message: 'Private account record' } };
    try {
      const result = await pg.query(`select * from public.${name}(${entries.map(([key], i) => `${key} => $${i + 1}`).join(', ')})`, entries.map(([, value]) => value));
      const rows = JSON.parse(JSON.stringify(result.rows));
      return { data: scalarRpcs.has(name) ? rows[0]?.[name] : rows };
    } catch (error) { return { error: { code: error.code, message: error.message } }; }
  }
};
const deps = { env, db, sendEmail: async message => { mails.push(message); return { id: 'test-email' }; } };

test.before(async () => {
  pg = new PGlite();
  await pg.exec('create role anon; create role authenticated; create role service_role bypassrls; alter default privileges in schema public grant execute on functions to anon, authenticated;');
  const directory = path.join(__dirname, '../supabase/migrations');
  for (const suffix of ['_pure_passwordless_admin_sessions.sql', '_pure_admin_password_setup.sql', '_pure_admin_team_accounts.sql', '_pure_admin_team_management.sql']) {
    const files = fs.readdirSync(directory).filter(file => file.endsWith(suffix));
    assert.equal(files.length, 1, suffix);
    await pg.exec(fs.readFileSync(path.join(directory, files[0]), 'utf8'));
  }
  [ownerEncoded, teamEncoded] = await Promise.all([hashPassword(ownerPassword), hashPassword(teamPassword)]);
});
test.beforeEach(async () => {
  await pg.exec('reset role; delete from pure_admin.team_account_audit; delete from pure_admin.sessions; delete from pure_admin.login_requests; delete from pure_admin.password_attempts; delete from pure_admin.credentials; delete from pure_admin.accounts;');
  await pg.query(`insert into pure_admin.accounts (id, owner_hash, username, role, email) values
    ($1,$2,'owner_test','ADMIN',null),($3,$4,'team_test','TEAM','team@example.test'),($5,$6,'backup_test','TEAM','backup@example.test')`,
  [ownerId, ownerHash, teamId, teamHash, otherId, otherHash]);
  await pg.query('insert into pure_admin.credentials (owner_hash,password_hash) values ($1,$2),($3,$4),($5,$4)', [ownerHash, ownerEncoded, teamHash, teamEncoded, otherHash]);
  await pg.query("insert into pure_admin.sessions (session_hash,owner_hash,expires_at) values ($1,$2,now()+interval '1 hour'),($3,$4,now()+interval '1 hour'),($5,$6,now()+interval '1 hour')",
    [keyedHash(ownerToken), ownerHash, keyedHash(teamToken), teamHash, keyedHash(otherToken), otherHash]);
  await pg.exec('set role service_role;');
  mails = []; beforeRpc = null; conflictCode = null;
});
test.afterEach(async () => {
  const rows = (await pg.query('select * from pure_admin.team_account_audit')).rows;
  const serialized = JSON.stringify(rows);
  for (const secret of [ownerToken, teamToken, otherToken, ownerHash, teamHash, otherHash, ownerPassword, teamPassword, ownerEncoded, teamEncoded]) assert.ok(!serialized.includes(secret));
  assert.doesNotMatch(serialized, /password_hash|owner_hash|session_hash|scrypt-v1/);
  for (const row of rows) assert.ok(row.changed_fields.every(field => ['username', 'email', 'password'].includes(field)));
});
test.after(async () => { await pg?.close(); });

function request(body, { token = ownerToken, headers = {}, query = 'session' } = {}) {
  return { method: body === undefined ? 'GET' : 'POST', url: '/api/customer-config?admin_auth=' + query, body,
    headers: { origin: env.SITE_URL, 'sec-fetch-site': 'same-origin',
      ...(token ? { cookie: '__Host-pure_admin=' + token } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json', 'x-pure-admin-csrf': csrf(token || '') }), ...headers } };
}
async function call(body, options) {
  const res = { statusCode: 200, headers: {}, setHeader(key, value) { this.headers[key] = value; },
    status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; } };
  await auth.handle(request(body, options), res, deps);
  return res;
}
function safePublic(value) {
  const serialized = JSON.stringify(value);
  assert.doesNotMatch(serialized, /owner_hash|password_hash|session_hash|scrypt-v1/);
  for (const secret of [ownerToken, teamToken, otherToken, ownerHash, teamHash, otherHash, ownerPassword, teamPassword, ownerEncoded, teamEncoded]) assert.ok(!serialized.includes(secret));
}
async function account(id = teamId) { return (await pg.query('select id,username,email,role,active,version from pure_admin.accounts where id=$1', [id])).rows[0]; }
async function revoked(token) { return (await pg.query('select revoked_at is not null as revoked from pure_admin.sessions where session_hash=$1', [keyedHash(token)])).rows[0].revoked; }
function resetProof(mail) { return decodeURIComponent(mail.text.match(/#pure_admin_setup=([^\s]+)/)[1]); }
function status(res, expected) { assert.equal(res.statusCode, expected, JSON.stringify(res.body)); }

test('legacy and HTTP conflict codes preserve team-account state and return safe reload guidance', async () => {
  for (const code of ['40001', 'PT409']) {
    conflictCode = code;
    const res = await call({ action: 'team_update', account_id: teamId, version: 1, username: 'must_not_change' });
    status(res, 409); assert.match(res.body.error, /changed.*Refresh/); assert.doesNotMatch(JSON.stringify(res.body), /Private account/);
    assert.equal((await account()).username, 'team_test'); assert.equal((await account()).version, 1);
    assert.equal(await revoked(teamToken), false); assert.equal(mails.length, 0);
  }
});

test('only the authenticated owner can list public TEAM details', async () => {
  const res = await call(undefined, { query: 'team_accounts' });
  status(res, 200); safePublic(res.body);
  assert.deepEqual(res.body.accounts.map(row => row.username), ['backup_test', 'team_test']);
  for (const row of res.body.accounts) assert.deepEqual(Object.keys(row).sort(), ['active', 'email', 'id', 'role', 'username', 'version']);
  status(await call(undefined, { token: teamToken, query: 'team_accounts' }), 403);
  status(await call(undefined, { token: null, query: 'team_accounts' }), 401);
  status(await call(undefined, { token: null, query: 'team_accounts', headers: { 'x-admin-password': env.ADMIN_ORDERS_PASSWORD } }), 401);
  status(await call(undefined, { query: 'team_accounts', headers: { 'sec-fetch-site': 'cross-site' } }), 403);
});

test('management requires CSRF and ADMIN; privilege and proxy fields are rejected', async () => {
  for (const body of [{ action: 'team_update', account_id: teamId, version: 1, username: 'new_team' },
    { action: 'team_view_start', account_id: teamId }, { action: 'team_view_stop' }]) {
    for (const headers of [{ 'x-pure-admin-csrf': 'invalid' }, { origin: 'https://attacker.example' }, { 'sec-fetch-site': 'cross-site' }]) status(await call(body, { headers }), 403);
    status(await call(body, { token: teamToken }), 403);
    status(await call(body, { token: null, headers: { 'x-admin-password': env.ADMIN_ORDERS_PASSWORD } }), 401);
    for (const extra of [{ role: 'ADMIN' }, { actor_owner_hash: ownerHash }, { acting_as_owner_hash: teamHash }, { can_manage_team: true }, { active: false }, { owner_hash: ownerHash }]) status(await call({ ...body, ...extra }), 400);
  }
  assert.equal((await account()).version, 1);
  assert.equal((await pg.query('select count(*)::integer as count from pure_admin.team_account_audit')).rows[0].count, 0);
});

test('username and email edits revoke only target sessions and old reset proofs; the new username keeps its password', async () => {
  status(await call({ action: 'request_setup', username: 'team_test' }, { token: null }), 202);
  assert.deepEqual(mails[0].to, ['team@example.test']);
  const oldProof = resetProof(mails[0]);
  const res = await call({ action: 'team_update', account_id: teamId, version: 1, username: ' TEAM_RENAMED ', email: ' NEW-TEAM@EXAMPLE.TEST ' });
  status(res, 200); safePublic(res.body);
  assert.equal(res.body.account.username, 'team_renamed'); assert.equal(res.body.account.email, 'new-team@example.test'); assert.equal(res.body.account.version, 2);
  assert.equal(await revoked(teamToken), true); assert.equal(await revoked(ownerToken), false); assert.equal(await revoked(otherToken), false);
  assert.equal((await pg.query('select password_hash from pure_admin.credentials where owner_hash=$1', [ownerHash])).rows[0].password_hash, ownerEncoded);
  status(await call({ action: 'set_password', token: oldProof, password: 'rejected stale proof password' }, { token: null }), 401);
  status(await call({ action: 'password_login', username: 'team_test', password: teamPassword }, { token: null }), 401);
  const login = await call({ action: 'password_login', username: 'team_renamed', password: teamPassword }, { token: null });
  status(login, 200); safePublic(login.body); assert.equal(login.body.role, 'TEAM'); assert.equal(login.body.can_manage_team, false);
  await pg.exec("update pure_admin.login_requests set created_at=now()-interval '2 minutes'");
  status(await call({ action: 'request_setup', username: 'team_renamed', email: 'attacker@example.test' }, { token: null }), 202);
  assert.deepEqual(mails[1].to, ['new-team@example.test']);
});

test('password edits apply scrypt, reject the old password and reject stale account versions', async () => {
  const newPassword = 'new private team password';
  const res = await call({ action: 'team_update', account_id: teamId, version: 1, password: newPassword });
  status(res, 200); safePublic(res.body);
  const encoded = (await pg.query('select password_hash from pure_admin.credentials where owner_hash=$1', [teamHash])).rows[0].password_hash;
  assert.notEqual(encoded, newPassword); assert.equal(await verifyPassword(newPassword, encoded), true); assert.equal(await revoked(teamToken), true);
  status(await call({ action: 'password_login', username: 'team_test', password: teamPassword }, { token: null }), 401);
  const login = await call({ action: 'password_login', username: 'team_test', password: newPassword }, { token: null });
  status(login, 200); assert.equal(login.body.role, 'TEAM'); assert.equal(login.body.can_manage_team, false);
  status(await call({ action: 'team_update', account_id: teamId, version: 1, username: 'stale_update' }), 409);
  assert.equal((await account()).username, 'team_test'); assert.equal((await account()).version, 2);
});

test('only TEAM targets and well-formed versioned changes are accepted', async () => {
  for (const account_id of [ownerId, '99999999-9999-4999-8999-999999999999']) status(await call({ action: 'team_update', account_id, version: 1, username: 'new_name' }), 404);
  status(await call({ action: 'team_update', account_id: teamId, version: 1, username: 'owner_test' }), 409);
  for (const body of [{ username: 'new_name' }, { version: 0, username: 'new_name' }, { version: 1 },
    { version: 1, role: 'ADMIN' }, { version: 1, password: 'short' }, { version: 1, email: 'two@example.test,other@example.test' }]) status(await call({ action: 'team_update', account_id: teamId, ...body }), 400);
  assert.equal((await account(ownerId)).username, 'owner_test'); assert.equal((await account()).role, 'TEAM'); assert.equal((await account()).version, 1);
});

test('delegated view keeps the owner session but enforces TEAM workspaces, including when a legacy header is supplied', async () => {
  const view = await call({ action: 'team_view_start', account_id: teamId });
  status(view, 200); safePublic(view.body); assert.equal(view.headers['Set-Cookie'], undefined);
  assert.equal(view.body.role, 'TEAM'); assert.equal(view.body.username, 'team_test'); assert.equal(view.body.can_manage_team, true);
  assert.deepEqual(view.body.workspaces, ['orders', 'inventory']);
  assert.deepEqual(view.body.impersonating, { account_id: teamId, username: 'team_test', admin_username: 'owner_test' });
  assert.equal(view.body.return_to, '/admin-orders.html'); assert.equal((await call()).body.role, 'TEAM');
  for (const workspace of ['orders', 'inventory']) assert.equal((await auth.assertAdmin(request(), { ...deps, workspace })).role, 'TEAM');
  await assert.rejects(auth.assertAdmin(request(), deps), { status: 403 });
  await assert.rejects(auth.assertAdmin(request(undefined, { headers: { 'x-admin-password': env.ADMIN_ORDERS_PASSWORD } }), deps), { status: 403 });
  status(await call(undefined, { query: 'team_accounts' }), 200); assert.equal(await revoked(teamToken), false);
  const stopped = await call({ action: 'team_view_stop' }); status(stopped, 200); safePublic(stopped.body);
  assert.equal(stopped.body.role, 'ADMIN'); assert.equal(stopped.body.username, 'owner_test'); assert.equal(stopped.body.impersonating, null); assert.equal(stopped.body.can_manage_team, true);
  assert.equal((await auth.assertAdmin(request(), deps)).role, 'ADMIN');
});

test('current actor and target state is read on every request without trapping the owner in an inactive account', async () => {
  status(await call({ action: 'team_view_start', account_id: ownerId }), 404);
  status(await call({ action: 'team_view_start', account_id: teamId }), 200);
  await pg.query('update pure_admin.accounts set active=false where id=$1', [teamId]);
  const fallback = await call(); status(fallback, 200); assert.equal(fallback.body.role, 'ADMIN'); assert.equal(fallback.body.impersonating, null);
  status(await call({ action: 'team_view_stop' }), 200);
  status(await call({ action: 'team_view_start', account_id: teamId }), 404);
  await pg.query('update pure_admin.accounts set active=true where id=$1', [teamId]);
  status(await call({ action: 'team_view_start', account_id: teamId }), 200);
  await pg.query("update pure_admin.accounts set role='TEAM', email='former-owner@example.test' where id=$1", [ownerId]);
  const demoted = await call(); status(demoted, 200); assert.equal(demoted.body.role, 'TEAM'); assert.equal(demoted.body.can_manage_team, false); assert.equal(demoted.body.impersonating, null);
  status(await call({ action: 'team_view_stop' }), 403); status(await call(undefined, { query: 'team_accounts' }), 403);
  await pg.query('update pure_admin.accounts set active=false where id=$1', [ownerId]);
  assert.equal((await call()).body.authenticated, false);
});

test('logout from delegated view revokes only the real owner session', async () => {
  status(await call({ action: 'team_view_start', account_id: teamId }), 200);
  status(await call({ action: 'logout' }), 200);
  assert.equal(await revoked(ownerToken), true); assert.equal(await revoked(teamToken), false);
  const team = await call(undefined, { token: teamToken }); status(team, 200); assert.equal(team.body.authenticated, true); assert.equal(team.body.can_manage_team, false);
});

test('supported legacy ADMIN sessions can enter and exit TEAM view without gaining unrestricted effective permissions', async () => {
  const legacyToken = 'd'.repeat(43);
  await pg.query("insert into pure_admin.sessions (session_hash,owner_hash,expires_at) values ($1,$2,now()+interval '1 hour')", [digest(legacyToken), ownerHash]);
  const view = await call({ action: 'team_view_start', account_id: teamId }, { token: legacyToken }); status(view, 200); assert.equal(view.body.role, 'TEAM');
  await assert.rejects(auth.assertAdmin(request(undefined, { token: legacyToken }), deps), { status: 403 });
  const stopped = await call({ action: 'team_view_stop' }, { token: legacyToken }); status(stopped, 200); assert.equal(stopped.body.role, 'ADMIN');
});

test('the database revalidates ADMIN after HTTP authorization and rejects a concurrent actor demotion', async () => {
  beforeRpc = async name => {
    if (name !== 'pure_admin_manage_team_account') return;
    beforeRpc = null;
    await pg.query("update pure_admin.accounts set role='TEAM', email='former-owner@example.test' where id=$1", [ownerId]);
  };
  status(await call({ action: 'team_update', account_id: teamId, version: 1, username: 'unauthorized_rename' }), 403);
  assert.equal((await account()).username, 'team_test'); assert.equal((await account()).version, 1);
});

test('concurrent rename and email changes cannot mint a stale-username session or send an actionable stale-mailbox reset', async () => {
  beforeRpc = async name => {
    if (name !== 'pure_admin_create_account_password_session') return;
    beforeRpc = null;
    const result = await db.rpc('pure_admin_manage_team_account', { p_actor_owner_hash: ownerHash, p_account_id: teamId, p_expected_version: 1, p_username: 'current_team' });
    assert.equal(result.error, undefined);
  };
  const login = await call({ action: 'password_login', username: 'team_test', password: teamPassword }, { token: null });
  status(login, 401); assert.equal(login.headers['Set-Cookie'], undefined);
  beforeRpc = async name => {
    if (name !== 'pure_admin_request_account_password_setup') return;
    beforeRpc = null;
    const result = await db.rpc('pure_admin_manage_team_account', { p_actor_owner_hash: ownerHash, p_account_id: teamId, p_expected_version: 2, p_email: 'current-team@example.test' });
    assert.equal(result.error, undefined);
  };
  status(await call({ action: 'request_setup', username: 'current_team' }, { token: null }), 409);
  assert.equal(mails.length, 0);
  assert.equal((await pg.query('select count(*)::integer as count from pure_admin.login_requests')).rows[0].count, 0);
});
