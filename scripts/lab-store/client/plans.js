// The customer's monthly orders: what comes next, and one button each to skip, cancel or resume.
import {creditHeaders} from '../../../nextzy-app/lib/checkout';
import {products} from './products';

const one = selector => document.querySelector(selector);
const status = one('[data-plans-status]'), list = one('.lab-plans'), next = one('[data-plans-next]');
const money = cents => '$' + (cents / 100).toFixed(2);
const day = value => new Date(value).toLocaleDateString('en-US', {timeZone: 'America/New_York', month: 'long', day: 'numeric', year: 'numeric'});
const element = (name, text, className) => Object.assign(document.createElement(name), {textContent: text ?? '', className: className ?? ''});
const link = (label, href, plain) => Object.assign(element('a', label, plain ? 'lab-button lab-plain' : 'lab-button'), {href});

async function api(body) {
  const response = await fetch('/api/customer-config?monthly_orders=1', {
    method: body ? 'POST' : 'GET', cache: 'no-store', credentials: 'same-origin',
    headers: {...await creditHeaders(), ...(body ? {'Content-Type': 'application/json'} : {})}, ...(body ? {body: JSON.stringify(body)} : {})
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw Object.assign(Error(result?.error || 'Your monthly orders could not be loaded. Please try again.'), {status: response.status});
  return result.plans;
}

const paused = {
  payment_failed: 'The last payment did not go through, and you were not charged.',
  price_changed: 'The price went up, so we did not charge you. Cancel this plan and place a new monthly order to continue at the new price.',
  unavailable: 'Something in this order was not available, so we did not charge you.',
  account: 'Your lab account was not approved on the charge date, so we did not charge you.',
  refunded: 'This plan stopped after your refund.'
};
const done = {skip: 'Month skipped.', cancel: 'Canceled. We will not charge you for this plan again.', resume: 'Resumed. We will email you before the next charge.'};

function row(plan) {
  const item = element('li'), text = element('div'), actions = element('div');
  text.append(element('h2', plan.status === 'active' ? 'Next charge ' + day(plan.next_at) : plan.status === 'paused' ? 'Paused' : 'Canceled'));
  for (const line of plan.items) {
    const variant = products.find(product => product.id === line.id)?.variants.find(row => row.size === line.size);
    text.append(element('p', line.name + ', ' + (variant?.sizeLabel || line.size) + ', quantity ' + line.qty));
  }
  if (plan.status !== 'canceled') text.append(element('p', 'Up to ' + money(plan.total_cents) + ' a month, including shipping.'));
  if (plan.status === 'paused') text.append(element('p', paused[plan.pause_reason] || paused.unavailable));
  if (plan.pay_invoice) actions.append(link('Pay for this order', '/pay?invoice=' + encodeURIComponent(plan.pay_invoice)));
  const button = (label, action, question) => {
    const node = Object.assign(element('button', label, 'lab-button lab-plain'), {type: 'button'});
    // The second press confirms, so a slip never cancels a plan.
    let asked = !question;
    node.onclick = () => {
      if (!asked) {asked = true; node.textContent = question; return;}
      act(plan, action);
    };
    actions.append(node);
  };
  if (plan.status === 'active') button('Skip next month', 'skip');
  if (plan.status === 'paused' && !plan.pay_invoice && plan.pause_reason !== 'price_changed') button('Resume', 'resume');
  if (plan.status !== 'canceled') button('Cancel plan', 'cancel', 'Yes, cancel plan');
  item.append(text, actions);
  return item;
}
function show(plans, message = '') {
  status.textContent = message || (plans.length ? '' : 'You have no monthly orders. Choose “Every month” on any product to start one and save.');
  list.replaceChildren(...plans.map(row));
  next.replaceChildren(link('See all peptides', '/peptides', plans.length > 0), link('Your account', '/account', true));
}
async function act(plan, action) {
  for (const button of list.querySelectorAll('button')) button.disabled = true;
  try {show(await api({id: plan.id, version: plan.version, action}), done[action]);}
  catch (error) {show(await api().catch(() => []), error.message);}
  status.scrollIntoView({block: 'center'});
}
api().then(plans => show(plans)).catch(error => {
  const signIn = error.status === 401;
  status.textContent = signIn ? 'Sign in to see your monthly orders.' : error.message;
  next.replaceChildren(signIn ? link('Sign in', '/account/login?returnTo=%2Fsubscriptions') : link('Try again', '/subscriptions'));
});
