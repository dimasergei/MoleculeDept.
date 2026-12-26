// Sign in, create a login, choose a password, the account overview and one order.
import {loadLabAccount, loginClient} from '../../../nextzy-app/lib/checkout';
import returnPath from '../../../lib/return-path.js';
import {action, day, element, money, one, showSummary, signedRequest} from './page.js';
/* global SUPPORT */

const view = one('[data-account]').dataset.account;
const heading = one('h1'), status = one('[data-status]');
const query = new URLSearchParams(location.search);
const next = returnPath(query.get('next') || query.get('returnTo') || '');
const wait = time => new Promise(resolve => setTimeout(resolve, time));
// A tab that is asked for an email twice should not make anyone type it twice.
const typed = {key: 'lab-login-email', get: () => {try {return sessionStorage.getItem(typed.key) || '';} catch {return '';}}, set: value => {try {sessionStorage.setItem(typed.key, value);} catch { /* It is typed again. */ }}};
const withReturn = path => next === '/account' ? path : path + '?returnTo=' + encodeURIComponent(next);

async function session() {
  const {data} = await (await loginClient()).auth.getSession();
  return data.session;
}
// Ends a session this store no longer accepts, so the sign-in page does not send the customer straight back.
async function signedOut(to = location.pathname + location.search) {
  await loginClient().then(client => client.auth.signOut({scope: 'local'})).catch(() => {});
  location.replace('/account/login' + (to === '/account' ? '' : '?returnTo=' + encodeURIComponent(to)));
}

for (const button of document.querySelectorAll('[data-show]')) button.addEventListener('click', () => {
  const field = button.previousElementSibling, show = field.type === 'password';
  field.type = show ? 'text' : 'password';
  button.textContent = show ? 'Hide' : 'Show';
  button.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  field.focus();
});

// One form at a time: disabled while it works, with any problem said under the fields.
function submit(form, work) {
  const button = form.querySelector('button:not([type=button])'), problem = form.querySelector('[data-problem]'), label = button.textContent;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = 'One moment…';
    problem.replaceChildren();
    try {await work(form.elements, problem);}
    catch (error) {if (!problem.hasChildNodes()) problem.textContent = error.message || 'Something went wrong. Please try again.';}
    button.disabled = false;
    button.textContent = label;
  });
}
function explain(error) {
  if (error.status === 429 || /rate_limit/.test(error.code || '')) return Error('Too many attempts. Wait a few minutes and try again.');
  if (error.name === 'AuthRetryableFetchError' || !error.status) return Error('We could not reach the sign-in service. Please try again.');
  return error;
}

async function sendLink(body) {
  const response = await fetch('/api/customer-config?account=link', {method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({...body, next})});
  if (!response.ok) throw Error((await response.json().catch(() => null))?.error || 'We could not send the email. Please try again in a minute.');
}
// The email form becomes "Check your email", with a pause before the same email can be sent again.
function linkForm(form, purpose) {
  const sent = one('[data-sent]'), again = one('[data-again]'), title = heading.textContent, text = status.textContent;
  form.elements.email.value = typed.get();
  let body;
  const count = async () => {
    again.disabled = true;
    for (let left = 30; left; left--) {again.textContent = 'Send again in ' + left + ' s'; await wait(1000);}
    again.textContent = 'Send it again';
    again.disabled = false;
  };
  submit(form, async fields => {
    body = {purpose, email: fields.email.value.trim(), website: fields.website.value, ...(purpose === 'create' ? {research: fields.research.checked} : {})};
    typed.set(body.email);
    await sendLink(body);
    heading.textContent = 'Check your email';
    status.textContent = purpose === 'create' ? 'We sent a link to ' + body.email + '. Open it to choose your password.' : 'If ' + body.email + ' has a login, a link to choose a new password is on its way.';
    form.hidden = true;
    sent.hidden = false;
    heading.focus();
    count();
  });
  const note = one('[data-again-status]');
  again.addEventListener('click', async () => {
    note.textContent = '';
    again.disabled = true;
    try {await sendLink(body); note.textContent = 'Sent again.'; count();}
    catch (error) {note.textContent = error.message; again.disabled = false;}
  });
  one('[data-other]').addEventListener('click', () => {
    heading.textContent = title;
    status.textContent = text;
    note.textContent = '';
    sent.hidden = true;
    form.hidden = false;
    form.elements.email.select();
  });
}

const views = {
  async login() {
    const form = one('[data-login]'), google = one('[data-google]');
    one('[data-create]').href = withReturn('/account/signup');
    form.elements.email.value = typed.get();
    form.elements.email.addEventListener('change', () => typed.set(form.elements.email.value.trim()));
    if (query.has('google')) form.querySelector('[data-problem]').textContent = 'Google sign-in did not finish. Try again, or use your email and password.';
    submit(form, async (fields, problem) => {
      const {error} = await (await loginClient()).auth.signInWithPassword({email: fields.email.value.trim(), password: fields.password.value});
      if (!error) {location.replace(next); return wait(8000);}
      if (error.code === 'email_not_confirmed') {
        problem.append('This login is not finished yet. ', Object.assign(element('a', 'Email me a link'), {href: withReturn('/account/signup')}));
        throw error;
      }
      throw error.status === 400 ? Error('Email or password is incorrect.') : explain(error);
    });
    fetch('/api/customer-config?account=options').then(response => response.json()).then(options => {google.hidden = !options.google;}).catch(() => {});
    google.querySelector('button').addEventListener('click', async () => {
      try {sessionStorage.setItem('lab-login-next', next);} catch { /* The account page opens instead. */ }
      const {error} = await (await loginClient()).auth.signInWithOAuth({provider: 'google', options: {redirectTo: location.origin + '/account'}}).catch(error => ({error}));
      if (error) form.querySelector('[data-problem]').textContent = 'Google sign-in could not open. Use your email and password.';
    });
    // Already signed in: go on, once the login service agrees.
    if (await session()) {
      const {data, error} = await (await loginClient()).auth.getUser();
      if (data?.user) location.replace(next);
      else if (error?.status) await (await loginClient()).auth.signOut({scope: 'local'});
    }
  },

  async signup() {
    linkForm(one('[data-link]'), 'create');
    one('[data-signin]').href = withReturn('/account/login');
    if (await session()) location.replace(next);
  },

  async password() {
    const token = /^[A-Za-z0-9_-]{16,200}$/.exec(query.get('token_hash') || '')?.[0], form = one('[data-password]'), link = one('[data-link]');
    // The link is good for one use, so it does not stay in the address bar or the history.
    if (query.has('token_hash')) history.replaceState(null, '', '/account/password' + (next === '/account' ? '' : '?next=' + encodeURIComponent(next)));
    const askForLink = (title, text) => {
      heading.textContent = title;
      status.textContent = text;
      form.hidden = true;
      link.hidden = false;
      linkForm(link, 'reset');
    };
    if (!token && !await session()) return askForLink('Reset your password', 'Enter your email and we will send you a link to choose a new one.');
    heading.textContent = token ? 'Choose a password' : 'Change your password';
    status.textContent = 'Use at least 12 characters. A few unrelated words work well.';
    form.hidden = false;
    let verified = !token;
    submit(form, async (fields, problem) => {
      const {auth} = await loginClient();
      if (!verified) {
        const {error} = await auth.verifyOtp({token_hash: token, type: 'email'});
        if (error?.status && error.status < 500 && error.status !== 429) return askForLink('This link no longer works', 'It was already used, or it is more than an hour old. Enter your email and we will send a new one.');
        if (error) throw explain(error);
        verified = true;
      }
      const {error} = await auth.updateUser({password: fields.password.value});
      if (error?.code === 'reauthentication_needed') {
        askForLink('Confirm it is you', 'For your safety, change this password from a link we email you.');
        return;
      }
      // Choosing the password you already have is not a problem worth stopping for.
      if (error && error.code !== 'same_password') throw explain(error);
      location.replace(next);
      await wait(8000);
    });
  },

  async overview() {
    // Google comes back here with a one-time code, or with a reason.
    if (query.has('code') || query.has('error') || query.has('error_code')) {
      let after = '/account';
      try {after = returnPath(sessionStorage.getItem('lab-login-next')); sessionStorage.removeItem('lab-login-next');} catch { /* The account page opens. */ }
      const {error} = query.has('code') ? await (await loginClient()).auth.exchangeCodeForSession(query.get('code')).catch(error => ({error})) : {error: true};
      if (error && !await session()) return location.replace('/account/login?google=0' + (after === '/account' ? '' : '&returnTo=' + encodeURIComponent(after)));
      if (after !== '/account') return location.replace(after);
      history.replaceState(null, '', '/account');
    } else if (query.has('id')) return location.replace('/account/purchases?id=' + encodeURIComponent(query.get('id')));
    const current = await session();
    if (!current) return signedOut();
    status.textContent = 'Signed in as ' + current.user.email;
    one('[data-signed-in]').hidden = false;
    one('[data-signout]').addEventListener('click', async event => {
      event.currentTarget.disabled = true;
      await (await loginClient()).auth.signOut({scope: 'local'}).catch(() => {});
      location.replace('/');
    });
    details(current.user);
    await Promise.all([lab(), orders()]);
  },

  async order() {
    const id = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.exec(query.get('id') || '')?.[0];
    if (!id) return location.replace('/account');
    if (!await session()) return signedOut();
    await showOrder(id);
  }
};

const steps = {
  none: ['Apply for a lab account', 'Every order needs an approved account. It takes one form. An answer that describes laboratory work is approved on the spot, and a person reads any other first.', 'Apply now', '/lab-accounts#apply'],
  pending: ['Your application is in review', 'We will email you when it is decided. You can fill your bag in the meantime.', 'See all peptides', '/peptides'],
  approved: ['Your lab account is approved', 'You can order now.', 'See all peptides', '/peptides'],
  declined: ['Your application was not approved', 'Contact support with questions.', 'Contact support', '/support']
};
async function lab() {
  const box = one('[data-lab]'), account = await loadLabAccount().catch(() => null);
  if (account?.status === 'signed_out') return signedOut();
  const [title, text, label, href] = steps[account?.status] || ['Lab account', 'We could not check your lab account. Reload the page to try again.', 'Contact support', '/support'];
  const words = element('div');
  words.append(element('h2', title), element('p', text));
  box.replaceChildren(words, action(label, href));
}

const states = {accepted: 'Awaiting payment', paid: 'Paid', processing: 'Being prepared', shipped: 'Shipped', delivered: 'Delivered', refunded: 'Refunded', void: 'Canceled', issued: 'Payment pending', requested: 'Under review'};
const orderNumber = order => order.public_order_number || 'AP' + String(order.id).replace(/-/g, '').slice(0, 10).toUpperCase();
const unsure = order => order.status === 'accepted' && !order.cancellation_status && order.card_payment_unconfirmed === true;
const returns = {requested: 'Return requested', approved: 'Return approved', received: 'Return received'};
// A refund can come before the parcel does. The address stays until it arrives.
const returning = order => Object.hasOwn(returns, order.return_status) && (order.status !== 'refunded' || order.return_status === 'approved') ? order.return_status : '';
const state = order => returning(order) ? returns[order.return_status] : order.cancellation_status === 'pending' ? 'Cancellation pending' : order.cancellation_status === 'review' ? 'Payment being checked' : unsure(order) ? 'Payment not confirmed' : states[order.status] || 'Pending';
const payable = order => order.payable && order.status === 'accepted' && !order.cancellation_status && !unsure(order) && Date.parse(order.expires_at) > Date.now();
const linesOf = order => order.pricing?.lines || order.request_data?.items || [];
const load = (id = '') => signedRequest('/api/customer-config?commerce=customer' + (id && '&id=' + encodeURIComponent(id)), null, 'Your orders could not be loaded. Please try again.').then(data => data.invoices || []);

async function orders() {
  const list = one('[data-orders]'), note = one('[data-orders-status]');
  try {
    const rows = await load();
    note.textContent = rows.length ? '' : 'You have no orders yet.';
    list.replaceChildren(...rows.map(order => {
      const item = element('li'), link = Object.assign(element('a'), {href: '/account/purchases?id=' + encodeURIComponent(order.id)}), lines = linesOf(order);
      const name = element('span', '', 'lab-order-name');
      name.append(element('strong', orderNumber(order)), element('span', lines.length > 1 ? `${lines[0].name} and ${lines.length - 1} more` : lines[0]?.name || ''));
      link.append(name, element('span', day(order.created_at, {month: 'short'})), element('span', state(order), payable(order) ? 'lab-due' : ''), element('span', Number.isSafeInteger(order.total_cents) ? money(order.total_cents, order.currency) : '', 'lab-order-total'));
      item.append(link);
      return item;
    }));
  } catch (error) {
    if (error.status === 401) return signedOut();
    note.textContent = error.message;
  }
}

function carrierLink(carrier, number) {
  const code = encodeURIComponent(number.trim());
  if (/usps|united states postal/i.test(carrier)) return 'https://tools.usps.com/go/TrackConfirmAction?tLabels=' + code;
  if (/\bups\b|united parcel/i.test(carrier)) return 'https://www.ups.com/track?tracknum=' + code;
  if (/fedex/i.test(carrier)) return 'https://www.fedex.com/fedextrack/?trknbr=' + code;
  if (/dhl/i.test(carrier)) return 'https://www.dhl.com/en/express/tracking.html?AWB=' + code;
}
const outside = (label, href) => Object.assign(element('a', label), {href, rel: 'noopener', target: '_blank'});
const sentences = {
  accepted: 'This order is waiting for payment. We prepare it once the payment is confirmed.',
  paid: 'Paid. We are getting it ready and will email tracking when it ships.', processing: 'Paid. We are getting it ready and will email tracking when it ships.',
  shipped: 'On its way to you.', delivered: 'Delivered.', refunded: 'This order was refunded. No payment is due.', void: 'This order was canceled. No payment is due.',
  issued: 'This order is waiting for payment.', requested: 'We are reviewing this order.'
};
function sentence(order) {
  if (returning(order) === 'requested') return 'We are reviewing your return. Please do not send anything back until we give you the address.';
  if (returning(order) === 'approved') return (order.status === 'refunded' ? 'This order was refunded. Please still send' : 'Send') + ' the product back to the address below, and write ' + orderNumber(order) + ' on the outside of the parcel.';
  if (returning(order) === 'received') return 'Your return has arrived. We will check it, then refund you or add store credit.';
  if (order.cancellation_status === 'pending') return 'You asked to cancel this order. It is on hold while we check that no payment arrived. Do not send payment.';
  if (order.cancellation_status === 'review') return 'A payment arrived after you asked to cancel. The order is on hold while we review it. Write to ' + SUPPORT + ' with the order number if you need help.';
  if (unsure(order)) return 'We could not confirm your card payment. Do not pay again. We will email you when it is settled. If you have not paid, you can cancel.';
  if (order.status === 'accepted' && !payable(order)) return 'The time to pay for this order has passed. Place a new order, or contact support.';
  return sentences[order.status] || '';
}
async function showOrder(id, message = '') {
  const buttons = one('[data-actions]'), facts = one('[data-facts]'), note = one('[data-note]');
  let order;
  try {order = (await load(id)).find(row => row.id === id);}
  catch (error) {
    if (error.status === 401) return signedOut();
    status.textContent = error.message;
    return buttons.replaceChildren(action('Try again', () => location.reload()), action('Your account', '/account', true));
  }
  if (!order) {
    heading.textContent = 'Order not found';
    status.textContent = 'This link does not match an order in your account.';
    return buttons.replaceChildren(action('Your account', '/account'), action('Contact support', '/support', true));
  }
  heading.textContent = state(order);
  document.title = orderNumber(order) + document.title.slice(document.title.indexOf(' | '));
  status.textContent = sentence(order);
  note.textContent = message;
  buttons.replaceChildren();
  if (payable(order)) buttons.append(action('Pay ' + money(order.total_cents, order.currency), '/pay?invoice=' + encodeURIComponent(order.id)));
  if (order.checkout_version && order.status === 'accepted' && !['pending', 'review'].includes(order.cancellation_status)) {
    // The second press confirms, so a slip never cancels an order.
    let asked = false;
    buttons.append(action('Cancel order', async event => {
      const button = event.currentTarget;
      if (!asked) {asked = true; button.textContent = 'Yes, cancel. I have not paid'; return;}
      button.disabled = true;
      try {
        const result = await signedRequest('/api/customer-config?checkout=customer', {action: 'cancel', id: order.id, no_payment_sent: true}, 'The order could not be canceled. Please try again.');
        if (result.status !== 'void' && !['pending', 'review'].includes(result.cancellation_status)) throw Error('The cancellation was not confirmed. Please try again.');
        await showOrder(id);
      } catch (error) {note.textContent = error.message; button.disabled = false;}
    }, true));
  }
  const rows = [['Order', orderNumber(order)], ['Placed', day(order.created_at)]];
  const address = order.request_data?.address;
  if (address?.line1) rows.push(['Ships to', [order.request_data.name, address.line1, address.line2, [address.city, [address.region, address.postal_code].filter(Boolean).join(' ')].filter(Boolean).join(', ')].filter(Boolean).join('\n')]);
  const back = returning(order) && order.return_details;
  if (back?.address) rows.push(['Return to', [back.address.name, back.address.line1, back.address.line2, [back.address.city, [back.address.region, back.address.postal_code].filter(Boolean).join(' ')].filter(Boolean).join(', ')].filter(Boolean).join('\n')]);
  if (back?.tracking_number) {
    const href = carrierLink(back.carrier, back.tracking_number), label = back.carrier + ' ' + back.tracking_number;
    rows.push(['Return parcel', href ? outside(label, href) : label]);
  }
  const parcels = new Map();
  for (const {tracking_carrier: carrier, tracking_number: number} of [order, ...(order.shipments || [])]) if (number) parcels.set(number, carrier || '');
  for (const [number, carrier] of parcels) {
    const href = carrierLink(carrier, number);
    rows.push(['Tracking', href ? outside(carrier + ' ' + number, href) : [carrier, number].filter(Boolean).join(' ')]);
  }
  for (const report of order.coas || []) if (/^https:\/\//.test(report.verification_url || '')) rows.push(['Lab report', outside('Lot ' + (report.lot_number || report.report_id || ''), report.verification_url)]);
  facts.replaceChildren(...rows.map(([label, value]) => {
    const row = element('div'), text = element('dd');
    text.append(value);
    row.append(element('dt', label), text);
    return row;
  }));
  facts.hidden = false;
  if (Number.isSafeInteger(order.total_cents)) showSummary(one('[data-summary]'), {name: linesOf(order).length === 1 ? '1 item' : linesOf(order).length + ' items', currency: order.currency, total: order.total_cents,
    lines: linesOf(order).map(line => ({...line, cents: line.line_total_cents})),
    amounts: [['Subtotal', order.subtotal_cents], ['Discount', -order.discount_cents], ['Shipping', order.shipping_cents], ['Tax', order.tax_cents], ['Store credit', -order.credit_redeemed_cents]]});
}

// Name and delivery address, kept with the login. Checkout starts with them.
function details(user) {
  const form = one('[data-details]'), saved = user.user_metadata || {}, profile = saved.alta_profile || {}, ship = profile.shipping || {}, fields = form.elements;
  const [first, ...rest] = String(saved.full_name || '').split(' ');
  const values = {first_name: saved.first_name || first, last_name: saved.last_name || rest.join(' '), phone: profile.phone, organization: profile.organization, ...(!ship.country || ship.country === 'US' ? ship : {})};
  for (const name of ['first_name', 'last_name', 'phone', 'organization', 'line1', 'line2', 'city', 'region', 'postal_code']) if (values[name]) fields[name].value = values[name];
  submit(form, async (_, note) => {
    const text = name => fields[name].value.trim(), full = [text('first_name'), text('last_name')].filter(Boolean).join(' ');
    const shipping = {name: full, organization: text('organization'), line1: text('line1'), line2: text('line2'), city: text('city'), region: text('region'), postal_code: text('postal_code'), country: 'US'};
    const {error} = await (await loginClient()).auth.updateUser({data: {full_name: full, first_name: text('first_name'), last_name: text('last_name'),
      alta_profile: {...profile, phone: text('phone'), organization: text('organization'), shipping, billing_same_as_shipping: true, billing: shipping}}});
    if (error?.status === 401 || error?.status === 403) return signedOut();
    if (error) throw explain(error);
    note.textContent = 'Saved. Checkout will start with these details.';
  });
}

views[view]().catch(error => {
  status.textContent = error.message || 'Your account is unavailable. Please try again.';
  one('[data-actions]')?.replaceChildren(action('Try again', () => location.reload()));
});
