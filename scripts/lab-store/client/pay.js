// The payment page. Stripe serves the card fields, so card details never reach
// this site. The page shows an order as paid only after the server has asked Stripe.
import {loadStripe} from '@stripe/stripe-js/pure';
import {creditHeaders} from '../../../nextzy-app/lib/checkout';
import {products} from './products';
/* global SUPPORT */

const one = selector => document.querySelector(selector);
const title = one('h1'), status = one('[data-pay-status]'), next = one('[data-pay-next]'), form = one('[data-pay-form]');
const card = one('[data-pay-card]'), problem = one('[data-pay-error]'), wallets = one('[data-pay-wallets]'), button = form.querySelector('button'), summary = one('[data-pay-order]');
const query = new URLSearchParams(location.search);
const payment = /^pi_[A-Za-z0-9_]{6,120}$/.exec(query.get('pi') || '')?.[0];
let invoice = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.exec(query.get('invoice') || '')?.[0];
const returned = query.has('payment_intent');
const wait = time => new Promise(resolve => setTimeout(resolve, time));

const element = (name, text, className) => Object.assign(document.createElement(name), {textContent: text ?? '', className: className ?? ''});
const money = (cents, currency) => new Intl.NumberFormat('en-US', {style: 'currency', currency}).format(cents / 100).replace('-', '−');
const orderPage = () => '/account/purchases?id=' + encodeURIComponent(invoice);
const reference = order => order.order_number ? 'Order ' + order.order_number : 'Your order';

async function api(body, search = 'invoice=' + encodeURIComponent(invoice)) {
  const response = await fetch('/api/checkout?native=customer&' + search, {
    method: body ? 'POST' : 'GET', cache: 'no-store', credentials: 'same-origin',
    headers: {...await creditHeaders(), ...(body ? {'Content-Type': 'application/json'} : {})}, ...(body ? {body: JSON.stringify(body)} : {})
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw Object.assign(Error(result?.error || 'The order could not be loaded. Please try again.'), {status: response.status});
  return result;
}

function show(heading, text, ...links) {
  form.hidden = true;
  title.textContent = heading;
  status.textContent = text;
  next.replaceChildren(...links.map(([label, href], index) => {
    const link = element(typeof href === 'string' ? 'a' : 'button', label, index ? 'lab-button lab-plain' : 'lab-button');
    if (typeof href === 'string') link.href = href;
    else {link.type = 'button'; link.onclick = href;}
    return link;
  }));
}
const contact = 'mailto:' + SUPPORT;
const refresh = () => location.replace('/pay?invoice=' + encodeURIComponent(invoice));

function showSummary({invoice: order, summary: saved}) {
  if (!saved) return;
  const list = summary.querySelector('ul'), totals = summary.querySelector('dl');
  list.replaceChildren(...saved.lines.map(line => {
    const item = element('li'), text = element('div'), variant = products.find(row => row.id === line.id)?.variants.find(row => row.size === line.size);
    const photo = element('span', '', 'lab-pay-photo');
    if (variant) photo.append(Object.assign(document.createElement('img'), {src: variant.image, alt: '', width: 72, height: 90}));
    text.append(element('strong', line.name), element('span', (variant?.sizeLabel || line.size) + ', quantity ' + line.qty));
    item.append(photo, text, element('span', line.total_cents ? money(line.total_cents, order.currency) : 'Free'));
    return item;
  }));
  const rows = [['Subtotal', saved.subtotal_cents], ['Discount', -saved.discount_cents], ['Shipping', saved.shipping_cents], ['Tax', saved.tax_cents], ['Store credit', -saved.credit_cents]]
    .filter(([label, cents]) => Number.isSafeInteger(cents) && (cents || ['Subtotal', 'Shipping', 'Tax'].includes(label)));
  totals.replaceChildren(...[...rows, ['Total', order.amount_cents]].map(([label, cents]) => {
    const row = element('div');
    row.append(element('dt', label), element('dd', money(cents, order.currency)));
    return row;
  }));
  summary.querySelector('p').textContent = reference(order);
  summary.hidden = false;
}

const finished = {
  paid: ['Payment received', order => reference(order) + ' is confirmed. We will email your receipt now and tracking when it ships.'],
  processing: ['Payment received', order => reference(order) + ' is paid and being prepared. We will email tracking when it ships.'],
  shipped: ['Payment received', order => reference(order) + ' is paid and has shipped.'],
  delivered: ['Payment received', order => reference(order) + ' is paid and was delivered.'],
  refunded: ['Order refunded', order => reference(order) + ' was refunded. No payment is due.'],
  void: ['Order canceled', order => reference(order) + ' was canceled. No payment is due.']
};
// Answers true when nothing is left to pay or decide on this page.
function settled({invoice: order}) {
  const end = finished[order.status];
  if (!end) return false;
  show(end[0], end[1](order), ['View your order', orderPage()], ['See all peptides', '/peptides']);
  return true;
}

// Stripe answers first, then the order. Never tell the buyer to pay twice.
async function confirm() {
  form.hidden = true;
  title.textContent = 'Confirming payment';
  status.textContent = 'Checking your payment with Stripe. This takes a few seconds.';
  next.replaceChildren();
  for (const pause of [0, 1500, 2500, 4000, 6000]) {
    await wait(pause);
    let result;
    try {result = await api({action: 'confirm_card', invoice_id: invoice});} catch {continue;}
    if (result.state === 'review') break;
    if (result.pending) {
      // The customer came back from the bank without finishing. The same payment is still open.
      if (/^requires_(?:payment_method|confirmation|action)$/.test(result.provider_status)) return open(await api(), 'The payment was not completed and your card was not charged. Try again or use another card.');
      continue;
    }
    if (settled(await api())) return;
  }
  const latest = await api().catch(() => null);
  if (latest && settled(latest)) return;
  show('Payment being checked', 'Do not pay again. We will email you when your payment is confirmed. If you hear nothing within an hour, write to ' + SUPPORT + '.', ['Check again', refresh], ['View your order', orderPage()]);
}

const appearance = {
  theme: 'flat',
  variables: {colorPrimary: '#111111', colorText: '#111111', colorTextSecondary: '#5a5a5a', colorDanger: '#b3261e', colorBackground: '#ffffff', borderRadius: '0px', fontFamily: '"Lab Archivo", system-ui, sans-serif', fontSizeBase: '16px', spacingUnit: '4px', gridRowSpacing: '18px'},
  rules: {
    '.Input': {border: '1px solid #85837e', padding: '14px', boxShadow: 'none'},
    '.Input:focus': {border: '1px solid #111111', outline: '2px solid #111111', outlineOffset: '2px', boxShadow: 'none'},
    '.Label': {fontWeight: '600', fontSize: '16px', marginBottom: '6px'},
    '.Tab': {border: '1px solid #b5b3ae', boxShadow: 'none'},
    '.Tab--selected': {border: '1px solid #111111', backgroundColor: '#ffd21f', color: '#111111', boxShadow: 'none'}
  }
};

let elements, stripe;
// Apple Pay and Google Pay sit above the card fields. Stripe shows only what this device and browser can use.
function addWallets(order, business) {
  const express = elements.create('expressCheckout', {
    business, buttonHeight: 55, buttonType: {applePay: 'plain', googlePay: 'plain'}, buttonTheme: {applePay: 'black', googlePay: 'black'},
    layout: {maxColumns: 2, maxRows: 2, overflow: 'auto'}, emailRequired: false, phoneNumberRequired: false, shippingAddressRequired: false,
    paymentMethods: {applePay: 'auto', googlePay: 'auto', link: 'never', amazonPay: 'never', paypal: 'never', klarna: 'never'}
  });
  const offer = found => wallets.toggleAttribute('data-ready', Boolean(found));
  express.on('ready', event => offer(event.availablePaymentMethods?.applePay || event.availablePaymentMethods?.googlePay));
  express.on('availablepaymentmethodschange', event => offer(event.paymentMethods?.applePay?.available || event.paymentMethods?.googlePay?.available));
  express.on('loaderror', () => offer(false));
  // Apple shows these terms in its own sheet and keeps the approval for the later charges.
  const recurring = order.monthly && {applePay: {recurringPaymentRequest: {paymentDescription: 'Monthly order', managementURL: location.origin + '/subscriptions',
    regularBilling: {amount: order.amount_cents, label: 'Monthly order', recurringPaymentIntervalUnit: 'month', recurringPaymentIntervalCount: 1}}}};
  express.on('click', event => busy ? event.reject() : event.resolve(recurring || undefined));
  express.on('confirm', event => pay(order, {}, () => event.paymentFailed({reason: 'fail'})));
  express.mount(one('[data-pay-wallet-buttons]'));
}
async function open(data, message = '') {
  const {invoice: order, customer} = data;
  const session = await api({action: 'card_session', invoice_id: invoice});
  if (!session.payable) return confirm();
  if (!elements) {
    stripe = await loadStripe(session.publishableKey);
    if (!stripe) throw Error('The card form could not load. Your card was not charged. Reload this page to try again.');
    elements = stripe.elements({clientSecret: session.clientSecret, appearance, fonts: location.protocol === 'https:' ? [{family: 'Lab Archivo', src: `url(${location.origin}/assets/pure-design/fonts/archivo.e07a7a1ac6cd7e26.woff2)`, weight: '100 900'}] : []});
    const business = {name: document.title.split(' | ')[1]};
    const address = customer.billing_address || customer.address || {};
    const field = elements.create('payment', {
      layout: 'tabs', wallets: {link: 'never', applePay: 'never', googlePay: 'never'}, business,
      defaultValues: {billingDetails: {name: customer.name, email: customer.email, address: {country: address.country, postal_code: address.postal_code}}}
    });
    const ready = new Promise((resolve, reject) => {
      field.on('ready', resolve);
      field.on('loaderror', () => reject(Error('The card form could not load. Your card was not charged. Reload this page to try again.')));
    });
    // The fields measure themselves, so they need a visible form.
    form.hidden = false;
    button.disabled = true;
    field.mount(card);
    // A wallet problem must never take the card form away.
    try {addWallets(order, business);} catch {}
    await ready;
    form.onsubmit = event => {event.preventDefault(); pay(order, cardDetails(customer, address));};
  }
  title.textContent = 'Payment';
  if (order.monthly) one('[data-pay-terms]').textContent = 'You are charged ' + money(order.amount_cents, order.currency) + ' now, and up to the same amount every month until you cancel. We email you before every charge. Skip or cancel anytime in your account.';
  status.textContent = 'Complete your payment for ' + (order.order_number ? 'order ' + order.order_number : 'your order') + '.';
  next.replaceChildren();
  problem.textContent = message;
  button.textContent = 'Pay ' + money(order.amount_cents, order.currency);
  button.disabled = false;
  form.hidden = false;
}

function cardDetails(customer, address) {
  const billing = {name: customer.name, email: customer.email};
  if (address.line1) billing.address = {line1: address.line1, line2: address.line2 || '', city: address.city, state: address.region};
  return {payment_method_data: {billing_details: billing}};
}

let busy = false;
// Card form and wallets pay the same Stripe payment. A wallet sends its own billing details.
async function pay(order, details, refused = () => {}) {
  if (busy) return;
  busy = true;
  button.disabled = true;
  button.textContent = 'Processing…';
  problem.textContent = '';
  try {
    const {error} = await stripe.confirmPayment({elements, redirect: 'if_required', confirmParams: {return_url: location.origin + '/pay?invoice=' + encodeURIComponent(invoice), ...details}});
    // Stripe names these when the card was refused or a field is incomplete. The same form can be used again.
    if (error && (['card_error', 'validation_error'].includes(error.type) || error.code === 'payment_intent_authentication_failure')) {
      refused();
      problem.textContent = error.message || 'Your card was not accepted. Try another card.';
      button.textContent = 'Pay ' + money(order.amount_cents, order.currency);
      button.disabled = false;
      return;
    }
    await confirm();
  } catch {await confirm().catch(failed);}
  finally {busy = false;}
}

function failed(error) {
  if (error.status === 401) return show('Sign in to pay', 'This order belongs to a lab account. Sign in to continue.', ['Sign in', '/account/login?returnTo=' + encodeURIComponent('/pay?' + (invoice ? 'invoice=' + invoice : 'pi=' + payment))]);
  if ([400, 404].includes(error.status)) return show('Order not found', 'This payment link does not match an order in your account.', ['Your orders', '/account/purchases'], ['Contact support', contact]);
  show('Payment unavailable', error.message, ['Try again', () => location.reload()], ['Contact support', contact]);
}

async function start() {
  if (!payment && !invoice) return show('Payment', 'Open a payment from your order.', ['Your orders', '/account/purchases']);
  // Stripe adds the payment to the address after a bank check. It is not kept in the browser history.
  if (returned) history.replaceState(null, '', '/pay?invoice=' + encodeURIComponent(invoice));
  let data = await api(null, invoice ? undefined : 'payment=' + payment);
  invoice = data.invoice.id;
  showSummary(data);
  if (settled(data)) return;
  const {invoice: order, gateway} = data;
  if (order.cancellation_requested_at || order.cancellation_status) return show('Cancellation requested', 'Your order is on hold while we check it. Do not send payment.', ['View your order', orderPage()], ['Contact support', contact]);
  const sale = () => data.attempts.find(row => row.operation === 'sale' && row.state !== 'declined');
  if (returned && sale()) return confirm();
  if (sale()?.state === 'review') return show('Payment being checked', 'We received your payment and are checking it. Do not pay again. We will email you shortly.', ['View your order', orderPage()], ['Contact support', contact]);
  if (sale()?.state === 'unknown') return show('Payment not confirmed', 'We could not confirm the state of this payment. Do not pay again. Open your order to check it or request cancellation.', ['View your order', orderPage()], ['Contact support', contact]);
  if (order.status !== 'accepted' || !gateway.ready || !(Date.parse(order.expires_at) > Date.now())) return show('Payment closed', reference(order) + ' is not open for payment. Place a new order or contact us.', ['View your order', orderPage()], ['Contact support', contact]);
  if (!sale()) {
    const started = await api({action: 'pay', invoice_id: invoice, attempt_id: crypto.randomUUID(), confirm_amount_cents: order.amount_cents, confirm_currency: order.currency,
      consent: true, billing: {country: (data.customer.billing_address || data.customer.address)?.country}});
    if (started.state === 'paid') return confirm();
    if (started.state !== 'redirected') return show('Payment not opened', started.state === 'declined' ? 'Stripe did not open this payment. Your card was not charged.' : 'We could not confirm this payment. Do not pay again. Open your order to check it.', ['View your order', orderPage()], ['Contact support', contact]);
  }
  return open(data);
}
start().catch(failed);
