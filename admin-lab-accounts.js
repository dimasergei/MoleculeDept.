(() => {
  'use strict';
  const list = document.getElementById('lab-list'), note = document.getElementById('lab-note'), tabs = [...document.querySelectorAll('[data-status]')];
  const {make, date, call, start} = window.OwnerPage, accounts = '/api/customer-config?lab_account=admin';
  let view = 'pending', load = 0;
  function decide(card, account, status) {
    const approve = status === 'approved', revoke = !approve && view === 'approved';
    const button = make('button', approve ? 'Approve' : revoke ? 'Revoke access' : 'Decline', {type: 'button', className: approve ? 'primary' : ''});
    button.onclick = async () => {
      if (!confirm((approve ? 'Approve ' : revoke ? 'Revoke access for ' : 'Decline ') + account.email + '? They will be emailed.')) return;
      for (const other of card.querySelectorAll('button')) other.disabled = true;
      try {
        const result = await call(accounts, {id: account.id, status});
        card.remove();
        note.textContent = account.email + (approve ? ' approved.' : revoke ? ' can no longer order.' : ' declined.') + (result.email_sent ? ' Email sent.' : ' The email was not sent, so contact them yourself.');
      } catch (error) {note.textContent = error.message; for (const other of card.querySelectorAll('button')) other.disabled = false;}
    };
    return button;
  }
  function show(account) {
    const card = make('article', '', {className: 'card'}), actions = make('div', '', {className: 'actions'});
    card.append(make('h2', account.organization || account.email), make('p', account.email),
      make('p', 'Applied ' + date(account.applied_at) + (account.automatic ? ', approved on the spot' : account.reviewed_at ? ', reviewed ' + date(account.reviewed_at) : '')), actions);
    if (account.request_id) {
      const open = make('button', 'Read application', {type: 'button'});
      open.onclick = async () => {
        open.disabled = true;
        try {const detail = await call(accounts + '&request=' + account.request_id); actions.before(make('pre', 'Name: ' + detail.name + '\n' + detail.message)); open.remove();}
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
      const data = await call(accounts + '&status=' + view);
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
  start(refresh);
})();
