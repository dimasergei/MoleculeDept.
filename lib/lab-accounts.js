'use strict';

const {randomUUID} = require('node:crypto');
const brand = require('../config/brand.json');
const {isAllowedOrigin, parseBody, enforceRateLimit} = require('./checkout-security');
const {verifiedUser, labStatus} = require('./storefront-scope');

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const TYPES = ['University or college', 'Contract research laboratory', 'Industry R&D', 'Clinical or diagnostic laboratory', 'Laboratory supplier', 'Other business'];
const PER_PAGE = 200, MAX_PAGES = 25;
const fail = (status, message) => {throw Object.assign(Error(message), {status});};

function line(value, min, max, label) {
  if (typeof value !== 'string') fail(400, 'Enter your ' + label + '.');
  const text = value.trim();
  if (text.length < min || text.length > max || /[\u0000-\u001f\u007f]/.test(text)) fail(400, 'Check your ' + label + '.');
  return text;
}
function application(body) {
  if (!TYPES.includes(body.organization_type)) fail(400, 'Choose your organization type.');
  if (body.adult !== true || body.laboratory_use !== true || body.no_resale_for_use !== true)
    fail(400, 'Confirm every statement to apply.');
  const website = body.website ? line(body.website, 4, 200, 'organization website') : '';
  return {
    name: line(body.name, 2, 120, 'name'), role: line(body.role, 2, 120, 'role'),
    organization: line(body.organization, 2, 180, 'organization'), organization_type: body.organization_type, website,
    address: line(body.address, 8, 300, 'laboratory or business address'),
    // Set by the page when an ad or tagged link led here. Never a reason to refuse an application.
    source: String(body.source ?? '').replace(/[^\w .:+/-]/g, '').slice(0, 400),
    research: line(String(body.research ?? '').replace(/\s+/g, ' '), 30, 1500, 'research description (30 characters or more)')
  };
}

async function apply(req, db, body, env, deps) {
  const user = await verifiedUser(req, db);
  const current = labStatus(user);
  if (current === 'approved' || current === 'pending') return {status: current, email: user.email};
  const details = application(body);
  await (deps.rateLimit || enforceRateLimit)(db, 'lab-account:' + user.id, env.CHECKOUT_RATE_LIMIT_SECRET);
  const operations = deps.operations || require('./request-operations');
  const id = randomUUID();
  // The full application lives in the existing request inbox. Only its status goes on the login.
  await operations.storeRequest(db, {
    type: 'contact', request_id: id, name: details.name, email: user.email.toLowerCase(), organization: details.organization,
    country: 'United States', topic: 'Lab account application', consent: true, items: [],
    message: ['Role: ' + details.role, 'Organization type: ' + details.organization_type, 'Website: ' + (details.website || 'Not provided'),
      'Address: ' + details.address, 'Research: ' + details.research,
      ...(details.source ? ['Came from: ' + details.source] : []),
      'Confirmed: age 21 or older; laboratory research only; no supply for human or animal use.'].join('\n')
  }, env);
  await setStatus(db, user, {status: 'pending', request_id: id, organization: details.organization, applied_at: new Date().toISOString()});
  try {await operations.deliverRequest(db, id, env, deps.fetchImpl || fetch);} catch { /* The application is already saved. */ }
  return {status: 'pending', email: user.email};
}
async function setStatus(db, user, lab_account) {
  const {error} = await db.auth.admin.updateUserById(user.id, {app_metadata: {...user.app_metadata, lab_account}});
  if (error) throw Error('Account update unavailable.');
}

async function list(db, status) {
  const accounts = [];
  let page = 1, complete = false;
  for (; page <= MAX_PAGES; page++) {
    const {data, error} = await db.auth.admin.listUsers({page, perPage: PER_PAGE});
    if (error) throw Error('Accounts unavailable.');
    for (const user of data.users) {
      const lab = user.app_metadata?.lab_account;
      if (labStatus(user) !== status) continue;
      accounts.push({id: user.id, email: user.email, organization: lab.organization || '', request_id: lab.request_id || null,
        applied_at: lab.applied_at || null, reviewed_at: lab.reviewed_at || null});
    }
    if (data.users.length < PER_PAGE) {complete = true; break;}
  }
  accounts.sort((a, b) => String(a.applied_at).localeCompare(String(b.applied_at)));
  return {accounts, complete};
}
async function detail(db, id) {
  const {data, error} = await db.from('enterprise_customer_requests').select('id,customer_name,customer_email,payload').eq('id', id).maybeSingle();
  if (error) throw Error('Application unavailable.');
  if (!data) fail(404, 'Application not found.');
  return {name: data.customer_name, email: data.customer_email, message: data.payload?.message || ''};
}
// The application also sits in the owner's inbox. A decision finishes it there.
async function closeMessage(db, id, decision, {requestDetail, updateRequest}) {
  const {request} = await requestDetail(db, id);
  if (request.status !== 'resolved') await updateRequest(db, {request_id: id, version: request.version, status: 'resolved',
    note: `Lab account ${decision}.`, assigned_to: request.assigned_to || '', public_reply: request.public_reply || ''});
}
async function review(db, body, env, deps) {
  if (typeof body.id !== 'string' || !UUID.test(body.id) || !['approved', 'declined'].includes(body.status)) fail(400, 'Choose an account and a decision.');
  const {data, error} = await db.auth.admin.getUserById(body.id);
  if (error || !data?.user) fail(404, 'Account not found.');
  const user = data.user, lab = user.app_metadata?.lab_account;
  if (!lab) fail(409, 'This account has not applied.');
  if (lab.status === body.status) return {id: user.id, status: lab.status, email_sent: false};
  await setStatus(db, user, {...lab, status: body.status, reviewed_at: new Date().toISOString()});
  if (lab.request_id) await closeMessage(db, lab.request_id, body.status, deps.operations || require('./request-operations')).catch(() => { /* It stays in the inbox. */ });
  let sent = false;
  try {
    const approved = body.status === 'approved';
    await (deps.sendEmail || require('./resend-email').sendEmail)({
      from: require('./brand-display').emailSender(env.ORDER_CONFIRMATION_FROM), to: [user.email],
      subject: approved ? `Your ${brand.name} lab account is approved` : `Your ${brand.name} lab account application`,
      text: approved
        ? `Your lab account is approved. Sign in at ${brand.origin}/account/login to order.\n\nAll materials are for laboratory research only. Not for human or animal use.`
        : `We could not approve your lab account application. Reply to this email or write to ${brand.support} with questions.`
    }, {env, fetchImpl: deps.fetchImpl || fetch, idempotencyKey: ['lab-account', user.id, lab.request_id, body.status].join('/')});
    sent = true;
  } catch { /* The decision is saved. The admin page reports the unsent email. */ }
  return {id: user.id, status: body.status, email_sent: sent};
}

async function handle(req, res, params, deps = {}) {
  const env = deps.env || process.env;
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Vary', 'Authorization, Cookie');
  try {
    const mode = params.get('lab_account');
    if (!['status', 'apply', 'admin'].includes(mode)) fail(404, 'Not found.');
    if (req.method !== 'GET' && (req.method !== 'POST' || mode === 'status') || req.method === 'GET' && mode === 'apply') fail(405, 'Method not allowed.');
    if (mode === 'admin') await (deps.assertAdmin || require('./admin-auth').assertAdmin)(req, {...deps, env});
    const db = deps.db || require('./inventory-db').inventoryDb();
    if (req.method === 'GET') {
      if (mode === 'status') {const user = await verifiedUser(req, db); return res.status(200).json({status: labStatus(user), email: user.email});}
      if (params.has('request')) {
        if (!UUID.test(params.get('request'))) fail(400, 'Invalid application.');
        return res.status(200).json(await detail(db, params.get('request')));
      }
      const status = params.get('status') || 'pending';
      if (!['pending', 'approved', 'declined'].includes(status)) fail(400, 'Invalid status.');
      return res.status(200).json(await list(db, status));
    }
    if (!isAllowedOrigin(req.headers.origin, env.SITE_URL)) fail(403, 'Origin not allowed.');
    if (String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') fail(415, 'JSON required.');
    const body = parseBody(req.body);
    if (!body || typeof body !== 'object' || Array.isArray(body) || Buffer.byteLength(JSON.stringify(body)) > 16384) fail(400, 'Invalid request.');
    return res.status(200).json(mode === 'admin' ? await review(db, body, env, deps) : await apply(req, db, body, env, deps));
  } catch (error) {
    const known = [400, 401, 403, 404, 405, 409, 413, 415, 429].includes(error.status);
    return res.status(known ? error.status : 503).json({error: known ? error.message : 'Lab accounts are temporarily unavailable. Please try again.'});
  }
}
module.exports = {handle, TYPES};
