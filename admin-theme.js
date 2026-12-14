/* Dashboard appearance is a browser preference, shared by ADMIN and TEAM. */
(() => {
  'use strict';
  const key = 'pure-admin-theme';
  const root = document.documentElement;
  const studio = /(?:^|\/)admin-studio(?:\.html)?$/.test(location.pathname);

  // Match the neutral system typography used by ChatGPT across every admin
  // surface. Keep the PURE wordmark and code faces distinct.
  const typography = document.createElement('style');
  typography.id = 'pure-admin-system-typography';
  typography.textContent = `
    html[data-admin-theme] body,
    html[data-admin-theme] body :where(button,input,select,textarea,summary,dialog,h1,h2,h3,h4,h5,h6,p,span,a,label,li,dt,dd,th,td,small,strong,em) {
      font-family: ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif !important;
    }
    html[data-admin-theme] body :where(code,pre,kbd,samp) {
      font-family: ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,"Liberation Mono",monospace !important;
    }
    html[data-admin-theme] body .pure-wordmark {
      font-family: "Archivo",Arial,sans-serif !important;
    }
  `;
  document.head.append(typography);

  // A dialog may focus its first tab after a tap. Keep that focus usable without
  // painting a keyboard ring until the user actually navigates with a keyboard.
  root.dataset.adminInputMode = 'keyboard';
  document.addEventListener('pointerdown', () => { if (root.dataset.adminInputMode !== 'pointer') root.dataset.adminInputMode = 'pointer'; }, true);
  document.addEventListener('keydown', event => {
    if (root.dataset.adminInputMode !== 'keyboard' && !event.metaKey && !event.ctrlKey && !event.altKey && ['Tab','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown','Enter',' ','Escape'].includes(event.key)) root.dataset.adminInputMode = 'keyboard';
  }, true);
  const valid = value => value === 'light' || value === 'dark';
  let current = 'dark';
  try { const saved = localStorage.getItem(key); if (valid(saved)) current = saved; } catch {}
  function updateChrome() {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = current === 'dark' ? (studio ? '#000000' : '#18191b') : '#fafafa';
  }
  function apply(value, persist) {
    if (!valid(value)) return current;
    const changed = current !== value;
    current = value;
    root.dataset.adminTheme = current;
    root.style.colorScheme = current;
    if (persist) { try { localStorage.setItem(key, current); } catch {} }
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
  document.addEventListener('DOMContentLoaded', updateChrome, { once: true });
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) apply(valid(event.newValue) ? event.newValue : 'dark', false);
  });
})();