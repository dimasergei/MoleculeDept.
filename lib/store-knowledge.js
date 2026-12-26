'use strict';

// What the store really sells and says, read from the files the public pages are
// built from. The AI gets these lines and pages, and the wording checks read the
// same data, so a message can only quote a price or link a page that exists.
const brand = require('../config/brand.json');
const catalog = require('./catalog.json');
const scope = require('../config/storefront-scope.json');
const stock = require('../config/catalog-availability-20261209.json');
const coas = require('../data/supplier-coas.json');
const conversion = require('../config/conversion.json');
const { countryRates } = require('./delivery-options');
const { plain } = require('./marketing-wording');

const money = value => '$' + value.toFixed(2);
const byId = new Map(catalog.map(row => [row.id, row]));
const confirmed = new Set(stock.variants.map(row => row.product_id + '|' + row.size));
// The sizes on sale are the ones confirmed in stock, as on the storefront.
const onSale = row => (row?.variants || []).filter(size => confirmed.has(row.id + '|' + size.size) && (!size.stock_status || size.stock_status === 'in_stock'));
const label = size => size.split(' · ').at(-1).replace(/(\d)\s*(mg|mL)\b/g, '$1 $2');
// Capitals, a space or a dash make no difference to a name, and NAD+ is also written NAD. A name that
// opens with one letter, like B-12, is not read out of “plan B 12 months”.
const spelled = name => new RegExp('(?<![\\p{L}\\p{N}])' + name.split(/[^A-Za-z0-9+]+/).filter(Boolean).map((part, index, all) => part.replace(/\+/g, '\\+?') + (index === all.length - 1 ? '' : /^[a-z]$/i.test(part) ? '-?' : '[\\s-]?')).join('') + '(?![\\p{L}\\p{N}])', 'iu');
// Two volumes of Bac Water keep their own product IDs for checkout. The pages list them as sizes of one product.
const WATER = ['bac-3', 'bac-10'];
const ALSO = { epithalon: ['Epitalon'], 'bacteriostatic-water': ['Bacteriostatic Water'] };
const products = Object.values(scope.products).flat().filter(id => !WATER.includes(id) && byId.has(id)).map(id => {
  const row = byId.get(id), names = [id === 'mots-c' ? 'MOTS-c' : row.name, ...(ALSO[id] || [])];
  const sizes = [...(id === 'bacteriostatic-water' ? WATER.flatMap(part => onSale(byId.get(part)).slice(0, 1)) : []), ...(row.category === 'injectables' ? onSale(row) : row.variants)];
  return { id, name: names[0], names, url: brand.origin + '/product/' + id, sizes: sizes.map(size => ({ size: label(size.size), price: size.price })), named: names.map(spelled) };
}).filter(product => product.sizes.length);
const named = text => products.filter(product => product.named.some(name => name.test(text)));
// Catalogue products that are not on sale. Only names that cannot be mistaken for an everyday word are
// looked for: one with letters and digits, or one long word. The first word of a name is enough when it
// is that plain to see (CJC-1295, Melanotan). Otherwise the whole name is looked for (Thymosin Alpha-1).
const odd = (name, length) => /\d/.test(name) && /[a-z]/i.test(name) || new RegExp('^[a-z]{' + length + ',}$', 'i').test(name);
const gone = [...new Set(catalog.filter(row => row.category === 'injectables' && !products.some(product => product.id === row.id)).map(row => { const first = row.name.split(/[\s/]+/)[0]; return odd(first, 9) ? first : row.name; })
  .filter(name => odd(name, 8) && !named(name).length))].map(name => ({ name, named: spelled(name) }));
// Products a text presents as ours although we do not sell them. A name is fine where its own part of the
// sentence says no (“we do not carry Ipamorelin”, “but not that one”). A name that is only mentioned (“you
// asked about Ipamorelin”) is fine when the text says no somewhere. It is presented as ours where its part
// says that we have it, or lists it with a product of ours. “No problem” is not a no.
const SAYS_NO = /\b(?:not|no|never|none|neither|nor|cannot|unavailable)\b|n['’]t\b/i;
const OFFERS = /\b(?:have|has|got|carry|carries|sell|sells|stock|stocks|stocked|offer|offers|ship|ships|supply|supplies|available|order|buy|our)\b/i;
const clauses = text => String(text).replace(/\bno (?:problem|worries|doubt)\b/gi, '').split(/(?<=[.!?])\s+|[\n;]+|,?\s+(?:but|however|though|although|while|whereas)\b/i);
function notCarried(text) {
  const parts = clauses(text), no = parts.some(part => SAYS_NO.test(part));
  return gone.filter(row => parts.some(part => row.named.test(part) && !SAYS_NO.test(part) && (!no || OFFERS.test(part) || named(part).length))).map(row => row.name);
}

const reports = coas.reports.filter(row => products.some(product => product.id === row.product_id)).length;
const shipping = { price: money(countryRates('US').economy / 100), free_from: '$' + conversion.free_shipping_threshold_cents / 100 };
const title = product => product.name + (product.names[1] ? ' (also called ' + product.names.slice(1).join(', ') + ')' : '');
// Short lines of fact for the model. The return numbers are the ones in the refund policy.
const lines = [brand.name + ' sells these ' + products.length + ' products and nothing else. Prices are in US dollars for one unit.',
  ...products.map(product => title(product) + ': ' + product.sizes.map(row => row.size + ' ' + money(row.price)).join(', ') + '.'),
  reports + ' lab reports are public. They are supplier reports on supplier samples, with the laboratory, lot, purity and amount found, and they are matched to our vials by lot number. A few print no lot.',
  'Shipping costs ' + shipping.price + ' for an order and is free when the products come to ' + shipping.free_from + ' or more after discounts. We ship to US addresses only.',
  'Returns: an unused, unopened product in its original packaging can go back when the buyer asks within 7 days of receiving it, and the buyer pays the return shipping. A damaged or wrong order is replaced or refunded when the buyer emails ' + brand.support + ' within 48 hours of delivery. Opened products, and products bought with a promotional or partner code, cannot be refunded.',
  'Who can buy: US laboratories and businesses with an approved lab account, for laboratory research only. Buyers must be 21 or older. We decline personal use.'];
// The only pages a message may link to, each with what it is for.
const pages = [{ url: brand.origin + '/affiliates', purpose: 'The affiliate program: commission, customer discount, payouts and promotion rules.' },
  { url: brand.origin + '/lab-reports', purpose: 'Every public lab report, with the laboratory, lot, purity and amount found.' },
  { url: brand.origin + '/lab-accounts', purpose: 'Who can buy, and how to apply for a lab account.' },
  { url: brand.origin + '/shipping-policy', purpose: 'US shipping price, dispatch and tracking.' },
  { url: brand.origin + '/refund-policy', purpose: 'When a refund or replacement is available, and how a return is sent back.' },
  { url: brand.origin + '/peptides', purpose: 'All products with their sizes and prices.' },
  { url: brand.origin, purpose: 'The front page of the store.' },
  ...products.map(product => ({ url: product.url, purpose: product.name + ': what it is, its sizes and prices.' }))];

// Every address in a text: a full one, a bare site name with any ending, a number address, or one spelled out as
// “evil dot com”. The whole host is read, so nothing hides behind a name of ours. An email address or an @name is not one.
const MAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const mails = text => (plain(text).match(MAIL) || []).map(address => address.replace(/\.+$/, '').toLowerCase());
const REST = '(?::\\d+)?(?:[/?#\\\\][^\\s)>\\]]*)?';
const FULL = /\b[a-z][a-z0-9+.-]*:\/{1,}[^\s)>\]]+|(?<![\w.@-])www\.[^\s)>\]]+/gi;
const HOST = new RegExp('(?<![\\p{L}\\p{N}_-])((?:[\\p{L}\\p{N}_-]+\\.)+)(xn--[a-z0-9-]+|\\p{L}{2,})(?![\\p{L}\\p{N}_@-])' + REST + '|(?<![\\d.])\\d{1,3}(?:\\.\\d{1,3}){3}(?![\\d.]*\\d)' + REST, 'giu');
// Site endings, for the two places where a word after a full stop can be either: “a lab.The report” and “evil.Shop”.
const ENDINGS = new Set(('com net org info biz edu gov mil int xyz shop store online site website web tech app dev page link click club live life world today news blog media agency academy health healthcare fitness bio pharmacy clinic care doctor science lab labs supply supplies market markets marketplace group team company center zone space cloud digital solutions services support systems network host hosting email social video tube stream studio design art pro vip win bet casino fun game games top best cheap discount deals sale promo coupons gift gifts buy shopping boutique fashion beauty hair diet vet tax law finance money cash credit loans capital fund investments trade trading exchange global international earth africa asia london berlin paris nyc miami vegas tokyo wiki guide guru expert training coach school university education community foundation charity church events party tickets travel tours holiday hotel rentals homes house land estate properties construction build builders tools equipment parts auto cars bike energy solar green eco farm garden pet dog fish food pizza coffee bar pub wine beer restaurant kitchen recipes chat dating date sexy adult porn xxx sex icu cyou rest cfd sbs bond monster quest beauty skin makeup mom lol wtf ninja rocks cool pink red blue black gold plus zip mov foo dad phd prof tel mobi name jobs asia cat post aero coop museum onion').split(' '));
// Short words that open a sentence and are also the ending of some country.
const OPENERS = new Set('we us it in if no so to at my me be is as do by on or an am he hi go up of and'.split(' '));
const ABBREVIATION = /^(?:e\.g|i\.e|u\.s(?:\.a)?|a\.m|p\.m|ph\.d|no|vs|etc|approx)\.(?=\p{L}{2})/iu;
function isHost(match) {
  const [whole, front, end] = match; if (!front) return true;
  if (/[/?#\\:]/.test(whole) || /^xn--/i.test(end) || front.split('.').slice(1, -1).some(part => /^\p{Ll}{2}$/u.test(part) || ENDINGS.has(part.toLowerCase())) || !/^\p{Lu}/u.test(end)) return true;
  // One name, a full stop and a word with a capital: a missing space, unless the word is a site ending.
  const word = end.toLowerCase(), title = end.slice(1) !== end.slice(1).toUpperCase();
  return word.length === 2 ? !(title && OPENERS.has(word)) : ENDINGS.has(word);
}
const SPELLED = /(?:[\p{L}\p{N}-]+\s+(?:dot|punto|punkt|point)\s+)*[\p{L}\p{N}-]+(?:\s*[[({<]\s*(?:dot|punto|punkt|point|\.)\s*[\])}>]\s*(\p{L}{2,})|\s+(?:dot|punto|punkt|point)\s+(\p{L}{2,})|\s+\.\s?(\p{L}{2,})|\.\s(com|net|org|io|xyz))(?![\p{L}\p{N}])/giu;
function links(original) {
  const found = []; let text = plain(original);
  const take = (pattern, test = () => true) => { text = text.replace(pattern, (...args) => { const match = args.slice(0, args.findIndex(value => typeof value === 'number')); if (!test(match)) return match[0]; found.push(match[0].replace(/[.,;:!?'"’”*_]+$/, '')); return ' '; }); };
  take(FULL);
  text = text.replace(new RegExp(MAIL.source + '(?![\\w.-]*/)', 'g'), ' ').replace(/(?<![\w/])@[\w.-]+(?![\w/.-])/g, ' ');
  // “e.g.” and its like are taken off first, and what follows them is still read.
  text = text.replace(/(?<![\p{L}\p{N}_@./-])[\p{L}\p{N}_.-]+/gu, word => word.replace(ABBREVIATION, ' '));
  take(HOST, isHost); take(/\bmolecule[ -]?dept\.[\p{L}\p{N}]*\d[^\s)>\]]*/giu);
  take(SPELLED, ([whole, bracket, word, spaced, broken]) => Boolean(bracket || broken) || (word ? (ENDINGS.has(word.toLowerCase()) || word.length === 2) && !(OPENERS.has(word.toLowerCase()) && word.toLowerCase() !== 'me') : /^\p{Ll}/u.test(spaced) && (ENDINGS.has(spaced) || spaced.length === 2)));
  return found;
}
// One page however it is written: with or without https and www, or with a slash at the end. Anything added to it is another address.
const key = link => { try { const url = new URL(/^https?:\/\//i.test(link) ? link : 'https://' + link); return url.username || url.password || url.port || url.search || url.hash ? '' : url.hostname.replace(/^www\./, '') + url.pathname.replace(/\/+$/, ''); } catch { return ''; } };
const known = new Map(pages.map(page => [key(page.url), page]));
const pageOf = link => known.get(key(String(link))) || null;
const isPage = link => Boolean(pageOf(link));
// Money however it is written: $40, 40$, 40 dollars or USD 40.
const MONEY = /(?<![\d.,$])\d+(?:[.,]\d+)*\s?\$(?!\d)|\$\s?\d[\d,.]*\d|\$\s?\d|\b\d[\d,.]*\s?(?:dollars?|usd|bucks)\b|\busd\s?\d[\d,.]*\d|\busd\s?\d/gi;
// Sums and rates no price can be checked against: in another currency, or with the number written as a word.
const COUNT = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)';
const UNCHECKED = new RegExp('[€£¥]\\s?\\d[\\d,.]*|\\b\\d[\\d,.]*\\s?(?:[€£¥]|(?:euros?|eur|gbp|cad|aud)\\b)|\\b(?:eur|gbp|cad|aud)\\s?\\d[\\d,.]*|\\b' + COUNT + '(?:[\\s-]' + COUNT + ')*[\\s-](?:dollars?|bucks|euros?|percent|per cent)\\b', 'gi');
const amount = value => Number(String(value).replace(/[^\d.]/g, '').replace(/\.$/, ''));
const SHIPPING = /\b(?:shipping|ships?|shipped|delivery|postage)\b/i;
// The sizes a stretch of text names, written as the catalogue writes them: 10mg and 10 MG are “10 mg”.
const SIZE = /(?<![\d.,])(\d+)\s?(mg|ml|milligrams?|millilit(?:er|re)s?)\b(?!\s?\/)/gi;
const sizeOf = match => match[1] + ' ' + (/^mg|gram/i.test(match[2]) ? 'mg' : 'ml');
const sizesIn = text => [...text.matchAll(SIZE)].map(sizeOf);
// Sizes a text gives to a product of ours that is not sold in them. The product is the one named last before the
// size, or the one right after it (“10 mg of BPC-157”). A sentence that says no, or that tells what a laboratory
// found, names no size of ours.
function wrongSizes(text) {
  const found = []; let before = null;
  for (const part of String(text).split(/(?<=[.!?])\s+|\n+/)) {
    const spots = products.flatMap(product => product.named.flatMap(name => [...part.matchAll(new RegExp(name.source, 'giu'))].map(match => ({ product, at: match.index })))).sort((a, b) => a.at - b.at);
    const carried = /\b(?:it|its|sizes?|both|also comes?)\b/i.test(part) ? before : null, quiet = SAYS_NO.test(part) || /\b(?:found|measured|reports?|reported|amount|weigh\w*|averaged?|dissolv\w*|solution|solvent|mobile phase|inject\w*)\b/i.test(part);
    for (const match of quiet ? [] : part.matchAll(SIZE)) {
      const next = spots.find(spot => spot.at > match.index && /^\s*(?:(?:size|vials?)\s+)?(?:of\s+)?$/i.test(part.slice(match.index + match[0].length, spot.at)));
      const last = spots.findLast(spot => spot.at < match.index)?.product || carried || spots.find(spot => spot.at > match.index)?.product, about = next ? [next.product, last] : [last];
      if (about.some(Boolean) && !about.some(product => product?.sizes.some(size => sizesIn(size.size).includes(sizeOf(match))))) found.push({ size: match[0], name: (next?.product || last).name });
    }
    before = spots.at(-1)?.product || before;
  }
  return found;
}
// What a stretch of text is about: the products it names, and shipping when it says so.
const topics = text => [...named(text), ...(SHIPPING.test(text) ? [{ sizes: [shipping.price, shipping.free_from].map(value => ({ price: amount(value) })) }] : [])];
// A dollar amount is ours when it is a price of the product it is about, or the shipping price beside the
// word shipping. It is about what is named since the amount before it. When nothing is named there, it is
// about the same as that amount, and an amount that opens the text is about what is named after it.
// When a size stands right before or after the amount, the price has to be the price of such a size.
// at is where the amount stands in the text. loose leaves the sizes out, to tell a wrong size from a wrong price.
function priced(text, sum, at = String(text).indexOf(sum), loose = false) {
  const whole = String(text), stops = [...whole.matchAll(MONEY)].map(match => match.index), here = stops.indexOf(at);
  const part = index => whole.slice(index ? stops[index - 1] : 0, index < stops.length ? stops[index] : whole.length);
  let about = here < 0 ? topics(whole) : [];
  for (let index = here; index >= 0 && !about.length; index--) about = topics(part(index));
  for (let index = here + 1; here >= 0 && index <= stops.length && !about.length; index++) about = topics(part(index));
  // A sentence that names a product of its own is not read together with the sizes of the one before it.
  const own = piece => { const last = piece.split(/(?<=[.!?])\s+|\n+/).at(-1); return named(last).length ? last : piece; };
  const near = here < 0 || loose ? [] : [...sizesIn(own(part(here))), ...sizesIn(part(here + 1))];
  const fits = row => { const own = sizesIn(row.size || ''); return !own.length || !near.length || own.some(size => near.includes(size)); };
  return about.some(topic => topic.sizes.some(row => row.price === amount(sum) && fits(row)));
}
module.exports = { products, lines, wrongSizes, pages, reports, shipping, named, notCarried, links, mails, pageOf, isPage, priced, amount, MONEY, UNCHECKED };
