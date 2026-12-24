const storeBrand = require('../config/brand.json');
const { requireAdmin } = require('../lib/admin-auth');
const {
  randomUUID
} = require('node:crypto');

const { clients, checked } = require('../lib/backend');
const { emailSender, ORDER_SENDER } = require('../lib/brand-display');

const {
  unifiedAdminOrders
} = require('../lib/admin-order-query');

const {
  queueStatusNotification,
  markNotificationSent,
  markNotificationFailed
} = require('../lib/order-notifications');
const {
  STATUS_COPY,
  buildStatusEmail
} = require('../lib/customer-order-email');

const ALLOWED_STATUSES = [
  'unfulfilled',
  'processing',
  'awaiting_supplier',
  'partially_shipped',
  'shipped',
  'delivered',
  'canceled'
];
const ALLOWED_TRANSITIONS = {
  unfulfilled: ['processing', 'awaiting_supplier', 'canceled'],
  processing: ['awaiting_supplier', 'partially_shipped', 'shipped'],
  awaiting_supplier: ['processing', 'partially_shipped', 'shipped'],
  partially_shipped: ['shipped'],
  shipped: ['delivered'],
  delivered: [],
  canceled: []
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ORDER_UPDATE_SELECT = `
  id,
  order_number,
  customer_email,
  customer_name,
  payment_status,
  fulfillment_status,
  supplier_status,
  supplier_report_generated_at,
  priority,
  tracking_carrier,
  tracking_number,
  shipped_at,
  admin_notes,
  internal_status_history,
  currency,
  subtotal_cents,
  shipping_cents,
  total_cents,
  shipping_name,
  shipping_address,
  store_order_items (
    id,
    product_id,
    product_name,
    variant_size,
    quantity,
    unit_price_cents,
    supplier_sku,
    supplier_name,
    lot_number,
    fulfillment_notes
  )
`;

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const adminPassword = process.env.ADMIN_ORDERS_PASSWORD;

  if (
    typeof adminPassword !== 'string' ||
    adminPassword.length < 32
  ) {
    return res.status(503).json({
      error: 'Admin orders are not configured.'
    });
  }

  if (!(await requireAdmin(req, res, { workspace: 'orders' }))) return;

  if (!['GET', 'PATCH'].includes(req.method)) {
    res.setHeader('Allow', 'GET, PATCH');

    return res.status(405).json({
      error: 'Method not allowed.'
    });
  }

  try {
    if (req.method === 'GET') {
      const params = new URL(
        req.url,
        'https://admin.internal'
      ).searchParams;

      if (params.get('view') === 'home-analytics') {
        // Orders is a TEAM workspace; business analytics is owner-only even
        // when a TEAM session requests this view directly.
        if (!(await requireAdmin(req, res))) return;
        const { loadHomeAnalytics } = require('../lib/admin-home-analytics');
        const { db } = clients();
        res.setHeader('Cache-Control', 'private, no-store, max-age=0');
        res.setHeader('Vary', 'Cookie');
        return res.status(200).json(await loadHomeAnalytics(db, params));
      }

      const { db } = clients();

      if (params.get('view') === 'shipping-preferences') {
        const { readPreferences } = require('../lib/admin-shipping-preferences');
        res.setHeader('Cache-Control', 'private, no-store, max-age=0');
        return res.status(200).json({ preferences: await readPreferences(db) });
      }

      if (params.get('view') === 'shipping-label') {
        const { state } = require('../lib/admin-shipping-labels');
        return res.status(200).json(await state(db, { id: params.get('id'), source: params.get('source') }));
      }

      if (params.get('view') === 'shipping-label-file') {
        const { readDocument } = require('../lib/admin-shipping-documents');
        const file = await readDocument(db, { id: params.get('id'), source: params.get('source'), label_id: params.get('label_id'), kind: params.get('kind') || 'label' });
        res.setHeader('Cache-Control', 'private, no-store, max-age=0');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `${params.get('download') === '1' ? 'attachment' : 'inline'}; filename="${file.filename}"`);
        res.setHeader('X-Frame-Options', 'SAMEORIGIN');
        res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'self'; base-uri 'none'");
        res.setHeader('Referrer-Policy', 'no-referrer');
        return res.status(200).send(file.bytes);
      }

      if (params.get('view') === 'bulk-fulfillment-sheet') {
        const format = params.get('format') || 'pdf';
        if (!['pdf', 'csv'].includes(format)) throw httpError(400, 'Choose PDF or CSV.');
        const { loadBulkFulfillmentSheets, buildBulkFulfillmentPdf, buildBulkFulfillmentCsv } = require('../lib/admin-fulfillment-sheet');
        const sheets = await loadBulkFulfillmentSheets(db, params);
        const content = format === 'pdf' ? buildBulkFulfillmentPdf(sheets) : buildBulkFulfillmentCsv(sheets);
        if (content.length > 3_750_000) throw httpError(413, 'The fulfillment sheet is too large. Export fewer orders or use CSV.');
        res.setHeader('Cache-Control', 'private, no-store, max-age=0');
        res.setHeader('Content-Type', format === 'pdf' ? 'application/pdf' : 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="fulfillment-selected-orders.${format}"`);
        return res.status(200).send(content);
      }

      if (params.get('view') === 'fulfillment-sheet') {
        const format = params.get('format') || 'pdf';
        if (!['pdf', 'csv'].includes(format)) throw httpError(400, 'Choose PDF or CSV.');
        const { loadFulfillmentSheet, buildFulfillmentPdf, buildFulfillmentCsv } = require('../lib/admin-fulfillment-sheet');
        const sheet = await loadFulfillmentSheet(db, params);
        const content = format === 'pdf' ? buildFulfillmentPdf(sheet) : buildFulfillmentCsv(sheet);
        const reference = sheet.order_number.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 80);
        res.setHeader('Content-Type', format === 'pdf' ? 'application/pdf' : 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="fulfillment-${reference}.${format}"`);
        return res.status(200).send(content);
      }

      const result = await unifiedAdminOrders(db, params);

      return res.status(200).json(result);
    }

    const contentType = String(
      req.headers['content-type'] || ''
    ).split(';')[0].trim().toLowerCase();

    if (contentType !== 'application/json') {
      throw httpError(415, 'JSON required.');
    }

    const body = await parseJson(req);

    // Fulfillment staff may operate shipments, but owner-only financial and
    // administrative actions must remain protected even when called directly.
    const fulfillmentAction = body.action === 'supplier_report_generated' ||
      ['shipping_label_quote', 'shipping_label_buy', 'shipping_label_refresh',
        'shipping_label_reconcile', 'shipping_label_bulk_file', 'shipping_label_bulk_state',
        'shipping_label_bulk_quote', 'shipping_label_bulk_buy'].includes(body.action) ||
      ((body.action === undefined || body.action === 'update') && body.fulfillment_status !== 'canceled');
    if (!fulfillmentAction && !(await requireAdmin(req, res))) return;

    if (body.action === 'shipping_preferences_save') {
      const { savePreferences } = require('../lib/admin-shipping-preferences');
      const { db } = clients();
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      return res.status(200).json({ preferences: await savePreferences(db, body) });
    }

    if (typeof body.action === 'string' && body.action.startsWith('shipping_label_')) {
      const { handleAction } = require('../lib/admin-shipping-labels');
      const { db } = clients();
      if (body.action === 'shipping_label_bulk_file') {
        const { readBulkLabels } = require('../lib/admin-shipping-documents');
        const file = await readBulkLabels(db, body);
        res.setHeader('Cache-Control', 'private, no-store, max-age=0');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
        res.setHeader('X-Frame-Options', 'SAMEORIGIN');
        res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'self'; base-uri 'none'");
        res.setHeader('Referrer-Policy', 'no-referrer');
        return res.status(200).send(file.bytes);
      }
      if (body.action === 'shipping_label_reconcile') {
        const { reconcile } = require('../lib/admin-shipping-documents');
        return res.status(200).json(await reconcile(db, body));
      }
      return res.status(200).json(await handleAction(db, body));
    }

    if (body.action === 'supplier_report_generated') {
      return await updateSupplierReportTimestamp(res, body);
    }

    if (
      body.action === 'archive' ||
      body.action === 'unarchive'
    ) {
      return await updateArchiveStatus(res, body);
    }

    if (
      body.action !== undefined &&
      body.action !== 'update'
    ) {
      throw httpError(400, 'Unknown order action.');
    }

    return await updateOrder(res, body);
  } catch (error) {
    const allowedErrorStatuses = [
      400,
      404,
      409,
      413,
      415,
      502,
      503
    ];

    const status = allowedErrorStatuses.includes(error.status)
      ? error.status
      : req.method === 'GET'
        ? 503
        : 500;

    console.error('Admin orders request failed', {
      method: req.method,
      name: error.name,
      code: error.code,
      status
    });

    return res.status(status).json({
      error:
        status < 500 || ([502, 503].includes(status) && error.status === status)
          ? error.message
          : req.method === 'GET'
            ? 'Orders unavailable.'
            : 'Update failed. Refresh the order before retrying.'
    });
  }
};

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function optionalText(value, maximumLength, label) {
  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value !== 'string') {
    throw httpError(400, `${label} must be text.`);
  }

  const text = value.trim();

  if (text.length > maximumLength) {
    throw httpError(
      400,
      `${label} is too long. Maximum ${maximumLength} characters.`
    );
  }

  return text || null;
}

async function parseJson(req) {
  const maximumBytes = 32768;
  let raw;

  if (req.body !== undefined && req.body !== null) {
    if (Buffer.isBuffer(req.body)) {
      raw = req.body.toString('utf8');
    } else if (typeof req.body === 'string') {
      raw = req.body;
    } else {
      raw = JSON.stringify(req.body);
    }
  } else {
    const chunks = [];
    let bytes = 0;

    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(chunk);

      bytes += buffer.length;

      if (bytes > maximumBytes) {
        throw httpError(413, 'Request too large.');
      }

      chunks.push(buffer);
    }

    raw = Buffer.concat(chunks).toString('utf8');
  }

  if (
    typeof raw !== 'string' ||
    Buffer.byteLength(raw, 'utf8') > maximumBytes
  ) {
    throw httpError(413, 'Request too large.');
  }

  let body;

  try {
    body = JSON.parse(raw);
  } catch {
    throw httpError(400, 'Invalid JSON.');
  }

  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body)
  ) {
    throw httpError(400, 'A JSON object is required.');
  }

  return body;
}

async function updateSupplierReportTimestamp(res, body) {
  const orderIds = body.order_ids;
  if (
    !Array.isArray(orderIds) ||
    !orderIds.length ||
    orderIds.length > 200 ||
    orderIds.some((id) => typeof id !== 'string' || !UUID_PATTERN.test(id))
  ) {
    throw httpError(400, 'Select between 1 and 200 valid orders.');
  }

  const { db } = clients();
  const generatedAt = new Date().toISOString();
  const orders = checked(
    await db
      .from('store_orders')
      .update({ supplier_report_generated_at: generatedAt })
      .in('id', [...new Set(orderIds)])
      .select('id,order_number,supplier_report_generated_at')
  );

  return res.status(200).json({ updated: orders.length, orders });
}

async function updateArchiveStatus(res, body) {
  const { db } = clients();
  const { updateArchive } = require('../lib/admin-order-archive');
  return res.status(200).json(await updateArchive(db, body));
}

async function updateOrder(res, body) {
  const orderId = body.order_id;
  const fulfillmentStatus = body.fulfillment_status;

  if (
    typeof orderId !== 'string' ||
    !UUID_PATTERN.test(orderId) ||
    !ALLOWED_STATUSES.includes(fulfillmentStatus)
  ) {
    throw httpError(400, 'Invalid order update.');
  }

  const { db } = clients();

  const previousOrder = checked(
    await db
      .from('store_orders')
      .select(ORDER_UPDATE_SELECT)
      .eq('id', orderId)
      .maybeSingle()
  );

  if (!previousOrder) {
    throw httpError(404, 'Order not found.');
  }

  const priority =
    body.priority === undefined
      ? previousOrder.priority || 'normal'
      : body.priority;

  if (!['low', 'normal', 'high'].includes(priority)) {
    throw httpError(400, 'Invalid priority.');
  }

  const supplierStatus = optionalText(
    body.supplier_status === undefined
      ? previousOrder.supplier_status
      : body.supplier_status,
    254,
    'Supplier status'
  );

  const trackingCarrier = validateCarrier(
    body.tracking_carrier === undefined
      ? previousOrder.tracking_carrier
      : body.tracking_carrier
  );

  const trackingNumber = validateTrackingNumber(
    body.tracking_number === undefined
      ? previousOrder.tracking_number
      : body.tracking_number
  );

  const adminNotes = optionalText(
    body.admin_notes === undefined
      ? previousOrder.admin_notes
      : body.admin_notes,
    10000,
    'Internal notes'
  );

  const previousStatus = previousOrder.fulfillment_status;
  const statusChanged = previousStatus !== fulfillmentStatus;
  if (statusChanged && !(ALLOWED_TRANSITIONS[previousStatus] || []).includes(fulfillmentStatus)) {
    throw httpError(409, 'Fulfillment cannot move to that status. Refresh and reconcile the order first.');
  }
  if (fulfillmentStatus === 'canceled' && (
    previousOrder.supplier_report_generated_at ||
    (previousOrder.supplier_status && previousOrder.supplier_status.trim())
  )) {
    throw httpError(409, 'Fulfillment activity is recorded. Reconcile the existing fulfillment before cancellation.');
  }
  const trackingChanged =
    (previousOrder.tracking_carrier || null) !== trackingCarrier ||
    (previousOrder.tracking_number || null) !== trackingNumber;

  const requiresPaidOrder = [
    'processing',
    'awaiting_supplier',
    'partially_shipped',
    'shipped',
    'delivered'
  ].includes(fulfillmentStatus);

  if (
    statusChanged &&
    requiresPaidOrder &&
    !['paid', 'partially_refunded'].includes(previousOrder.payment_status)
  ) {
    throw httpError(409, 'This fulfillment action requires a paid order.');
  }

  const now = new Date().toISOString();
  const history = Array.isArray(previousOrder.internal_status_history)
    ? [...previousOrder.internal_status_history]
    : [];

  if (statusChanged) {
    history.push({ from: previousStatus, to: fulfillmentStatus, at: now });
  }

  const updateData = {
    fulfillment_status: fulfillmentStatus,
    supplier_status: supplierStatus,
    priority,
    tracking_carrier: trackingCarrier,
    tracking_number: trackingNumber,
    admin_notes: adminNotes,
    internal_status_history: history
  };

  if (
    ['partially_shipped', 'shipped'].includes(fulfillmentStatus) &&
    !previousOrder.shipped_at
  ) {
    updateData.shipped_at = now;
  }

  let updateQuery = db
    .from('store_orders')
    .update(updateData)
    .eq('id', orderId)
    .eq('fulfillment_status', previousStatus);

  updateQuery = previousOrder.tracking_carrier === null
    ? updateQuery.is('tracking_carrier', null)
    : updateQuery.eq('tracking_carrier', previousOrder.tracking_carrier);
  updateQuery = previousOrder.tracking_number === null
    ? updateQuery.is('tracking_number', null)
    : updateQuery.eq('tracking_number', previousOrder.tracking_number);

  const updatedOrder = checked(
    await updateQuery.select(ORDER_UPDATE_SELECT).maybeSingle()
  );

  if (!updatedOrder) {
    throw httpError(
      409,
      'The order changed while you were editing. Refresh and try again.'
    );
  }

  let notification = { status: 'not_required' };

  // A status transition is keyed by its persisted history timestamp.
  // If tracking is edited in the same save, this one email includes it.
  if (statusChanged && STATUS_COPY[fulfillmentStatus]) {
    notification = await sendStatusEmail(
      updatedOrder,
      fulfillmentStatus,
      history[history.length - 1]?.at || now
    );
  } else if (
    trackingChanged &&
    (trackingCarrier || trackingNumber)
  ) {
    notification = await sendStatusEmail(
      updatedOrder,
      'tracking_updated',
      randomUUID()
    );
  }

  return res.status(200).json({
    order: updatedOrder,
    notification
  });
}

async function sendStatusEmail(order, notificationType, eventKey) {
  if (!STATUS_COPY[notificationType]) return { status: 'not_required' };
  if (!order.customer_email) return { status: 'failed', error: 'Customer email is missing.' };
  let queued;
  try {
    queued = await queueStatusNotification({ orderId: order.id, customerEmail: order.customer_email, notificationType, eventKey });
  } catch (error) {
    console.error('Customer notification queue failed', { order_id: order.id, name: error.name, code: error.code });
    return { status: 'failed', error: 'Order saved, but the customer email could not be queued. Check the notification queue.' };
  }
  if (!queued.created) return { status: queued.status === 'sent' ? 'already_sent' : 'already_queued', notification_id: queued.id };
  try {
    const email = buildStatusEmail({ order, notificationType });
    const result = await sendEmail({
      to: order.customer_email,
      from: emailSender(process.env.ORDER_CONFIRMATION_FROM || ORDER_SENDER),
      replyTo: storeBrand.support,
      subject: email.subject, html: email.html, text: email.text
    });
    await markNotificationSent({ notificationId: queued.id, providerMessageId: result?.id || null });
    return { status: 'accepted', notification_id: queued.id, provider_id: result?.id || null };
  } catch (error) {
    try { await markNotificationFailed({ notificationId: queued.id, error: sanitizeLogMessage(error.message) }); }
    catch (markError) { console.error('Could not record notification failure', { notification_id: queued.id, name: markError.name, code: markError.code }); }
    console.error('Customer notification send failed', { notification_id: queued.id, order_number: order.order_number, name: error.name, code: error.code, message: sanitizeLogMessage(error.message) });
    return { status: 'failed', notification_id: queued.id, error: 'Order saved, but the customer email was not confirmed as accepted. Check the notification queue before retrying.' };
  }
}

function validateCarrier(value) {
  const carrier = optionalText(value, 100, 'Carrier');
  if (carrier && /[\u0000-\u001f\u007f]/.test(carrier)) throw httpError(400, 'Carrier contains invalid characters.');
  return carrier;
}

function validateTrackingNumber(value) {
  const number = optionalText(value, 100, 'Tracking number');
  if (number && !/^[A-Za-z0-9 .#-]+$/.test(number)) throw httpError(400, 'Tracking number contains invalid characters.');
  return number;
}

function sanitizeLogMessage(value) {
  return String(value || 'Unknown error').replace(/(?:sk|rk)_(?:test|live)_[A-Za-z0-9_]+|whsec_[A-Za-z0-9_]+|re_[A-Za-z0-9_]+|sb_secret_[A-Za-z0-9_-]+/g, '[REDACTED]').slice(0, 500);
}
async function sendEmail({
  to,
  from,
  subject,
  html,
  text,
  replyTo
}) {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    throw new Error('RESEND_API_KEY is missing.');
  }

  const response = await fetch(
    'https://api.resend.com/emails',
    {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject,
        html,
        text,
        ...(replyTo ? { reply_to: replyTo } : {})
      })
    }
  );

  if (!response.ok) {
    throw new Error(
      `Resend rejected the request (${response.status}).`
    );
  }

  return await response.json();
}

function formatStatus(status) {
  const labels = {
    unfulfilled: 'Unfulfilled',
    processing: 'Processing',
    awaiting_supplier: 'Awaiting fulfillment',
    partially_shipped: 'Partially Shipped',
    shipped: 'Shipped',
    delivered: 'Delivered',
    canceled: 'Canceled'
  };

  return labels[status] || status;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
