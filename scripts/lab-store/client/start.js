// Server-rendered pages work first. This adds the bag, lot lookup, size choice
// and lab account application, and loads React only when the bag opens.
import {report, visitSource} from './visit.js';
import {config as savings, rate, unitCents, volumeBps} from '../../../lib/savings.js';
/* global SUPPORT */

const one = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];

const query = new URLSearchParams(location.search);

// Google sign-in lands here when it does not know the account page.
if (location.pathname === '/' && ['code', 'error', 'error_code'].some(name => query.has(name))) location.replace('/account' + location.search + location.hash);

// A partner's link credits a first order to that partner. The server keeps the
// record in a cookie, and counts the visit unless the browser asks not to be tracked.
const partner = /^[A-Z0-9][A-Z0-9_-]{2,23}$/i.exec(query.get('ref') || '')?.[0];
if (partner) fetch('/api/customer-config?partner=visit', {method: 'POST', keepalive: true, credentials: 'same-origin', headers: {'Content-Type': 'application/json'},
  body: JSON.stringify({action: 'visit', code: partner, count_start: !(navigator.globalPrivacyControl || navigator.doNotTrack === '1' || navigator.webdriver || document.prerendering)})}).catch(() => {});

const bagLink = one('[data-lab-bag]');
function count() {
  let total = 0;
  try {for (const line of JSON.parse(localStorage.getItem('pp-cart') || '[]')) total += Math.max(0, Number(line?.qty) || 0);} catch { /* The bag still opens. */ }
  const badge = one('[data-lab-count]');
  if (!badge) return;
  badge.hidden = !total;
  badge.textContent = total || '';
  bagLink.setAttribute('aria-label', 'Open bag, ' + total + (total === 1 ? ' item' : ' items'));
}
for (const event of ['pageshow', 'storage', 'pure:cart-change']) window.addEventListener(event, count);
count();

// The order form has its own stylesheet. Load it with the form, not on every page.
let sheet;
const styles = () => sheet ??= new Promise((resolve, reject) => {
  const link = Object.assign(document.createElement('link'), {rel: 'stylesheet', href: one('meta[name=lab-bag-css]').content, onload: resolve});
  link.onerror = () => {sheet = undefined; link.remove(); reject(Error('Styles unavailable'));};
  document.head.append(link);
});
async function openBag(event) {
  if (event && (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
  event?.preventDefault();
  const note = one('[data-bag-status]');
  try {
    const [bag] = await Promise.all([import('./bag.jsx'), styles()]);
    bag.open();
    report('Bag opened');
    if (note) note.textContent = '';
  } catch {
    if (location.pathname !== '/checkout') location.assign('/checkout');
    else if (note) note.textContent = 'Your bag could not be opened. Please reload the page.';
  }
}
bagLink?.addEventListener('click', openBag);
one('[data-lab-bag-open]')?.addEventListener('click', openBag);
if (one('[data-lab-bag-open]')) openBag();

const buy = one('[data-buy]');
if (buy) {
  const photo = one('[data-photo]'), button = one('[data-add]'), status = one('[data-status]');
  const {name} = one('[data-product][data-name]').dataset;
  const chosen = () => buy.querySelector('input[name=size]:checked');
  const picked = field => buy.querySelector(`input[name=${field}]:checked`).value;
  const usd = cents => '$' + (cents / 100).toFixed(2);
  const update = () => {
    const {image, label, cents} = chosen().dataset, units = Number(picked('qty')), repeat = picked('delivery') === 'monthly';
    const total = (count, every) => unitCents(Number(cents), rate(count, every)) * count;
    for (const input of all('[data-buy] input[name=qty]')) {
      const count = Number(input.value), bps = rate(count, repeat), badge = input.parentElement.querySelector('[data-save]');
      input.parentElement.querySelector('[data-each]').textContent = usd(total(count, repeat) / count);
      badge.textContent = 'Save ' + bps / 100 + '%';
      badge.hidden = !bps;
    }
    one('[data-once]').textContent = usd(total(units, false));
    one('[data-monthly]').textContent = usd(total(units, true)) + (savings.monthly.bps > volumeBps(units) ? ', save ' + savings.monthly.bps / 100 + '%' : ', same low price');
    one('[data-monthly-note]').hidden = !repeat;
    if (photo.getAttribute('src') !== image) photo.src = image;
    photo.alt = name + ' vial, ' + label;
    button.textContent = 'Add to bag, ' + usd(total(units, repeat));
    status.textContent = '';
  };
  const wanted = query.get('size')?.replace(/\s/g, '').toLowerCase();
  const match = wanted && all('[data-buy] input[name=size]').find(input => [input.value, input.dataset.label].some(value => value.replace(/\s/g, '').toLowerCase() === wanted));
  if (match) match.checked = true;
  try {if (localStorage.getItem('pp-monthly') === '1') buy.elements.delivery.value = 'monthly';} catch { /* One-time stays chosen. */ }
  buy.addEventListener('change', update);
  window.addEventListener('pageshow', update);
  update();
  buy.addEventListener('submit', async event => {
    event.preventDefault();
    const {id} = chosen().dataset, size = chosen().value;
    try {
      const cart = await import('../../../nextzy-app/lib/cart');
      cart.writeMonthly(picked('delivery') === 'monthly');
      cart.writeCart([...cart.readCart(), {id, size, name, qty: Number(picked('qty'))}]);
      status.textContent = 'Added to your bag.';
      report('Added to bag', {product: name, size});
      openBag();
    } catch {status.textContent = 'This could not be added. Please try again.';}
  });
}

// Pointing at a line of the index shows its vial beside the list.
const preview = one('[data-preview]');
if (preview) for (const kind of ['pointerover', 'focusin']) one('[data-index]').addEventListener(kind, event => {
  const line = event.target.closest('a');
  if (line && preview.getAttribute('src') !== line.dataset.image) preview.src = line.dataset.image;
});

// Lab reports: find a lot, or show one product. Without a script the product
// names are plain links to the same reports on each product page.
const reports = one('[data-reports]');
if (reports) {
  const input = one('#lot'), status = one('[data-lot-status]'), rows = all('[data-find]'), chips = all('[data-only]'), more = one('[data-more]');
  let whole = false;
  const show = (lot, product = '') => {
    const wanted = lot.trim().toLowerCase();
    let found = 0;
    for (const row of rows) {row.hidden = wanted ? !row.dataset.find.includes(wanted) : Boolean(product) && row.dataset.product !== product; found += !row.hidden;}
    for (const chip of chips) {if (!wanted && chip.dataset.only === product) chip.setAttribute('aria-current', 'true'); else chip.removeAttribute('aria-current');}
    status.textContent = !wanted ? '' : found ? found + (found === 1 ? ' report' : ' reports') + ' found below.' :
      'No published report matches “' + lot.trim() + '”. Email ' + SUPPORT + ' with the lot number to ask what documentation exists.';
    reports.hidden = !found;
    more.hidden = whole || Boolean(wanted || product);
    reports.toggleAttribute('data-short', !more.hidden);
  };
  const address = (name, value) => history.replaceState(null, '', value ? '?' + name + '=' + encodeURIComponent(value) : location.pathname);
  input.closest('form').addEventListener('submit', event => {
    event.preventDefault();
    address('lot', input.value.trim());
    show(input.value);
  });
  input.addEventListener('input', () => {if (!input.value) {address(); show('');}});
  for (const chip of chips) chip.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    input.value = '';
    address('product', chip.dataset.only);
    show('', chip.dataset.only);
  });
  more.firstElementChild.addEventListener('click', () => {whole = true; show('');});
  const product = query.get('product');
  input.value = (query.get('lot') || '').slice(0, 80);
  show(input.value, chips.some(chip => chip.dataset.only === product) ? product : '');
}

if (one('[data-plans]')) import('./plans.js');

const panel = one('[data-lab-account]');
if (panel) {
  const state = one('[data-lab-state]'), form = one('[data-lab-form]'), problem = one('[data-lab-error]');
  const say = (text, label, href) => {
    const line = document.createElement('p');
    line.textContent = text;
    state.replaceChildren(line);
    if (!label) return;
    const link = Object.assign(document.createElement('a'), {className: 'lab-button', textContent: label, href});
    state.append(link);
  };
  const show = account => {
    // A buyer without a login fills in the same form, with an email address on top.
    const first = account.status === 'signed_out';
    form.hidden = !first && account.status !== 'none';
    one('[data-lab-new]').hidden = !first;
    one('[data-lab-known]').hidden = first;
    form.elements.email.disabled = !first;
    if (first) state.replaceChildren();
    else if (account.status === 'sent') say('Check your email. We sent a link to ' + account.email + ' that works once, for one hour. The email says whether you are approved already. Open the link and choose a password to finish. If you do not see it, look in your spam folder.');
    else if (account.status === 'pending') say('We have your application. We will email ' + account.email + ' when it is decided.');
    else if (account.status === 'approved') say('Your lab account is approved. You can order now.', 'See all peptides', '/peptides');
    else if (account.status === 'declined') say('Your application was not approved. Contact support with questions.', 'Contact support', '/support');
    else {state.replaceChildren(); one('[data-lab-email]').textContent = account.email;}
  };
  const checkout = import('../../../nextzy-app/lib/checkout');
  checkout.then(api => api.loadLabAccount()).then(show)
    .catch(() => say('Your account could not be checked.', 'Try again', '/lab-accounts'));
  form.addEventListener('input', () => report('Lab application started'), {once: true});
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    problem.textContent = '';
    const values = Object.fromEntries(new FormData(form));
    for (const name of ['adult', 'laboratory_use', 'no_resale_for_use']) values[name] = form.elements[name].checked;
    const source = visitSource();
    if (source) values.source = source;
    try {
      const api = await checkout, email = values.email?.trim();
      show(email ? {...await api.applyWithoutLogin({...values, next: query.get('returnTo') || undefined}), email} : await api.applyForLabAccount(values));
      state.scrollIntoView({block: 'center'});
      report('Lab application sent');
    }
    catch (error) {problem.textContent = error.message || 'Your application could not be sent. Please try again.';}
    button.disabled = false;
  });
}
