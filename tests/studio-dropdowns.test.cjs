'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { groups } = require('../scripts/build-studio-assets.cjs');

test('Studio dropdowns keep one native indicator across dialogs and the browser viewer', t => {
  // Apply the shared admin theme and Studio overrides in the published order.
  const { window } = new JSDOM(`<html data-admin-theme="dark"><body class="st-body">
    <dialog open class="st-dialog" id="st-dialog">
      <section class="st-local">
        <div class="st-local-filters"><select aria-label="Sort"></select></div>
        <select aria-label="Saved local conversations"></select>
      </section>
      <form class="st-form"><label class="st-field"><select aria-label="Scope"></select></label></form>
      <select id="st-project-select" aria-label="Current project"></select>
      <section class="st-research"><select aria-label="Refresh frequency"></select></section>
    </dialog>
    <div class="st-browser-viewer"><select aria-label="Website field"></select></div>
  </body></html>`);
  t.after(() => window.close());
  const doc = window.document;
  const sheet = doc.createElement('style');
  sheet.textContent = groups.css.map(file => fs.readFileSync(require.resolve('../' + file), 'utf8')).join('\n');
  doc.head.append(sheet);

  function checkSelects(root) {
    for (const select of root.querySelectorAll('select')) {
      const style = window.getComputedStyle(select), label = select.getAttribute('aria-label');
      assert.equal(style.appearance, 'auto', label + ' needs its native arrow');
      assert.match(style.backgroundImage, /^(none)?$/, label + ' paints a second arrow');
    }
  }
  checkSelects(doc);
  const dialog = doc.querySelector('dialog');
  dialog.classList.add('st-settings-compact', 'st-picker', 'st-unified-settings');
  dialog.innerHTML = `
    <div class="st-picker-bar"><select aria-label="Filter models"></select></div>
    <div class="st-runpod-test"><select aria-label="Model to test"></select></div>
    <details class="st-local-settings" open>
      <label class="st-local-context-setting"><select aria-label="Context window">
        <option>Maximum, adaptive</option>
      </select></label>
    </details>
    <details class="st-plugin-item"><summary class="st-plugin-line">Plugin</summary></details>
    <details class="st-connection-oauth"><summary>Action permissions</summary></details>
    <div class="st-computer"><details class="st-device"><summary>Device</summary></details></div>`;
  checkSelects(dialog);
  for (const summary of dialog.querySelectorAll('summary')) {
    const style = window.getComputedStyle(summary);
    assert.ok(style.listStyle === 'none' || style.listStyleType === 'none',
      summary.textContent + ' needs the native marker hidden when using a custom chevron');
  }
});
