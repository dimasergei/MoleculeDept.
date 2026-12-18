'use strict';
const fs = require('node:fs');
const path = require('node:path');

const shop = '/shop', shopDoc = '/__pure_design/pages/shop/index.html';
const guide = '/research-documentation/reading-a-coa';

// Serve the dedicated catalog document, not a duplicate homepage.
function canonicalRoutes(config) {
  const aliases = ['/shop/', '/shop.html'];
  config.rewrites = [{source:shop,destination:shopDoc},
    ...config.rewrites.filter(row => ![shop,...aliases].includes(row.source))];
  config.redirects = [...aliases.map(source => ({source,destination:shop,statusCode:301})),
    ...config.redirects.filter(row => ![shop,...aliases].includes(row.source))];
  return config;
}

function linkCatalog(html) {
  return html.replace(/(<a\b[^>]*?\shref=)(["'])(?:https:\/\/getpurelabs\.com)?\/(?:guides\/reading-coa(?:\.html|\/)?|learn\/reading-a-coa)(?=[?#"'])/gi,
    '$1$2'+guide)
    // Do not advertise the retired English article as a language alternate.
    .replace(/<link\b(?=[^>]*\brel=["']alternate["'])(?=[^>]*\bhref=["']https:\/\/getpurelabs\.com\/guides\/reading-coa["'])[^>]*>/gi,'');
}

function publish(out,config) {
  const home = fs.readFileSync(path.join(out,'index.html'),'utf8');
  if (!home.includes('id="catalog"')) throw Error('Missing homepage catalogue anchor');
  const shopHtml = fs.readFileSync(path.join(out,shopDoc),'utf8');
  if (!shopHtml.includes('https://getpurelabs.com/shop') || !shopHtml.includes('id="catalog-results"'))
    throw Error('Missing separate generated catalogue');
  const files = new Set(['index.html',...config.rewrites.map(r=>r.destination)
    .filter(d=>d?.startsWith('/__pure_design/pages/') && d.endsWith('/index.html'))]);
  for(const directory of ['guides','fr/guides']){
    if(!fs.existsSync(path.join(out,directory)))continue;
    for(const file of fs.readdirSync(path.join(out,directory)).filter(name=>name.endsWith('.html')))
      files.add(directory+'/'+file);
  }
  let pages = 0;
  for(const name of files){
    const file = path.join(out,name);
    if(!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file,'utf8');
    const updated = linkCatalog(html);
    if(updated !== html) { fs.writeFileSync(file,updated); pages++; }
  }
  console.log('Consolidated links to the English COA guide on '+pages+' documents.');
}
module.exports = {canonicalRoutes, linkCatalog, publish};
