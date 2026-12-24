'use strict';

const { createHash, createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const { configuredOrigin, isAllowedOrigin } = require('./checkout-security');
const { emailSender } = require('./brand-display');
const { name: storeName } = require('../config/brand.json');
const { sendEmail } = require('./resend-email');
const { hashPassword, verifyPassword, validatePassword } = require('./admin-password');

const COOKIE = '__Host-pure_admin';
const LINK_SECONDS = 30 * 60;
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const PATHS = Object.freeze({ home: '/admin-home.html', orders: '/admin-orders.html', marketing: '/admin-marketing.html', inventory: '/admin-inventory.html', studio: '/admin-studio.html' });
const USERNAME = /^[a-z0-9][a-z0-9_.-]{2,31}$/;
const OWNER = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const WORKSPACES = Object.freeze({ ADMIN: Object.freeze(['home', 'orders', 'marketing', 'inventory', 'studio']), TEAM: Object.freeze(['orders', 'inventory']) });

function fail(status, message) { const error = new Error(message); error.status = status; throw error; }
function hash(value) { return createHash('sha256').update(value).digest('hex'); }
function equal(a, b) {
  return typeof a === 'string' && typeof b === 'string' && a.length <= 4096 && b.length <= 4096 &&
    timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}
function passwordMatches(provided, expected) {
  return typeof expected === 'string' && expected.length >= 32 && equal(provided, expected);
}
function signingKey(env) {
  const key = env.ADMIN_AUTH_SIGNING_SECRET || env.ADMIN_ORDERS_PASSWORD;
  if (typeof key !== 'string' || key.length < 32) fail(503, 'Admin sign-in is temporarily unavailable.');
  return createHmac('sha256', key).update('PURE admin authentication v1').digest();
}
function ownerMailbox(env) {
  return mailbox(env.ADMIN_AUTH_EMAIL || env.ADMIN_ORDER_EMAIL);
}
function mailbox(configured) {
  const value = typeof configured === 'string' ? configured.trim() : '';
  // Only one plain mailbox is accepted. Never accept display names, lists or request input.
  if (value.length > 254 || /[\s,;<>\r\n]/.test(value)) fail(503, 'Admin sign-in is temporarily unavailable.');
  const parts = value.split('@');
  if (parts.length !== 2 || parts[0].length < 1 || parts[0].length > 64 ||
      !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(parts[0]) ||
      parts[0].startsWith('.') || parts[0].endsWith('.') || parts[0].includes('..') ||
      !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/.test(parts[1])) {
    fail(503, 'Admin sign-in is temporarily unavailable.');
  }
  return value.toLowerCase();
}
function ownerHash(env) { return createHmac('sha256', signingKey(env)).update('owner\n' + ownerMailbox(env)).digest('hex'); }
function csrfToken(token, env) { return createHmac('sha256', signingKey(env)).update('csrf\n' + token).digest('base64url'); }
function sessionHash(token, env) { return createHmac('sha256', signingKey(env)).update('session-v2\n' + token).digest('hex'); }
function dbFor(deps) { return deps.db || require('./inventory-db').inventoryDb(); }
async function rpc(db, name, args) {
  const result = await db.rpc(name, args);
  if (result.error) fail(503, 'Admin authentication storage is temporarily unavailable.');
  return result.data;
}
function username(value) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!USERNAME.test(normalized)) fail(400, 'Enter your username.');
  return normalized;
}
function accountRow(value) {
  const row = Array.isArray(value) ? value[0] : value;
  if (!row || !OWNER.test(row.owner_hash) || !USERNAME.test(row.username) || !Object.hasOwn(WORKSPACES, row.role)) return null;
  return row;
}
async function getAccount(db, name) { return accountRow(await rpc(db, 'pure_admin_get_account', { p_username: name })); }
async function getAccountByOwner(db, owner) { return accountRow(await rpc(db, 'pure_admin_get_account_by_owner', { p_owner_hash: owner })); }
function identity(account) {
  return { username: account.username, role: account.role, workspaces: [...WORKSPACES[account.role]],
    can_manage_team: account.can_manage_team ?? account.role === 'ADMIN', impersonating: account.impersonating || null };
}
function unknownAccountHash(env, name) { return createHmac('sha256', signingKey(env)).update('unknown-account\n' + name).digest('hex'); }
function accountDestination(account, requested) {
  if (!Object.hasOwn(PATHS, requested)) fail(400, 'Choose an admin workspace.');
  return WORKSPACES[account.role].includes(requested) ? requested : 'orders';
}
function publicSession(account, token, expiresAt, env) {
  return { authenticated: true, csrf_token: csrfToken(token, env), expires_at: expiresAt, ...identity(account) };
}
function sessionCookie(req) {
  const header = req.headers?.cookie;
  if (typeof header !== 'string' || header.length > 16384) return null;
  const matches = header.split(';').map(v => v.trim()).filter(v => v.startsWith(COOKIE + '='));
  if (matches.length !== 1) return null;
  const token = matches[0].slice(COOKIE.length + 1);
  return TOKEN.test(token) ? token : null;
}
function hasSessionCookie(req) {
  return typeof req.headers?.cookie === 'string' && req.headers.cookie.split(';').some(value => value.trim().startsWith(COOKIE + '='));
}
function requestIpHash(req, env) {
  const address = String(req.headers?.['x-vercel-forwarded-for'] || req.headers?.['x-real-ip'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim().slice(0, 100);
  return createHmac('sha256', signingKey(env)).update('ip\n' + address).digest('hex');
}
function requireOrigin(req, env) {
  if (req.headers?.['sec-fetch-site'] === 'cross-site' || !isAllowedOrigin(req.headers?.origin, env.SITE_URL)) {
    fail(403, 'Request origin not allowed.');
  }
}
function checkCookieRequest(req, token, env) {
  if (req.headers?.['sec-fetch-site'] === 'cross-site' ||
      (req.headers?.origin && !isAllowedOrigin(req.headers.origin, env.SITE_URL))) {
    fail(403, 'Request origin not allowed.');
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    requireOrigin(req, env);
    if (!equal(req.headers?.['x-pure-admin-csrf'], csrfToken(token, env))) fail(403, 'Admin request verification failed. Refresh and retry.');
  }
}
async function readSession(req, deps = {}) {
  const token = sessionCookie(req);
  if (!token) return null;
  const env = deps.env || process.env;
  checkCookieRequest(req, token, env);
  const db = dbFor(deps);
  let storedHash = sessionHash(token, env);
  let row = accountRow(await rpc(db, 'pure_admin_resolve_workspace_session', { p_session_hash: storedHash }));
  if (!row) {
    // Preserve owner sessions issued before account roles. TEAM sessions must
    // always be keyed so rotating the signing secret invalidates their cookies.
    storedHash = hash(token);
    row = accountRow(await rpc(db, 'pure_admin_resolve_workspace_session', { p_session_hash: storedHash }));
    if (row?.role !== 'ADMIN' || row.owner_hash !== ownerHash(env)) return null;
  }
  if (!row?.expires_at || !Number.isFinite(Date.parse(row.expires_at)) || Date.parse(row.expires_at) <= (deps.now || Date.now)()) return null;
  if (row.role === 'ADMIN' && row.owner_hash !== ownerHash(env)) return null;
  const actual = { owner_hash: row.owner_hash, actor_role: row.role, actor_username: row.username, session_hash: storedHash };
  let effective = { ...row, can_manage_team: row.role === 'ADMIN', impersonating: null };
  if (row.acting_as_id) {
    if (row.role !== 'ADMIN' || !UUID.test(row.acting_as_id) || !OWNER.test(row.acting_as_owner_hash) ||
        !USERNAME.test(row.acting_as_username) || row.acting_as_owner_hash === row.owner_hash) fail(503, 'Account access is temporarily unavailable.');
    effective = { ...effective, username: row.acting_as_username, role: 'TEAM', impersonating: {
      account_id: row.acting_as_id, username: row.acting_as_username, admin_username: row.username
    } };
  }
  return { token, ...actual, expires_at: row.expires_at, csrf_token: csrfToken(token, env), ...identity(effective) };
}
async function assertAdmin(req, deps = {}) {
  const env = deps.env || process.env;
  // A present browser session always determines effective permissions, including
  // TEAM view. A legacy header cannot override that session's restricted role.
  if (!hasSessionCookie(req) && passwordMatches(req.headers?.['x-admin-password'], env.ADMIN_ORDERS_PASSWORD)) return { method: 'legacy', role: 'ADMIN', workspaces: [...WORKSPACES.ADMIN] };
  const session = await readSession(req, deps);
  if (!session) fail(401, 'Unauthorized.');
  // Existing callers remain ADMIN-only; fulfillment handlers explicitly opt in.
  if (session.role !== 'ADMIN' && (!['orders', 'inventory'].includes(deps.workspace) || !session.workspaces.includes(deps.workspace))) {
    fail(403, 'Your TEAM account does not have access to this action.');
  }
  return { method: 'session', ...session };
}
async function requireAdmin(req, res, deps = {}) {
  try { await assertAdmin(req, deps); return true; }
  catch (error) {
    const status = [401, 403, 503].includes(error.status) ? error.status : 503;
    res.status(status).json({ error: status === 503 ? 'Admin authentication is temporarily unavailable.' : error.message });
    return false;
  }
}
function makeLink(env, returnTo, now = Date.now(), nonce = randomBytes(32).toString('base64url')) {
  if (!Object.hasOwn(PATHS, returnTo) || !TOKEN.test(nonce)) fail(400, 'Choose an admin workspace.');
  const payload = ['v2', Math.floor(now / 1000), nonce, returnTo].join('.');
  const signature = createHmac('sha256', signingKey(env)).update('password-setup\n' + payload + '\n' + ownerHash(env)).digest('base64url');
  return { token: payload + '.' + signature, nonce_hash: hash(nonce), return_to: PATHS[returnTo], expires_at: new Date(now + LINK_SECONDS * 1000).toISOString() };
}
function makeAccountLink(env, account, returnTo, now = Date.now(), nonce = randomBytes(32).toString('base64url')) {
  const destination = accountDestination(account, returnTo);
  if (!OWNER.test(account.owner_hash) || !TOKEN.test(nonce)) fail(400, 'Invalid password setup request.');
  const payload = ['v3', Math.floor(now / 1000), nonce, destination, account.owner_hash].join('.');
  const signature = createHmac('sha256', signingKey(env)).update('password-setup\n' + payload).digest('base64url');
  return { token: payload + '.' + signature, nonce_hash: hash(nonce), return_to: PATHS[destination], expires_at: new Date(now + LINK_SECONDS * 1000).toISOString() };
}
function verifyLink(value, env, now = Date.now()) {
  if (typeof value !== 'string' || value.length > 260) fail(401, 'This password setup link is invalid or expired. Request a new link.');
  const parts = value.split('.');
  const accountLink = parts[0] === 'v3';
  if (parts.length !== (accountLink ? 6 : 5) || !['v2', 'v3'].includes(parts[0]) || !/^\d{10}$/.test(parts[1]) ||
      !TOKEN.test(parts[2]) || !Object.hasOwn(PATHS, parts[3]) || !TOKEN.test(parts.at(-1)) || (accountLink && !OWNER.test(parts[4]))) {
    fail(401, 'This password setup link is invalid or expired. Request a new link.');
  }
  const issued = Number(parts[1]) * 1000;
  if (issued > now + 30000 || issued + LINK_SECONDS * 1000 <= now) fail(401, 'This password setup link is invalid or expired. Request a new link.');
  const owner = accountLink ? parts[4] : ownerHash(env);
  const signed = accountLink ? parts.slice(0, 5).join('.') : parts.slice(0, 4).join('.') + '\n' + owner;
  const signature = createHmac('sha256', signingKey(env)).update('password-setup\n' + signed).digest('base64url');
  if (!equal(parts.at(-1), signature)) fail(401, 'This password setup link is invalid or expired. Request a new link.');
  return { nonce_hash: hash(parts[2]), owner_hash: owner, return_to: PATHS[parts[3]] };
}
function setCookie(res, token, maxAge = SESSION_SECONDS) {
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Strict`);
}
function jsonBody(req) {
  if (String(req.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') fail(415, 'JSON required.');
  const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if (Buffer.byteLength(raw, 'utf8') > 2048) fail(413, 'Admin request too large.');
  let body; try { body = JSON.parse(raw); } catch { fail(400, 'Invalid admin request.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Invalid admin request.');
  return body;
}
async function createSession(res, env, db, now, nonceHash = null) {
  const account = await getAccountByOwner(db, ownerHash(env));
  if (!account || account.role !== 'ADMIN') fail(503, 'Admin sign-in is temporarily unavailable.');
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now + SESSION_SECONDS * 1000).toISOString();
  const accepted = await rpc(db, 'pure_admin_create_session', {
    p_session_hash: sessionHash(token, env), p_owner_hash: ownerHash(env), p_expires_at: expiresAt, p_nonce_hash: nonceHash
  });
  if (accepted !== true) fail(401, 'This sign-in link has expired or was already used. Request a new link.');
  setCookie(res, token);
  return publicSession(account, token, expiresAt, env);
}
async function ownerSession(req, deps) {
  const session = await readSession(req, deps);
  if (!session) fail(401, 'Sign in to your ADMIN account.');
  if (session.actor_role !== 'ADMIN' || session.owner_hash !== ownerHash(deps.env || process.env)) fail(403, 'Only ADMIN can manage team accounts.');
  return session;
}
async function managementRpc(db, name, args) {
  const result = await db.rpc(name, args);
  if (result.error) {
    const messages = {
      '42501': [403, 'Only ADMIN can manage team accounts.'],
      P0002: [404, 'This TEAM account is unavailable. Refresh the account list.'],
      '40001': [409, 'This account changed. Refresh its details before saving again.'],
      PT409: [409, 'This account changed. Refresh its details before saving again.'],
      '23505': [409, 'That username is already in use. Choose another username.'],
      '22023': [400, 'Check the account details and try again.'],
      '22P02': [400, 'Choose a TEAM account.']
    };
    const [status, message] = messages[result.error.code] || [503, 'Team account management is temporarily unavailable.'];
    fail(status, message);
  }
  return result.data;
}
function teamAccount(value) {
  const row = Array.isArray(value) ? value[0] : value;
  if (!row || !UUID.test(row.id) || !USERNAME.test(row.username) || row.role !== 'TEAM' ||
      typeof row.active !== 'boolean' || !Number.isSafeInteger(row.version) || row.version < 1) fail(503, 'Team account details are temporarily unavailable.');
  return { id: row.id, username: row.username, email: mailbox(row.email), role: 'TEAM', active: row.active, version: row.version };
}
function allowedFields(body, fields) {
  if (Object.keys(body).some(key => !fields.includes(key))) fail(400, 'Unsupported account change.');
}
async function manageTeam(req, res, body, deps) {
  const admin = await ownerSession(req, deps), db = dbFor(deps), env = deps.env || process.env;
  if (body.action === 'team_update') {
    allowedFields(body, ['action', 'account_id', 'version', 'username', 'email', 'password']);
    if (!UUID.test(body.account_id) || !Number.isSafeInteger(body.version) || body.version < 1) fail(400, 'Choose an account and refresh its details.');
    if (!['username', 'email', 'password'].some(key => Object.hasOwn(body, key))) fail(400, 'Enter the account details you want to change.');
    const name = Object.hasOwn(body, 'username') ? username(body.username) : null;
    let email = null;
    if (Object.hasOwn(body, 'email')) {
      try { email = mailbox(body.email); } catch { fail(400, 'Enter a valid recovery email address.'); }
    }
    const encoded = Object.hasOwn(body, 'password') ? await hashPassword(body.password) : null;
    const updated = await managementRpc(db, 'pure_admin_manage_team_account', {
      p_actor_owner_hash: admin.owner_hash, p_account_id: body.account_id, p_expected_version: body.version,
      p_username: name, p_email: email, p_password_hash: encoded
    });
    return res.status(200).json({ account: teamAccount(updated) });
  }
  allowedFields(body, body.action === 'team_view_start' ? ['action', 'account_id'] : ['action']);
  if (body.action === 'team_view_start' && !UUID.test(body.account_id)) fail(400, 'Choose a TEAM account.');
  const accepted = await managementRpc(db, 'pure_admin_set_team_view', {
    p_actor_owner_hash: admin.owner_hash, p_actor_session_hash: admin.session_hash,
    p_target_account_id: body.action === 'team_view_start' ? body.account_id : null
  });
  if (accepted !== true) fail(409, 'The account view could not be changed. Refresh and try again.');
  const current = await readSession(req, deps);
  if (!current) fail(401, 'Your ADMIN session expired. Sign in again.');
  return res.status(200).json({ ...publicSession(current, current.token, current.expires_at, env), return_to: PATHS.orders });
}
async function handle(req, res, deps = {}) {
  const env = deps.env || process.env, now = (deps.now || Date.now)();
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Vary', 'Cookie');
  try {
    if (req.method === 'GET') {
      if (new URL(req.url || '/', 'https://admin.invalid').searchParams.get('admin_auth') === 'team_accounts') {
        const admin = await ownerSession(req, deps);
        const accounts = await managementRpc(dbFor(deps), 'pure_admin_list_team_accounts', { p_actor_owner_hash: admin.owner_hash });
        if (!Array.isArray(accounts)) fail(503, 'Team account details are temporarily unavailable.');
        return res.status(200).json({ accounts: accounts.map(teamAccount) });
      }
      const session = await readSession(req, deps);
      if (session) return res.status(200).json(publicSession(session, session.token, session.expires_at, env));
      const configured = await rpc(dbFor(deps), 'pure_admin_password_status', { p_owner_hash: ownerHash(env) });
      return res.status(200).json({ authenticated: false, password_configured: configured === true });
    }
    if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'Method not allowed.' }); }
    requireOrigin(req, env);
    const body = jsonBody(req);
    if (['team_update', 'team_view_start', 'team_view_stop'].includes(body.action)) return await manageTeam(req, res, body, deps);
    if (body.action === 'logout') {
      const token = sessionCookie(req);
      if (token) {
        checkCookieRequest(req, token, env);
        const db = dbFor(deps);
        await rpc(db, 'pure_admin_revoke_session', { p_session_hash: sessionHash(token, env) });
        const legacyHash = hash(token);
        const legacy = accountRow(await rpc(db, 'pure_admin_resolve_session', { p_session_hash: legacyHash }));
        if (legacy?.role === 'ADMIN' && legacy.owner_hash === ownerHash(env)) {
          await rpc(db, 'pure_admin_revoke_session', { p_session_hash: legacyHash });
        }
      }
      setCookie(res, '', 0);
      return res.status(200).json({ authenticated: false });
    }
    if (body.action === 'bootstrap') {
      if (!passwordMatches(req.headers?.['x-admin-password'], env.ADMIN_ORDERS_PASSWORD)) fail(401, 'Unauthorized.');
      return res.status(200).json(await createSession(res, env, dbFor(deps), now));
    }
    const db = dbFor(deps);
    if (body.action === 'password_login') {
      const name = username(body.username);
      if (typeof body.password !== 'string' || Buffer.byteLength(body.password, 'utf8') > 512) fail(400, 'Enter your admin password.');
      const account = await getAccount(db, name);
      const owner = account?.owner_hash || unknownAccountHash(env, name);
      const permitted = await rpc(db, 'pure_admin_password_attempt', { p_owner_hash: owner, p_ip_hash: requestIpHash(req, env) });
      if (permitted !== true) fail(429, 'Too many password attempts. Wait 15 minutes and try again.');
      const value = await rpc(db, 'pure_admin_get_password', { p_owner_hash: owner });
      const row = Array.isArray(value) ? value[0] : value;
      const encoded = row?.password_hash || '';
      if (!await verifyPassword(body.password, encoded) || !account) fail(401, 'Username or password not recognized. Try again or reset your password.');
      if (account.role === 'ADMIN' && account.owner_hash !== ownerHash(env)) fail(401, 'Username or password not recognized. Try again or reset your password.');
      const token = randomBytes(32).toString('base64url');
      const expiresAt = new Date(now + SESSION_SECONDS * 1000).toISOString();
      const accepted = await rpc(db, 'pure_admin_create_account_password_session', {
        p_session_hash: sessionHash(token, env), p_owner_hash: owner, p_expires_at: expiresAt, p_password_hash: encoded, p_username: name
      });
      if (accepted !== true) fail(401, 'Your password changed. Sign in with your current password.');
      setCookie(res, token);
      return res.status(200).json(publicSession(account, token, expiresAt, env));
    }
    if (body.action === 'set_password') {
      const proof = verifyLink(body.token, env, now);
      validatePassword(body.password);
      const owner = proof.owner_hash;
      const account = await getAccountByOwner(db, owner);
      if (!account || (account.role === 'ADMIN' && owner !== ownerHash(env))) fail(401, 'This password setup link is invalid or expired. Request a new link.');
      const valid = await rpc(db, 'pure_admin_password_setup_valid', { p_nonce_hash: proof.nonce_hash, p_owner_hash: owner });
      if (valid !== true) fail(401, 'This password setup link has expired or was already used. Request a new link.');
      const encoded = await hashPassword(body.password);
      const token = randomBytes(32).toString('base64url');
      const expiresAt = new Date(now + SESSION_SECONDS * 1000).toISOString();
      const accepted = await rpc(db, 'pure_admin_set_password', {
        p_nonce_hash: proof.nonce_hash, p_owner_hash: owner, p_password_hash: encoded,
        p_session_hash: sessionHash(token, env), p_expires_at: expiresAt
      });
      if (accepted !== true) fail(401, 'This password setup link has expired or was already used. Request a new link.');
      setCookie(res, token);
      const destination = Object.keys(PATHS).find(key => PATHS[key] === proof.return_to);
      return res.status(200).json({ ...publicSession(account, token, expiresAt, env), return_to: PATHS[accountDestination(account, destination)] });
    }
    // Email links set a password; they no longer bypass it for routine sign-in.
    if (body.action !== 'request_setup') fail(400, 'Choose password sign-in or request a password setup link.');
    const name = username(body.username);
    const returnTo = body.return_to || 'orders';
    if (!Object.hasOwn(PATHS, returnTo)) fail(400, 'Choose an admin workspace.');
    if (typeof env.RESEND_API_KEY !== 'string' || !env.RESEND_API_KEY.trim() ||
        typeof env.ORDER_CONFIRMATION_FROM !== 'string' || !env.ORDER_CONFIRMATION_FROM.trim()) {
      fail(503, 'Admin sign-in email is temporarily unavailable.');
    }
    const account = await getAccount(db, name);
    const target = account || { username: name, role: 'TEAM', owner_hash: unknownAccountHash(env, name) };
    const link = makeAccountLink(env, target, returnTo, now);
    const result = await rpc(db, account ? 'pure_admin_request_account_password_setup' : 'pure_admin_request_password_setup', {
      p_nonce_hash: link.nonce_hash, p_owner_hash: target.owner_hash, p_ip_hash: requestIpHash(req, env), p_expires_at: link.expires_at,
      ...(account ? { p_username: account.username, p_email: account.email || null } : {})
    });
    if (result === 'account_changed') fail(409, 'The account details changed. Refresh and request a new password link.');
    if (result !== 'created') fail(429, 'Please wait before requesting another password setup link.');
    const accepted = { requested: true, message: 'If this username is registered, a password reset link has been sent to its saved email. The link expires in 30 minutes.' };
    if (!account) return res.status(202).json(accepted);
    if (account.role === 'ADMIN' && account.owner_hash !== ownerHash(env)) fail(503, 'Admin sign-in is temporarily unavailable.');
    const recipient = account.email ? mailbox(account.email) : account.role === 'ADMIN' ? ownerMailbox(env) : mailbox(null);
    const origin = configuredOrigin(env.SITE_URL);
    const url = origin + link.return_to + '#pure_admin_setup=' + encodeURIComponent(link.token);
    const roleLabel = account.role === 'TEAM' ? 'team' : 'admin';
    const access = WORKSPACES[account.role].map(value => value[0].toUpperCase() + value.slice(1)).join(', ');
    await (deps.sendEmail || sendEmail)({
      from: emailSender(env.ORDER_CONFIRMATION_FROM), to: [recipient], subject: `Set your ${storeName} ${roleLabel} password`,
      text: `Set your password for ${storeName} ${account.role}:\n\n${url}\n\nUsername: ${account.username}\nWorkspace access: ${access}. This setup link expires in 30 minutes and can be used once. If you did not request it, ignore this email; your current password will not change.`,
      html: `<div style="font-family:Arial,sans-serif;color:#111;max-width:520px;margin:auto;padding:32px"><h1 style="font-size:32px;letter-spacing:-1px">${storeName}</h1><h2>Set your ${roleLabel} password</h2><p>Username: <strong>${account.username}</strong></p><p>Workspace access: ${access}. This setup link expires in 30 minutes and can be used once.</p><p style="margin:28px 0"><a href="${url}" style="display:inline-block;background:#111;color:#fff;padding:14px 22px;text-decoration:none;font-weight:700">SET MY PASSWORD</a></p><p>If you did not request this email, ignore it. Your current password will not change.</p></div>`
    }, { env, fetchImpl: deps.fetchImpl || fetch, idempotencyKey: 'pure-admin-password-setup/' + link.nonce_hash });
    return res.status(202).json(accepted);
  } catch (error) {
    const status = [400, 401, 403, 404, 409, 413, 415, 429, 503].includes(error.status) ? error.status : 503;
    return res.status(status).json({ error: status === 503 ? 'Admin sign-in is temporarily unavailable. Please try again.' : error.message });
  }
}

module.exports = { handle, assertAdmin, requireAdmin, passwordMatches, makeLink, makeAccountLink, verifyLink, ownerMailbox, ownerHash, COOKIE, LINK_SECONDS, SESSION_SECONDS };
