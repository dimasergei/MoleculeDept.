'use strict';

// Small helpers every page uses.
const {name: store, origin} = require('../../config/brand.json');
const esc = value => String(value ?? '').replace(/[&<>"]/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[char]));
const list = values => values.length < 2 ? values.join('') : values.slice(0, -1).join(', ') + ' and ' + values.at(-1);
const day = (value, month = 'short') => new Date(value + 'T00:00:00Z').toLocaleDateString('en-US', {timeZone: 'UTC', month, day: 'numeric', year: 'numeric'});
const mass = (value, digits = 1) => value.toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits});
const formula = value => esc(value).replace(/\d+/g, '<sub>$&</sub>');
const id = heading => heading.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const outside = (label, href) => `<a href="${esc(href)}" rel="noopener" target="_blank">${esc(label)}</a>`;
// A table that scrolls inside its own box on a narrow screen instead of moving the page.
const table = (label, head, rows, className = '') => `<div class="lab-scroll${className && ' ' + className}" tabindex="0" role="region" aria-label="${esc(label)}"><table><thead><tr>${head.map(cell => cell ? `<th scope="col">${cell}</th>` : '<td></td>').join('')}</tr></thead><tbody>${rows.map(([first, ...rest]) => `<tr><th scope="row">${first}</th>${rest.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const crumbs = (path, name, parent) => ({'@type': 'BreadcrumbList', itemListElement: [['Home', '/'], ...(parent ? [parent] : []), [name, path]]
  .map(([label, href], index) => ({'@type': 'ListItem', position: index + 1, name: label, item: origin + href}))});
// The words of a page part without its markup, for the text files AI assistants read.
const plain = html => html.replace(/<(script|style|form)[\s\S]*?<\/\1>/g, '').replace(/<h2[^>]*>/g, '\n### ').replace(/<h3[^>]*>/g, '\n#### ').replace(/<li[^>]*>/g, '- ').replace(/<\/t[hd]><t[hd][^>]*>/g, ' | ')
  .replace(/<\/(?:p|h2|h3|li|tr|dt|dd|ol|ul)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
// A number stays with its unit, and a name or CAS number stays in one piece, when a line breaks.
const units = /(\d) (?=(?:mg|mL|mM|g\/mol|nm|kg|°[CF])(?!\w))/g, names = /\b(?:(?:BPC|TB|LL|GHK|AHK|MOTS|LC|ICP|Ac)-\w+|[CN]-termin(?:al|us)|tripeptide-\d|\d{2,7}-\d\d-\d)\b/g;
function tidy(html) {
  let raw = '';
  return html.split(/(<[^>]*>)/).map(part => {
    const tag = /^<(\/?)([a-z0-9]+)/i.exec(part);
    if (tag) {
      if (tag[1] && tag[2] === raw) raw = '';
      else if (!tag[1] && ['option', 'script', 'style', 'textarea'].includes(tag[2])) raw = tag[2];
      return part;
    }
    if (raw || !part.trim()) return part;
    const text = part.replace(units, '$1\u00a0');
    return text.replace(names, '').trim() ? text.replace(names, '<span class="lab-keep">$&</span>') : text;
  }).join('');
}
// A name that ends in a full stop closes its sentence, so "Molecule Dept." never takes a second one.
const once = text => text.replace(/\b(Dept|Inc|Ltd|Co|Corp)\.\.(?!\.)/g, '$1.');
module.exports = {once, store, origin, esc, list, day, mass, formula, id, outside, table, crumbs, plain, tidy};
