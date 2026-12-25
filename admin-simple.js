(() => {
  'use strict';
  // Shared by the plain owner pages: Messages, Lab accounts and Card payments.
  const auth = window.PureAdminAuth;
  const make = (tag, text, props) => Object.assign(document.createElement(tag), {textContent: text ?? ''}, props);
  const date = value => value ? new Date(value).toLocaleDateString('en-US', {dateStyle: 'medium'}) : 'date not recorded';

  async function call(url, body) {
    const response = await auth.fetch(url, body
      ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {});
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(data.error || 'That did not work. Try again.');
    return data;
  }

  // Shows the sign-in form until the owner is signed in, then the page. Signing out empties the page again.
  function start(open) {
    const content = document.querySelector('[data-owner-content]'), title = document.querySelector('h1');
    const note = make('p', 'Checking your sign-in…', {id: 'owner-note'}), form = make('form', '', {id: 'owner-login', className: 'card sign-in', hidden: true});
    note.setAttribute('role', 'status');
    form.innerHTML = '<h2>Sign in</h2><label>Username<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="32" required></label>' +
      '<label>Password<input name="password" type="password" autocomplete="current-password" maxlength="256" required></label>' +
      '<div class="actions"><button class="primary">Sign in</button><a href="/admin-home.html">Forgot your password?</a></div>';
    content.before(note, form);
    title.tabIndex = -1;
    const say = text => {note.textContent = text; note.hidden = !text;};
    let shown = false;
    const show = () => {
      const owner = auth.authenticated && auth.role === 'ADMIN';
      form.hidden = auth.authenticated;
      content.hidden = !owner;
      say(auth.authenticated && !owner ? 'Only the owner’s account can open this page.' : '');
      if (shown && !owner) for (const part of content.querySelectorAll('[data-fill]')) part.replaceChildren();
      const opens = owner && !shown;
      shown = owner;
      if (opens) open();
    };
    form.onsubmit = async event => {
      event.preventDefault();
      const button = form.querySelector('button'), {username, password} = form.elements;
      button.disabled = true;
      say('');
      try {
        await auth.passwordLogin(username.value, password.value);
        title.focus();
      } catch (error) {say(error.message);}
      password.value = '';
      button.disabled = false;
    };
    window.addEventListener('pure-admin-auth-change', show);
    auth.ready().then(show, error => {show(); say(error.message);});
  }
  window.OwnerPage = Object.freeze({make, date, call, start});
})();
