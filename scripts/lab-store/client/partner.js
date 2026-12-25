// The partner page: a link to share, what it earned, and how the partner is paid.
import {loginClient} from '../../../nextzy-app/lib/checkout';
import {action, day, element, money, one, signedRequest} from './page.js';
import {products} from './products';
/* global SUPPORT */

const status = one('[data-status]'), address = '/api/customer-config?partner=dashboard';
const signIn = () => location.replace('/account/login?returnTo=%2Faccount%2Fpartner');
const send = body => signedRequest(address, body, 'This could not be saved. Please try again.');
const load = () => signedRequest(address, null, 'Your partner account could not be loaded. Please try again.');

function submit(form, work) {
  const button = form.querySelector('button'), note = form.querySelector('[data-note]');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    note.textContent = '';
    try {note.textContent = await work(form.elements);}
    catch (error) {
      if (error.status === 401) return signIn();
      note.textContent = error.message;
    }
    button.disabled = false;
  });
}
const facts = (box, rows) => box.replaceChildren(...rows.map(([label, value]) => {
  const row = element('div');
  row.append(element('dt', label), element('dd', value));
  return row;
}));
const DISCLOSURE = 'I earn a commission if you order through this link. For laboratory research only.';
const count = (number, word) => number + ' ' + word + (number === 1 ? '' : 's');

function share(primary, codes) {
  const form = one('[data-share]'), {page, code, link} = form.elements, note = form.querySelector('[data-note]');
  page.replaceChildren(...[['/', 'Home page'], ['/peptides', 'All peptides'], ['/lab-reports', 'Lab reports'], ...products.map(item => ['/product/' + item.id, item.name])].map(([value, label]) => new Option(label, value)));
  const fill = list => {
    code.replaceChildren(...list.map(value => new Option(value, value, value === primary, value === primary)));
    code.closest('label').hidden = list.length < 2;
    update();
  };
  const update = () => {link.value = location.origin + page.value + '?ref=' + encodeURIComponent(code.value || primary); note.textContent = '';};
  form.addEventListener('change', update);
  link.addEventListener('focus', () => link.select());
  const copy = async (text, done) => {
    try {await navigator.clipboard.writeText(text); note.textContent = done;}
    catch {link.focus(); link.select(); note.textContent = 'The link is selected. Copy it with your device.';}
  };
  form.addEventListener('submit', event => {event.preventDefault(); copy(link.value, 'Link copied.');});
  form.querySelector('[data-post]').addEventListener('click', () => copy(link.value + '\n' + DISCLOSURE, 'Copied with: ' + DISCLOSURE));
  fill(codes);
  const add = one('[data-codes]');
  const room = list => {add.hidden = list.length > 2;};
  room(codes);
  submit(add, async fields => {
    const value = fields.new_code.value.trim().toUpperCase();
    await send({action: 'add_code', code: value});
    codes = [...codes, value];
    fields.new_code.value = '';
    fill(codes);
    room(codes);
    return value + ' is ready to use.';
  });
}

const payoutStates = {prepared: 'Being prepared', processing: 'On its way', paid: 'Paid', canceled: 'Canceled'};
const commissionStates = {pending: 'Waiting for delivery', eligible: 'Ready for the next payout', paid: 'Paid', reversed: 'Reversed'};

function payouts(data) {
  const form = one('[data-payout]'), fields = form.elements, now = one('[data-method]');
  const show = (preference, bank) => {
    now.textContent = preference?.method === 'usdc_polygon' ? 'You are paid in USDC on Polygon, to ' + preference.address + '.'
      : bank ? `You are paid by bank deposit to ${bank.bank_name}, ${bank.account_type} account ending in ${bank.last4}.` : 'Tell us where to send your commission.';
  };
  let preference = data.payout_preference, bank = data.bank;
  show(preference, bank);
  // The partner terms offer both, so a method shows only when the server can pay with it.
  const ways = [data.bank_setup_available && ['bank', 'US bank deposit'], data.crypto_payout_available && ['usdc_polygon', 'USDC on Polygon']].filter(Boolean);
  if (!ways.length) return;
  fields.method.replaceChildren(...ways.map(([value, label]) => new Option(label, value)));
  fields.method.closest('label').hidden = ways.length < 2;
  const switchTo = () => {for (const part of form.querySelectorAll('[data-for]')) {part.hidden = part.dataset.for !== fields.method.value; part.disabled = part.hidden;}};
  form.addEventListener('change', switchTo);
  if (preference && ways.some(([value]) => value === preference.method)) fields.method.value = preference.method;
  switchTo();
  form.hidden = false;
  submit(form, async () => {
    const method = fields.method.value, text = name => fields[name].value.trim();
    if (method === 'bank') bank = (await send({action: 'save_bank', holder: text('holder'), phone: text('phone'), bank_name: text('bank_name'), account_type: text('account_type'), country: 'US', address: text('address'),
      routing_number: text('routing_number'), account_number: text('account_number'), confirm_account: text('confirm_account'), authorized: true})).bank;
    preference = (await send({action: 'save_payout_preference', method, ...(method === 'bank' ? {} : {address: text('wallet'), confirm_address: text('confirm_wallet')}), authorized: true, accepted: true, terms_version: data.terms.version})).payout_preference;
    for (const name of ['routing_number', 'account_number', 'confirm_account']) fields[name].value = '';
    fields.agree.checked = false;
    show(preference, bank);
    return 'Saved. Your next payout goes here.';
  });
}

function rows(list, empty, values) {
  one(empty).hidden = Boolean(values.length);
  one(list).closest('.lab-scroll').hidden = !values.length;
  one(list).replaceChildren(...values.map(cells => {
    const row = element('tr');
    row.append(...cells.map(cell => element('td', cell)));
    return row;
  }));
}

async function open() {
  if (!(await (await loginClient()).auth.getSession()).data.session) return signIn();
  const data = await load();
  if (!data.partner) {
    status.textContent = 'This login has no partner account yet.';
    one('[data-joining]').hidden = false;
    return submit(one('[data-join]'), async fields => {
      const code = fields.code.value.trim().toUpperCase();
      await send({action: 'join', accepted: fields.accepted.checked && fields.conduct.checked, terms_version: data.terms.version, ...(code ? {code} : {})});
      location.reload();
      return 'You joined. Opening your partner account…';
    });
  }
  if (data.partner.status !== 'active') {
    status.textContent = 'Your partner account is paused. Write to ' + SUPPORT + ' if you have questions.';
    one('[data-sharing]').hidden = true;
  } else {
    status.textContent = 'Share your link, see what it earned and choose how you are paid.';
    share(data.partner.code, data.codes.length ? data.codes.map(row => row.code) : [data.partner.code]);
  }
  const {summary, performance, terms} = data, percent = bps => bps / 100 + '%';
  facts(one('[data-rates]'), [['First order', percent(terms.first_order_bps) + ' for you, ' + percent(terms.customer_discount_bps) + ' off for the customer'], ['Later orders', percent(terms.repeat_order_bps) + ' for you'], ['Link lasts', terms.cookie_days + ' days'], ['Payouts', 'Monthly, from ' + money(terms.minimum_payout_cents)]]);
  facts(one('[data-balance]'), [['Ready for the next payout', money(summary?.eligible_cents || 0)], ['Waiting for delivery', money(summary?.pending_cents || 0)], ['Paid so far', money(summary?.paid_cents || 0)], ['Earned in total', money(summary?.earned_cents || 0)]]);
  if (performance) facts(one('[data-performance]'), [['Visits from your link', String(performance.starts)], ['Paid orders', count(performance.first_orders, 'first order') + ', ' + count(performance.repeat_orders, 'repeat order')], ['Product sales', money(performance.merchandise_cents)], ['Your commission', money(performance.commission_cents)]]);
  else one('[data-performance]').closest('section').hidden = true;
  payouts(data);
  rows('[data-commissions]', '[data-no-commissions]', data.events.map(row => [day(row.created_at, {month: 'short'}), money(row.basis_cents), row.rate_bps / 100 + '%', money(row.amount_cents), commissionStates[row.status] || row.status]));
  rows('[data-payouts]', '[data-no-payouts]', data.payouts.map(row => [row.paid_at || row.created_at ? day(row.paid_at || row.created_at, {month: 'short'}) : '', money(row.amount_cents), row.method === 'usdc_polygon' ? 'USDC on Polygon' : 'Bank deposit', row.reference || row.tx_hash || '', payoutStates[row.status] || row.status]));
  one('[data-partner]').hidden = false;
}
open().catch(error => {
  if (error.status === 401) return signIn();
  status.textContent = error.message || 'Your partner account could not be opened. Please try again.';
  one('[data-actions]').replaceChildren(action('Try again', () => location.reload()), action('Your account', '/account', true));
});
