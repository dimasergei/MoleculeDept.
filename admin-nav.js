(() => {
  'use strict';
  // The admin side menu for the plain owner pages: Messages, Lab accounts, Partners and Card payments.
  // Home, Orders, Inventory and Marketing build the same menu in admin-experience.js. Keep the names and order alike.
  const auth = window.PureAdminAuth;
  if (!auth || document.getElementById('admin-nav')) return;
  const pages = [
    ['Home', '/admin-home.html', '', 'm3 10 9-7 9 7M5 9v11h5v-6h4v6h5V9'],
    ['Orders', '/admin-orders.html', 'orders', 'M3 4h18v17H3zM7 8h10M7 12h10M7 16h6'],
    ['Messages', '/admin-operations.html', '', 'M3 5h18v14H3zM3 7l9 6 9-6'],
    ['Lab accounts', '/admin-lab-accounts.html', '', 'M9 3h6M10 3v6L4 19l1 2h14l1-2-6-10V3M7 15h10'],
    ['Partners', '/admin-partners.html', '', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M16 3.5a4 4 0 0 1 0 7M19 14.5a5 5 0 0 1 3 4.5V21'],
    ['Inventory', '/admin-inventory.html', 'inventory', 'M3 5h18v16H3zM3 10h18M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2'],
    ['Marketing', '/admin-marketing.html', 'marketing', 'M3 5h18v14H3zM4 7l8 6 8-6M8 16h4'],
    ['Card payments', '/admin-gateways.html', '', 'M3 5h18v14H3zM3 10h18M7 15h4'],
    ['Studio', '/admin-studio.html', 'studio', 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 3V6a2 2 0 0 1 2-2ZM7 9h10M7 13h7']
  ];
  const icon = path => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>';
  const current = location.pathname.replace(/(\.html)?$/, '.html');
  const brand = '<a class="admin-nav-brand" href="/admin-home.html"><strong>Molecule Dept.</strong> Admin</a>';

  const bar = document.createElement('div');
  bar.id = 'admin-nav-bar';
  bar.innerHTML = '<button type="button" aria-controls="admin-nav" aria-expanded="false" aria-label="Open admin menu">' + icon('M3 6h18M3 12h18M3 18h18') + '</button>' + brand;
  const nav = document.createElement('nav');
  nav.id = 'admin-nav';
  nav.setAttribute('aria-label', 'Admin pages');
  nav.innerHTML = '<button type="button" class="admin-nav-close">Close</button>' + brand + '<div class="admin-nav-links">' +
    pages.map(([name, href, , path]) => '<a href="' + href + '"' + (href === current ? ' aria-current="page"' : '') + ' hidden>' + icon(path) + name + '</a>').join('') +
    '</div><button type="button" class="admin-nav-logout" hidden>' + icon('M10 17l5-5-5-5M15 12H3M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6') + '<span>Log out</span></button>';
  const shade = document.createElement('div');
  shade.id = 'admin-nav-shade';
  document.body.prepend(bar, nav, shade);

  const toggle = bar.querySelector('button'), close = nav.querySelector('.admin-nav-close'), logout = nav.querySelector('.admin-nav-logout');
  const links = [...nav.querySelectorAll('.admin-nav-links a')], page = document.querySelector('main');
  function setOpen(open) {
    document.body.classList.toggle('admin-nav-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    page.inert = bar.inert = open;
    if (open) close.focus();
  }
  const dismiss = () => {
    if (!document.body.classList.contains('admin-nav-open')) return;
    setOpen(false);
    toggle.focus();
  };
  toggle.onclick = () => setOpen(true);
  close.onclick = shade.onclick = dismiss;
  document.addEventListener('keydown', event => {if (event.key === 'Escape') dismiss();});
  window.matchMedia?.('(min-width: 841px)').addEventListener?.('change', () => setOpen(false));

  function show(checked) {
    const signedIn = auth.authenticated, owner = signedIn && auth.role === 'ADMIN' && auth.canAccess('home');
    // The menu's place is held while the session is checked, so the page does not jump.
    document.body.classList.toggle('has-admin-nav', signedIn || !checked);
    links.forEach((link, index) => {
      const workspace = pages[index][2];
      link.hidden = !(workspace ? signedIn && auth.canAccess(workspace) : owner);
    });
    logout.hidden = !signedIn;
    if (!signedIn && document.body.classList.contains('admin-nav-open')) setOpen(false);
  }
  logout.onclick = async () => {
    const label = logout.querySelector('span');
    logout.disabled = true;
    try {
      await auth.logout();
      label.textContent = 'Log out';
    } catch {label.textContent = 'Could not log out. Try again';}
    logout.disabled = false;
  };
  window.addEventListener('pure-admin-auth-change', () => show(true));
  show(false);
  auth.ready().then(() => show(true), () => show(true));
})();
