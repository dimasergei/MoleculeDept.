(() => {
  'use strict';
  const {make, date, call, start} = window.OwnerPage, $ = id => document.getElementById(id), form = $('card-form');
  const settings = {
    STRIPE_ACCOUNT_ID: ['Account settings', 'https://dashboard.stripe.com/settings/account', 'starts with acct_'],
    STRIPE_PUBLISHABLE_KEY: ['API keys', 'https://dashboard.stripe.com/apikeys', 'starts with pk_live_'],
    STRIPE_SECRET_KEY: ['API keys', 'https://dashboard.stripe.com/apikeys', 'starts with sk_live_ or rk_live_'],
    STRIPE_WEBHOOK_SECRET: ['Webhooks', 'https://dashboard.stripe.com/webhooks', 'starts with whsec_']
  };
  const states = {paid: 'Paid', refunded: 'Refunded', declined: 'Declined', review: 'Needs a look'};
  let route = null;
  const api = body => call('/api/checkout?native=admin', body);

  function setting(name) {
    const line = make('li'), known = settings[name.replace(/ \(.*/, '')];
    if (!known) line.append(name);
    else line.append(make('code', name.replace(/ \(.*/, '')), ' from ', make('a', known[0], {href: known[1], target: '_blank', rel: 'noopener noreferrer'}), ' in Stripe, ' + known[2]);
    return line;
  }
  function showSettings(config) {
    const missing = config.enabled ? config.missing : [...config.missing, 'STRIPE_PAYMENTS_ENABLED set to true'];
    $('card-settings').classList.toggle('done', !missing.length);
    if (!missing.length) return $('card-missing').replaceChildren(make('p', 'All settings are in place.'));
    const list = make('ul');
    list.append(...missing.map(setting));
    $('card-missing').replaceChildren(make('p', 'In Vercel, open the store’s project, then Settings, Environment Variables. Add or correct these for Production, then redeploy.'), list);
  }
  function showRoute(data, config) {
    const ids = data.accounts.filter(account => account.current).map(account => account.method_id);
    const routes = data.methods.filter(method => ids.includes(method.id));
    route = routes.find(method => method.active) || routes[0] || null;
    const waiting = config.missing.length > 0;
    $('card-route').classList.toggle('done', Boolean(route?.active));
    $('card-route-state').textContent = waiting ? 'Finish step 1 first.' : !route ? 'Fill this in once.' : route.active ? 'Cards are switched on.' : 'Saved, but cards are switched off.';
    for (const field of form.elements) field.disabled = waiting;
    form.elements.payee.value = route?.payee || '';
    form.elements.approval_reference.value = route?.acceptance_reference || '';
    form.elements.confirmed.checked = false;
    form.elements.active.checked = Boolean(route?.active);
  }
  function payment(attempt, flagged) {
    const card = make('article', '', {className: 'card'}), actions = make('div', '', {className: 'actions'});
    const alert = flagged || attempt.state === 'review';
    card.append(make('h2', `${attempt.operation === 'refund' ? 'Refund' : 'Payment'} of $${(attempt.amount_cents / 100).toFixed(2)}: ${(alert ? 'needs a look' : (states[attempt.state] || 'Not finished').toLowerCase())}`),
      make('p', date(attempt.updated_at) + (attempt.error_code ? ', ' + attempt.error_code.replace('pure_gateway_', '').replaceAll('_', ' ') : '')));
    if (alert) {
      card.classList.add('alert');
      card.append(make('p', 'Stripe’s record does not match this order. Compare the two before you ship.'));
    }
    actions.append(make('a', 'Open order', {className: 'button', href: '/admin-orders.html?order=' + attempt.invoice_id}));
    if (alert || !states[attempt.state]) {
      const check = make('button', 'Check with Stripe', {type: 'button'});
      check.onclick = async () => {
        check.disabled = true;
        try {
          await api({action: 'reconcile', invoice_id: attempt.invoice_id, attempt_id: attempt.id});
          await load();
        } catch (error) {
          $('card-note').textContent = error.message;
          check.disabled = false;
        }
      };
      actions.append(check);
    }
    card.append(actions);
    return card;
  }
  async function load() {
    try {
      const data = await api(), config = data.configuration.find(row => row.provider === 'pure_gateway');
      const flagged = new Set(data.events.map(event => event.attempt_id)), payments = data.attempts.filter(attempt => attempt.current);
      showSettings(config);
      showRoute(data, config);
      $('card-payments').replaceChildren(...payments.map(attempt => payment(attempt, flagged.has(attempt.id))));
      $('card-note').textContent = payments.length ? '' : 'None yet. Stripe does not allow test payments with a real card, so check the first order here.';
      $('card-state').classList.toggle('on', data.cards_on);
      $('card-state').textContent = data.cards_on ? 'Cards are on. Customers can pay at checkout.' : 'Cards are off. Checkout can’t take an order until both steps are done.';
    } catch (error) {$('card-state').textContent = error.message;}
  }
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('button'), fields = Object.fromEntries(new FormData(form)), {confirmed, active} = form.elements;
    button.disabled = true;
    $('card-saved').textContent = '';
    try {
      await api({...fields, action: 'configure', id: route?.id || crypto.randomUUID(), version: route?.version || 0,
        countries: [fields.countries], confirmed: confirmed.checked, active: active.checked});
      await load();
      $('card-saved').textContent = 'Saved.';
    } catch (error) {
      $('card-saved').textContent = error.message;
      button.disabled = false;
    }
  };
  start(load);
})();
