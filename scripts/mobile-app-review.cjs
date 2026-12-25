#!/usr/bin/env node
'use strict';

// Synthetic layout review only. Every page request is fulfilled locally. No
// production session or network is used. An invoice-preview calculation and
// isolated account-view transitions are fulfilled from fixtures. Every other
// non-GET request fails; account edits and password/email actions are blocked.
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const root = path.resolve(__dirname, '..');
// Review assembled, deployed HTML including readiness-build's invoice module.
// Build first; raw HTML is never substituted for missing production modules.
const servedRoot = path.resolve(root, process.env.PURE_UI_ROOT || 'public-build');
const engine = process.env.PURE_UI_BROWSER || 'chromium';
const output = path.resolve(process.env.PURE_UI_OUTPUT || path.join(root, 'build', 'mobile-review'));
const origin = 'https://www.moleculedept.com';
const orders = [
  { id: '00000000-0000-4000-8000-000000000001', order_number: 'P00001024', source: 'store', kind: 'goods', customer_name: 'Sample Customer', customer_email: 'sample@example.test', created_at: '2026-11-29T19:15:00Z', payment_status: 'paid', fulfillment_status: 'unfulfilled', total_cents: 12900, currency: 'USD', archive_eligible: true, store_order_items: [{ product_name: 'Example item', variant_size: '10 mg', quantity: 2 }] },
  { id: '00000000-0000-4000-8000-000000000002', order_number: 'P00001023', source: 'store', kind: 'goods', customer_name: 'Another Customer', customer_email: 'another@example.test', created_at: '2026-11-29T14:00:00Z', payment_status: 'pending', fulfillment_status: 'unfulfilled', total_cents: 7995, currency: 'CAD', archive_eligible: false, store_order_items: [] },
  { id: '00000000-0000-4000-8000-000000000003', order_number: 'P00001022', source: 'store', kind: 'goods', customer_name: 'Example Customer', customer_email: 'example@example.test', created_at: '2026-11-28T17:30:00Z', payment_status: 'paid', fulfillment_status: 'shipped', total_cents: 8500, currency: 'USD', archive_eligible: true, store_order_items: [] }
];
// Inventory's real list contract is {items: [...]}; costs are decimal units,
// quantities/minimum are integers, and item versions are optimistic-lock IDs.
const items = [
  { id: '00000000-0000-4000-8000-000000000010', sku: 'EXAMPLE-10', product_name: 'Example stock item', strength: '10 mg', quantity: 36, minimum: 5, unit: 'vial', unit_cost: 12, currency: 'USD', location: 'Shelf A', notes: '', archived: false, version: 1 },
  { id: '00000000-0000-4000-8000-000000000011', sku: 'OTHER-5', product_name: 'Second stock item', strength: '5 mg', quantity: 3, minimum: 5, unit: 'vial', unit_cost: 8, currency: 'USD', location: 'Shelf B', notes: '', archived: false, version: 1 }
];
const quantityItems = [
  ['Example stock item', 20, 'vial'], ['Single count', 1, 'vial'],
  ['Zero count', 0, 'vial'], ['Unknown count', null, 'pack'],
  ['Large count', 2147483647, 'pack']
].map(([product_name, quantity, unit], index) => ({ ...items[0], id: '00000000-0000-4000-8000-' + String(20 + index).padStart(12, '0'), sku: 'QUANTITY-' + (index + 1), product_name, quantity, unit }));
const id = suffix => '00000000-0000-4000-8000-' + String(suffix).padStart(12, '0');
const address = { name: 'Synthetic Recipient', line1: '100 Example Street', line2: 'Suite 2', city: 'Toronto', region: 'ON', postal_code: 'M5V 2T6', country: 'CA' };
const recipient = { name: address.name, street1: address.line1, street2: address.line2, city: address.city, state: address.region, zip: address.postal_code, country: address.country };
const sender = { name: 'Synthetic Dispatch', company: 'Example Fulfillment', street1: '200 Sample Avenue', street2: 'Unit 4', city: 'Toronto', state: 'ON', zip: 'M5V 2T6', country: 'CA', phone: '+14165550100', email: 'dispatch@example.test' };
const preferences = { version: 1, sender, package_defaults: { length: '20', width: '15', height: '5', distance_unit: 'cm', mass_unit: 'g' } };
function commerceOrder(suffix, status, extras = {}) {
  return {
    id: id(suffix), order_number: 'SYNTH-' + suffix, source: 'commerce', kind: 'goods', status, commerce_status: status,
    customer_name: 'Synthetic Customer', customer_email: 'customer@example.test', created_at: '2026-11-29T19:15:00Z',
    paid_at: status === 'accepted' || status === 'requested' ? null : '2026-11-29T19:20:00Z',
    payment_status: status === 'accepted' || status === 'requested' ? 'pending' : 'paid', fulfillment_status: status,
    subtotal_cents: 12000, discount_cents: 1000, shipping_cents: 1500, tax_cents: 1625, total_cents: 14125, currency: 'CAD',
    version: 3, method_id: id(200), payment_snapshot: { label: 'Synthetic bank transfer' },
    request_data: { address, items: [{ id: 'example', name: 'Example item', size: '10 mg', qty: 2, unit_price_usd_cents: 6000, line_total_cents: 12000 }] },
    ...extras
  };
}
const detailOrders = {
  paid: commerceOrder(101, 'paid'),
  pilot: commerceOrder(102, 'processing'),
  shipped: commerceOrder(103, 'shipped', { tracking_carrier: 'Example Carrier', tracking_number: 'SYNTHETIC-TRACKING-103' }),
  bank: commerceOrder(104, 'accepted'),
  card: commerceOrder(106, 'paid', { payment_snapshot: { label: 'Credit/Debit Card', provider_key: 'stripe' } }),
  interac: commerceOrder(105, 'requested', { request_data: {
    address, items: [{ id: 'example', name: 'Example item', size: '10 mg', qty: 2, unit_price_usd_cents: 6000 }],
    preferred_payment: { provider_key: 'interac', method_id: id(200) },
    checkout: { usd_estimate: { currency: 'USD', total_cents: 12500, shipping_cents: 1500, discount_cents: 1000 }, coupon: 'SAMPLE', delivery: { shipping: 'standard', extras: ['protection'] } }
  } })
};
const allOrders = [...Object.values(detailOrders), ...orders];
function commerceDetail(order) {
  return {
    order, allocations: [{ route: 'manual', variant_key: 'example:10', item: { name: 'Example item', size: '10 mg' } }], jobs: [],
    packed_lots: [{ variant_key: 'example:10', enterprise_inventory_lots: { lot_number: 'SYNTH-LOT-1' } }],
    manual_payment_allowed: order.id === detailOrders.bank.id,
    ...(order.id === detailOrders.card.id ? { card_reversals: true, card_gateway: true, card_attempt: { status: 'paid' } } : {}),
    payment_method: { label: 'Synthetic bank transfer' }, settlement: { currency: order.currency, amount_cents: order.total_cents },
    manual_pilot_eligible: order.id === detailOrders.pilot.id,
    history: [{ action: 'payment_recorded', actor: 'synthetic-review', from: 'accepted', to: 'paid', note: 'Synthetic payment record for visual review only.', reference: 'SYNTH-REFERENCE', created_at: '2026-11-29T19:20:00Z' }]
  };
}
const pilot = {
  eligible: true, writable: true, ready_to_ship: true, paid_qty: 2, free_qty: 1, gift_qty: 1, receipts_cents: 12500, commission_cents: 500,
  lots: [{ document_id: id(300), lot_number: 'SYNTH-LOT-40', report_id: 'SYNTH-REPORT-40', lab_name: 'Example lab', verification_url: 'https://example.test/report' }],
  gift_lots: [{ lot_number: 'SYNTH-GIFT-1' }],
  record: { revision: 1, document_id: id(300), lot_number: 'SYNTH-LOT-40', report_id: 'SYNTH-REPORT-40', gift_lot_number: 'SYNTH-GIFT-1', delivered_cost_cents: 4000, processing_fee_cents: 100, overhead_cents: 200, loss_allowance_cents: 100, profit_cents: 7600, margin_bps: 6080, cost_reference: 'SYNTH-COST-RECORD' }
};
function shippingState(order) {
  const state = {
    configured: true, test_mode: true, eligible: true, quote_eligible: true, payment_confirmed: true, purchase_enabled: false,
    recipient, sender, currency: 'CAD', shipping_service: 'Standard delivery', shipping_preferences: preferences, is_bulk: false,
    draft: { sender, parcel: { ...preferences.package_defaults, weight: '250' } },
    items: [{ description: 'Example item', quantity: 2 }], labels: []
  };
  if (order.id === detailOrders.shipped.id) {
    state.labels = [{ id: id(401), status: 'created', test: true, has_label: false, transaction_id: 'SYNTH-POSTAGE-RECORD', tracking_number: 'SYNTHETIC-TRACKING-103', created_at: '2026-11-29T20:00:00Z', recipient, rate: { carrier: 'Example Carrier', service: 'Ground', amount_cents: 1250, currency: 'CAD' } }];
  } else {
    state.current_quote = {
      id: id(400), status: 'quoted', sender, recipient, expires_at: '2099-12-01T00:00:00Z', parcel: state.draft.parcel,
      rates: [
        { id: 'synthetic-ground', carrier: 'Example Carrier', service: 'Ground', amount_cents: 1250, currency: 'CAD', estimated_days: 4 },
        { id: 'synthetic-express', carrier: 'Example Carrier', service: 'Express', amount_cents: 2200, currency: 'CAD', estimated_days: 2 }
      ]
    };
  }
  return state;
}
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.woff': 'font/woff', '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon' };
const cases = [
  ['home', 'admin-mobile-home.html', 'ADMIN'],
  ['menu', 'admin-mobile-menu.html', 'ADMIN'],
  ['menu-account', 'admin-mobile-menu.html', 'ADMIN'],
  ['menu-account-narrow', 'admin-mobile-menu.html', 'ADMIN', 'dark', null, 320],
  ['orders', 'admin-orders.html', 'ADMIN'],
  ['products', 'admin-inventory.html', 'ADMIN'],
  ['products-saved-light', 'admin-inventory.html', 'ADMIN', 'light'],
  ['products-quantity-values', 'admin-inventory.html', 'ADMIN', 'dark', null, 320],
  ['team-menu', 'admin-mobile-menu.html', 'TEAM']
];

// Runs in the browser, against actual rendered CSS. The foreground includes
// WebKit's text-fill override, and translucent surfaces are composited through
// their ancestors. Disabled controls are reported but excluded from the text
// threshold; enabled/readonly values, selected tabs, labels and summaries are not.
function auditOrderTheme(scopeSelector = '.uc-order-editor') {
  const scope = document.querySelector(scopeSelector);
  if (!scope) return { failure: 'The order review scope is missing.' };
  const parse = value => {
    if (value === 'transparent') return [0, 0, 0, 0];
    const rgb = value.match(/^rgba?\((.*)\)$/);
    if (rgb) {
      const values = rgb[1].trim().split(/[\s,/]+/);
      return values.map((part, index) => part.endsWith('%') ? parseFloat(part) * (index < 3 ? 2.55 : 0.01) : Number(part)).concat(values.length === 3 ? [1] : []);
    }
    const srgb = value.match(/^color\(srgb\s+([^)]+)\)$/);
    if (srgb) { const values = srgb[1].trim().split(/[\s/]+/).map(Number); return [...values.slice(0, 3).map(n => n * 255), values[3] ?? 1]; }
    return null;
  };
  const over = (front, back) => front.slice(0, 3).map((value, index) => value * front[3] + back[index] * (1 - front[3])).concat(1);
  const luminance = color => color.slice(0, 3).map(n => n / 255).map(n => n <= 0.04045 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4)).reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
  const styles = new Map(), backgrounds = new Map();
  const style = element => { if (!styles.has(element)) styles.set(element, getComputedStyle(element)); return styles.get(element); };
  const background = element => {
    if (!element) return [255, 255, 255, 1];
    if (!backgrounds.has(element)) backgrounds.set(element, over(parse(style(element).backgroundColor) || [0, 0, 0, 0], background(element.parentElement)));
    return backgrounds.get(element);
  };
  const rendered = element => {
    if (!element.getClientRects().length || element.getBoundingClientRect().width <= 0 || element.getBoundingClientRect().height <= 0) return false;
    for (let current = element; current; current = current.parentElement) {
      const css = style(current);
      if (current.hidden || css.display === 'none' || css.visibility !== 'visible' || Number(css.opacity) === 0) return false;
      if (current.tagName === 'DETAILS' && !current.open && element !== current && !current.querySelector(':scope > summary')?.contains(element)) return false;
    }
    return true;
  };
  const label = element => (element.id ? '#' + element.id : element.tagName.toLowerCase() + (typeof element.className === 'string' ? '.' + element.className.trim().split(/\s+/).filter(Boolean).join('.') : '')).replace(/\.$/, '');
  const issues = [], darkSurfaces = [], controls = [], choiceControls = [], text = [], outside = [];
  for (const element of [scope, ...scope.querySelectorAll('*')]) {
    if (!rendered(element) || ['OPTION', 'SCRIPT', 'STYLE', 'SVG', 'PATH'].includes(element.tagName)) continue;
    const css = style(element), rect = element.getBoundingClientRect(), bg = background(element);
    const disabled = element.matches(':disabled') || Boolean(element.closest('[disabled],[aria-disabled="true"]'));
    const control = element.matches('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]),select,textarea');
    const name = label(element);
    if (element.matches('input[type="checkbox"],input[type="radio"]')) {
      const choice = { element: name, type: element.type, width: rect.width, height: rect.height, padding: css.padding, checked: element.checked, focused: element === document.activeElement };
      choiceControls.push(choice);
      if (Math.abs(rect.width - rect.height) > 2) issues.push({ ...choice, type: 'stretched-choice-control', controlType: choice.type });
    }
    if (element.matches('section,article,div,form,fieldset,details,dl,aside,.psl-rate') && rect.width >= 160 && rect.height >= 48 && luminance(bg) < 0.35) {
      darkSurfaces.push({ element: name, background: css.backgroundColor, effectiveBackground: bg.slice(0, 3), width: Math.round(rect.width), height: Math.round(rect.height) });
    }
    if (element.matches('button,input,select,textarea,a') && (rect.left < -1 || rect.right > innerWidth + 1)) outside.push({ element: name, left: rect.left, right: rect.right });
    const directText = [...element.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join(' ').trim();
    let value = control ? element.tagName === 'SELECT' ? element.selectedOptions[0]?.textContent?.trim() : element.value || element.placeholder : directText;
    if (!value) continue;
    let foreground = css.webkitTextFillColor && css.webkitTextFillColor !== 'currentcolor' ? css.webkitTextFillColor : css.color;
    if (control && element.tagName !== 'SELECT' && !element.value && element.placeholder) foreground = getComputedStyle(element, '::placeholder').color;
    const fg = parse(foreground);
    const ratio = fg ? contrast(over(fg, bg), bg) : null;
    const minimum = parseFloat(css.fontSize) >= 24 || (parseFloat(css.fontSize) >= 18.66 && Number(css.fontWeight) >= 700) ? 3 : 4.5;
    const record = { element: name, text: String(value).slice(0, 90), color: css.color, textFill: css.webkitTextFillColor, effectiveForeground: foreground, background: bg.slice(0, 3), contrast: ratio == null ? null : Math.round(ratio * 100) / 100, minimum, disabled, colorScheme: css.colorScheme, focused: element === document.activeElement, selected: element.getAttribute('aria-selected') };
    if (control) {
      record.value = element.value;
      record.readOnly = element.readOnly === true;
      controls.push(record);
      if (!disabled && luminance(bg) < 0.35) issues.push({ type: 'dark-control', ...record });
      if (element.tagName === 'SELECT' && !css.colorScheme.split(/\s+/).includes('light')) issues.push({ type: 'select-color-scheme', ...record });
    } else text.push(record);
    if (!disabled && (ratio == null || ratio + 0.01 < minimum)) issues.push({ type: 'text-contrast', ...record });
  }
  return { issues, darkSurfaces, outside, controls, choiceControls, text, checkedText: text.length, checkedControls: controls.length };
}

async function checkAudit(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.setContent('<style>html,body{background:#f5f6fc;color:#16171b;color-scheme:light}section{width:300px;padding:12px}input,select{background:#fff;color:#16171b;-webkit-text-fill-color:#16171b}input[type="radio"]{width:18px;height:18px;padding:0;box-sizing:border-box}</style><section id="review"><p>Visible text</p><select><option value="ready">Ready to ship</option></select><input value="Filled value"><input disabled value="Disabled"><input type="radio"><div hidden>Hidden text</div></section>');
    const good = await page.evaluate(auditOrderTheme, '#review');
    assert.equal(good.issues.length, 0, 'The audit must accept readable light controls.');
    assert.equal(good.darkSurfaces.length, 0);
    assert.equal(good.controls.filter(item => !item.disabled).length, 2);
    await page.locator('select').evaluate(element => { element.style.webkitTextFillColor = '#fff'; });
    const whiteValue = await page.evaluate(auditOrderTheme, '#review');
    assert(whiteValue.issues.some(issue => issue.type === 'text-contrast' && issue.value === 'ready'), 'A white selected value must fail even when CSS color is dark.');
    await page.locator('#review').evaluate(element => { element.style.background = '#111'; element.style.color = '#fff'; });
    const darkPanel = await page.evaluate(auditOrderTheme, '#review');
    assert(darkPanel.darkSurfaces.some(item => item.element === '#review'), 'Readable white text on a dark panel must still fail the native light-theme surface gate.');
    await page.locator('#review').evaluate(element => { element.style.background = '#f5f6fc'; element.style.color = '#16171b'; element.querySelector('select').style.webkitTextFillColor = '#16171b'; element.querySelector('input:disabled').style.webkitTextFillColor = '#fff'; });
    const disabled = await page.evaluate(auditOrderTheme, '#review');
    assert.equal(disabled.issues.length, 0, 'Disabled text must not be treated as enabled selected values.');
    await page.locator('input[type="radio"]').evaluate(element => { element.style.height = '44px'; });
    const stretched = await page.evaluate(auditOrderTheme, '#review');
    assert(stretched.issues.some(issue => issue.controlType === 'radio'), 'A stretched rate-selection radio must fail the geometry gate.');
    process.stdout.write('PURE_UI_AUDIT_SELF_TEST:' + JSON.stringify({ engine, passed: 5 }) + '\n');
  } finally { await context.close(); }
}

async function captureOrder(page, result, suffix, target, requirements = []) {
  for (const selector of requirements) await page.locator(selector).first().waitFor({ state: 'visible', timeout: 5000 });
  if (target) {
    await page.locator(target).first().waitFor({ state: 'visible', timeout: 5000 });
    await page.locator(target).first().evaluate(element => element.scrollIntoView({ block: 'start', inline: 'nearest' }));
  }
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const audit = await page.evaluate(auditOrderTheme);
  const name = result.name + '-' + suffix;
  const png = path.join(output, name + '.png');
  await page.screenshot({ path: png, fullPage: false });
  const item = { name, target, requirements, screenshot: path.relative(root, png), ...audit };
  result.captures.push(item);
  if (audit.failure || audit.issues?.length || audit.darkSurfaces?.length || audit.outside?.length) result.failures.push(name + ': native order theme/contrast/viewport failed (see capture report).');
  // A compact rendered screenshot remains available in CI logs when an artifact
  // download is unavailable. JSON and PNG artifacts hold the full evidence.
  const jpeg = await page.screenshot({ type: 'jpeg', quality: 45, fullPage: false });
  process.stdout.write('PURE_UI_IMAGE:' + name + ':' + jpeg.toString('base64') + '\n');
}

async function openTask(page, key) {
  const selector = '[data-shipping-task="' + key + '"]';
  const task = page.locator(selector);
  if (!await task.evaluate(element => element.open)) await task.locator(':scope > summary').click();
  return selector;
}

async function capturePhonePolish(page, result, suffix) {
  const name = result.name + '-' + suffix, png = path.join(output, name + '.png');
  await page.screenshot({ path: png, fullPage: false });
  result.captures.push({ name, screenshot: path.relative(root, png) });
  const jpeg = await page.screenshot({ type: 'jpeg', quality: 45, fullPage: false });
  process.stdout.write('PURE_UI_IMAGE:' + name + ':' + jpeg.toString('base64') + '\n');
}

async function reviewMenuAccount(page, result) {
  const card = page.locator('#pm-account-open');
  if (result.name === 'team-menu') {
    assert.equal(await card.isDisabled(), true, 'An actual TEAM login cannot switch back to an administrator.');
    assert.equal(await page.locator('.ap-team-view').isVisible(), false);
    assert.equal(result.requests.some(request => request.path.includes('admin_auth=team_accounts')), false);
    return;
  }
  if (!result.name.startsWith('menu-account')) return;
  await page.waitForFunction(() => window.PureAdminAuth?.authenticated && !document.getElementById('pm-account-open').disabled);
  await card.tap();
  const dialog = page.locator('.ap-team-dialog[open]');
  await dialog.waitFor();
  await page.waitForFunction(() => document.querySelector('.ap-team-dialog[open]')?.getAttribute('aria-busy') === 'false');
  assert.equal(await page.locator('.pm-page').evaluate(element => element.inert), true);
  assert.equal(await dialog.locator('.ap-team-manage').evaluate(element => element.open), false);
  assert.equal(await dialog.locator('[name=team_account]').inputValue(), id(500));
  const bounds = await dialog.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width, 'The account sheet must fit the phone.');
  const pickerBounds = await dialog.locator('[name=team_account]').boundingBox();
  result.accountPicker = pickerBounds;
  assert.ok(pickerBounds && pickerBounds.width >= 44 && pickerBounds.height >= 44, 'The Team account picker must retain a full phone touch target.');
  assert.ok(pickerBounds.x >= 0 && pickerBounds.y >= 0 && pickerBounds.x + pickerBounds.width <= page.viewportSize().width + 1 && pickerBounds.y + pickerBounds.height <= page.viewportSize().height + 1, 'The Team account picker must stay inside the phone viewport.');
  const audit = await page.evaluate(auditOrderTheme, '.ap-team-dialog');
  assert.deepEqual(audit.issues, [], 'The account sheet must keep text and fields readable in the installed app.');
  assert.deepEqual(audit.outside, []);
  await capturePhonePolish(page, result, 'switch-account');
  await dialog.getByRole('button', { name: 'Switch to previewteam', exact: true }).tap();
  await page.waitForFunction(() => window.PureAdminAuth?.role === 'TEAM' && Boolean(window.PureAdminAuth?.impersonating));
  assert.equal(new URL(page.url()).pathname, '/admin-mobile-menu.html', 'A valid account switch must keep Menu open.');
  assert.equal(await page.locator('.ap-team-dialog').count(), 0);
  assert.equal(await page.locator('#pm-username').innerText(), 'previewteam');
  assert.equal(await page.locator('#pm-role').innerText(), 'Team');
  assert.equal(await page.locator('.ap-team-view').isVisible(), true);
  assert.equal(await page.locator('[data-admin-workspace=marketing]').isVisible(), false);
  assert.equal(await page.locator('[data-admin-workspace=studio]').first().isVisible(), false);
  assert.equal(await page.locator('[data-admin-workspace=orders]').isVisible(), true);
  assert.equal(await page.locator('[data-admin-workspace=inventory]').isVisible(), true);
  await capturePhonePolish(page, result, 'team-view');
  await card.tap();
  await page.waitForFunction(() => window.PureAdminAuth?.role === 'ADMIN' && !window.PureAdminAuth?.impersonating);
  assert.equal(new URL(page.url()).pathname, '/admin-mobile-menu.html');
  assert.equal(await page.locator('#pm-username').innerText(), 'previewadmin');
  assert.equal(await page.locator('.ap-team-view').isVisible(), false);
  await card.tap(); await dialog.waitFor();
  await page.waitForFunction(() => document.querySelector('.ap-team-dialog[open]')?.getAttribute('aria-busy') === 'false');
  await dialog.locator('.ap-team-manage > summary').tap();
  assert.equal(await dialog.locator('[name=team_username]').inputValue(), 'previewteam');
  assert.equal(await dialog.locator('[name=team_email]').inputValue(), 'team@example.test');
  await capturePhonePolish(page, result, 'manage-account');
  await dialog.locator('.ap-team-close').tap();
  assert.equal(await card.evaluate(element => element === document.activeElement), true);
  assert.equal(await page.locator('.pm-page').evaluate(element => element.inert), false);
  assert.deepEqual(result.requests.filter(request => request.syntheticAccountView).map(request => request.action), ['team_view_start', 'team_view_stop']);
}

async function reviewPhonePolish(page, result) {
  await reviewMenuAccount(page, result);
  const surface = locator => locator.evaluate(element => {
    const style = getComputedStyle(element), rect = element.getBoundingClientRect();
    return { outline: style.outlineStyle, outlineWidth: style.outlineWidth, outlineColor: style.outlineColor, background: style.backgroundColor, radius: style.borderRadius, width: rect.width, height: rect.height };
  });
  const assertKeyboardFocus = value => {
    assert.notEqual(value.outline, 'none', 'Keyboard focus must remain visible.');
    assert.ok(parseFloat(value.outlineWidth) >= 1, 'Keyboard focus needs a visible indicator.');
    assert.notEqual(value.outlineColor, 'rgb(221, 221, 221)', 'The native focus indicator must not be the previous white ring.');
    assert.notEqual(value.outlineColor, 'rgb(255, 255, 255)', 'Keyboard focus uses a nonwhite indicator.');
  };
  if (result.name === 'home') {
    const brand = page.locator('.pm-workspace-brand .pm-wordmark');
    assert.equal(await brand.innerText(), 'Molecule Dept.');
    assert.deepEqual(await brand.evaluate(element => {
      const style = getComputedStyle(element);
      return [style.fontSize, style.fontWeight];
    }), ['26px', '700']);
    assert.equal((await page.locator('#pm-workspace-role').innerText()).toUpperCase(), 'ADMIN');
    // Exercise the focus transferred after a pointer interaction, without opening
    // an OS-owned select popup that browser screenshots cannot inspect.
    await page.locator('#pm-range').dispatchEvent('pointerdown');
    await page.locator('#pm-range').focus();
    assert.equal((await surface(page.locator('#pm-range'))).outline, 'none');
    await capturePhonePolish(page, result, 'brand-and-filter');
  }
  if (result.name.startsWith('products')) {
    const row = page.locator('#iv-items > tr[data-item-id]').first(), more = row.locator('.iv-actions-toggle');
    await row.waitFor();
    await row.scrollIntoViewIfNeeded();
    result.stockRowHeights = await page.locator('#iv-items > tr[data-item-id]').evaluateAll(rows => rows.map(element => element.getBoundingClientRect().height));
    result.quantityControls = await page.locator('#iv-items .iv-quantity').evaluateAll(buttons => buttons.map(button => {
      const text = [...button.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
      const range = document.createRange(); range.selectNodeContents(text);
      const value = range.getBoundingClientRect(), unit = button.querySelector('.iv-count-unit').getBoundingClientRect(), rect = button.getBoundingClientRect();
      return { value: text.textContent.trim(), unit: button.querySelector('.iv-count-unit').textContent, width: rect.width, height: rect.height,
        valueWidth: value.width, unitWidth: unit.width, valueLines: range.getClientRects().length,
        valueCenterOffset: Math.abs(value.left + value.width / 2 - rect.left - rect.width / 2),
        unitCenterOffset: Math.abs(unit.left + unit.width / 2 - rect.left - rect.width / 2),
        clipped: button.scrollWidth > button.clientWidth, left: rect.left, right: rect.right };
    }));
    for (const control of result.quantityControls) {
      assert.ok(control.width >= 44 && control.height >= 44, 'Quantity controls retain a full phone touch target.');
      assert.ok(control.width <= Math.max(44, Math.max(control.valueWidth, control.unitWidth) + 20), 'The quantity box must fit its count and unit instead of stretching to the status width.');
      assert.ok(control.valueCenterOffset <= 1 && control.unitCenterOffset <= 1, 'Count and unit must both be centered inside the quantity box.');
      assert.equal(control.valueLines, 1, 'Large counts must remain on one readable line.');
      assert.equal(control.clipped, false, 'Quantity text must remain inside the control.');
    }
    await capturePhonePolish(page, result, 'compact-stock');
    assert.ok(result.stockRowHeights.length > 0 && result.stockRowHeights.every(height => height <= 115), 'Normal stock rows must stay compact at phone width: ' + result.stockRowHeights.join(', '));
    assert.equal(await row.locator('.iv-row-actions').isVisible(), false);
    assert.equal(await row.locator('.iv-count-unit').innerText(), 'vials');
    if (result.name === 'products-quantity-values') {
      assert.deepEqual(result.quantityControls.map(control => control.value).sort(), ['0', '1', '2,147,483,647', '20', '—'].sort());
      assert.equal(result.quantityControls.find(control => control.value === '1').unit, 'vial');
      assert.equal(result.quantityControls.find(control => control.value === '2,147,483,647').unit, 'packs');
      await page.locator('#iv-items .iv-quantity').filter({ hasText: '2,147,483,647' }).tap();
      await page.locator('#iv-adjuster[open]').waitFor();
      assert.equal(await page.locator('#iv-current-quantity').innerText(), '2,147,483,647');
      assert.equal(await page.locator('#iv-adjust-quantity').evaluate(element => element === document.activeElement), true);
      await capturePhonePolish(page, result, 'large-count-adjuster');
      await page.locator('#iv-adjuster .iv-close').tap();
    }
    const target = await surface(more);
    assert.ok(target.width >= 44 && target.height >= 44, 'More actions needs a full phone touch target.');
    await more.tap();
    assert.equal(await more.getAttribute('aria-expanded'), 'true');
    assert.equal(await row.locator('.iv-row-actions').isVisible(), true);
    assert.equal(await row.locator('.iv-cell-location').innerText(), 'Shelf A');
    assert.equal((await surface(more)).outline, 'none');
    assert.equal(await row.locator('.iv-row-actions > button').count(), 4);
    await row.scrollIntoViewIfNeeded();
    await capturePhonePolish(page, result, 'expanded-stock-actions');
    await row.locator('.iv-row-actions > button').first().tap();
    await page.locator('#iv-editor[open]').waitFor();
    assert.equal((await surface(page.locator('#iv-name'))).outline, 'none', 'A pointer-opened editor must not add a white focus ring.');
    await page.locator('#iv-editor .iv-close').tap();
    await more.tap();
    await more.focus();
    await page.keyboard.press('Shift+Tab');
    assertKeyboardFocus(await surface(page.locator(':focus')));
    await capturePhonePolish(page, result, 'keyboard-stock-focus');
  }
  if (result.name === 'orders') {
    const filter = page.locator('#fulfillment-hub .uc-filter-toggle');
    await filter.tap();
    assert.equal((await surface(filter)).outline, 'none');
    await filter.tap();
    const row = page.locator('.uc-order-row').first(), open = row.locator('.uc-open-order');
    await row.scrollIntoViewIfNeeded();
    const resting = await surface(row), rect = await open.boundingBox();
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(180); // Allow the intentional 140ms press transition.
    result.orderPressed = { row: await surface(row), chevron: await surface(open) };
    await capturePhonePolish(page, result, 'whole-row-pressed');
    assert.ok(parseFloat(result.orderPressed.row.radius) > 0, 'The whole pressed order needs rounded corners.');
    assert.notEqual(result.orderPressed.row.background, resting.background, 'Press feedback must cover the order row.');
    assert.equal(result.orderPressed.chevron.background, 'rgba(0, 0, 0, 0)', 'The chevron must not paint a second button background.');
    await page.mouse.up();
    await page.locator('.uc-order-editor[open]').waitFor();
    await page.locator('#uc-panel-Summary .uc-info').waitFor();
    const summary = page.getByRole('tab', { name: 'Summary', exact: true });
    assert.equal((await surface(summary)).outline, 'none', 'The initial Summary tab must not gain a pointer focus ring.');
    await capturePhonePolish(page, result, 'summary-pointer-focus');
    await summary.focus(); await page.keyboard.press('ArrowRight');
    assertKeyboardFocus(await surface(page.getByRole('tab', { name: 'Payment', exact: true })));
    await capturePhonePolish(page, result, 'payment-keyboard-focus');
    const close = page.getByRole('button', { name: 'Close order', exact: true });
    await close.dispatchEvent('pointerdown'); await close.focus();
    assert.equal((await surface(close)).outline, 'none', 'The close control must also respect pointer focus.');
    await close.tap();
  }
}

async function reviewDetail(page, result, kind) {
  const order = detailOrders[kind];
  await page.locator('[data-open-order="commerce:' + order.id + '"]').click();
  await page.locator('.uc-order-editor[open]').waitFor();
  await page.locator('#uc-panel-Summary .uc-info').waitFor();
  const capture = (suffix, target, required = []) => captureOrder(page, result, suffix, target, required);
  const tab = name => page.getByRole('tab', { name, exact: true });
  if (kind === 'paid') {
    await capture('summary', '.uc-info', ['.uc-item', '.uc-order-breakdown']);
    await tab('Payment').hover();
    await capture('summary-tab-hover', '.uc-edit-tabs');
    await page.locator('.uc-order-breakdown > summary').click();
    await capture('summary-total', '.uc-order-breakdown', ['.uc-total']);
    await page.locator('#uc-panel-Summary .uc-history > summary').click();
    await capture('summary-history', '#uc-panel-Summary .uc-history', ['.uc-history-item']);
    await tab('Summary').focus(); await page.keyboard.press('ArrowRight');
    await capture('payment-tab-focus', '.uc-edit-tabs', ['#uc-panel-Payment:not([hidden])']);
    await page.locator('#uc-panel-Payment .uc-history > summary').click();
    await capture('payment-refund', '#uc-panel-Payment .uc-history', ['input[name="external_reference"]']);
    await tab('Shipping').click();
    await capture('shipping-collapsed', '.uc-shipment');
    for (const key of ['status', 'address', 'lots', 'quote']) {
      const selector = await openTask(page, key);
      if (key === 'status') {
        await page.locator(selector + ' select').selectOption('shipped');
        await page.locator(selector + ' select').focus();
      }
      if (key === 'lots') await page.locator(selector + ' input[name="lot_number"]').fill('SYNTH-LOT-1');
      if (key === 'quote') {
        await page.locator(selector + ' input[name="processing"]').waitFor();
        for (const [name, value] of Object.entries({ processing: '1.00', overhead: '2.00', reserve: '1.00', delivered: '40.00' })) await page.locator(selector + ' input[name="' + name + '"]').fill(value);
      }
      await capture('shipping-' + key, selector, [selector + ' input']);
      if (key === 'address') await capture('shipping-address-country', selector + ' input[name="country"]', [selector + ' input[readonly]']);
      if (key === 'quote') await capture('shipping-quote-result', selector + ' .uc-pilot-result:last-child');
      await page.locator(selector + ' > summary').click();
    }
    await page.getByRole('button', { name: 'Get rates & manage labels', exact: true }).click();
    await page.locator('.psl-rate').first().waitFor();
    await page.locator('.psl-rate input[type="radio"]').first().check();
    await capture('postage-selected-rate', '.psl-rate-controls', ['.psl-rate input:checked']);
    await page.getByRole('button', { name: 'Edit parcel or sender', exact: true }).click();
    await capture('postage-saved-defaults', '.psl-sender-group', ['.psl-package-group', '.psl-weight-controls select']);
    await page.getByRole('button', { name: 'Edit return address', exact: true }).click();
    await capture('postage-return-address', '.psl-sender-group', ['.psl-sender-group input[type="email"]']);
    await capture('postage-return-contact', '.psl-sender-group input[type="email"]');
    await page.getByRole('button', { name: 'Use custom package', exact: true }).click();
    await capture('postage-custom-package', '.psl-package-group', ['.psl-package-group input[type="number"]', '.psl-package-group select']);
    // Changing the synthetic return country is a local form edit. It exposes
    // the real international form without requesting rates or buying postage.
    await page.getByLabel('Country code (US, CA, etc.)', { exact: true }).fill('US');
    await capture('postage-customs', '.psl-customs', ['.psl-customs:not([hidden]) input']);
    // This wrapping label also contains its option text. Match the visible
    // caption prefix, then verify the actual selected value in the audit.
    await page.getByLabel(/^Duties and import taxes/).selectOption('DDP');
    await capture('postage-customs-selected', '.psl-customs select', ['.psl-customs select']);
    const billing = await openTask(page, 'billing');
    await capture('postage-billing', billing, [billing + ' a']);
  } else if (kind === 'pilot') {
    await tab('Shipping').click();
    const selector = await openTask(page, 'pilot');
    await capture('packing-selected-lots', selector, [selector + ' select[name="pilot_document_id"]', selector + ' select[name="gift_lot_number"]']);
    await page.locator('.uc-pilot-costs > summary').click();
    await capture('packing-costs', '.uc-pilot-costs', ['input[name="delivered_cost_cents"]', 'input[name="cost_reference"]']);
    await capture('packing-cost-reference', 'input[name="cost_reference"]');
  } else if (kind === 'shipped') {
    await tab('Shipping').click();
    const selector = await openTask(page, 'tracking');
    await capture('tracking-correction', selector, [selector + ' input[name="tracking"]']);
    await page.getByRole('button', { name: 'Get rates & manage labels', exact: true }).click();
    await capture('postage-record', '.psl-postage-record', ['.psl-postage-record dt', '.psl-postage-record dd']);
    const billing = await openTask(page, 'billing');
    await capture('postage-record-billing', billing);
  } else if (kind === 'bank') {
    await tab('Payment').click();
    await page.locator('input[name="bank_reference"]').fill('SYNTH-BANK-REFERENCE');
    await capture('bank-payment', '.uc-payment', ['input[name="bank_reference"]']);
  } else if (kind === 'card') {
    await capture('card-summary', '.uc-info', ['.uc-item']);
    await tab('Payment').click();
    await page.getByRole('button', { name: 'Sync Stripe status', exact: true }).waitFor();
    await capture('card-payment', '.uc-payment', ['.uc-payment .uc-danger']);
  } else if (kind === 'interac') {
    await tab('Payment').click();
    await page.locator('.pica-form select[name="method_id"] option[value="' + id(200) + '"]').waitFor({ state: 'attached' });
    await capture('interac-method', '.pica-panel', ['.pica-request', '.pica-form select']);
    await reviewInterac(page, capture);
  }
  if (!result.requests.some(request => request.path.includes('lotus=admin&view=detail'))) throw Error('The commerce detail endpoint was not exercised.');
}

async function reviewInterac(page, capture) {
  const form = page.locator('.pica-form');
  for (const summary of await form.locator('.pica-review > summary').all()) await summary.click();
  const values = {
    fx: '1.35', shipping: '15.00', origin_country: 'CA', origin_region: 'ON', carrier: 'Example Carrier', service: 'Ground',
    handling_max_days: '2', transit_min_days: '3', transit_max_days: '5', quote_reference: 'SYNTH-QUOTE', quote_expires_at: '2099-12-01T12:00',
    route_review: 'Synthetic visual review of the delivery route.', seller_name: 'Example Seller',
    tax_basis: 'Synthetic reviewed tax treatment for visual fixtures.', review_note: 'Synthetic review only; no order will be issued.'
  };
  for (const [name, value] of Object.entries(values)) await form.locator('[name="' + name + '"]').fill(value);
  await form.locator('[name="duties"]').selectOption('domestic');
  await capture('interac-delivery', '.pica-review:first-of-type', ['.pica-review input[name="origin_country"]']);
  await capture('interac-delivery-terms', '.pica-review [name="duties"]');
  await form.locator('[name="tax_mode"]').selectOption('canada_taxable_goods');
  await form.locator('[name="gst_hst_number"]').fill('123456789RT0001');
  await form.locator('[name="shipping_taxable"]').selectOption('yes');
  await capture('interac-tax-canada', '.pica-review:has([name="tax_mode"])', ['.pica-canada:not([hidden])']);
  await form.locator('[name="tax_mode"]').selectOption('reviewed');
  await page.getByRole('button', { name: 'Add reviewed tax line', exact: true }).click();
  for (const [prefix, value] of Object.entries({ tax_label_: 'Example tax', tax_rate_: '5', tax_base_: '162.00', tax_authority_: 'SYNTH-AUTHORITY' })) await form.locator('[name^="' + prefix + '"]').fill(value);
  await capture('interac-tax-line', '.pica-tax-line', ['.pica-tax-line input']);
  await form.locator('[name="jurisdictions_reviewed"]').check();
  await form.locator('[name="fulfillment_confirmed"]').check();
  await page.getByRole('button', { name: 'Preview CAD total', exact: true }).click();
  await capture('interac-preview', '.pica-preview', ['.pica-preview:not([hidden]) .pica-fact', '.pica-issue:not([hidden])']);
  await capture('interac-preview-review', '.pica-final-review');
}

async function runCase(browser, nativeBootstrap, name, filename, role, savedTheme = 'dark', detailKind = null, width = 390) {
  const context = await browser.newContext({ viewport: { width, height: 690 }, screen: { width, height: 690 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, colorScheme: 'light', serviceWorkers: 'block' });
  const errors = [], requests = [], blocked = [], missingAssets = [], unmockedApi = [];
  const result = { name, filename, role, savedTheme, engine, detailKind, synthetic: true, metrics: null, captures: [], failures: [], errors, blocked, missingAssets, unmockedApi, requests };
  const ownerMenu = filename === 'admin-mobile-menu.html' && role === 'ADMIN';
  const member = { id: id(500), username: 'previewteam', email: 'team@example.test', role: 'TEAM', active: true, version: 1 };
  let effectiveRole = role, impersonating = null;
  const session = () => ({ authenticated: true, csrf_token: 'synthetic-preview-token', expires_at: '2099-01-01T00:00:00Z', role: effectiveRole, username: effectiveRole === 'ADMIN' ? 'previewadmin' : 'previewteam', workspaces: effectiveRole === 'ADMIN' ? ['home', 'orders', 'inventory', 'marketing', 'studio'] : ['orders', 'inventory'], password_configured: true, can_manage_team: ownerMenu, impersonating });
  try {
    await context.addInitScript({ content: `
      if (location.origin === ${JSON.stringify(origin)}) {
        localStorage.setItem('pure-admin-theme', ${JSON.stringify(savedTheme)});
        window.webkit = {messageHandlers:{pureApp:{postMessage(){}}}};
      }
      ${nativeBootstrap}
    ` });
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      const respond = (status, data) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
      if (url.origin !== origin) {
        blocked.push({ method: request.method(), url: url.origin + url.pathname });
        return respond(404, { error: 'Synthetic preview blocks external network requests.' });
      }
      // Exercise the actual account client against a local session fixture. No
      // account credentials, permissions, or production cookies are changed.
      if (name.startsWith('menu-account') && request.method() === 'POST' && url.pathname === '/api/customer-config' && url.searchParams.get('admin_auth') === 'session') {
        let body; try { body = request.postDataJSON(); } catch {}
        const csrf = request.headers()['x-pure-admin-csrf'] === 'synthetic-preview-token';
        const start = csrf && effectiveRole === 'ADMIN' && body?.action === 'team_view_start' && body.account_id === member.id && Object.keys(body).length === 2;
        const stop = csrf && Boolean(impersonating) && body?.action === 'team_view_stop' && Object.keys(body).length === 1;
        if (start || stop) {
          effectiveRole = start ? 'TEAM' : 'ADMIN';
          impersonating = start ? { account_id: member.id, username: member.username, admin_username: 'previewadmin' } : null;
          requests.push({ method: 'POST', path: url.pathname + url.search, action: body.action, syntheticAccountView: true });
          return respond(200, { ...session(), return_to: '/admin-orders.html' });
        }
      }
      // This POST calculates a preview only. Its response is synthetic, and
      // route.fulfill prevents even this request from reaching the network.
      if (request.method() === 'POST' && url.pathname === '/api/customer-config' && url.searchParams.get('commerce') === 'admin' && url.searchParams.get('view') === 'write') {
        let body;
        try { body = request.postDataJSON(); } catch {}
        if (body?.action === 'preview' && body.id === detailOrders.interac.id) {
          requests.push({ method: 'POST', path: url.pathname + url.search, syntheticPreviewOnly: true });
          return respond(200, { id: body.id, version: body.version, method_id: body.method_id, currency: 'CAD', subtotal_cents: 16200, discount_cents: 1350, shipping_cents: 1500, tax_cents: 810, total_cents: 17160, expires_at: '2099-12-01T00:00:00Z', pricing: { coupon_discount_cents: 1350, delivery_tax: { ...body.delivery_tax, taxes: [{ label: 'Example tax', rate_ppm: 50000, amount_cents: 810 }] } } });
        }
      }
      if (request.method() !== 'GET') {
        blocked.push({ method: request.method(), url: url.pathname });
        result.failures.push('Unexpected mutation attempt: ' + request.method() + ' ' + url.pathname);
        return respond(405, { error: 'Synthetic preview blocks mutations.' });
      }
      if (url.pathname.startsWith('/api/')) {
        requests.push({ method: request.method(), path: url.pathname + url.search });
        if (url.searchParams.get('admin_auth') === 'session') {
          return respond(200, session());
        }
        if (url.pathname === '/api/customer-config' && url.searchParams.get('admin_auth') === 'team_accounts' && ownerMenu && effectiveRole === 'ADMIN') {
          return respond(200, { accounts: [member] });
        }
        const view = url.searchParams.get('view');
        const selectedOrder = Object.values(detailOrders).find(order => order.id === url.searchParams.get('id'));
        if (url.pathname === '/api/customer-config' && url.searchParams.get('lotus') === 'admin') {
          if (view === 'detail' && selectedOrder) return respond(200, commerceDetail(selectedOrder));
          if (view === 'manual_pilot' && selectedOrder?.id === detailOrders.pilot.id) return respond(200, pilot);
          if (view === 'fulfillment_quote' && selectedOrder) return respond(200, { available: true, currency: 'CAD', receipts_cents: 12500, commission_cents: 500, paid_units: 2, free_units: 1 });
        }
        if (url.pathname === '/api/customer-config' && url.searchParams.get('commerce') === 'admin' && view === 'methods') {
          return respond(200, { methods: [{ id: id(200), active: true, kind: 'interac', provider_key: 'interac', currency: 'CAD', native_provider: false, sale_scope: 'goods', version: 1, label: 'Synthetic Interac method' }] });
        }
        if (url.pathname === '/api/admin-orders' && view === 'shipping-label' && selectedOrder) return respond(200, shippingState(selectedOrder));
        if (url.pathname === '/api/admin-orders' && view === 'shipping-preferences') return respond(200, { preferences });
        if (url.pathname === '/api/admin-orders' && !view) {
          const rows = url.searchParams.get('search') ? allOrders.filter(order => order.id === url.searchParams.get('search')) : allOrders;
          return respond(200, { orders: rows, pagination: { page: 1, page_size: 25, total: rows.length, has_previous: false, has_next: false }, overview: { orders: allOrders.length, needs_fulfillment: 3, pending_payment: 2, paid_order_value: [{ currency: 'USD', total_cents: 21400 }, { currency: 'CAD', total_cents: 42375 }] } });
        }
        if (url.searchParams.get('inventory') === '1') return respond(200, { items: name === 'products-quantity-values' ? quantityItems : items });
        if (url.pathname.includes('notification') || url.searchParams.get('view') === 'notifications') return respond(200, { notifications: [], pagination: { total: 0 } });
        unmockedApi.push(url.pathname + url.search);
        return respond(404, { error: 'Synthetic preview has no fixture for this endpoint.' });
      }
      let local;
      try { local = path.resolve(servedRoot, '.' + decodeURIComponent(url.pathname)); }
      catch { return respond(400, { error: 'Invalid preview path.' }); }
      if (!local.startsWith(servedRoot + path.sep) || !mime[path.extname(local)]) return respond(404, { error: 'Unavailable preview resource.' });
      try { return await route.fulfill({ status: 200, contentType: mime[path.extname(local)], body: await fs.readFile(local) }); }
      catch { missingAssets.push(url.pathname); return respond(404, { error: 'Missing local preview asset.' }); }
    });
    if (typeof context.routeWebSocket === 'function') await context.routeWebSocket('**/*', socket => socket.close());
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/' + filename, { waitUntil: 'networkidle', timeout: 20000 });
    await page.waitForTimeout(350);
    if (detailKind) await reviewDetail(page, result, detailKind);
    await reviewPhonePolish(page, result);
    result.metrics = await page.evaluate(() => {
      const visible = element => { const rect = element.getBoundingClientRect(), style = getComputedStyle(element); return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden'; };
      return {
        viewport: innerWidth, documentWidth: document.documentElement.scrollWidth, documentHeight: document.documentElement.scrollHeight,
        nativeFlag: document.documentElement.dataset.pureNative, role: window.PureAdminAuth?.role, authenticated: window.PureAdminAuth?.authenticated,
        reportPeriodHeight: document.getElementById('pm-range')?.getBoundingClientRect().height ?? null,
        canvas: { root: getComputedStyle(document.documentElement).backgroundColor, body: getComputedStyle(document.body).backgroundColor, colorScheme: getComputedStyle(document.documentElement).colorScheme, panel: getComputedStyle(document.documentElement).getPropertyValue('--ap-panel').trim() },
        sidebars: [...document.querySelectorAll('.ap-workspace-sidebar,.ap-sidebar-toggle,.ap-nav-backdrop')].map(element => ({ class: element.className, display: getComputedStyle(element).display, visibility: getComputedStyle(element).visibility, width: element.getBoundingClientRect().width })),
        visibleActions: [...document.querySelectorAll('button,a')].filter(visible).slice(0, 60).map(element => ({ id: element.id, text: (element.innerText || element.getAttribute('aria-label') || '').trim().slice(0, 60), disabled: element.disabled === true })),
        outside: [...document.querySelectorAll('button,input,select,a')].filter(element => { const rect = element.getBoundingClientRect(); return visible(element) && (rect.left < -0.5 || rect.right > innerWidth + 0.5); }).slice(0, 20).map(element => ({ tag: element.tagName, id: element.id, text: element.innerText?.trim().slice(0, 55), left: element.getBoundingClientRect().left, right: element.getBoundingClientRect().right }))
      };
    });
    if (errors.length) result.failures.push('Page errors: ' + errors.join('; '));
    if (unmockedApi.length) result.failures.push('Unmocked API: ' + unmockedApi.join(', '));
    if (missingAssets.length) result.failures.push('Missing production assets: ' + missingAssets.join(', '));
    if (result.metrics.documentWidth > result.metrics.viewport + 1) result.failures.push('The mobile page overflows its viewport.');
    if (name === 'home' && !(result.metrics.reportPeriodHeight >= 44)) result.failures.push('The report-period selector is too short for the phone interface.');
    if (result.metrics.canvas.colorScheme !== 'light' || result.metrics.canvas.root !== 'rgb(246, 246, 246)' || result.metrics.canvas.body !== 'rgb(246, 246, 246)') result.failures.push('The installed-app canvas did not stay light.');
    if (detailKind === 'interac' && result.requests.filter(request => request.syntheticPreviewOnly).length !== 1) result.failures.push('The actual invoice preview calculation was not exercised exactly once.');
    const png = path.join(output, name + '.png');
    await page.screenshot({ path: png, fullPage: false });
    result.screenshot = path.relative(root, png);
    if (result.metrics.documentHeight > 690) await page.screenshot({ path: path.join(output, name + '-full.png'), fullPage: true });
    const jpeg = await page.screenshot({ type: 'jpeg', quality: 45, fullPage: false });
    process.stdout.write('PURE_UI_IMAGE:' + name + ':' + jpeg.toString('base64') + '\n');
  } catch (error) { result.failures.push(String(error.message || error)); }
  finally { await context.close(); }
  if (result.failures.length) result.failure = result.failures.join('; ');
  await fs.writeFile(path.join(output, name + '.json'), JSON.stringify(result, null, 2) + '\n');
  // Full computed values live in JSON artifacts; concise logs remain readable.
  process.stdout.write('PURE_UI_RESULT:' + JSON.stringify({ ...result, captures: result.captures.map(({ name, screenshot, issues, darkSurfaces, outside, checkedText, checkedControls }) => ({ name, screenshot, issues, darkSurfaces, outside, checkedText, checkedControls })) }) + '\n');
  return result;
}

async function main() {
  if (!['chromium', 'webkit'].includes(engine)) throw new Error('PURE_UI_BROWSER must be chromium or webkit.');
  await fs.mkdir(output, { recursive: true });
  for (const filename of ['admin-orders.html', 'interac-invoice-admin.js', 'interac-invoice-admin.css']) await fs.access(path.join(servedRoot, filename));
  const ordersHTML = await fs.readFile(path.join(servedRoot, 'admin-orders.html'), 'utf8');
  if (!ordersHTML.includes('src="/interac-invoice-admin.js')) throw new Error('Build the production HTML before review: the actual Interac module is missing.');
  const swift = await fs.readFile(path.join(root, 'ios/PureStudio/StudioWebSession.swift'), 'utf8');
  const match = swift.match(/let script = """\n([\s\S]*?)\n        """/);
  if (!match) throw new Error('The native document-start script could not be located.');
  const nativeBootstrap = match[1].split('\n').map(line => line.replace(/^        /, '')).join('\n');
  const browser = await (engine === 'webkit' ? webkit : chromium).launch({ headless: true, ...(engine === 'chromium' ? { ...(process.env.PURE_CHROME_PATH ? { executablePath: process.env.PURE_CHROME_PATH } : {}), args: ['--no-sandbox', '--disable-dev-shm-usage'] } : {}) });
  const results = [];
  try {
    await checkAudit(browser);
    const selected = new Set((process.env.PURE_UI_CASES || '').split(',').filter(Boolean));
    const scenarios = [...cases, ...Object.keys(detailOrders).map(kind => ['order-' + kind, 'admin-orders.html', 'ADMIN', 'dark', kind])];
    // The native app keeps its light palette with either saved theme.
    scenarios.push(['order-paid-saved-light', 'admin-orders.html', 'ADMIN', 'light', 'paid']);
    for (const name of selected) assert.ok(scenarios.some(values => values[0] === name), 'Unknown mobile review case: ' + name);
    for (const values of scenarios) if (!selected.size || selected.has(values[0])) results.push(await runCase(browser, nativeBootstrap, ...values));
  }
  finally { await browser.close(); }
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2) + '\n');
  // This covers synthetic phone layout, not signed or authenticated iPhone use.
  if (results.some(result => result.failure)) process.exitCode = 1;
}
main().catch(error => { process.stdout.write('PURE_UI_RESULT:' + JSON.stringify({ fatal: String(error.message || error), synthetic: true }) + '\n'); process.exitCode = 1; });
