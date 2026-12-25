(() => {
  'use strict';
  const {make, date, call, start} = window.OwnerPage, $ = id => document.getElementById(id), tabs = [...document.querySelectorAll('[data-status]')];
  const inbox = '/api/customer-config?admin_operations=', PAGE = 25;
  const kinds = {contact: 'Contact form', bulk: 'Bulk order', partner: 'Partner program', updates: 'Product updates'};
  const names = {new: 'New', in_review: 'In review', waiting_customer: 'Waiting', resolved: 'Done', spam: 'Spam'};
  const moves = {resolved: 'Mark done', waiting_customer: 'Waiting for customer', spam: 'Spam', new: 'Back to New'};
  let view = 'new', offset = 0, turn = 0;

  const button = (label, work) => {
    const node = make('button', label, {type: 'button'});
    node.onclick = async () => {
      node.disabled = true;
      try {await work(node);} catch (error) {$('message-note').textContent = error.message; node.disabled = false;}
    };
    return node;
  };
  function read(card, actions, request) {
    const {payload} = request, text = make('pre', payload.message, {tabIndex: -1}), about = [payload.organization, payload.country].filter(Boolean).join(', ');
    if (about) actions.before(make('p', about));
    actions.before(text);
    if (payload.items?.length) {
      const list = make('ul');
      list.append(...payload.items.map(item => make('li', `${item.name} ${item.size}, ${item.quantity} units`)));
      actions.before(list);
    }
    if (['queued', 'failed'].includes(request.email_status)) actions.before(make('p', 'You were not emailed about this message.'), button('Email it to me', async node => {
      const sent = await call(inbox + 'write', {action: 'retry_request_email', request_id: request.id});
      if (sent.email_status !== 'accepted') throw Error('The email was not sent. Try again later.');
      node.replaceWith(make('p', 'Email sent.'));
    }));
    actions.replaceChildren(payload.topic === 'Lab account application'
      ? make('a', 'Approve or decline', {className: 'button primary', href: '/admin-lab-accounts.html'})
      : make('a', 'Reply by email', {className: 'button primary', href: 'mailto:' + encodeURIComponent(request.customer_email) + '?subject=' + encodeURIComponent('Re: Your message to PURE (REQ-' + request.id.toUpperCase() + ')')}));
    for (const [status, label] of Object.entries(moves)) if (status !== request.status) actions.append(button(label, async () => {
      await call(inbox + 'write', {action: 'update_request', request_id: request.id, version: request.version, status,
        note: 'Moved to ' + names[status] + ' in Messages.', assigned_to: request.assigned_to || '', public_reply: request.public_reply || ''});
      await load('Moved to ' + names[status] + '.');
    }));
    text.focus();
  }
  function show(row) {
    const card = make('article', '', {className: 'card'}), actions = make('div', '', {className: 'actions'});
    actions.append(button('Read message', async () => read(card, actions, (await call(inbox + 'detail&id=' + row.id)).request)));
    card.append(make('h2', row.customer_name || row.customer_email), make('p', row.customer_email),
      make('p', [kinds[row.kind] || row.kind, date(row.created_at), ...(view ? [] : [names[row.status]])].join(' · ')), actions);
    return card;
  }
  async function load(message = '') {
    const current = ++turn;
    if (!message) $('message-note').textContent = 'Loading…';
    try {
      const data = await call(inbox + 'requests&status=' + view + '&offset=' + offset);
      if (current !== turn) return;
      $('message-list').replaceChildren(...data.requests.map(show));
      $('message-newer').hidden = !offset;
      $('message-older').hidden = !data.has_more;
      $('message-note').textContent = [message, data.total === 1 ? '1 message' : data.total ? data.total + ' messages' : 'No messages here.'].filter(Boolean).join(' ');
    } catch (error) {if (current === turn) $('message-note').textContent = error.message;}
  }
  for (const tab of tabs) tab.onclick = () => {
    view = tab.dataset.status;
    offset = 0;
    for (const other of tabs) other.setAttribute('aria-pressed', String(other === tab));
    load();
  };
  $('message-newer').onclick = () => {offset = Math.max(0, offset - PAGE); load();};
  $('message-older').onclick = () => {offset += PAGE; load();};
  start(load);
})();
