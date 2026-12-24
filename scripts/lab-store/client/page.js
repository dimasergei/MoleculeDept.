// Helpers shared by the account, order, payment and monthly order pages.
import {creditHeaders} from '../../../nextzy-app/lib/checkout';
import {products} from './products';

export const one = selector => document.querySelector(selector);
export const element = (name, text, className) => Object.assign(document.createElement(name), {textContent: text ?? '', className: className ?? ''});
// A text target is an address. A function runs when the button is pressed.
export function action(label, target, plain) {
  const node = element(typeof target === 'string' ? 'a' : 'button', label, plain ? 'lab-button lab-plain' : 'lab-button');
  if (typeof target === 'string') node.href = target;
  else Object.assign(node, {type: 'button', onclick: target});
  return node;
}
export const money = (cents, currency = 'USD') => new Intl.NumberFormat('en-US', {style: 'currency', currency}).format(cents / 100).replace('-', '−');
export const day = (value, options) => new Date(value).toLocaleDateString('en-US', {month: 'long', day: 'numeric', year: 'numeric', ...options});

const variant = line => products.find(item => item.id === line.id)?.variants.find(row => row.size === line.size);
export const size = line => variant(line)?.sizeLabel || line.size;
export function photo(line) {
  const frame = element('span', '', 'lab-thumb'), known = variant(line);
  if (known) frame.append(Object.assign(document.createElement('img'), {src: known.image.replace(/\.webp$/, '-s.webp'), alt: '', width: 160, height: 320}));
  return frame;
}

// One request to this store in the customer's name.
export async function signedRequest(address, body, problem) {
  const response = await fetch(address, {
    method: body ? 'POST' : 'GET', cache: 'no-store', credentials: 'same-origin',
    headers: {...await creditHeaders(), ...(body ? {'Content-Type': 'application/json'} : {})}, ...(body ? {body: JSON.stringify(body)} : {})
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw Object.assign(Error(result?.error || problem), {status: response.status});
  return result;
}

// The order summary beside a payment or an order.
export function showSummary(box, {name, lines, amounts, total, currency}) {
  box.querySelector('p').textContent = name;
  box.querySelector('ul').replaceChildren(...lines.map(line => {
    const item = element('li'), text = element('div');
    text.append(element('strong', line.name), element('span', size(line) + ', quantity ' + line.qty));
    item.append(photo(line), text, element('span', line.cents ? money(line.cents, currency) : line.cents === 0 ? 'Free' : ''));
    return item;
  }));
  const shown = amounts.filter(([label, cents]) => Number.isSafeInteger(cents) && (cents || ['Subtotal', 'Shipping', 'Tax'].includes(label)));
  box.querySelector('dl').replaceChildren(...[...shown, ['Total', total]].map(([label, cents]) => {
    const row = element('div');
    row.append(element('dt', label), element('dd', money(cents, currency)));
    return row;
  }));
  box.hidden = false;
}
