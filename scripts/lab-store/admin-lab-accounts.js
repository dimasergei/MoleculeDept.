(() => {
  'use strict';
  const list = document.getElementById('lab-list'), note = document.getElementById('lab-note'), tabs = [...document.querySelectorAll('[data-status]')];
  const make = (tag, text, props) => Object.assign(document.createElement(tag), {textContent: text ?? ''}, props);
  const date = value => value ? new Date(value).toLocaleDateString('en-US', {dateStyle: 'medium'}) : 'date not recorded';
  let view = 'pending', load = 0;
  async function call(query = '', body) {
    const response = await window.PureAdminAuth.fetch('/api/customer-config?lab_account=admin' + query, body
      ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {cache: 'no-store'});
    const data = await response.json();
    if (!response.ok) throw Error(data.error || 'Lab accounts are unavailable.');
    return data;
  }
  function decide(card, account, status) {
    const approve = status === 'approved';
    const button = make('button', approve ? 'Approve' : 'Decline', {type: 'button', className: approve ? 'primary' : ''});
    button.onclick = async () => {
      if (!confirm((approve ? 'Approve ' : 'Decline ') + account.email + '? They will be emailed.')) return;
      for (const other of card.querySelectorAll('button')) other.disabled = true;
      try {
        const result = await call('', {id: account.id, status});
        card.remove();
        note.textContent = account.email + (approve ? ' approved.' : ' declined.') + (result.email_sent ? ' Email sent.' : ' The email was not sent, so contact them yourself.');
      } catch (error) {note.textContent = error.message; for (const other of card.querySelectorAll('button')) other.disabled = false;}
    };
    return button;
  }
  function show(account) {
    const card = make('article'), actions = make('div', '', {className: 'actions'});
    card.append(make('h2', account.organization || account.email), make('p', account.email),
      make('p', 'Applied ' + date(account.applied_at) + (account.reviewed_at ? ', reviewed ' + date(account.reviewed_at) : '')), actions);
    if (account.request_id) {
      const open = make('button', 'Read application', {type: 'button'});
      open.onclick = async () => {
        open.disabled = true;
        try {const detail = await call('&request=' + account.request_id); actions.before(make('pre', 'Name: ' + detail.name + '\n' + detail.message)); open.remove();}
        catch (error) {note.textContent = error.message; open.disabled = false;}
      };
      actions.append(open);
    }
    if (view !== 'approved') actions.append(decide(card, account, 'approved'));
    if (view !== 'declined') actions.append(decide(card, account, 'declined'));
    return card;
  }
  async function refresh() {
    const current = ++load;
    list.replaceChildren(); note.textContent = 'Loading…';
    try {
      await window.PureAdminAuth.ready();
      if (!window.PureAdminAuth.authenticated) {
        note.replaceChildren(make('a', 'Sign in to the admin', {href: '/admin-home.html'}), ' and then open this page again.');
        return;
      }
      const data = await call('&status=' + view);
      if (current !== load) return;
      list.replaceChildren(...data.accounts.map(show));
      note.textContent = (data.accounts.length ? data.accounts.length + (data.accounts.length === 1 ? ' account' : ' accounts') : 'No accounts here.') + (data.complete ? '' : ' The list is cut off. Some accounts are not shown.');
    } catch (error) {if (current === load) note.textContent = error.message;}
  }
  for (const tab of tabs) tab.onclick = () => {
    view = tab.dataset.status;
    for (const other of tabs) other.setAttribute('aria-pressed', String(other === tab));
    refresh();
  };
  refresh();
})();
