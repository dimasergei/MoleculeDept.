/* PURE Home — authenticated, read-only analytics from existing store records. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const app = $('home-app'), auth = window.PureAdminAuth;
  if (!app || !auth) return;
  const TIMEZONE = 'America/Toronto';
  const RANGES = new Set(['today', 'yesterday', '7d', '30d', '90d', 'month', 'year', 'custom']);
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const state = { data: null, chart: 'sales', active: false, busy: false, sequence: 0, controller: null, page: 1 };
  const icons = {
    chart: '<path d="M3 16h14M5 12l4-4 3 2 5-6"/>',
    box: '<path d="m3 6 7-3 7 3v9l-7 3-7-3zM3 6l7 3 7-3M10 9v9M6.5 4.5l7 3v3"/>',
    clock: '<circle cx="10" cy="10" r="7"/><path d="M10 6v4l3 2"/>',
    receipt: '<path d="M5 2h10v16l-2-1-3 1-3-1-2 1zM8 6h4M8 9h4M8 12h3"/>',
    vial: '<path d="M7 2h6v3H7zM8 5v2l-2 3v7a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-7l-2-3V5M6 11h8M8 14h4"/>'
  };
  const definitions = {
    total_sales: 'Gross sales minus discounts and attributable returns, plus shipping and taxes. Gift card issuance is excluded.',
    gross_sales: 'Recorded merchandise value before discounts, returns, shipping and taxes.',
    net_sales: 'Recorded merchandise sales after discounts and attributable merchandise returns.',
    paid_orders: 'Orders with recorded payment in the selected period. Test and duplicate records are excluded where identified.',
    average_order_value: 'Merchandise after discounts, before returns, divided by paid orders. Shipping and taxes are excluded.',
    customers: 'Identified customers with a paid order in the selected period.',
    returning_customer_rate: 'Percentage of identified purchasers with an earlier paid order in the available order history.',
    collections: 'Recorded payment collections minus recorded cash refunds. This is not a bank settlement balance.'
  };
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function svgEl(tag, attributes = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    return node;
  }
  function icon(name, className = '') {
    const span = el('span', className);
    span.setAttribute('aria-hidden', 'true');
    // Icons are fixed application assets; no record content is interpreted as HTML.
    span.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true">' + (icons[name] || icons.chart) + '</svg>';
    return span;
  }
  function finite(value) { return typeof value === 'number' && Number.isFinite(value); }
  function array(value) { return Array.isArray(value) ? value : []; }
  function currency() { return state.data?.currency || $('home-currency').value || 'USD'; }
  function money(value, code = currency(), compact = false) {
    if (!finite(value)) return '—';
    return new Intl.NumberFormat('en-CA', { style: 'currency', currency: /^[A-Z]{3}$/.test(code) ? code : 'USD', currencyDisplay: 'narrowSymbol', ...(compact ? { notation: 'compact', maximumFractionDigits: 1 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }).format(value / 100);
  }
  function number(value) { return finite(value) ? new Intl.NumberFormat('en-CA', { maximumFractionDigits: 0 }).format(value) : '—'; }
  function metric(key) { return state.data?.metrics?.[key] || { value: null, previous: null, change_percent: null, status: 'unavailable', reason: 'This metric is not available from the current store records.' }; }
  function metricValue(item) {
    if (!item || item.status === 'unavailable' || !finite(item.value)) return '—';
    if (item.unit === 'cents') return money(item.value);
    if (item.unit === 'percent') return new Intl.NumberFormat('en-CA', { maximumFractionDigits: 1 }).format(item.value) + '%';
    return number(item.value);
  }
  function readable(value) { return String(value || 'Unknown').replace(/[_-]+/g, ' ').replace(/^./, character => character.toUpperCase()); }
  function dateLabel(value, options = {}) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '—';
    const date = new Date(value + 'T12:00:00Z');
    if (!Number.isFinite(date.getTime())) return '—';
    return new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, month: 'short', day: 'numeric', ...options }).format(date);
  }
  function periodLabel(start, end) {
    if (!start || !end) return '';
    return start === end ? dateLabel(start, { year: 'numeric' }) : dateLabel(start) + ' – ' + dateLabel(end, { year: 'numeric' });
  }
  function today() {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const part = type => parts.find(item => item.type === type)?.value;
    return part('year') + '-' + part('month') + '-' + part('day');
  }
  function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
    const date = new Date(value + 'T12:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }
  function compareEnabled() { return $('home-compare').value !== 'none'; }
  function changeLabel(item) {
    if (!compareEnabled()) return { text: '', direction: '' };
    if (!item || item.status === 'unavailable' || !finite(item.value) || !finite(item.previous)) return { text: 'No comparison data', direction: '' };
    if (item.previous === 0 && item.value !== 0) return { text: 'No prior activity', direction: '' };
    const change = item.change_percent;
    if (!finite(change)) return { text: item.value === item.previous ? '0%' : 'No comparison data', direction: '' };
    const amount = new Intl.NumberFormat('en-CA', { maximumFractionDigits: 1 }).format(Math.abs(change));
    return { text: (change > 0 ? '↑ ' : change < 0 ? '↓ ' : '') + amount + '%', direction: change > 0 ? 'is-positive' : change < 0 ? 'is-negative' : '' };
  }
  function changeNode(item, badge = false) {
    const delta = changeLabel(item);
    const node = el('span', 'home-change' + (badge ? ' home-change-badge' : '') + (delta.direction ? ' ' + delta.direction : ''), delta.text);
    node.hidden = !delta.text;
    if (finite(item?.previous)) node.title = 'Previous period: ' + metricValue({ ...item, value: item.previous });
    return node;
  }
  function empty(container, title, description, name = 'chart') {
    const box = el('div', 'home-empty');
    box.append(icon(name, 'home-empty-icon'), el('strong', '', title), el('p', '', description));
    container.replaceChildren(box);
  }
  function tableEmpty(body, columns, title, description, name) {
    const row = el('tr'), cell = el('td');
    cell.colSpan = columns;
    empty(cell, title, description, name);
    row.append(cell); body.replaceChildren(row);
  }
  function statusBadge(status, label) {
    const text = String(status || '').toLowerCase();
    const variant = /^(paid|succeeded|complete|completed|delivered|shipped|settled|success)$/.test(text) ? ' is-success' : /(pending|processing|unpaid|awaiting|unfulfilled|requires)/.test(text) ? ' is-warning' : /(fail|cancel|disput|declin)/.test(text) ? ' is-danger' : '';
    return el('span', 'home-badge' + variant, label || readable(text));
  }
  function setBusy(value) {
    state.busy = value;
    $('home-loading').hidden = !value;
    $('home-results').hidden = value || !state.data;
    $('home-refresh').disabled = value;
    $('home-export').disabled = value || !state.data;
    $('home-export-transactions').disabled = value || !state.data?.transactions?.items?.length;
    app.setAttribute('aria-busy', String(value));
  }
  function renderMetrics() {
    const container = $('home-metrics'); container.replaceChildren();
    for (const [key, label] of [['total_sales', 'Revenue'], ['paid_orders', 'Orders'], ['average_order_value', 'AOV'], ['customers', 'Customers']]) {
      const item = metric(key), card = el('article', 'home-metric');
      const heading = el('h2', 'home-metric-label'), hint = el('abbr', '', label);
      hint.title = item.reason || definitions[key] || label;
      heading.append(hint);
      const value = el('strong', 'home-metric-value', metricValue(item));
      if (item.status === 'unavailable' || !finite(item.value)) value.setAttribute('aria-label', label + ': unavailable');
      const bottom = el('div', 'home-metric-bottom');
      if (item.status === 'unavailable' || !finite(item.value)) bottom.append(el('span', '', 'Data unavailable'));
      else if (compareEnabled()) {
        const delta = changeNode(item, true); bottom.append(delta);
        if (finite(item.change_percent)) bottom.append(el('span', 'home-sr-only', 'vs. previous period'));
      } else bottom.append(el('span', '', key === 'paid_orders' ? 'Recorded paid orders' : 'Selected period'));
      card.append(heading, value, bottom);
      if (item.status === 'partial') { const note = el('p', 'home-metric-partial', 'Partial data'); note.title = item.reason || 'Some records are missing the fields needed for this metric.'; card.append(note); }
      container.append(card);
    }
  }
  function renderChart() {
    const sales = state.chart === 'sales', currentMetric = metric(sales ? 'total_sales' : 'paid_orders');
    $('home-chart-sales').setAttribute('aria-pressed', String(sales));
    $('home-chart-orders').setAttribute('aria-pressed', String(!sales));
    $('home-trend-title').textContent = sales ? 'Revenue' : 'Orders over time';
    $('home-chart-value').textContent = metricValue(currentMetric);
    const delta = changeNode(currentMetric); delta.id = 'home-chart-change'; $('home-chart-change').replaceWith(delta);
    const range = state.data?.range || {};
    const selected = periodLabel(range.start, range.end), previous = periodLabel(range.previous_start, range.previous_end);
    $('home-chart-period').textContent = selected + (sales ? ' · ' + currency() : '');
    $('home-legend-current').textContent = selected || 'Selected period';
    $('home-legend-previous').textContent = previous || 'Previous period';
    $('home-previous-legend').hidden = !compareEnabled();
    const data = array(state.data?.daily).filter(row => validDate(row.date));
    const rows = $('home-chart-rows'); rows.replaceChildren();
    for (const item of data) {
      const row = el('tr');
      for (const text of [dateLabel(item.date), money(item.sales_cents), number(item.orders), dateLabel(item.previous_date), money(item.previous_sales_cents)]) row.append(el('td', '', text));
      rows.append(row);
    }
    if (!data.length) tableEmpty(rows, 5, 'No daily records', 'Daily figures appear when your store has recorded activity.');
    const chart = $('home-chart');
    if (currentMetric.status === 'unavailable') { empty(chart, 'This trend needs more data', currentMetric.reason || 'The store records do not contain enough information to calculate this metric.'); return; }
    const valueKey = sales ? 'sales_cents' : 'orders', previousKey = sales ? 'previous_sales_cents' : 'previous_orders';
    const currentValues = data.map(row => row[valueKey]);
    const previousValues = compareEnabled() ? data.map(row => row[previousKey]) : [];
    const available = [...currentValues, ...previousValues].filter(finite);
    if (!available.length || !available.some(value => value !== 0)) {
      empty(chart, sales ? 'Your next sale starts here' : 'Ready for your next order', 'No ' + (sales ? 'recorded sales' : 'paid orders') + ' in ' + (compareEnabled() ? 'these periods' : 'this period') + '. Change the date range to explore earlier activity.'); return;
    }
    const width = window.innerWidth <= 680 ? 340 : 540, height = 250, left = 56, right = 13, top = 15, bottom = 35;
    const plotWidth = width - left - right, plotHeight = height - top - bottom;
    const minimum = Math.min(0, ...available), maximum = Math.max(0, ...available);
    const span = maximum - minimum || 1;
    const low = minimum < 0 ? minimum - span * .09 : 0, high = maximum + span * .1;
    const x = index => left + (data.length < 2 ? plotWidth / 2 : index / (data.length - 1) * plotWidth);
    const y = value => top + (high - value) / (high - low || 1) * plotHeight;
    const svg = svgEl('svg', { viewBox: '0 0 ' + width + ' ' + height, role: 'img', 'aria-labelledby': 'home-chart-svg-title home-chart-svg-description' });
    const title = svgEl('title', { id: 'home-chart-svg-title' }); title.textContent = (sales ? 'Total sales' : 'Paid orders') + ' from ' + selected;
    const description = svgEl('desc', { id: 'home-chart-svg-description' }); description.textContent = (compareEnabled() ? 'The solid line shows the selected period and the dashed line shows the previous period. ' : '') + 'Exact daily figures are available in the chart data table below.';
    svg.append(title, description);
    const defs = svgEl('defs'), gradient = svgEl('linearGradient', { id: 'home-sales-fill', x1: '0', x2: '0', y1: '0', y2: '1' });
    gradient.append(svgEl('stop', { offset: '0%', 'stop-color': 'var(--home-teal)', 'stop-opacity': '.13' }), svgEl('stop', { offset: '100%', 'stop-color': 'var(--home-teal)', 'stop-opacity': '.015' }));
    defs.append(gradient); svg.append(defs);
    for (let index = 0; index <= 4; index++) {
      const value = low + (high - low) * index / 4, position = y(value);
      svg.append(svgEl('line', { x1: left, x2: width - right, y1: position, y2: position, class: 'home-chart-grid' }));
      const text = svgEl('text', { x: left - 10, y: position + 4, 'text-anchor': 'end', class: 'home-chart-axis' });
      text.textContent = sales ? money(value, currency(), true) : number(value); svg.append(text);
    }
    const axisIndices = [...new Set([0, Math.round((data.length - 1) / 3), Math.round(2 * (data.length - 1) / 3), data.length - 1])];
    for (const index of axisIndices) {
      const text = svgEl('text', { x: x(index), y: height - 7, 'text-anchor': index === 0 ? 'start' : index === data.length - 1 ? 'end' : 'middle', class: 'home-chart-axis' });
      text.textContent = dateLabel(data[index].date); svg.append(text);
    }
    function segments(values) {
      const parts = []; let part = [];
      values.forEach((value, index) => { if (finite(value)) part.push([x(index), y(value), index]); else if (part.length) { parts.push(part); part = []; } });
      if (part.length) parts.push(part); return parts;
    }
    if (compareEnabled()) for (const segment of segments(previousValues)) {
      svg.append(svgEl('path', { d: segment.map((point, index) => (index ? 'L' : 'M') + point[0].toFixed(2) + ',' + point[1].toFixed(2)).join(' '), class: 'home-chart-line-previous' }));
    }
    for (const segment of segments(currentValues)) {
      // Horizontal tangents pass through each real observation without overshooting it.
      const path = segment.map(([px, py], i) => {
        if (!i) return 'M' + px + ',' + py;
        const [lastX, lastY] = segment[i - 1], mid = (lastX + px) / 2;
        return 'C' + mid + ',' + lastY + ' ' + mid + ',' + py + ' ' + px + ',' + py;
      }).join(' ');
      if (segment.length > 1) svg.append(svgEl('path', { d: path + ' L' + segment.at(-1)[0].toFixed(2) + ',' + y(0).toFixed(2) + ' L' + segment[0][0].toFixed(2) + ',' + y(0).toFixed(2) + ' Z', fill: 'url(#home-sales-fill)' }));
      svg.append(svgEl('path', { d: path, class: 'home-chart-line' }));
      for (const point of segment) {
        const dot = svgEl('circle', { cx: point[0], cy: point[1], r: segment.length === 1 ? 4 : 2, class: 'home-chart-point' });
        const tooltip = svgEl('title'); tooltip.textContent = dateLabel(data[point[2]].date) + ': ' + (sales ? money(currentValues[point[2]]) + ' ' + currency() : number(currentValues[point[2]]) + ' orders'); dot.append(tooltip); svg.append(dot);
      }
    }
    chart.replaceChildren(svg);
  }
  function renderBreakdown() {
    const container = $('home-sales-breakdown'); container.replaceChildren();
    const fields = [['gross_sales', 'Gross sales'], ['discounts', 'Discounts'], ['returns', 'Returns'], ['net_sales', 'Net sales'], ['shipping', 'Shipping'], ['taxes', 'Taxes'], ['total_sales', 'Total sales']];
    for (const [key, label] of fields) {
      const item = metric(key), row = el('div', key === 'total_sales' ? 'home-breakdown-total' : '');
      const name = el('dt', '', label), value = el('dd', '', metricValue(['discounts', 'returns'].includes(key) && finite(item.value) ? { ...item, value: -Math.abs(item.value) || 0 } : item));
      name.title = item.reason || definitions[key] || label;
      if (item.status === 'partial') { name.append(el('span', 'home-badge', 'Partial')); value.title = item.reason || 'Only supported records are included.'; }
      if (item.status === 'unavailable') value.title = item.reason || 'Not available from current records.';
      row.append(name, value); container.append(row);
    }
    for (const [key, label] of [['collections', 'Payment collections'], ['refunds', 'Cash refunded'], ['store_credit_redemptions', 'Store credit used'], ['loyalty_redemptions', 'Loyalty used']]) {
      const item = state.data?.metrics?.[key];
      if (!item || (key !== 'collections' && item.value === 0)) continue;
      const row = el('div'), name = el('dt', '', label); name.title = item.reason || definitions[key] || label;
      row.append(name, el('dd', '', metricValue(item))); container.append(row);
    }
  }
  function renderTasks() {
    const container = $('home-tasks'); container.replaceChildren();
    for (const [key, label, name, href] of [['unfulfilled_orders', 'orders to fulfill', 'box', '/admin-orders.html'], ['pending_orders', 'orders awaiting payment', 'clock', '/admin-payments.html'], ['paid_orders', 'paid orders this period', 'receipt', '/admin-orders.html']]) {
      const item = metric(key), link = el('a', 'home-task'); link.href = href;
      const text = el('span', 'home-task-text'); text.append(el('strong', '', metricValue(item)), el('span', '', label));
      link.append(icon(name, 'home-task-icon'), text, el('span', 'home-task-arrow', '→'));
      link.setAttribute('aria-label', (finite(item.value) ? number(item.value) : 'Unavailable count of') + ' ' + label + '. Open ' + (key === 'pending_orders' ? 'Payments' : 'Orders'));
      if (item.reason) link.title = item.reason;
      container.append(link);
    }
  }
  function productThumbnail(product) {
    const fallback = icon('vial', 'home-product-icon');
    if (typeof PRODUCT_IMAGES === 'undefined' || !Object.hasOwn(PRODUCT_IMAGES, product.id)) return fallback;
    const variants = PRODUCT_IMAGES[product.id];
    const size = String(product.variant || '').toLowerCase().replaceAll(' ', '');
    const match = Object.keys(variants).find(key => key.toLowerCase().replaceAll(' ', '') === size);
    if (!match || !variants[match].startsWith('assets/products-pure/')) return fallback;
    const image = el('img', 'home-product-image');
    image.alt = ''; image.width = 36; image.height = 48;
    image.onerror = () => image.replaceWith(fallback);
    image.src = '/' + variants[match];
    return image;
  }
  function renderLeaders(products) {
    const leaders = $('home-leaders'), net = metric('net_sales');
    leaders.replaceChildren();
    if (!products.length) { empty(leaders, 'No product sales', 'Rankings appear when item sales are recorded.', 'box'); return; }
    for (const product of products.slice(0, 3)) {
      const row = el('div', 'home-leader'), text = el('div', 'home-product-copy');
      text.append(el('strong', '', product.name || 'Unnamed product'));
      if (product.variant) text.append(el('small', '', product.variant));
      const share = net.status === 'available' && net.value > 0 && product.status === 'available' && finite(product.sales_cents) && product.sales_cents >= 0 && product.sales_cents <= net.value;
      const amount = el('strong', '', share ? new Intl.NumberFormat('en-CA', { style: 'percent', maximumFractionDigits: 1 }).format(product.sales_cents / net.value) : money(product.sales_cents));
      const label = share ? 'Share of net sales' : 'Item sales';
      amount.title = label; amount.setAttribute('aria-label', label + ' ' + amount.textContent);
      row.append(productThumbnail(product), text, amount);
      leaders.append(row);
    }
  }
  function renderProducts() {
    const body = $('home-products'), products = array(state.data?.products); body.replaceChildren();
    renderLeaders(products);
    if (!products.length) { tableEmpty(body, 3, 'Your products will appear here', 'Products are ranked when item sales can be matched to paid orders.', 'box'); return; }
    for (const product of products.slice(0, 8)) {
      const row = el('tr'), name = el('td'), wrap = el('div', 'home-product-name'), copy = el('div', 'home-product-copy');
      copy.append(el('strong', '', product.name || 'Unnamed product'));
      if (product.variant) copy.append(el('small', '', product.variant));
      if (product.status && product.status !== 'available') { const note = el('small', '', product.status === 'partial' ? 'Partial item data' : 'Item sales unavailable'); if (product.reason) note.title = product.reason; copy.append(note); }
      wrap.append(productThumbnail(product), copy); name.append(wrap);
      row.append(name, el('td', '', number(product.units)), el('td', '', money(product.sales_cents))); body.append(row);
    }
  }
  function renderBars(id, data, emptyTitle, emptyDescription) {
    const container = $(id); container.replaceChildren();
    const rows = array(data).slice(0, 7);
    if (!rows.length) { empty(container, emptyTitle, emptyDescription, 'receipt'); return; }
    const maximum = Math.max(0, ...rows.map(row => finite(row.sales_cents) ? Math.abs(row.sales_cents) : 0));
    for (const row of rows) {
      const item = el('div'), label = el('div', 'home-bar-label');
      label.append(el('span', '', row.label || readable(row.id)), el('strong', '', money(row.sales_cents)));
      const track = el('div', 'home-bar-track'), fill = el('span', 'home-bar-fill');
      fill.style.width = (maximum && finite(row.sales_cents) ? Math.abs(row.sales_cents) / maximum * 100 : 0).toFixed(2) + '%';
      track.setAttribute('aria-hidden', 'true'); track.append(fill);
      item.append(label, track, el('span', 'home-bar-meta', number(row.orders) + (row.orders === 1 ? ' order' : ' orders'))); container.append(item);
    }
  }
  function renderOrderStatus() {
    const container = $('home-order-status'), rows = array(state.data?.order_status); container.replaceChildren();
    if (!rows.length) { empty(container, 'No order activity yet', 'Recorded order statuses will appear here.', 'box'); return; }
    for (const status of rows) { const row = el('div', 'home-order-row'); row.append(statusBadge(status.id, status.label), el('strong', '', number(status.count))); container.append(row); }
  }
  function renderAudience() {
    const container = $('home-audience'); container.replaceChildren();
    for (const [key, label] of [['returning_customer_rate', 'Returning customer rate'], ['returning_customers', 'Returning customers'], ['sessions', 'Store sessions'], ['conversion_rate', 'Conversion rate']]) {
      const item = metric(key), node = el('div', 'home-audience-item');
      node.append(el('span', '', label), el('strong', '', metricValue(item)));
      const unavailable = item.status === 'unavailable' || !finite(item.value);
      const detail = el('small', '', unavailable ? (key === 'sessions' || key === 'conversion_rate' ? 'Tracking data unavailable' : 'Customer data unavailable') : item.status === 'partial' ? 'Partial history' : key === 'returning_customers' ? 'Based on available order history' : 'Selected period');
      detail.title = item.reason || definitions[key] || ''; node.append(detail);
      if (key === 'returning_customer_rate') node.append(changeNode(item));
      container.append(node);
    }
  }
  function orderHref(value) {
    if (typeof value !== 'string' || !/^\/admin-(?:orders|payments)(?:\.html)?(?:\?|#|$)/.test(value) || value.startsWith('//')) return null;
    try { const url = new URL(value, location.origin); return url.origin === location.origin ? url.pathname + url.search + url.hash : null; } catch { return null; }
  }
  function renderTransactions() {
    const transactions = state.data?.transactions || {}, items = array(transactions.items), body = $('home-transactions'); body.replaceChildren();
    for (const item of items) {
      const row = el('tr'), reference = el('td'), href = orderHref(item.order_href);
      const name = el(href ? 'a' : 'span', 'home-order-reference', item.order_number || item.id || 'Payment record');
      if (href) name.href = href;
      reference.append(name);
      const date = el('td', 'home-transaction-date'), stamp = new Date(item.occurred_at);
      if (item.occurred_at && Number.isFinite(stamp.getTime())) {
        date.append(el('span', '', new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, month: 'short', day: 'numeric', year: 'numeric' }).format(stamp)));
        date.append(el('span', 'home-transaction-time', new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, hour: 'numeric', minute: '2-digit' }).format(stamp)));
      } else date.textContent = 'Date unavailable';
      const status = el('td'); status.append(statusBadge(item.status));
      const amount = el('td', finite(item.amount_cents) && item.amount_cents < 0 ? 'home-amount-negative' : '', money(item.amount_cents, item.currency || currency()));
      amount.append(el('span', 'home-transaction-time', item.currency || currency()));
      row.append(reference, date, el('td', '', readable(item.type)), status, el('td', '', readable(item.provider)), amount); body.append(row);
    }
    if (!items.length) tableEmpty(body, 6, 'No transactions in this period', 'Recorded payments, refunds and payment activity will appear here. Try another date range.', 'receipt');
    const page = Number.isSafeInteger(transactions.page) && transactions.page > 0 ? transactions.page : 1;
    const size = Number.isSafeInteger(transactions.page_size) && transactions.page_size > 0 ? transactions.page_size : items.length;
    const total = Number.isSafeInteger(transactions.total) && transactions.total >= 0 ? transactions.total : items.length;
    state.page = page;
    $('home-transaction-count').textContent = total ? 'Showing ' + number((page - 1) * size + 1) + '–' + number(Math.min((page - 1) * size + items.length, total)) + ' of ' + number(total) + ' transactions' : 'No transactions';
    $('home-transactions-previous').disabled = page <= 1;
    $('home-transactions-next').disabled = transactions.has_next !== true;
    $('home-export-transactions').disabled = !items.length;
    $('home-transactions-description').textContent = 'Payments, refunds and recorded payment activity · ' + currency();
    $('home-settlement-note').textContent = state.data?.settlements?.reason || 'This ledger reflects recorded payment activity. For payouts, fees and reconciliation, open Payments.';
  }
  function settlementTable(headers, label) {
    const scroll = el('div', 'home-table-scroll'); scroll.tabIndex = 0; scroll.setAttribute('role', 'region'); scroll.setAttribute('aria-label', label);
    const table = el('table', 'home-table'), head = el('thead'), row = el('tr'), body = el('tbody');
    for (const name of headers) { const cell = el('th', '', name); cell.scope = 'col'; row.append(cell); }
    head.append(row); table.append(head, body); scroll.append(table); return { scroll, body };
  }
  function renderSettlements() {
    const snapshot = state.data?.settlements || {}, balances = snapshot.balances || {}, payouts = snapshot.payouts || {};
    const account = snapshot.account || {}, asOf = new Date(snapshot.as_of);
    const identity = ['Configured Stripe account', account.business_name, account.id].filter(Boolean);
    if (snapshot.as_of && Number.isFinite(asOf.getTime())) identity.push('As of ' + new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(asOf));
    $('home-settlements-identity').textContent = account.id || account.business_name ? identity.join(' · ') : snapshot.status === 'available' || snapshot.status === 'partial' ? 'Stripe · live account data' : 'Stripe · account snapshot unavailable';
    $('home-settlements-status').textContent = snapshot.reason || (snapshot.status === 'available' ? 'Read-only account snapshot. Balances and payouts are separate from order sales and are shown in their original currencies.' : 'Stripe account data is unavailable. Your order analytics remain available above.');
    $('home-settlements-content').hidden = snapshot.status !== 'available' && snapshot.status !== 'partial';
    $('home-stripe-balances').replaceChildren(); $('home-stripe-payouts').replaceChildren(); $('home-payouts-scope').textContent = '';
    if ($('home-settlements-content').hidden) return;
    if (balances.status === 'available') {
      const available = new Map(array(balances.available).filter(item => /^[A-Z]{3}$/.test(item.currency || '')).map(item => [item.currency, item.amount_cents]));
      const pending = new Map(array(balances.pending).filter(item => /^[A-Z]{3}$/.test(item.currency || '')).map(item => [item.currency, item.amount_cents]));
      const currencies = [...new Set([...available.keys(), ...pending.keys()])].sort();
      if (!currencies.length) empty($('home-stripe-balances'), 'No balance entries returned', 'Stripe returned no current currency balances.', 'receipt');
      else {
        const table = settlementTable(['Currency', 'Available', 'Pending'], 'Current Stripe balances by currency');
        for (const code of currencies) { const row = el('tr'); row.append(el('td', '', code), el('td', '', money(available.get(code), code)), el('td', '', money(pending.get(code), code))); table.body.append(row); }
        $('home-stripe-balances').append(table.scroll);
      }
    } else empty($('home-stripe-balances'), 'Balances unavailable', balances.reason || 'The connected account did not return balance data.', 'receipt');
    if (payouts.status === 'available') {
      const items = array(payouts.items).slice(0, 25);
      if (!items.length) empty($('home-stripe-payouts'), 'No payouts returned', 'Stripe returned no payouts for the configured account.', 'receipt');
      else {
        const table = settlementTable(['Arrival', 'Amount', 'Currency', 'Status'], 'Latest Stripe payouts; scroll to see all returned records');
        for (const item of items) {
          const rawDate = typeof item.arrival_date === 'string' ? item.arrival_date : '', date = rawDate.slice(0, 10);
          const row = el('tr'), status = el('td'); status.append(statusBadge(item.status));
          row.append(el('td', '', validDate(date) ? dateLabel(date, { year: 'numeric' }) : 'Not recorded'), el('td', '', money(item.amount_cents, item.currency)), el('td', '', item.currency || '—'), status); table.body.append(row);
        }
        $('home-stripe-payouts').append(table.scroll);
      }
      $('home-payouts-scope').textContent = 'Latest ' + number(items.length) + ' returned payouts, up to 25. Arrival dates are reported by Stripe.' + (payouts.has_more ? ' More payouts are available in Stripe.' : '') + ' This is not a payout total for the selected sales period.';
    } else empty($('home-stripe-payouts'), 'Payouts unavailable', payouts.reason || 'The connected account did not return payout data.', 'receipt');
  }
  function renderQuality() {
    const quality = state.data?.quality || {}, notes = array(quality.notes).map(note => typeof note === 'string' ? note : note?.message || note?.reason || '').filter(Boolean);
    $('home-quality').hidden = quality.complete !== false;
    $('home-quality-summary').textContent = quality.complete === false ? 'The available records are shown below. Missing figures stay unavailable, and partial figures are marked.' : 'Review the calculation notes for the selected period.';
    const list = $('home-quality-notes'), footerNotes = $('home-data-notes'); list.replaceChildren(); footerNotes.replaceChildren();
    for (const note of notes) { list.append(el('li', '', note)); footerNotes.append(el('li', '', note)); }
    if (!notes.length) list.append(el('li', '', 'Some records do not contain every field needed to calculate all metrics.'));
    const excluded = quality.excluded || {}, labels = { test: 'test', unpaid: 'unpaid', templates: 'template', duplicates: 'duplicate' };
    const counts = Object.entries(labels).filter(([key]) => finite(excluded[key]) && excluded[key] > 0).map(([key, label]) => number(excluded[key]) + ' ' + label);
    $('home-exclusion-note').textContent = counts.length ? 'Excluded from sales in this report: ' + counts.join(', ') + ' records.' : '';
    $('home-exclusion-note').hidden = !counts.length;
    $('home-source-note').textContent = 'Connected to your order and payment records.';
  }
  function render() {
    const data = state.data; if (!data) return;
    const range = data.range || {};
    $('home-period-label').textContent = periodLabel(range.start, range.end) + (compareEnabled() && range.previous_start ? ' · compared with ' + periodLabel(range.previous_start, range.previous_end) : '') + ' · ' + currency();
    const generated = new Date(data.generated_at);
    $('home-updated').textContent = Number.isFinite(generated.getTime()) ? 'Updated ' + new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, hour: 'numeric', minute: '2-digit' }).format(generated) : '';
    const availableCurrencies = [...new Set(['USD', 'CAD', ...array(data.currencies).filter(value => typeof value === 'string' && /^[A-Z]{3}$/.test(value))])];
    const picker = $('home-currency'); picker.replaceChildren();
    for (const code of availableCurrencies) { const option = el('option', '', code); option.value = code; picker.append(option); }
    picker.value = /^[A-Z]{3}$/.test(data.currency || '') ? data.currency : 'USD';
    renderQuality(); renderMetrics(); renderChart(); renderBreakdown(); renderTasks(); renderProducts();
    renderBars('home-channels', data.channels, 'No channel sales yet', 'Order sources will appear as paid orders are recorded.');
    renderBars('home-payment-methods', data.payment_methods, 'No payment methods yet', 'Payment methods will appear with recorded paid orders.');
    renderOrderStatus(); renderAudience(); renderTransactions(); renderSettlements();
  }
  function query(page = 1) {
    const range = $('home-range').value, code = $('home-currency').value;
    if (!RANGES.has(range)) throw new Error('Choose a valid date range.');
    if (!/^[A-Z]{3}$/.test(code)) throw new Error('Choose a valid currency.');
    const params = new URLSearchParams({ view: 'home-analytics', range, currency: code, compare: $('home-compare').value, transaction_page: String(page) });
    if (range === 'custom') {
      const start = $('home-start').value, end = $('home-end').value;
      if (!validDate(start) || !validDate(end)) throw new Error('Choose a valid start and end date.');
      if (start > end) throw new Error('The start date must be on or before the end date.');
      if (end > today()) throw new Error('Choose an end date no later than today in Toronto.');
      if (start < '2000-01-01') throw new Error('Choose a start date on or after January 1, 2000.');
      if ((Date.parse(end + 'T12:00:00Z') - Date.parse(start + 'T12:00:00Z')) / 86400000 + 1 > 366) throw new Error('Choose a reporting range of 366 days or fewer.');
      params.set('start', start); params.set('end', end);
    }
    return params;
  }
  async function load(page = 1) {
    if (!state.active || !auth.authenticated || auth.role !== 'ADMIN') return;
    let params;
    try { params = query(page); }
    catch (error) { $('home-error-message').textContent = error.message; $('home-error').hidden = false; return; }
    state.controller?.abort(); state.controller = new AbortController();
    const controller = state.controller, sequence = ++state.sequence;
    $('home-error').hidden = true;
    $('home-status').textContent = 'Loading store analytics.';
    setBusy(true);
    let timer = window.setTimeout(() => controller.abort(), 25000);
    try {
      const response = await auth.fetch('/api/admin-orders?' + params.toString(), { method: 'GET', cache: 'no-store', signal: controller.signal });
      const data = await response.json().catch(() => ({}));
      if (sequence !== state.sequence || !state.active || !auth.authenticated || auth.role !== 'ADMIN') return;
      if (!response.ok) throw new Error(data.error || (response.status === 403 ? 'An administrator account is required to view store analytics.' : 'Your store analytics are temporarily unavailable. Please try again.'));
      if (!data || data.version !== 1 || !data.metrics || !data.range || !/^[A-Z]{3}$/.test(data.currency || '')) throw new Error('The analytics response could not be read. Refresh to try again.');
      state.data = data; render();
      $('home-status').textContent = 'Store analytics loaded for ' + periodLabel(data.range.start, data.range.end) + ', ' + data.currency + '.';
    } catch (error) {
      if (sequence !== state.sequence || !state.active) return;
      state.data = null;
      $('home-updated').textContent = '';
      $('home-error-message').textContent = error.name === 'AbortError' ? 'The request took too long. Check your connection and try again.' : error.message;
      $('home-error').hidden = false;
      $('home-status').textContent = 'Store analytics could not be loaded.';
    } finally {
      window.clearTimeout(timer);
      if (sequence === state.sequence) { state.controller = null; setBusy(false); }
    }
  }
  function clear() {
    state.sequence++; state.controller?.abort(); state.controller = null;
    state.data = null; state.active = false; state.page = 1;
    $('home-results').hidden = true; $('home-loading').hidden = true; $('home-error').hidden = true;
    for (const id of ['home-metrics', 'home-chart', 'home-chart-rows', 'home-sales-breakdown', 'home-tasks', 'home-leaders', 'home-products', 'home-channels', 'home-payment-methods', 'home-order-status', 'home-audience', 'home-transactions', 'home-quality-notes', 'home-data-notes', 'home-stripe-balances', 'home-stripe-payouts']) $(id).replaceChildren();
    for (const id of ['home-updated', 'home-status', 'home-chart-value', 'home-chart-change', 'home-chart-period', 'home-legend-current', 'home-legend-previous', 'home-period-label', 'home-transaction-count', 'home-source-note', 'home-quality-summary', 'home-exclusion-note', 'home-settlement-note', 'home-settlements-identity', 'home-settlements-status', 'home-payouts-scope']) $(id).textContent = '';
    $('home-export').disabled = true; $('home-export-transactions').disabled = true;
    app.hidden = true; $('mk-login').hidden = false; app.setAttribute('aria-busy', 'false');
  }
  async function open() {
    if (!auth.authenticated || auth.role !== 'ADMIN') { clear(); return; }
    if (state.active) return;
    state.active = true; $('mk-login').hidden = true; app.hidden = false;
    await load();
  }
  function csvCell(value) {
    if (value === undefined || value === null) return '""';
    let text = String(value);
    // Prevent spreadsheet formula injection from product names and record identifiers.
    if (typeof value === 'string' && /^[\s]*[=+\-@\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }
  function saveCSV(rows, suffix) {
    if (!state.data || !state.active || !auth.authenticated || auth.role !== 'ADMIN') return;
    const blob = new Blob(['\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob), link = el('a');
    const range = state.data.range;
    link.href = url; link.download = 'PURE-' + suffix + '-' + range.start + '-to-' + range.end + '-' + currency() + '.csv';
    document.body.append(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    $('home-status').textContent = 'CSV export prepared.';
  }
  function transactionCSV() {
    const data = state.data;
    if (!data) return [];
    const rows = [['PURE transaction export'], ['Date range', data.range.start, data.range.end], ['Currency', currency()], ['Timezone', TIMEZONE], ['Page', data.transactions?.page || 1], ['Scope', 'Only the transactions loaded on this page.'], [], ['Reference', 'Date', 'Type', 'Status', 'Method', 'Currency', 'Amount', 'Source']];
    for (const item of array(data.transactions?.items)) rows.push([item.order_number || item.id, item.occurred_at, item.type, item.status, item.provider, item.currency, finite(item.amount_cents) ? item.amount_cents / 100 : '', item.source]);
    return rows;
  }
  function exportReport() {
    const data = state.data; if (!data) return;
    const rows = [['PURE store analytics'], ['Date range', data.range.start, data.range.end], ['Previous period', data.range.previous_start, data.range.previous_end], ['Currency', currency()], ['Timezone', TIMEZONE], ['Generated at', data.generated_at], [], ['Metric', 'Current', 'Previous', 'Change percent', 'Unit', 'Status', 'Notes']];
    for (const [key, item] of Object.entries(data.metrics)) rows.push([readable(key), finite(item.value) ? (item.unit === 'cents' ? item.value / 100 : item.value) : '', finite(item.previous) ? (item.unit === 'cents' ? item.previous / 100 : item.previous) : '', item.change_percent, item.unit === 'cents' ? currency() : item.unit, item.status, item.reason || '']);
    rows.push([], ['Daily activity'], ['Date', 'Total sales', 'Orders', 'Previous date', 'Previous total sales', 'Previous orders']);
    for (const item of array(data.daily)) rows.push([item.date, finite(item.sales_cents) ? item.sales_cents / 100 : '', item.orders, item.previous_date, finite(item.previous_sales_cents) ? item.previous_sales_cents / 100 : '', item.previous_orders]);
    rows.push([], ['Products'], ['Product', 'Variant', 'Units', 'Item sales', 'Status']);
    for (const item of array(data.products)) rows.push([item.name, item.variant, item.units, finite(item.sales_cents) ? item.sales_cents / 100 : '', item.status]);
    for (const [title, items] of [['Channels', data.channels], ['Payment methods', data.payment_methods]]) {
      rows.push([], [title], ['Name', 'Orders', 'Sales']);
      for (const item of array(items)) rows.push([item.label || item.id, item.orders, finite(item.sales_cents) ? item.sales_cents / 100 : '']);
    }
    rows.push([], ['Order statuses'], ['Status', 'Count']);
    for (const item of array(data.order_status)) rows.push([item.label || item.id, item.count]);
    rows.push([], ...transactionCSV(), [], ['Data notes']);
    for (const note of array(data.quality?.notes)) rows.push([typeof note === 'string' ? note : note?.message || note?.reason || '']);
    saveCSV(rows, 'analytics');
  }
  const reportOptions = app.querySelector('.home-report-options');
  document.addEventListener('pointerdown', event => {
    if (reportOptions.open && !reportOptions.contains(event.target)) reportOptions.open = false;
  });
  reportOptions.addEventListener('keydown', event => {
    if (event.key === 'Escape' && reportOptions.open) {
      reportOptions.open = false;
      reportOptions.querySelector('summary').focus();
    }
  });
  $('home-range').addEventListener('change', () => {
    const custom = $('home-range').value === 'custom'; $('home-custom-dates').hidden = !custom;
    if (custom) { $('home-start').focus(); return; }
    void load();
  });
  $('home-currency').addEventListener('change', () => { void load(); });
  $('home-compare').addEventListener('change', () => { if (state.data && !state.busy) render(); });
  $('home-filters').addEventListener('submit', event => { event.preventDefault(); void load(); });
  $('home-refresh').addEventListener('click', () => { void load(state.page); });
  $('home-retry').addEventListener('click', () => { void load(); });
  $('home-chart-sales').addEventListener('click', () => { state.chart = 'sales'; if (state.data) renderChart(); });
  $('home-chart-orders').addEventListener('click', () => { state.chart = 'orders'; if (state.data) renderChart(); });
  $('home-export').addEventListener('click', exportReport);
  $('home-export-transactions').addEventListener('click', () => saveCSV(transactionCSV(), 'transactions-page-' + state.page));
  $('home-transactions-previous').addEventListener('click', () => { if (!state.busy && state.page > 1) void load(state.page - 1); });
  $('home-transactions-next').addEventListener('click', () => { if (!state.busy && state.data?.transactions?.has_next) void load(state.page + 1); });
  $('home-logout').addEventListener('click', async () => {
    try { await auth.logout(); clear(); }
    catch (error) { $('home-error-message').textContent = error.message; $('home-error').hidden = false; }
  });
  window.addEventListener('pure-admin-auth-change', event => {
    if (!event.detail?.authenticated || event.detail.role !== 'ADMIN') clear();
    else if (!state.active) void open();
  });
  const currentDate = today(), initialStart = new Date(currentDate + 'T12:00:00Z'); initialStart.setUTCDate(initialStart.getUTCDate() - 29);
  $('home-start').value = initialStart.toISOString().slice(0, 10); $('home-end').value = currentDate;
  $('home-start').min = $('home-end').min = '2000-01-01'; $('home-start').max = $('home-end').max = currentDate;
  auth.bindForm({ form: $('mk-login-form'), heading: $('mk-login-heading'), description: $('mk-login-description'), status: $('mk-login-status'), error: $('mk-login-error'), workspace: 'home', onAuthenticated: open });
})();
