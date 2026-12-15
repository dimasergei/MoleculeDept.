/* Dashboard appearance is a browser preference, shared by ADMIN and TEAM. */
(() => {
  'use strict';
  const key = 'pure-admin-theme';
  const root = document.documentElement;
  // A dialog may focus its first tab after a tap. Keep that focus usable without
  // painting a keyboard ring until the user actually navigates with a keyboard.
  root.dataset.adminInputMode = 'keyboard';
  document.addEventListener('pointerdown', () => { if (root.dataset.adminInputMode !== 'pointer') root.dataset.adminInputMode = 'pointer'; }, true);
  document.addEventListener('keydown', event => {
    if (root.dataset.adminInputMode !== 'keyboard' && !event.metaKey && !event.ctrlKey && !event.altKey && ['Tab','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown','Enter',' ','Escape'].includes(event.key)) root.dataset.adminInputMode = 'keyboard';
  }, true);
  const valid = value => value === 'light' || value === 'dark';
  let current = 'light';
  try { const saved = localStorage.getItem(key); if (valid(saved)) current = saved; } catch {}
  function updateChrome() {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = current === 'dark' ? '#18191b' : '#f5f6fc';
  }
  function apply(value, persist) {
    if (!valid(value)) return current;
    // The installed app uses its own light canvas. Leave desktop preferences untouched.
    if (root.dataset.pureNative === 'ios') { value = 'light'; persist = false; }
    const changed = current !== value;
    current = value;
    root.dataset.adminTheme = current;
    root.style.colorScheme = current;
    if (persist) { try { localStorage.setItem(key, current); } catch {}
    }
    updateChrome();
    if (changed) window.dispatchEvent(new CustomEvent('pure-admin-theme-change', { detail: { theme: current } }));
    return current;
  }
  window.PureAdminTheme = Object.freeze({
    get: () => current,
    set: value => apply(value, true),
    toggle: () => apply(current === 'dark' ? 'light' : 'dark', true)
  });
  apply(current, false);

  // Shared dashboard typography and the Studio-specific parity layer are kept
  // outside the public storefront bundle. Studio behavior loads only after the
  // existing deferred modules have initialized.
  const fontSheet = document.createElement('link');
  fontSheet.rel = 'stylesheet';
  fontSheet.href = '/admin-chatgpt-fonts.css?v=20261215-light';
  document.head.append(fontSheet);
  if (/\/admin-studio(?:\.html)?$/.test(location.pathname)) {
    const paritySheet = document.createElement('link');
    paritySheet.rel = 'stylesheet';
    paritySheet.href = '/admin-studio-parity.css?v=20261215-light';
    document.head.append(paritySheet);
    document.addEventListener('DOMContentLoaded', () => {
      const parityScript = document.createElement('script');
      parityScript.src = '/admin-studio-parity.js?v=20261215-light';
      parityScript.async = false;
      document.body.append(parityScript);
    }, { once: true });
  }

  document.addEventListener('DOMContentLoaded', updateChrome, { once: true });
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) apply(valid(event.newValue) ? event.newValue : 'light', false);
  });
})();
