'use strict';

// Login links for customers. The store writes and sends these emails itself, so
// nobody gets an unbranded message or a link that opens an earlier address.
const {randomBytes} = require('node:crypto');
const brand = require('../config/brand.json');
const {isAllowedOrigin, parseBody, enforceRateLimit} = require('./checkout-security');
const {emailSender} = require('./brand-display');
const {emailLayout, escapeHtml, orderAction} = require('./order-email-layout');
const returnPath = require('./return-path');

const EMAIL = /^[^\s@,;:<>"()[\]\\]+@[^\s@,;:<>"()[\]\\]+\.[^\s@,;:<>"()[\]\\]+$/;
const CHECKED = 10 * 60 * 1000;
const fail = (status, message) => {throw Object.assign(Error(message), {status});};
const pause = time => new Promise(resolve => setTimeout(resolve, time));
let google = {at: 0, ready: false};

const messages = {
  create: {subject: `Finish creating your ${brand.name} login`, heading: 'Choose a password', action: 'Choose a password',
    text: 'Choose a password to finish creating your login. You can then apply for a lab account.'},
  known: {subject: `You already have a ${brand.name} login`, heading: 'You already have a login', action: 'Choose a new password',
    text: 'Someone asked to create a login with this email address, and it already has one. Sign in with your password, or choose a new one.'},
  reset: {subject: `Choose a new ${brand.name} password`, heading: 'Choose a new password', action: 'Choose a new password',
    text: 'You asked to choose a new password for your login.'}
};
const notice = 'The link works once, for one hour. If you did not ask for this email, ignore it and nothing changes.';

function message(kind, email, url, env) {
  const {subject, heading, action, text} = typeof kind === 'string' ? messages[kind] : kind;
  const paragraph = value => `<p style="margin:0 0 12px;line-height:1.6;color:#444444;">${escapeHtml(value)}</p>`;
  return {from: emailSender(env.ORDER_CONFIRMATION_FROM), to: [email], reply_to: brand.support, subject,
    text: [text, action + ': ' + url, notice, 'Support: ' + brand.support].join('\n\n'),
    html: emailLayout({label: 'Your login', body: `<h2 style="margin:0 0 16px;font-size:24px;line-height:1.25;">${escapeHtml(heading)}</h2>${paragraph(text)}${orderAction(url, action)}<div style="height:20px;line-height:20px;">&nbsp;</div>${paragraph(notice)}`})};
}

function clientAddress(req) {
  return String(req.headers['x-vercel-forwarded-for'] || req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim().slice(0, 100);
}
async function limit(db, req, email, env, deps) {
  const check = deps.rateLimit || enforceRateLimit;
  try {
    await check(db, 'account-link-address:' + clientAddress(req), env.CHECKOUT_RATE_LIMIT_SECRET);
    await check(db, 'account-link:' + email, env.CHECKOUT_RATE_LIMIT_SECRET);
  } catch (error) {
    if (error.status === 429) fail(429, 'Too many emails were requested. Wait 15 minutes and try again.');
    throw error;
  }
}

function address(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || !EMAIL.test(email)) fail(400, 'Enter a valid email address.');
  return email;
}
async function send(req, db, body, env, deps) {
  // No person fills in this hidden field. A form that does gets the usual answer.
  if (body.website) return;
  const email = address(body.email);
  if (!['create', 'reset'].includes(body.purpose)) fail(400, 'Choose what the link is for.');
  const create = body.purpose === 'create';
  if (create && body.research !== true) fail(400, 'Confirm the statement to continue.');
  await limit(db, req, email, env, deps);
  const link = await loginLink(db, email, create);
  // The page gives the same answer whether or not the address has a login.
  if (!link) return (deps.pause || pause)(300 + Math.random() * 500);
  await mail(message(link.confirmed ? create ? 'known' : 'reset' : 'create', email, linkAddress(link.token, body.next), env), link.token, env, deps);
}

// A one-time link for this address. A new address gets a login with it, and a reset of an unknown one gets nothing.
async function loginLink(db, email, create) {
  const generate = async type => {
    const {data, error} = await db.auth.admin.generateLink({type, email,
      ...(type === 'magiclink' ? {options: {data: {research_use_confirmed_at: new Date().toISOString()}}} : {})});
    if (error?.code === 'user_not_found' || error?.status === 404) return null;
    if (error || !data?.properties?.hashed_token || !data.user?.id) throw Error('Login link unavailable.');
    return data;
  };
  let link = await generate(create ? 'magiclink' : 'recovery');
  if (!link) return null;
  const confirmed = Boolean(link.user.email_confirmed_at);
  if (!confirmed && link.properties.verification_type !== 'signup') {
    // Someone may have started with this address before. Drop any password they chose,
    // so only the person who opens the email can set one.
    const {error} = await db.auth.admin.updateUserById(link.user.id, {password: randomBytes(32).toString('base64url') + 'aA1!'});
    if (error) throw Error('Login link unavailable.');
    link = await generate('magiclink');
    if (!link) throw Error('Login link unavailable.');
  }
  return {user: link.user, confirmed, token: link.properties.hashed_token};
}
function linkAddress(token, to) {
  const url = new URL('/account/password', brand.origin), next = returnPath(to);
  url.searchParams.set('token_hash', token);
  if (next !== '/account') url.searchParams.set('next', next);
  return url.href;
}
const mail = (content, token, env, deps) => (deps.sendEmail || require('./resend-email').sendEmail)(content, {env, fetchImpl: deps.fetchImpl || fetch, idempotencyKey: 'account-link/' + token});

// Google can only return to an address the login service allows. Until that setting
// names this store, the button would strand people, so the page leaves it out.
async function googleReady(env, deps) {
  const now = (deps.now || Date.now)(), request = deps.fetchImpl || fetch;
  if (now - google.at < CHECKED) return google.ready;
  const options = {headers: {apikey: env.SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY || ''}, redirect: 'manual', signal: AbortSignal.timeout(5000)};
  const probe = `${env.SUPABASE_URL}/auth/v1/verify?token=none&type=signup&redirect_to=${encodeURIComponent(brand.origin + '/account')}`;
  try {
    const [settings, answer] = await Promise.all([request(env.SUPABASE_URL + '/auth/v1/settings', options).then(result => result.json()), request(probe, options)]);
    const target = new URL(answer.headers.get('location') || '', env.SUPABASE_URL);
    google = {at: now, ready: settings?.external?.google === true && target.origin === brand.origin && target.pathname === '/account'};
  } catch {return false;}
  return google.ready;
}

async function handle(req, res, params, deps = {}) {
  const env = deps.env || process.env;
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const mode = params.get('account');
    if (!['options', 'link'].includes(mode)) fail(404, 'Not found.');
    if (req.method !== (mode === 'options' ? 'GET' : 'POST')) fail(405, 'Method not allowed.');
    if (mode === 'options') {
      const ready = await googleReady(env, deps);
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300');
      return res.status(200).json({google: ready});
    }
    if (!isAllowedOrigin(req.headers.origin, env.SITE_URL)) fail(403, 'Origin not allowed.');
    if (String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') fail(415, 'JSON required.');
    await send(req, deps.db || require('./inventory-db').inventoryDb(), parseBody(req.body), env, deps);
    return res.status(200).json({status: 'sent'});
  } catch (error) {
    const known = [400, 403, 404, 405, 413, 415, 429].includes(error.status);
    return res.status(known ? error.status : 503).json({error: known ? error.message : 'We could not send the email. Please try again in a minute.'});
  }
}
module.exports = {address, limit, loginLink, linkAddress, message, mail, handle, resetGoogleCheck: () => {google = {at: 0, ready: false};}};
