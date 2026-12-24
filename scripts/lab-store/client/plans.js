// The customer's monthly orders: what comes next, and one button each to skip, cancel or resume.
import {action, day, element, money, one, signedRequest, size} from './page.js';

const status = one('[data-plans-status]'), list = one('.lab-plans'), next = one('[data-plans-next]');
const charged = value => day(value, {timeZone: 'America/New_York'});
const api = async body => (await signedRequest('/api/customer-config?monthly_orders=1', body, 'Your monthly orders could not be loaded. Please try again.')).plans;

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
  text.append(element('h2', plan.status === 'active' ? 'Next charge ' + charged(plan.next_at) : plan.status === 'paused' ? 'Paused' : 'Canceled'));
  for (const line of plan.items) text.append(element('p', line.name + ', ' + size(line) + ', quantity ' + line.qty));
  if (plan.status !== 'canceled') text.append(element('p', 'Up to ' + money(plan.total_cents) + ' a month, including shipping.'));
  if (plan.status === 'paused') text.append(element('p', paused[plan.pause_reason] || paused.unavailable));
  if (plan.pay_invoice) actions.append(action('Pay for this order', '/pay?invoice=' + encodeURIComponent(plan.pay_invoice)));
  const button = (label, change, question) => {
    const node = Object.assign(element('button', label, 'lab-button lab-plain'), {type: 'button'});
    // The second press confirms, so a slip never cancels a plan.
    let asked = !question;
    node.onclick = () => {
      if (!asked) {asked = true; node.textContent = question; return;}
      act(plan, change);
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
  next.replaceChildren(action('See all peptides', '/peptides', plans.length > 0), action('Your account', '/account', true));
}
async function act(plan, change) {
  for (const button of list.querySelectorAll('button')) button.disabled = true;
  try {show(await api({id: plan.id, version: plan.version, action: change}), done[change]);}
  catch (error) {show(await api().catch(() => []), error.message);}
  status.scrollIntoView({block: 'center'});
}
api().then(plans => show(plans)).catch(error => {
  const signIn = error.status === 401;
  status.textContent = signIn ? 'Sign in to see your monthly orders.' : error.message;
  next.replaceChildren(signIn ? action('Sign in', '/account/login?returnTo=%2Fsubscriptions') : action('Try again', '/subscriptions'));
});
