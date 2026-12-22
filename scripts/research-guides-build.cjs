'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {collection, guides, sources, documentationPages} = require('../lib/research-guides.cjs');
const {glossary, glossarySources, terms, worksheets} = require('../lib/research-glossary.cjs');
const {toolCollection, tools, toolSources} = require('../lib/research-tools.cjs');
const allSources = {...sources, ...glossarySources, ...toolSources};
const escape = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
const dateLabel = value => new Intl.DateTimeFormat('en', {dateStyle: 'long', timeZone: 'UTC'}).format(new Date(value + 'T12:00:00Z'));
const categories = [
  ['fundamentals', 'Start with the fundamentals', 'Peptide terminology, research-use boundaries and how to read scientific evidence.'],
  ['analytical', 'Understand laboratory evidence', 'Read the reported methods and results, including what each measurement leaves unresolved.'],
  ['records', 'Connect the records', 'Trace sample identifiers, ask precise supplier questions and keep the evidence together.'],
  ['comparisons', 'Compare materials and specifications', 'Check names, sequences, components and study context before treating materials as interchangeable.']
];

function resourceCard(page, category, label) {
  return `<section class="resource-card" data-resource-card="${category}"><span class="guide-kicker">${escape(label)}</span><h3><a href="${page.route}">${escape(page.title)}</a></h3><p>${escape(page.summary || page.description)}</p>${page.published ? `<p class="guide-meta">Updated ${dateLabel(page.modified)}</p>` : ''}</section>`;
}

function resourceHubBody() {
  const guideSections = categories.map(([id, label, description]) => `<section class="resource-section" data-resource-section="${id}" aria-labelledby="category-${id}"><h2 id="category-${id}">${label}</h2><p>${description}</p><div class="guide-cards">${guides.filter(page => page.category === id).map(page => resourceCard(page, id, 'READING GUIDE')).join('')}</div></section>`).join('');
  const worksheetCards = worksheets.map(sheet => `<section class="resource-card" data-resource-card="reference"><span class="guide-kicker">WORKSHEET</span><h3><a href="${sheet.html}">${escape(sheet.title)}</a></h3><p>${escape(sheet.summary)}</p><p class="guide-meta"><a href="${sheet.html}">Open printable worksheet</a> · <a href="${sheet.csv}" download>Download CSV</a></p></section>`).join('');
  return `<p class="guide-lead">Explore peptide research through original reports, study-reading guides and laboratory calculators.</p><p>Start with a question about a report, a material or a measurement. These resources explain the terminology and show the original references, so you can follow the reasoning and check what the evidence actually establishes.</p><p>For a report in hand, <a href="/research-documentation/reading-a-coa">read the sample and acceptance criterion</a>, <a href="/research-documentation/purity-identity-and-assay">check the basis of its purity percentage</a>, then <a href="/research-documentation/report-traceability">trace its lot to the relevant record</a>.</p><div data-resource-browser><div class="resource-controls" data-resource-controls hidden><label for="resource-query">Search the resource library</label><input id="resource-query" data-resource-query type="search" maxlength="120" autocomplete="off" placeholder="Try purity, traceability or concentration"><div class="resource-filters" aria-label="Resource categories">${[['all','All resources'],['fundamentals','Fundamentals'],['analytical','Laboratory evidence'],['records','Records'],['comparisons','Comparisons'],['tools','Calculators'],['reference','Reference & worksheets']].map(([id,label]) => `<button type="button" data-resource-category="${id}" aria-pressed="${id === 'all'}">${label}</button>`).join('')}</div><p class="resource-status" data-resource-status role="status" aria-live="polite" aria-atomic="true"></p></div><p class="resource-empty" data-resource-empty hidden>No matching resources. Try a broader term or select All resources.</p>${guideSections}<section class="resource-section" data-resource-section="tools" aria-labelledby="category-tools"><h2 id="category-tools">Laboratory calculators</h2><p>Work with mass, volume and concentration using visible equations, examples and explicit assumptions. <a href="${toolCollection.route}">See all calculator instructions</a>.</p><div class="guide-cards">${tools.map(page => resourceCard(page, 'tools', 'CALCULATOR')).join('')}</div></section><section class="resource-section" data-resource-section="reference" aria-labelledby="category-reference"><h2 id="category-reference">Reference &amp; worksheets</h2><p>Look up a term or use a structured sheet to record the evidence you have and the questions that remain.</p><div class="guide-cards">${resourceCard(glossary, 'reference', 'GLOSSARY')}${worksheetCards}${resourceCard({route:'/faq#learning-questions', title:'Learning questions', summary:'Concise answers about reports, purity, traceability, concentration and the scope of these tools.'},'reference','FAQ')}</div></section></div><section class="guide-note"><h2 id="editorial-approach">How these resources are maintained</h2><p>PURE publishes these articles with primary references, clear examples and visible revision dates. These resources were prepared with AI assistance and checked against the linked primary sources. PURE is the organizational publisher; no independent scientific or clinical review is claimed. Supplier reports are distinguished from verified inventory records; a worked report example describes only its named sample.</p><p>The library covers scientific literacy and laboratory arithmetic. It does not establish clinical suitability, prescribe use or determine a human or animal dose. For order and delivery questions, visit <a href="/faq">customer support FAQs</a>. For an error in a resource, <a href="mailto:support@getpurelabs.com?subject=Documentation%20correction">send a correction</a> with the page and the source.</p><p><a href="/research-guides.xml">Subscribe to the research guide RSS feed</a> for published guide articles. The feed links to these same canonical pages.</p></section>`;
}

function prepareBody(source) {
  const headings = [];
  const ids = new Set([...source.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]));
  const body = source.replace(/<h2([^>]*)>([\s\S]*?)<\/h2>/g, (whole, attributes, label) => {
    const existing = /\bid="([^"]+)"/.exec(attributes);
    let id = existing?.[1];
    if (!id) {
      const base = label.replace(/<[^>]*>/g, '').toLowerCase().replace(/&[^;]+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section';
      id = base;
      let suffix = 2;
      while (ids.has(id)) id = base + '-' + suffix++;
      ids.add(id);
      attributes += ` id="${id}"`;
    }
    headings.push({id, label: label.replace(/<[^>]*>/g, '')});
    return `<h2${attributes}>${label}</h2>`;
  });
  return {body, headings};
}

function renderDocumentationPage(page, site) {
  const article = guides.some(guide => guide.route === page.route), hub = page.route === collection.route, tool = Boolean(page.kind);
  const footerNote = page.productIds
    ? 'Study references and formulation specifications describe the materials named in each source.'
    : page.reportExample
      ? 'General scientific literacy. Each published report example describes its named sample only. Hypothetical examples are labeled.'
      : tool ? 'Laboratory arithmetic only. Confirm the input units, material identity and measurement basis in the original records.'
      : 'General scientific literacy. Examples are hypothetical and do not describe tested materials.';
  const sourceList = (page.sources || []).map(id => {
    if (!allSources[id]) throw new Error('Unknown resource source ' + id);
    return `<li id="source-${id}"><a href="${escape(allSources[id].url)}">${escape(allSources[id].title)}</a></li>`;
  }).join('');
  const parent = tool ? toolCollection : collection;
  const breadcrumbs = hub ? '' : `<nav class="guide-breadcrumb" aria-label="Breadcrumb"><ol><li><a href="${parent.route}">${tool ? 'Calculators' : 'Resources'}</a></li><li aria-current="page">${escape(page.title)}</li></ol></nav>`;
  const relatedPages = tool ? tools.filter(item => item.route !== page.route) : guides.filter(item => item.route !== page.route).sort((a,b) => Number(b.category === page.category) - Number(a.category === page.category)).slice(0,4);
  const related = hub || page.route === toolCollection.route ? '' : `<nav class="guide-related" aria-labelledby="related-guides"><h2 id="related-guides">Continue exploring</h2><ul>${relatedPages.map(item => `<li><a href="${item.route}">${escape(item.title)}</a></li>`).join('')}<li><a href="${collection.route}">All research resources</a></li><li><a href="/faq#learning-questions">Learning questions &amp; answers</a></li></ul></nav>`;
  const {body, headings} = prepareBody(hub ? resourceHubBody() : page.body);
  const toc = !hub && headings.length > 2 ? `<nav class="guide-toc" aria-label="On this page"><p>On this page</p><ul>${headings.map(heading => `<li><a href="#${heading.id}">${heading.label}</a></li>`).join('')}</ul></nav>` : '';
  const scripts = hub ? '<script defer src="/resource-browser.js"></script>' : tool ? '<script defer src="/laboratory-calculations.js"></script><script defer src="/research-tools.js"></script>' : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(page.title)} | ${escape(site.name)}</title><link rel="icon" href="/favicon-pure.svg"><link rel="preload" href="/assets/fonts/archivo-latin-variable.woff" as="font" type="font/woff" crossorigin><link rel="stylesheet" href="/research-tools.css"><link rel="alternate" type="application/rss+xml" title="PURE Research Guides" href="/research-guides.xml"><script defer src="/marketing-analytics.js"></script>${scripts}</head>
<body class="pure-documentation"><a class="guide-skip" href="#documentation-main">Skip to content</a><header class="guide-header"><div class="guide-shell"><a class="guide-brand" href="/" aria-label="PURE home">${escape(site.name)}</a><nav aria-label="PURE navigation"><a href="/">Home</a><a href="/shop">Products</a><a href="/coas">Testing</a><a href="/shipping-policy">Shipping</a><a href="${collection.route}"${hub ? ' aria-current="page"' : ''}>Resources</a><a href="${toolCollection.route}"${page.route === toolCollection.route ? ' aria-current="page"' : ''}>Calculators</a></nav></div></header>
<main class="guide-shell" id="documentation-main">${breadcrumbs}<article aria-labelledby="guide-title"><span class="guide-kicker">${article ? 'PURE / RESEARCH GUIDE' : tool ? 'PURE / LABORATORY CALCULATOR' : page.route === glossary.route ? 'PURE / REFERENCE' : 'PURE / RESOURCES'}</span><h1 id="guide-title">${escape(page.title)}</h1><p class="guide-meta">Published by ${escape(site.name)}${article ? ' · Published <time datetime="' + page.published + '">' + dateLabel(page.published) + '</time>' : ''} · Updated <time datetime="${page.modified}">${dateLabel(page.modified)}</time></p>${toc}<div class="guide-body">${body}</div>${sourceList ? '<section class="guide-sources" aria-labelledby="source-heading"><h2 id="source-heading">Sources and scope</h2><p>Primary references for the statements above. Their original scope and terminology apply.</p><ul>' + sourceList + '</ul></section>' : ''}</article>${related}</main>
<footer class="guide-footer"><div class="guide-shell"><nav aria-label="Resource footer"><a href="${collection.route}">All resources</a><a href="${toolCollection.route}">Calculators</a><a href="${glossary.route}">Glossary</a><a href="/shop">Products</a><a href="/coas">Testing</a><a href="/privacy-policy">Privacy &amp; analytics preferences</a><a href="mailto:${escape(site.support.email)}?subject=Documentation%20correction">Suggest a correction</a></nav><p>${footerNote}</p></div></footer></body></html>\n`;
}

function documentationSchema(page, site) {
  const canonical = new URL(page.route, site.origin).href;
  const common = {'@id': canonical + '#document', url: canonical, name: page.title, description: page.description, inLanguage: 'en', dateModified: page.modified};
  const citation = (page.sources || []).map(id => allSources[id].url);
  let primary;
  if (guides.some(guide => guide.route === page.route)) primary = {
    '@type': 'Article', ...common, headline: page.title, mainEntityOfPage: canonical,
    ...(page.figure ? {image: {'@type': 'ImageObject', url: new URL(page.figure.image, site.origin).href, width: page.figure.width, height: page.figure.height}} : {}),
    datePublished: page.published, author: {'@type': 'Organization', name: site.name}, publisher: {'@type': 'Organization', name: site.name}, citation
  };
  else if (page.route === glossary.route) primary = {'@type':'DefinedTermSet', ...common, citation, hasDefinedTerm:terms.map(term => ({'@type':'DefinedTerm', name:term.term, description:term.definition, url:canonical + '#' + term.slug, inDefinedTermSet:canonical}))};
  else if (page.kind) primary = {'@type':'WebPage', ...common, citation, about:{'@type':'Thing', name:page.title}, isPartOf:{'@id':new URL(toolCollection.route,site.origin).href + '#document'}};
  else {
    const members = page.route === toolCollection.route ? tools : [...guides, toolCollection, glossary];
    primary = {'@type':'CollectionPage', ...common, hasPart:members.map(item => ({'@type':item.route === glossary.route ? 'DefinedTermSet' : item.published ? 'Article' : item.kind ? 'WebPage' : 'CollectionPage', '@id':new URL(item.route,site.origin).href + '#document', url:new URL(item.route,site.origin).href, name:item.title}))};
  }
  if (page.route === collection.route) return [primary];
  const faq = page.faq?.length ? [{'@type':'FAQPage','@id':canonical + '#common-coa-questions', mainEntity:page.faq.map(([name,text])=>({'@type':'Question',name,acceptedAnswer:{'@type':'Answer',text}}))}] : [];
  const parent = page.kind ? toolCollection : collection;
  return [primary, {'@type':'BreadcrumbList','@id':canonical + '#breadcrumbs',itemListElement:[
    {'@type':'ListItem',position:1,name:page.kind ? 'Calculators' : 'Resources',item:new URL(parent.route,site.origin).href},
    {'@type':'ListItem',position:2,name:page.title,item:canonical}
  ]}, ...faq];
}

function publishProductComparisonLinks(out) {
  const directory = path.join(out, 'product');
  if (!fs.existsSync(directory)) return;
  for (const file of fs.readdirSync(directory, {withFileTypes: true})) {
    if (!file.isFile() || !file.name.endsWith('.html')) continue;
    const productId = path.basename(file.name, '.html');
    const comparisons = guides.filter(guide => guide.productIds?.includes(productId));
    const filename = path.join(directory, file.name);
    const html = fs.readFileSync(filename, 'utf8');
    const original = html.replace(/<nav id="pure-product-comparisons"[\s\S]*?<\/nav>/, '');
    const links = comparisons.map(guide => `<p><a class="nl-document-link" href="${escape(guide.route)}">${escape(guide.title)}</a></p>`).join('');
    // The storefront replaces #ap-main on load and on size changes. Keep these links beside it.
    if (links && !original.includes('</main>')) throw new Error('Missing product main in ' + filename);
    const updated = links ? original.replace('</main>', () => `</main><nav id="pure-product-comparisons" class="ap-container" aria-label="Research comparisons">${links}</nav>`) : original;
    if (updated !== html) fs.writeFileSync(filename, updated);
  }
}

function publishResourceAssets(out) {
  for (const asset of ['research-tools.css', 'resource-browser.js', 'downloads/research/calculator-validation.csv', 'downloads/research/supplier-verification-rubric.pdf', 'favicon-pure.svg', 'assets/fonts/archivo-latin-variable.woff']) {
    const target = path.join(out, asset);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.copyFileSync(path.join(__dirname, '..', asset === 'favicon-pure.svg' ? 'assets/pure-icon.svg' : asset), target);
  }
}

function publishGuideFeed(out, site) {
  const feedURL = new URL('/research-guides.xml', site.origin).href;
  const latest = guides.map(page => page.modified).sort().at(-1);
  const items = [...guides].sort((a,b) => b.published.localeCompare(a.published) || a.route.localeCompare(b.route)).map(page => {
    const url = new URL(page.route, site.origin).href;
    return `<item><title>${escape(page.title)}</title><link>${escape(url)}</link><guid isPermaLink="true">${escape(url)}</guid><description>${escape(page.description)}</description><pubDate>${new Date(page.published + 'T12:00:00Z').toUTCString()}</pubDate></item>`;
  }).join('');
  fs.writeFileSync(path.join(out,'research-guides.xml'), `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>PURE Research Guides</title><link>${escape(new URL(collection.route,site.origin).href)}</link><description>Free worksheets, measurement tools and research guides from Pure Labs, a commercial research supplier. AI assisted with selected educational materials and feed submissions.</description><language>en-US</language><lastBuildDate>${new Date(latest + 'T12:00:00Z').toUTCString()}</lastBuildDate><atom:link href="${escape(feedURL)}" rel="self" type="application/rss+xml"/>${items}</channel></rss>\n`);
}

function buildResearchGuides(out, site) {
  publishResourceAssets(out);
  for (const page of [...documentationPages, glossary]) {
    if (page.figure) {
      const artwork = path.join(out, page.figure.image);
      fs.mkdirSync(path.dirname(artwork), {recursive: true});
      fs.copyFileSync(path.join(__dirname, '..', page.figure.image), artwork);
    }
    const file = path.join(out, page.route.slice(1) + '.html');
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, renderDocumentationPage(page, site));
  }
  for (const sheet of worksheets) for (const extension of ['html','csv']) {
    const asset = sheet[extension].replace(/^\//,'');
    const target = path.join(out,asset);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(path.join(__dirname,'..',asset),target);
  }
  publishGuideFeed(out, site);
  publishProductComparisonLinks(out);
}

module.exports = {buildResearchGuides, documentationSchema, renderDocumentationPage, resourceHubBody, publishResourceAssets, publishGuideFeed};
