'use strict';

// Publish only alternatives already offered by both canonical documents.
function verifiedAlternates(records, alternatives, origin) {
  const pages = new Map(records.map(row => [origin + row.url, row]));
  for (const [route, links] of alternatives) {
    if (!pages.has(origin + route)) continue;
    const languages = new Set(links.map(link => link.language));
    if (languages.size !== links.length) throw Error('Duplicate hreflang on ' + route);
    for (const {language, href} of links) {
      const target = pages.get(href);
      if (!target || (language !== 'x-default' && language.toLowerCase() !== target.language.toLowerCase())) {
        throw Error('Invalid language alternative on ' + route + ': ' + href);
      }
      const peers = alternatives.get(target.url) || [];
      if (!links.every(link => peers.some(peer => peer.language === link.language && peer.href === link.href))) {
        throw Error('Language alternatives are not reciprocal on ' + route);
      }
    }
    if (!links.some(link => link.href === origin + route && link.language.toLowerCase() === pages.get(origin + route).language.toLowerCase())) {
      throw Error('Language alternatives must include the source page: ' + route);
    }
  }
}

// An undated page remains undated. The visible review and its own structured
// document must independently identify the same material revision.
function scienceLastModified(document, canonicalUrl) {
  const path = new URL(canonicalUrl).pathname;
  if (!/^\/(?:research-documentation|research-tools|research-glossary)(?:\/|$)/.test(path)) return null;
  const dates = [...document.querySelectorAll('main .guide-meta time:last-of-type, main [data-editorial-review] time')]
    .map(time => time.getAttribute('datetime')).filter(Boolean);
  if (new Set(dates).size !== 1) return null;
  const [date] = dates;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return null;
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    const graph = JSON.parse(script.textContent);
    const nodes = Array.isArray(graph) ? graph : graph['@graph'] || [graph];
    if (nodes.some(node => node.url === canonicalUrl && node.dateModified === date &&
      [node['@type']].flat().some(type => ['Article', 'WebPage', 'CollectionPage', 'DefinedTermSet'].includes(type)))) return date;
  }
  return null;
}

function sitemap(records, alternatives, origin, xml) {
  verifiedAlternates(records, alternatives, origin);
  const entries = records.map(row => {
    const links = (alternatives.get(row.url) || []).map(({language, href}) =>
      '<xhtml:link rel="alternate" hreflang="' + xml(language) + '" href="' + xml(href) + '"/>');
    const modified = row.lastModified ? '<lastmod>' + xml(row.lastModified) + '</lastmod>' : '';
    return '  <url><loc>' + xml(origin + row.url) + '</loc>' + modified + links.join('') + '</url>';
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' + entries.join('\n') + '\n</urlset>\n';
}

function publicResourceIndex(records, origin, {supplierRubric=false, hasDownload=()=>false}={}) {
  const publicPages = records.filter(row => row.indexable && row.canonical === row.url);
  const groups = [
    ['Research documentation', ['/research-documentation', '/research-glossary', '/research-tools', ...publicPages.map(row => row.url).filter(route => /^\/research-tools\/[a-z0-9-]+$/.test(route)).sort()]],
    ['Reports, citations and traceability', ['/coas', '/testing-process','/research-documentation/reading-a-coa','/research-documentation/purity-identity-and-assay', '/research-documentation/report-traceability', '/research-documentation/batch-numbers-and-lot-labels', '/research-documentation/supplier-checklist']],
    ['US and Canadian receiving', [...(publicPages.some(row=>row.url==='/delivery') ? ['/delivery'] : []), '/buying-in-canada', '/fr/guide-achat-canada', '/locations']],
    ['Policies', ['/research-use-policy', '/shipping-policy', '/refund-policy', '/privacy-policy']],
    ['About PURE', ['/about', '/corrections-policy', '/contact']]
  ];
  const pages = new Map(publicPages.map(row => [row.url, row]));
  // Discover newly published guides through the same canonical manifest as the sitemap.
  // Keep existing editorial order and avoid listing the same document twice.
  const listed = new Set(groups.flatMap(([, routes]) => routes));
  const topics = [...pages.keys()].filter(route =>
    /^\/(?:research-documentation|research-library)\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(route)
    && !listed.has(route)).sort();
  if (topics.length) groups.splice(2, 0, ['Research guides and reading collections', topics]);
  const lines = ['# PURE Labs', '', '> PURE Labs (getpurelabs.com) publishes laboratory research documentation, supplier reports and tools. Laboratory research only. Not for human or animal use.', '', 'Supplier reports describe the submitted sample. Use the public lookup and match the exact fulfilled lot to an original issuer’s document; a sample report does not verify a different lot. Scientific guides cite their sources. Laboratory calculators document their assumptions, units and limits.', ''];
  for (const [section, routes] of groups) {
    lines.push('## ' + section, '');
    for (const route of routes) {
      const row = pages.get(route);
      if (!row) throw Error('Public-resource index requires a published canonical: ' + route);
      const name = (row.heading || row.title).replace(/[\r\n]+/g, ' ').replace(/[\[\]\\]/g, '\\$&');
      lines.push('- [' + name + '](' + origin + route + '): ' + row.description.replace(/\s+/g, ' ').trim());
    }
    lines.push('');
  }
  if (supplierRubric) lines.push('## Downloadable evidence checklist', '', '- [Supplier verification rubric (PDF)](' + origin + '/downloads/research/supplier-verification-rubric.pdf): Checklist for recording supplier, document and lot evidence before reaching a conclusion.', '');
  lines.push('## Discovery', '', '- [XML sitemap](' + origin + '/sitemap.xml): All published indexable pages.', '- [Research guide RSS feed](' + origin + '/research-guides.xml): Research library updates.', '');
  return refreshDownloads(lines.join('\n'), origin, hasDownload);
}

// The report export runs after the initial index. Replace only this section so
// subsequent passes retain all other edits, including the public catalog.
function refreshDownloads(index, origin, hasDownload) {
  const heading = 'Research data and worksheets';
  const lines = [];
  // Only link concrete files in the release. Never build public links from private storage.
  const evidence = [
    ['supplier-lot-index-2026-12-16.csv', 'Lot codes in 87 supplier reports (CSV)', '34 reports have a repeated code. That is 34 of 87 overall or 34 of 74 with a recorded code. Matching text alone cannot establish that two reports describe the same batch.'],
    ['lot-code-pair-audit.html', 'Can you join records on a lot number alone?', 'In this 87-report exercise, 225 of 228 pairs with equal nonblank codes have different product IDs. Compare three matching rules and reproduce the counts with Python.'],
    ['record-handoff-worksheet.csv', 'Research record handoff template (editable CSV)', '18 prompts for source versions, missing values, calculations, evidence status and review.'],
    ['record-handoff-worksheet.html', 'Printable research record handoff worksheet', 'A blank form for checking a reported finding and recording unresolved differences.'],
    ['supplier-lot-index-2026-12-16.ris', 'Report dataset citation (RIS)', 'Citation for the December 16, 2026 snapshot.'],
    ['supplier-lot-index-2026-12-16.bib', 'Report dataset citation (BibTeX)', 'Citation for the same fixed snapshot.']
  ];
  const available = evidence.filter(([file]) => hasDownload(file));
  if (available.length) {
    lines.push(heading, '',
      'Pure Labs is a commercial research supplier. AI assisted with selected educational materials and documentation.', '');
    for (const [file, label, summary] of available) {
      lines.push('- [' + label + '](' + origin + '/downloads/research/' + file + '): ' + summary);
    }
    lines.push('');
  }
  const sections = index.split('\n## ').filter(section => !section.startsWith(heading + '\n'));
  const insertAt = sections.findIndex(section => /^(?:Downloadable evidence checklist|Discovery)\n/.test(section));
  if (insertAt < 0) throw Error('Missing discovery section in public resource index');
  if (lines.length) sections.splice(insertAt, 0, lines.join('\n'));
  return sections.join('\n## ');
}
module.exports = {sitemap, publicResourceIndex, scienceLastModified, refreshDownloads};
