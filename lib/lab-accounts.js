'use strict';

const {randomUUID} = require('node:crypto');
const brand = require('../config/brand.json');
const {isAllowedOrigin, parseBody, enforceRateLimit} = require('./checkout-security');
const {verifiedUser, labStatus} = require('./storefront-scope');
const returnPath = require('./return-path');
const {statedUse} = require('./stated-use');
const states = require('../nextzy-app/lib/us-states.json');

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

// Mailboxes anyone can open in a minute. They prove nothing about an organization.
const FREE = /^(?:gmail|googlemail|yahoo|ymail|rocketmail|outlook|hotmail|live|msn|icloud|me|mac|aol|aim|proton|protonmail|pm|gmx|mail|email|zoho|yandex|fastmail|hey|tuta|tutanota|tutamail|duck|qq|163|126|comcast|verizon|att|sbcglobal|bellsouth|cox|charter|spectrum|optonline|earthlink|juno|mailinator|guerrillamail|sharklasers|yopmail|10minutemail|temp-mail|tempmail|trashmail|getnada|maildrop|dispostable|throwawaymail|moakt|mohmal)\.[a-z.]{2,8}$/;
const NOT_LAB = /\b(?:spas?|med-?spa|clinics?|gyms?|fitness|wellness|weight ?loss|aesthetics?|anti-?ag(?:e|ing)|nutrition|supplements?|pharmacy|telehealth)\b/i;
const ZIP = new RegExp(`\\b(?:${Object.entries(states).flat().join('|')})[\\s,.]+\\d{5}(?:-\\d{4})?\\b`, 'i');
const host = value => {try {return new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value).hostname.replace(/^www\./, '').toLowerCase();} catch {return '';}};

// These are the things the owner may want to look at, in the email about the application. They change nothing by
// themselves: what approves or holds an application is decided in save().
function worthALook(details, email) {
  const domain = email.split('@').pop().toLowerCase(), site = details.website ? host(details.website) || details.website : '', found = [];
  if (FREE.test(domain)) found.push('the email is a free mailbox');
  else if (site && !(site === domain || site.endsWith('.' + domain) || domain.endsWith('.' + site))) found.push('the email and the website do not match');
  if (!ZIP.test(details.address)) found.push('the address has no US state and ZIP code');
  if (NOT_LAB.test(details.organization + ' ' + domain.replace(/[.-]/g, ' '))) found.push('the organization may supply people, not a laboratory');
  if (/\b(?:patients?|clients?|clinics?|clinical|athletes?|weight ?loss|fat ?loss|dosages?|dosing|doses?)\b/i.test(details.research)) found.push('the research text mentions patients, clients, a clinic, weight loss or doses');
  return found;
}

// One mailbox can be written in many ways. Gmail ignores dots, and most services ignore what follows a plus sign.
function mailbox(email) {
  const [name, domain] = String(email || '').trim().toLowerCase().split(/@(?=[^@]*$)/), plain = (name || '').split('+')[0];
  return /^(?:gmail|googlemail)\.com$/.test(domain) ? plain.replaceAll('.', '') + '@gmail.com' : plain + '@' + (domain || '');
}
const company = name => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/ (?:inc|llc|ltd|corp|co|company|corporation|limited)$/, '');
// The owner turned an account down or revoked it, or still has to decide on it. The same mailbox with a new login
// does not get around that. A declined account that applies again counts as waiting, so both are read.
// The same organization can be a colleague with a good reason, so that is only pointed out.
async function turnedDown(db, user, email, organization) {
  const {accounts} = await list(db, ['declined', 'pending']), others = accounts.filter(account => account.id !== user.id), domain = email.split('@').pop().toLowerCase();
  return {same: others.some(account => mailbox(account.email) === mailbox(email)),
    related: others.some(account => company(organization) && company(account.organization) === company(organization) ||
      !FREE.test(domain) && String(account.email).toLowerCase().endsWith('@' + domain))};
}

async function apply(req, db, body, env, deps) {
  if (!req.headers?.authorization) return applyFirst(req, db, body, env, deps);
  const user = await verifiedUser(req, db);
  const current = labStatus(user);
  if (current === 'approved' || current === 'pending') return {status: current, email: user.email};
  const details = application(body);
  await (deps.rateLimit || enforceRateLimit)(db, 'lab-account:' + user.id, env.CHECKOUT_RATE_LIMIT_SECRET);
  // The owner turned this account down or revoked it. Applying again must not undo that.
  return {status: await save(db, user, details, current === 'declined' ? 'this account was declined or revoked before' : '', env, deps), email: user.email};
}

const APPROVED = {subject: `Your ${brand.name} lab account is approved`, heading: 'Your lab account is approved', action: 'Choose a password and order',
  text: 'Your lab account is approved. Choose a password and you can order right away. All materials are for laboratory research only, not for human or animal use.'};

// One form for a buyer without a login. It makes the login, decides, and emails one link that does the rest.
// Ordering still needs that link: an account counts only once its email address is confirmed.
async function applyFirst(req, db, body, env, deps) {
  const links = require('./account-links');
  // No person fills in this hidden field. A form that does gets the usual answer.
  if (body.fax) return {status: 'sent'};
  const email = links.address(body.email), details = application(body);
  await links.limit(db, req, email, env, deps);
  const link = await links.loginLink(db, email, true);
  let content = {subject: `You already have a ${brand.name} login`, heading: 'You already have a login', action: 'Open your account',
    text: 'Someone applied for a lab account with this email address, and it already has a login. We changed nothing. This link lets you choose a new password and see your lab account. You can also sign in with the password you have. This application was not saved. If you have no lab account yet, sign in and send the form again.'};
  let next = '/lab-accounts';
  // An application from someone who is not signed in never touches a login that is in use. An unopened link can
  // be asked for again, and that keeps the first decision. The email repeats nothing typed into the form.
  const before = labStatus(link.user);
  if (!link.confirmed && before !== 'declined') {
    const approved = (before === 'none' ? await save(db, link.user, details, '', env, deps, email) : before) === 'approved';
    next = approved ? returnPath(body.next, '/peptides') : '/account';
    content = approved ? APPROVED
      : {subject: `We have your ${brand.name} lab account application`, heading: 'We have your application', action: 'Choose a password',
        text: 'A person will look at your application and email you the decision. Choose a password now, so you can order as soon as it is approved.'};
  }
  await links.mail(links.message(content, email, links.linkAddress(link.token, next), env), link.token, env, deps);
  return {status: 'sent'};
}

// A complete application is approved on the spot only when its answer names laboratory work and describes no use on
// a person. The other two wait for the owner. The applicant is never told which words made it wait.
const WAITS = {person: 'the answers describe use on a person', none: 'the answers name no laboratory work'};
async function save(db, user, details, before, env, deps, email = user.email) {
  const earlier = before ? {} : await turnedDown(db, user, email, details.organization);
  const hold = before || (earlier.same ? 'this mailbox already has an account that was declined or revoked, or is still waiting' : '') || WAITS[statedUse(details.research)] || '';
  const status = hold ? 'pending' : 'approved', look = worthALook(details, email), now = new Date().toISOString();
  if (earlier.related && !earlier.same) look.push('an account for this organization was declined or revoked before, or is still waiting');
  const operations = deps.operations || require('./request-operations');
  const id = randomUUID();
  // The full application lives in the existing request inbox. Only its status goes on the login.
  await operations.storeRequest(db, {
    type: 'contact', request_id: id, name: details.name, email: email.toLowerCase(), organization: details.organization,
    country: 'United States', topic: 'Lab account application', consent: true, items: [],
    message: ['Role: ' + details.role, 'Organization type: ' + details.organization_type, 'Website: ' + (details.website || 'Not provided'),
      'Address: ' + details.address, 'Research: ' + details.research,
      ...(details.source ? ['Came from: ' + details.source] : []),
      'Confirmed: age 21 or older; laboratory research only; no supply for human or animal use.',
      hold ? 'Needs your decision: ' + hold + '.' : 'Approved on the spot. You can revoke it on the Lab Accounts page.',
      ...(look.length ? ['Worth a look: ' + look.join('; ') + '.'] : [])].join('\n')
  }, env);
  await setStatus(db, user, {status, request_id: id, organization: details.organization, applied_at: now, ...(hold ? {} : {reviewed_at: now, automatic: true})});
  try {await operations.deliverRequest(db, id, env, deps.fetchImpl || fetch);} catch { /* The application is already saved. */ }
  if (!hold) await closeMessage(db, id, 'approved on the spot', operations).catch(() => { /* It stays in the inbox. */ });
  return status;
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
      if (![].concat(status).includes(labStatus(user))) continue;
      accounts.push({id: user.id, email: user.email, organization: lab.organization || '', request_id: lab.request_id || null,
        applied_at: lab.applied_at || null, reviewed_at: lab.reviewed_at || null, automatic: lab.automatic === true});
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
  await setStatus(db, user, {...lab, status: body.status, reviewed_at: new Date().toISOString(), automatic: false});
  if (lab.request_id) await closeMessage(db, lab.request_id, body.status, deps.operations || require('./request-operations')).catch(() => { /* It stays in the inbox. */ });
  let sent = false;
  try {
    const approved = body.status === 'approved', revoked = !approved && lab.status === 'approved';
    // They never opened the first email, so they have no password to sign in with. This email brings a new link.
    if (approved && !user.email_confirmed_at) {
      const links = require('./account-links'), link = await links.loginLink(db, user.email, true);
      await links.mail(links.message(APPROVED, user.email, links.linkAddress(link.token, '/peptides'), env), link.token, env, deps);
      return {id: user.id, status: body.status, email_sent: true};
    }
    await (deps.sendEmail || require('./resend-email').sendEmail)({
      from: require('./brand-display').emailSender(env.ORDER_CONFIRMATION_FROM), to: [user.email],
      subject: approved ? `Your ${brand.name} lab account is approved` : revoked ? `Your ${brand.name} lab account is closed` : `Your ${brand.name} lab account application`,
      text: approved
        ? `Your lab account is approved. Sign in at ${brand.origin}/account/login to order.\n\nAll materials are for laboratory research only. Not for human or animal use.`
        : revoked ? `We closed your lab account, so it can no longer place orders. Orders you already paid for are not affected. Reply to this email or write to ${brand.support} with questions.`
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
