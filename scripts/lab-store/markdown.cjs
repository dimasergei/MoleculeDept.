'use strict';

// A plain text copy of every page, published beside it as .md. Assistants read
// the site to answer questions about it, and they mangle markup: tables lose
// their rows, prices end up glued to the next word. This gives them the same
// words with none of the markup, and each page links to its own copy.
const {origin} = require('../../config/brand.json');

const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'", mdash: '—', ndash: '–', hellip: '…', deg: '°', times: '×', middot: '·', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”'};
const text = value => value.replace(/&([a-z]+|#x?[0-9a-f]+);/gi, (whole, code) => {
  if (ENTITIES[code.toLowerCase()] !== undefined) return ENTITIES[code.toLowerCase()];
  if (/^#x/i.test(code)) return String.fromCodePoint(parseInt(code.slice(2), 16));
  if (/^#/.test(code)) return String.fromCodePoint(Number(code.slice(1)));
  return whole;
});
const squash = value => text(value.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
// A link is only useful to a reader that can follow it, so relative becomes whole.
const whole = href => (/^\/(?!\/)/.test(href) ? origin + href : href);

// Markup that carries no words: the art, the order form, the page's own menus.
const DROPPED = /<(script|style|svg|form|template|noscript|button|select)\b[^>]*>[\s\S]*?<\/\1>|<nav\b[^>]*>[\s\S]*?<\/nav>|<(input|img|source|track)\b[^>]*>/gi;

function inline(html) {
  return squash(html
    // A step with its own heading reads as one line: the heading, then the words.
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (all, level, inner) => '**' + squash(inner) + '.** ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (whole, tag, inner) => '**' + squash(inner) + '**')
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (all, tag, inner) => '*' + squash(inner) + '*')
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (all, inner) => '`' + squash(inner) + '`')
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (all, href, inner) => {
      const label = squash(inner);
      return label ? `[${label}](${whole(href)})` : '';
    })).replace(/\*\*\s*\*\*|\[\]\([^)]*\)/g, '').replace(/\s+([,.;:])/g, '$1').trim();
}

// One row of a table, as markdown. The header row brings the dashes with it.
const cells = row => [...row.matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map(cell => inline(cell[2]).replace(/\|/g, '\\|'));
function table(html) {
  const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(row => cells(row[1])).filter(row => row.length);
  if (!rows.length) return '';
  const head = /<th\b/i.test(html) ? rows[0] : rows[0].map(() => '');
  const rest = /<th\b/i.test(html) ? rows.slice(1) : rows;
  return ['| ' + head.join(' | ') + ' |', '| ' + head.map(() => '---').join(' | ') + ' |',
    ...rest.map(row => '| ' + row.join(' | ') + ' |')].join('\n');
}

// Everything that becomes its own block, in the order it appears on the page.
const BLOCKS = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>|<li\b[^>]*>([\s\S]*?)<\/li>|<dt\b[^>]*>([\s\S]*?)<\/dt>|<dd\b[^>]*>([\s\S]*?)<\/dd>|<(p|figcaption|blockquote|summary)\b[^>]*>([\s\S]*?)<\/\6>/gi;
function blocks(html) {
  const out = [];
  for (const match of html.matchAll(BLOCKS)) {
    const [, level, heading, item, term, definition, tag, paragraph] = match;
    if (heading !== undefined) out.push('#'.repeat(Number(level)) + ' ' + inline(heading));
    else if (item !== undefined) out.push('- ' + inline(item));
    else if (term !== undefined) out.push('**' + inline(term) + '**');
    else if (definition !== undefined) out.push(inline(definition));
    else if (paragraph !== undefined) out.push(tag === 'blockquote' ? '> ' + inline(paragraph) : inline(paragraph));
  }
  return out.filter(Boolean);
}

// The page as its reader would hear it read out: title, what it is, then the words.
function markdown({path, html}) {
  const main = /<main\b[^>]*>([\s\S]*)<\/main>/i.exec(html);
  if (!main) return '';
  // The document already carries both, written for this page; no need to pass them.
  const title = squash(/<title>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '').replace(/\s*\|\s*[^|]+$/, '');
  const description = squash(/<meta name="description" content="([^"]*)"/i.exec(html)?.[1] || '');
  // A table is taken out whole, so its cells are not also read as paragraphs.
  const body = main[1].replace(DROPPED, ' ').split(/(<table\b[^>]*>[\s\S]*?<\/table>)/gi)
    .flatMap(part => (/^<table\b/i.test(part) ? [table(part)] : blocks(part)));
  // The h1 is the title again on every page of this store, so it is not repeated.
  const first = body.findIndex(line => line.startsWith('# '));
  if (first >= 0) body.splice(first, 1);
  return [`# ${title}`, '', `${description}`, '', `Source: ${origin}${path === '/' ? '/' : path}`, '', ...body, ''].join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

module.exports = {markdown, inline, squash};
