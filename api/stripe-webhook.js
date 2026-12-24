const { clients, checked } = require('../lib/backend');
const brand = require('../config/brand.json');
const { emailSender, alertInbox, ORDER_SENDER } = require('../lib/brand-display');
const { emailLayout, orderSummary, researchNotice } = require('../lib/order-email-layout');
const { orderTotalRows } = require('../lib/customer-order-email');
const {
  queueStatusNotification,
  markNotificationSent,
  markNotificationFailed
} = require('../lib/order-notifications');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).end();
  }

  const chunks = [];
  let length = 0;

  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += buffer.length;

    if (length > 1048576) {
      return res.status(413).end();
    }

    chunks.push(buffer);
  }

  const raw = Buffer.concat(chunks);

  if (isCardEvent(raw)) return cardEvent(req, res, raw);

  let event;
  let stripe;
  let db;

  // Checkout sessions belong to the earliest store. Only their history remains.
  try {
    ({ stripe, db } = clients());

    event = stripe.webhooks.constructEvent(
      raw,
      req.headers['stripe-signature'],
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (error) {
    console.error('Stripe webhook verification failed', sanitizeLogMessage(error.message));
    return res.status(400).send('Invalid signature or webhook configuration.');
  }

  const allowedEvents = [
    'checkout.session.completed',
    'checkout.session.async_payment_succeeded',
    'checkout.session.async_payment_failed',
    'checkout.session.expired',
  ];

  if (!allowedEvents.includes(event.type)) {
    return res.status(200).json({
      received: true,
      ignored: true,
    });
  }

  try {
    const session = await stripe.checkout.sessions.retrieve(
      event.data.object.id,
      {
        expand: ['payment_intent'],
      }
    );

    const orderId = session.metadata?.order_id;

    if (!orderId) {
      return res.status(200).json({
        received: true,
        ignored: true,
      });
    }

    const shipping =
      session.collected_information?.shipping_details ??
      session.shipping_details;

    const alreadyProcessed = await db
      .from('store_payment_events')
      .select('stripe_event_id')
      .eq('stripe_event_id', event.id)
      .maybeSingle();

    if (!alreadyProcessed.data) {
      checked(
        await db.rpc('apply_store_checkout_event', {
        p_event_id: event.id,
        p_event_type: event.type,
        p_order_id: orderId,
        p_session_id: session.id,
        p_payment_intent:
          typeof session.payment_intent === 'string'
            ? session.payment_intent
            : session.payment_intent?.id || null,
        p_paid: session.payment_status === 'paid',
        p_currency: session.currency,
        p_subtotal: session.amount_subtotal,
        p_shipping: session.total_details?.amount_shipping || 0,
        p_tax: session.total_details?.amount_tax || 0,
        p_total: session.amount_total,
        p_shipping_name: shipping?.name || null,
          p_shipping_address: shipping?.address || null,
        })
      );
    }

    if (
      event.type === 'checkout.session.completed' ||
      event.type === 'checkout.session.async_payment_succeeded'
    ) {
      if (session.payment_status === 'paid') {
        await sendOrderEmails(db, orderId, session);
      }
    }

    return res.status(200).json({
      received: true,
    });
  } catch (error) {
    console.error('Stripe webhook processing failed', {
      name: error.name,
      code: error.code,
      message: sanitizeLogMessage(error.message),
    });

    return res.status(500).send('Processing failed; retry.');
  }
};

// The type only chooses the handler. Each handler verifies the signature itself.
function isCardEvent(raw) {
  try {
    return /^(?:payment_intent|charge|refund)\./.test(JSON.parse(raw).type);
  } catch {
    return false;
  }
}

async function cardEvent(req, res, raw) {
  try {
    const { event } = require('../lib/pure-gateway-payments');
    const { finish } = require('../lib/native-gateway');
    const db = require('../lib/inventory-db').inventoryDb();
    return res.status(200).json(await event(db, raw, req, process.env, fetch, { finish }));
  } catch (error) {
    // Stripe sends the event again after any answer outside the 200 range.
    console.error('Stripe card event failed', sanitizeLogMessage(error.message));
    return res.status(error.status || 500).json({ error: 'The event was not recorded.' });
  }
}

async function sendOrderEmails(db, orderId, session) {
  const orderResponse = await db.from('store_orders').select('*').eq('id', orderId).single();
  if (orderResponse.error) throw orderResponse.error;
  const order = orderResponse.data;
  if (!order) throw new Error('Order not found after payment.');
  const itemsResponse = await db.from('store_order_items').select('*').eq('order_id', orderId);
  if (itemsResponse.error) throw itemsResponse.error;
  const items = itemsResponse.data || [];
  const customerEmail = order.customer_email;
  const adminEmail = alertInbox(process.env);
  const fromEmail = emailSender(process.env.ORDER_CONFIRMATION_FROM || ORDER_SENDER);
  if (!customerEmail) throw new Error('Customer email is missing.');
  let queued;
  try {
    queued = await queueStatusNotification({ orderId: order.id, customerEmail, notificationType: 'confirmation', eventKey: 'payment-confirmed' });
  } catch (error) {
    console.error('Order confirmation could not be queued', { order_id: order.id, name: error.name, code: error.code, message: sanitizeLogMessage(error.message) });
    return;
  }
  if (!queued.created) return;
  const emailData = buildEmailData(order, items, session);
  try {
    const result = await sendEmail({ to: customerEmail, from: fromEmail, subject: `Your ${brand.name} order is confirmed — ${emailData.orderNumber}`, html: customerEmailHtml(emailData) });
    await markNotificationSent({ notificationId: queued.id, providerMessageId: result?.id || null });
  } catch (error) {
    try { await markNotificationFailed({ notificationId: queued.id, error: sanitizeLogMessage(error.message) }); }
    catch (markError) { console.error('Could not record confirmation email failure', { notification_id: queued.id, name: markError.name, code: markError.code }); }
    console.error('Customer order confirmation email failed', { order_number: order.order_number, name: error.name, code: error.code, message: sanitizeLogMessage(error.message) });
    return;
  }
  if (adminEmail) {
    try { await sendEmail({ to: adminEmail, from: fromEmail, replyTo: customerEmail, subject: `New paid order — ${emailData.orderNumber}`, html: adminEmailHtml(emailData) }); }
    catch (error) { console.error('Admin new-order email failed', { order_number: order.order_number, name: error.name, code: error.code, message: sanitizeLogMessage(error.message) }); }
  }
}
function buildEmailData(order, items, session) {
  const formatMoney = (cents) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
    }).format(cents / 100);

  const itemRows = items
    .map(
      (item) => `
        <tr>
          <td style="padding:12px 12px 12px 0;border-bottom:1px solid #e5e5e5;">
            <strong>${escapeHtml(item.product_name)}</strong><br>
            <span style="color:#666666;font-size:13px;">${escapeHtml(item.variant_size)} × ${item.quantity}</span>
          </td>
          <td style="padding:12px 0;border-bottom:1px solid #e5e5e5;text-align:right;white-space:nowrap;">
            ${formatMoney(item.quantity * item.unit_price_cents)}
          </td>
        </tr>`
    )
    .join('');

  const shippingAddress = order.shipping_address || {};
  const addressLines = [
    shippingAddress.line1,
    shippingAddress.line2,
    [
      shippingAddress.city,
      shippingAddress.state,
      shippingAddress.postal_code,
    ]
      .filter(Boolean)
      .join(', '),
    shippingAddress.country,
  ]
    .filter(Boolean)
    .map(escapeHtml)
    .join('<br>');

  return {
    orderNumber: order.order_number || 'Unavailable',
    customerName: order.customer_name,
    customerEmail: order.customer_email,
    organization: order.organization,
    items,
    itemRows,
    subtotal: formatMoney(order.subtotal_cents),
    shipping: formatMoney(order.shipping_cents),
    total: formatMoney(order.total_cents),
    totalRows: orderTotalRows(order).map(row => ({ ...row, amount: formatMoney(row.cents) })),
    shippingName: order.shipping_name || '',
    shippingAddress: addressLines,
    paymentStatus: formatPaymentStatus(order.payment_status),
    fulfillmentStatus: formatFulfillmentStatus(order.fulfillment_status),
    receiptUrl: session?.receipt_url || '',
  };
}

function customerEmailHtml(data) {
  return emailLayout({ label: 'Order confirmation', body: `
        <h2 style="margin:0 0 12px;font-size:24px;">Thank you, ${escapeHtml(data.customerName)}.</h2>
        <p style="margin:0;color:#444444;">
          Your payment was successful. This email confirms your order
          <strong>${escapeHtml(data.orderNumber)}</strong>.
        </p>

        ${orderSummary({ orderNumber: data.orderNumber, paymentStatus: data.paymentStatus, orderStatus: data.fulfillmentStatus, customerEmail: data.customerEmail, orderUrl: brand.origin+'/account/purchases' })}

        <h3 style="margin:0 0 12px;font-size:18px;">Order details</h3>
        <table style="width:100%;border-collapse:collapse;">
          ${data.itemRows}
        </table>

        <div data-pure-order-totals="true" style="margin-top:20px;padding-top:16px;border-top:1px solid #e5e5e5;">
          ${data.totalRows.map(row => `<p style="margin:0 0 8px;${row.total ? 'font-size:18px;' : ''}">${escapeHtml(row.label)}: <strong>${row.deduction ? '−' : ''}${row.amount}</strong></p>`).join('')}
        </div>

        ${
          data.shippingAddress
            ? `
        <h3 style="margin:28px 0 12px;font-size:18px;">Shipping address</h3>
        <p style="margin:0;color:#444444;">
          ${escapeHtml(data.shippingName)}<br>
          ${data.shippingAddress}
        </p>`
            : ''
        }

        ${researchNotice()}

        ${
          data.receiptUrl
            ? `<p style="margin:24px 0 0;">
                <a href="${escapeHtml(data.receiptUrl)}" style="color:#111111;text-decoration:underline;">View your Stripe receipt</a>
              </p>`
            : ''
        }
      ` });
}

function adminEmailHtml(data) {
  return `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:620px;margin:0 auto;color:#111314;">
      <h2 style="margin:0 0 16px;">New paid order</h2>

      <p><strong>Order number:</strong> ${escapeHtml(data.orderNumber)}</p>
      <p><strong>Customer:</strong> ${escapeHtml(data.customerName)}</p>
      <p><strong>Email:</strong> ${escapeHtml(data.customerEmail)}</p>
      <p><strong>Organization:</strong> ${escapeHtml(data.organization)}</p>
      <p><strong>Payment status:</strong> ${escapeHtml(data.paymentStatus)}</p>

      <h3 style="margin:24px 0 10px;">Items</h3>
      <table style="width:100%;border-collapse:collapse;">
        ${data.itemRows}
      </table>

      <div style="margin-top:20px;padding-top:16px;border-top:1px solid #e5e7eb;">
        <div style="display:flex;justify-content:space-between;margin-bottom:8px;">
          <span>Subtotal</span>
          <strong>${data.subtotal}</strong>
        </div>
        <div style="display:flex;justify-content:space-between;margin-bottom:8px;">
          <span>Shipping</span>
          <strong>${data.shipping}</strong>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:18px;">
          <span>Total</span>
          <strong>${data.total}</strong>
        </div>
      </div>

      ${
        data.shippingAddress
          ? `
      <h3 style="margin:24px 0 10px;">Shipping address</h3>
      <p style="margin:0;color:#4e5556;">
        ${escapeHtml(data.shippingName)}<br>
        ${data.shippingAddress}
      </p>`
          : ''
      }
    </div>`;
}

async function sendEmail({ to, from, subject, html, replyTo }) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error('RESEND_API_KEY is missing.');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, html, ...(replyTo ? { reply_to: replyTo } : {}) })
  });
  if (!response.ok) throw new Error(`Resend rejected the request (${response.status}).`);
  return await response.json();
}

function formatPaymentStatus(status) {
  const labels = { pending: 'Pending', paid: 'Paid', failed: 'Failed', expired: 'Expired', partially_refunded: 'Partially Refunded', refunded: 'Refunded' };
  return labels[status] || String(status || 'Unknown');
}

function formatFulfillmentStatus(status) {
  const labels = { unfulfilled: 'Unfulfilled', processing: 'Processing', awaiting_supplier: 'Awaiting Supplier', partially_shipped: 'Partially Shipped', shipped: 'Shipped', delivered: 'Delivered', canceled: 'Canceled' };
  return labels[status] || String(status || 'Unknown');
}

function sanitizeLogMessage(value) {
  return String(value || 'Unknown error').replace(/(?:sk|rk)_(?:test|live)_[A-Za-z0-9_]+|whsec_[A-Za-z0-9_]+|re_[A-Za-z0-9_]+|sb_secret_[A-Za-z0-9_-]+/g, '[REDACTED]').slice(0, 500);
}
function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

module.exports.config = {
  api: {
    bodyParser: false,
  },
};
