'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const navigation = require('../../nextzy-app/lib/public-navigation.json');

// Check the final files after all route overrides and asset injection. A page
// existing on disk alone doesn't tell us which template a shopper will get.
function check(out, config, products) {
  const read = file => fs.readFileSync(path.join(out, file), 'utf8');
  const home = read('index.html');
  const data = home.match(/<script\b[^>]*\bid="series-data"[^>]*>([\s\S]*?)<\/script>/);
  assert(data, 'Missing catalog data');
  const {catalog,menus} = JSON.parse(data[1]);
  const ids = new Set(catalog.map(row => row[2]));
  const glp = ['retatrutide','tirzepatide','semaglutide'];
  const links = menus['GLP-1'].flatMap(group => group.links.map(([,url]) => url));
  const comparison = links.map(link=>new URL(link,'https://getpurelabs.com'))
    .find(link=>link.pathname==='/series/glp-1' && link.searchParams.has('compare'))?.searchParams.get('compare').split(',');
  for (const id of glp) assert(links.includes('/product/'+id) && comparison?.includes(id),
    'Missing GLP-1 menu or comparison link for '+id);
  const offers = new Map(products.map(p => [p.id, p.variants]));
  for (const id of offers.keys()) assert(ids.has(id), 'Missing catalog product '+id);

  const checked = new Set();
  function assets(html, file, bundle) {
    const head = html.slice(0, html.indexOf('</head>'));
    for (const [attr, ext] of [['href','css'],['src','js']]) {
      const url = head.match(new RegExp(attr+'="(/assets/collection/[a-f0-9]+-'+bundle+'\\.'+ext+')"'))?.[1];
      assert(url, 'Missing '+bundle+'.'+ext+' on '+file);
      if (checked.has(url)) continue;
      assert(fs.statSync(path.join(out,url)).size, 'Empty asset '+url);
      checked.add(url);
    }
  }

  // A specific size has its own rewrite. Only the first unconditional
  // destination is active when a native page also has a legacy fallback.
  const pages = new Map();
  for (const rule of config.rewrites) {
    if (!rule.has?.length && !rule.missing?.length && !pages.has(rule.source))
      pages.set(rule.source, rule.destination);
  }
  const families = navigation.filter(([,url]) => url.startsWith('/series/'));
  for (const [name,url] of families) {
    assert(pages.has(url), 'Missing family route '+url);
    const html = read(pages.get(url));
    assets(html,url,'family');
    assets(html,url,'cinema');
    assert(html.includes('-atmosphere.js"'), 'Missing film lighting '+url);
    if (name==='Pen') {
      assert(html.includes('data-plate="pen"'), 'Expected pen studio scene');
      const cutout=fs.readFileSync(path.join(out,'images/studio/pen-cutout.webp'));
      assert.equal(cutout.toString('ascii',8,12),'WEBP');
    }
    assets(html,url,'exposure');
    const plate=html.match(/data-plate="([a-z0-9]+)"/)?.[1];
    assert(plate&&html.includes('/images/studio/'+plate+'-a.webp'), 'Missing opening image '+url);
    for (const pass of ['a','b','z']) {
      const bytes=fs.readFileSync(path.join(out,'images/studio/'+plate+'-'+pass+'.webp'));
      assert.equal(bytes.toString('ascii',8,12),'WEBP');
      assert.equal(bytes.readUInt32LE(4)+8,bytes.length,'Truncated plate '+plate);
    }
    assert(html.includes('-orbit.js"'),'No family renderer '+url);
    assert(html.includes('id="lineup"') && html.includes('class="family-modal"'), 'Missing lineup or comparison '+url);
    const options = JSON.parse(html.match(/<script\b[^>]*\bid="family-options"[^>]*>([\s\S]*?)<\/script>/)?.[1] || '{}');
    const cards = new Set();
    for (const [,id,body] of html.matchAll(/<article\b[^>]*\bdata-item="([\w-]+)"[^>]*>([\s\S]*?)<\/article>/g)) {
      assert(ids.has(id) && !cards.has(id), 'Unknown or duplicate '+id+' in '+url);
      assert(body.includes('href="/product/'+id+'"') && body.includes('href="/product/'+id+'#configure"') &&
        body.includes('data-pair="'+id+'"'), 'Missing card action '+url+' '+id);
      const choices = options[id]?.options;
      assert(choices?.length && choices.every(v=>v.size && v.usd && v.cad), 'Incomplete options '+url+' '+id);
      for (const v of offers.get(id) || []) assert(choices.some(c=>c.size===v.size), 'Missing '+id+' '+v.size+' in '+url);
      cards.add(id);
    }
    assert(cards.size >= 2, 'Incomplete lineup '+url);
    if(name==='HydraVeil'){
      for(const [suffix,title,total] of [['','HydraVeil',8],['-snap-8','HydraVeil⁸',4]]){
        const id='ghk-cu-face-cream'+suffix;
        assert(html.includes('<a href="/product/'+id+'">'+title+'</a>'),'Missing jar branding '+title);
        assert.equal(options[id].options.length,total,'Cream formats changed for '+title);
        const page=read('product/'+id+'.html');
        assert(page.includes('<h1>'+title+'</h1>')&&page.includes('GHK-Cu face cream with hyaluronic acid'),'Missing jar formula '+title);
      }
    }
    if (name==='Shop') assert.deepEqual(cards,ids,'Shop and catalog differ');
    if (name==='GLP-1') for (const id of glp)
      assert(cards.has(id), 'Missing GLP-1 product '+id);
  }

  const entries = new Map(pages);
  for (const id of ids) {
    const url = '/product/'+id;
    if (!entries.has(url)) entries.set(url,(pages.get('/product/:slug') || '/product/:slug.html').replace(':slug',id));
  }
  for (const rule of config.rewrites) {
    const size = rule.has?.find(c=>c.type==='query' && c.key==='size')?.value;
    if (!size || !/^\/(?:ca\/)?product\/[\w-]+$/.test(rule.source)) continue;
    const id = rule.source.split('/').pop();
    assert(offers.get(id)?.some(v=>v.size===size), 'Unknown size '+rule.source+' '+size);
    entries.set(rule.source+'?size='+size,rule.destination);
  }

  const totals = {products:0, regional:0, variants:0, viewers:0, collections:0};
  for (const [url,file] of entries) {
    const item = /^\/(ca\/)?product\/([\w-]+)(\/view)?(\?size=.+)?$/.exec(url);
    const listing = /^\/(?:ca\/)?(?:shop|collections|collection-directory|assortment|coas)(?:\/[\w-]+)?$/.test(url);
    if (!item && !listing) continue;
    if (!file.endsWith('.html') || config.redirects?.some(r=>r.source===url && !r.has && !r.missing)) continue;
    const html = read(file);
    assets(html,file,'chrome');
    if (listing) {
      assets(html,file,'lineup');
      totals.collections++;
      continue;
    }
    const [,region,id,viewer,variant] = item;
    assets(html,file,'turntable');
    assets(html,file,'exposure');
    assets(html,file,'lot');
    assert(html.includes('-orbit.js"') && html.includes('id="pure-lot-index"'),'Product missing model or lookup '+url);
    assert(ids.has(id) && /<h1[ >]/.test(html), 'Missing catalog identity '+url);
    if (html.includes('class="pure-viewer ')) {
      assert(html.includes('data-pure-turntable') && html.includes('id="configure"') && html.includes('aria-controls="product-chapters"') &&
        html.includes('id="pure-product-information"'), 'Missing viewer controls '+url);
      if (url==='/product/semaglutide') {
        const panels = [...html.matchAll(/aria-label="GLP-1 links"[^>]*>([\s\S]*?)<\/div>/g)];
        assert(panels.length>=2 && panels.every(m=>m[1].includes('href="/product/semaglutide"')), 'Check both GLP-1 menus');
      }
    } else {
      assets(html,file,'detail');
      assert(html.includes('data-pack-table') && html.includes('data-pack-target') ||
        html.includes('data-detail-product="'+id+'"') && html.includes('id="detail-size"'), 'Missing format selector '+url);
    }
    totals[variant?'variants':viewer?'viewers':region?'regional':'products']++;
  }
  assert.equal(totals.products,ids.size,'Unresolved catalog routes');
  console.log('Verified storefront files:', families.length, 'families,', JSON.stringify(totals));
  return totals;
}
module.exports = {check};
