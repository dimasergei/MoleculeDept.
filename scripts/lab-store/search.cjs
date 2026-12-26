'use strict';

// The files search engines and AI assistants read: sitemap, crawl rules, a plain
// text summary, and the key that lets us announce changed pages to Bing and others.
const fs = require('node:fs');
const path = require('node:path');
const {name: store, origin, support, indexNowKey} = require('../../config/brand.json');
const {savingsText} = require('./pages.cjs');
const {postal, operator} = require('../../lib/lab-shell.cjs');
const {fullName} = require('./parts.cjs');
const {about} = require('./facts.cjs');
const {guides} = require('./reference.cjs');
const dates = require('./dates.cjs');

const xml = value => value.replace(/[&<>]/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'}[char]));
const sitemap = listed => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${listed.map(route => `  <url><loc>${xml(origin + route)}</loc><lastmod>${dates.seen[route][1]}</lastmod></url>`).join('\n')}
</urlset>
`;

// The pictures live in their own sitemap. A crawler that wants the pages reads
// a shorter file, and one that wants the images is told where they are.
const imageMap = listed => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${listed.map(route => /^\/product\/(.+)$/.exec(route)?.[1]).map((id, index) => [id, listed[index]])
    .filter(([id]) => id)
    .map(([id, route]) => `  <url><loc>${xml(origin + route)}</loc><image:image><image:loc>${origin}/assets/lab-store/square/${id}.jpg</image:loc></image:image></url>`).join('\n')}
</urlset>
`;

// Pages for one customer say "noindex" themselves, and a crawler has to open them to read that.
// The assistants are named as well. The rule above already allows them, but a
// reader that looks for its own name should find it, and the plain text copy
// of every page is at the same address with .md on the end.
const READERS = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-User', 'Claude-SearchBot', 'PerplexityBot', 'Perplexity-User',
  'Google-Extended', 'Applebot-Extended', 'Amazonbot', 'DuckAssistBot', 'CCBot', 'meta-externalagent', 'cohere-ai', 'YouBot'];
const robots = `User-agent: *
Disallow: /api/

${READERS.map(reader => `User-agent: ${reader}`).join('\n')}
Allow: /
Disallow: /api/

Sitemap: ${origin}/sitemap.xml
Sitemap: ${origin}/sitemap-images.xml
`;

const found = report => [report.purity.length ? 'purity ' + report.purity.join('% and ') + '%' : '', report.content.length ? 'amount found ' + report.content.join(' mg and ') + ' mg' : ''].filter(Boolean).join(', ');
function identity(item) {
  const facts = about(item);
  // For a solution the number and formula on file belong to what is dissolved in it.
  if (facts.of) return `Also called ${facts.also.join(', ')}; ${facts.of} has CAS ${facts.cas} and formula ${facts.formula}`;
  return [facts.also.length ? 'Also called ' + facts.also.join(', ') : '', `CAS ${facts.cas}`, facts.formula ? 'formula ' + facts.formula : '',
    facts.mass ? `average mass ${facts.mass.toFixed(1)} g/mol` : '', facts.sequence ? 'sequence ' + facts.sequence : ''].filter(Boolean).join('; ');
}
function summary({products, reports}) {
  const line = item => `- [${fullName(item)}](${origin}/product/${item.id}): ${item.description} ${identity(item)}. Sizes and prices: ${item.variants.map(variant => `${variant.sizeLabel} $${variant.priceUSD.toFixed(2)}`).join(', ')}.`;
  return `# ${store}

> ${store} (${new URL(origin).host}) sells research peptides and laboratory solutions in vials to approved laboratories and businesses in the United States. Laboratory research only. Not for human or animal use.

Buyers need an approved lab account and must be 21 or older. Orders ship to US addresses only. Payment is by card, Apple Pay or Google Pay. ${savingsText} Lab reports are public and matched to vials by lot number. ${operator}, ${postal}. That is the company address, not a returns address: a return address is given when a return is approved. Contact: ${support}.

## Products

${products.map(line).join('\n')}

## Reference

- [Peptide reference](${origin}/reference): CAS number, formula, mass and sequence of every material in the catalog.
${guides.map(guide => `- [${guide.title}](${origin}${guide.path}): ${guide.description}`).join('\n')}

## Pages

- [Lab reports](${origin}/lab-reports): ${reports.length} supplier reports with the laboratory, lot, purity and amount found.
- [Lab accounts](${origin}/lab-accounts): who can buy and how to apply.
- [Support](${origin}/support): contact form and common questions.
- [Refund policy](${origin}/refund-policy): when a refund or replacement is available, and how a return is sent back.
- [Shipping policy](${origin}/shipping-policy): US shipping price, dispatch and tracking.
- [Research use policy](${origin}/research-use-policy): what the materials may be used for.
- [Affiliate program](${origin}/affiliates): commission, customer discount, payouts and promotion rules.
${(done => (done.length ? `- [Research peptide stores compared](${origin}/compare): one table of prices, US shipping and lab reports for every store we have checked.\n` : '') + done.map(page => `- [${page.name}](${origin}${page.path}): prices, shipping, lab reports and returns side by side, as each store states them. Checked ${page.checked}.\n`).join(''))(require('./compare.cjs').listedPages())}`;
}

function searchFiles(out, {products, reports, listed}) {
  const short = summary({products, reports});
  const files = {
    'sitemap.xml': sitemap(listed), 'sitemap-images.xml': imageMap(listed), 'robots.txt': robots, 'llms.txt': short, [indexNowKey + '.txt']: indexNowKey,
    'llms-full.txt': [short, '## Lab reports\n', reports.map(report => `- ${report.name} ${report.size}: ${report.lab}, report ${report.report}, lot ${report.lot || 'not printed'}, ${report.date}, ${found(report)}. ${report.url}`).join('\n') + '\n',
      ...guides.map(guide => `## ${guide.title}\n\n${guide.text({products, reports})}\n`)].join('\n')
  };
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(out, name), content);
  if (!process.env.VERCEL) dates.save();
}
module.exports = {searchFiles};
