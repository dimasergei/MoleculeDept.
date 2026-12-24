'use strict';

// One sales boundary for the public API: the current catalog, US addresses and
// approved lab accounts. It runs before the commerce engines. Existing orders,
// payments, cancellations and refunds are never blocked here.
const scope = require('../config/storefront-scope.json');
const brand = require('../config/brand.json');
const {parseBody} = require('./checkout-security');

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const productIds = new Set(Object.values(scope.products).flat());
const fail = (status, message, code) => {throw Object.assign(Error(message), {status, code});};

// app_metadata can only be written with the service role, so a customer cannot approve themselves.
const labStatus = user => {
  const status = user?.app_metadata?.lab_account?.status;
  return ['pending', 'approved', 'declined'].includes(status) ? status : 'none';
};

function assertItems(items) {
  if (!Array.isArray(items) || !items.length) fail(400, 'Your bag is empty.');
  if (items.some(item => !productIds.has(item?.id)))
    fail(409, 'An item in your bag is no longer sold. Remove it to continue.', 'retired_item');
}
function assertCountry(country) {
  if (!scope.countries.includes(country)) fail(409, brand.name + ' ships to United States addresses only.', 'us_only');
}
async function verifiedUser(req, db) {
  const token = /^Bearer ([A-Za-z0-9._~-]{20,8192})$/.exec(req.headers?.authorization || '');
  if (!token) fail(401, 'Sign in to your lab account to order.', 'sign_in');
  const {data, error} = await db.auth.getUser(token[1]);
  if (error || !data?.user?.email || !data.user.email_confirmed_at) fail(401, 'Sign in with a verified email.', 'sign_in');
  return data.user;
}
async function assertApproved(req, db) {
  if (labStatus(await verifiedUser(req, db)) !== 'approved')
    fail(403, 'An approved lab account is required to order.', 'lab_account');
}
async function assertSale(req, db, items, country) {
  assertItems(items);
  assertCountry(country);
  await assertApproved(req, db);
}

// A repeated "place" request must still be able to read back its accepted order.
async function acceptedOrder(db, id) {
  if (typeof id !== 'string' || !UUID.test(id)) return false;
  const {data, error} = await db.from('commerce_invoices').select('id,checkout_version').eq('id', id).maybeSingle();
  if (error) throw Error('Order lookup unavailable.');
  return Boolean(data?.checkout_version);
}

async function guard(req, params, database) {
  if (req.method !== 'POST') return;
  if (params.has('repeat_orders') || params.has('research_builder') || params.has('spin_save') || params.has('gift_order')) {
    const body = parseBody(req.body);
    const retired = params.has('research_builder') || params.has('spin_save') ||
      params.has('repeat_orders') && ['preview', 'quote', 'enroll', 'change', 'resume'].includes(body?.action) ||
      params.has('gift_order') && params.get('gift_order') === 'create';
    if (retired) fail(409, 'This program is closed to new orders.', 'retired_program');
    return;
  }
  if (params.has('checkout')) {
    const mode = params.get('checkout');
    if (mode === 'admin') return;
    const body = parseBody(req.body);
    if (body?.action === 'cancel') return;
    if (body?.action === 'place' && await acceptedOrder(database(), body.id)) return;
    if (body?.kind && body.kind !== 'goods' || body?.bulk_order || body?.membership_addon !== undefined || body?.research_builder_mode !== undefined)
      fail(409, 'This program is closed to new orders.', 'retired_program');
    if (mode === 'guest' || body?.guest === true) fail(403, 'An approved lab account is required to order.', 'lab_account');
    return assertSale(req, database(), body?.items, body?.address?.country ?? body?.country);
  }
  if (params.has('commerce') && params.get('commerce') !== 'admin') {
    const body = parseBody(req.body);
    if (body?.action !== 'request') return;
    if (body.kind !== 'goods') fail(409, 'This program is closed to new orders.', 'retired_program');
    return assertSale(req, database(), body.items, body.address?.country);
  }
}

// Returns false after answering the request, true when the engine may continue.
async function allow(req, res, params, deps = {}) {
  try {
    await guard(req, params, () => deps.db || require('./inventory-db').inventoryDb());
    return true;
  } catch (error) {
    const known = [400, 401, 403, 409, 413, 415].includes(error.status);
    res.status(known ? error.status : 503).json({
      error: known ? error.message : 'Ordering is temporarily unavailable. Please try again.',
      ...(known && error.code ? {code: error.code} : {})
    });
    return false;
  }
}

// Current product names for new orders. IDs, prices and accepted invoices are unchanged.
const storefrontCatalog = () => require('./catalog.json').map(product =>
  scope.names[product.id] ? {...product, name: scope.names[product.id]} : product);

module.exports = {scope, productIds, labStatus, verifiedUser, guard, allow, storefrontCatalog};
