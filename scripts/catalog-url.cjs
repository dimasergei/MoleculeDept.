'use strict';
const fs = require('node:fs');
const path = require('node:path');

// /shop used to be a separate catalogue. Both URLs now serve the exact
// homepage. Apply this to the checked-in routes and the generated config.
function canonicalRoutes(config) {
  const aliases = ['/shop', '/shop/', '/shop.html'];
  config.rewrites = config.rewrites.filter(r => !aliases.includes(r.source));
  const existing = config.redirects.filter(r => !aliases.includes(r.source));
  for (const rule of existing) {
    if (rule.destination === '/shop') rule.destination = '/';
  }
  config.redirects = [
    ...aliases.map(source => ({source, destination:'/', statusCode:301})),
    ...existing
  ];
  return config;
}

// Link directly to the existing catalogue on the homepage. Do not touch
// nested category URLs, search forms, scripts or parameterized links.
function linkCatalog(html) {
  return html.replace(/(<a\b[^>]*?\shref=)(["'])(?:https:\/\/getpurelabs\.com)?\/shop\2/gi,'$1$2/#catalog$2')
    .replace(/(<script\b[^>]*type="application\/ld\+json"[^>]*>)([\s\S]*?)(<\/script>)/gi,
      (_,start,data,end) => start+data.replace(/("item"\s*:\s*"https:\/\/getpurelabs\.com\/)shop"/g,'$1#catalog"')+end);
}

function publish(out,config) {
  const home = fs.readFileSync(path.join(out,'index.html'),'utf8');
  if (!home.includes('id="catalog"')) throw Error('Missing canonical catalogue anchor');
  const routes = new Set(config.rewrites.map(r=>r.destination).filter(d=>d?.startsWith('/__pure_design/pages/') && d.endsWith('/index.html')));
  let pages = 0;
  for(const d of routes) {
    const file = path.join(out,d);
    if(!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file,'utf8');
    const updated = linkCatalog(html);
    if(updated !== html) { fs.writeFileSync(file,updated); pages++; }
  }
  console.log('Linked directly to the homepage catalogue on '+pages+' documents.');
}
module.exports = {canonicalRoutes, linkCatalog, publish};
