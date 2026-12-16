'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {transformSync} = require('esbuild');
const {header,footer} = require('../lib/plain-shell.cjs');
const {catalogPacks} = require('../nextzy-app/lib/catalog-packs.ts');
const groups = ['Products','Nasal sprays','Capsules','Pens','Creams','Supplies'];
const escape = value => value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

const {supplyPrice,packDisplay} = require('../nextzy-app/lib/supply-prices.ts');
const {skuKey} = require('../lib/commerce-eligibility.js');
const bySize = new Intl.Collator('en', {numeric:true});
const usd = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});

// Only the pack suffix identifies sale units. Strengths and capsule counts
// in the description must never be used as pack quantities.
function quantity(label) {
  const match = /(?:^| \/ )(\d+) (?:Vials?|Bottles?|Sprays?|Pens?|Jars?|Stack|Pack|Count)$/.exec(label);
  return match && Number(match[1]) > 0 ? Number(match[1]) : null;
}

// Keep the artwork descriptive of the format, not a promise of a specific
// strength, count or lot. The pack links below carry those exact selections.
function artwork(row,key) {
  const shape = {products:'vial','nasal-sprays':'spray',capsules:'bottle',pens:'pen',creams:'jar',supplies:'box'}[key];
  const src = shape === 'vial' ? '/assets/pure-vial.webp' : '/packshots/'+shape+'.webp';
  const names = shape === 'vial' && row.variants[0].endsWith(' / 1 Stack') ? row.name.split(' + ') : [row.name];
  const items = names.map(name=>`<span class="pack-shot pack-${shape}"><img src="${src}" alt="" width="600" height="600"><span class="pack-label"><b>Pure</b><span>${escape(name)}</span></span></span>`);
  const html = `<div class="pack-art${names.length>1?' is-stack':''}" aria-hidden="true">${items.join('')}</div>`;
  return {src,html};
}

// Read quantities only from the pack suffix. The first number on a capsule
// label counts capsules per bottle, and a stack is priced as one set.
const alternatives = new Intl.ListFormat('en-CA',{type:'disjunction'});
const sizes = values => alternatives.format([...new Set(values)].sort(bySize.compare));
const units = text => text.replace(/(\d)\s*(mg|ml|iu)\b/gi,(_,n,u)=>n+' '+({mg:'mg',ml:'mL',iu:'IU'})[u.toLowerCase()])
  .replace(/\s*\+\s*/g,' + ');

function packCopy(row,key) {
  const labels = row.variants;
  const quantities = labels.map(quantity);
  const counts = sizes(quantities.filter(n=>n!==null).map(String));
  const specs = [...new Set(labels.map(label=>label.split(' / ')[0]))];
  const products = row.name.split(' + ');
  const stack = labels.length===1 && labels[0].endsWith(' / 1 Stack');
  if (stack) {
    const amounts = specs[0].split(' + ').map(units);
    const parts = products.map((name,index)=>amounts[index] ? name+' ('+amounts[index]+')' : name);
    const summary = products.length===amounts.length
      ? 'One stack includes '+new Intl.ListFormat('en-CA').format(parts)+'.'
      : 'One stack includes '+row.name+' ('+units(specs[0])+').';
    return {unit:'stack',heading:'Stack price',summary,description:summary+' See the total price for the complete stack.'};
  }

  const unit = key==='supplies' && row.name.startsWith('Pen Tips') ? 'tip'
    : labels.some(label=>/ \/ \d+ Vials?$/.test(label)) ? 'vial'
    : ({pens:'pen',creams:'jar',capsules:'bottle','nasal-sprays':'bottle',products:'bottle'})[key] || 'unit';
  const heading = labels.length===1 ? 'Pack price' : 'Compare packs';
  if (quantities.includes(null) || labels.length===1) {
    const summary = labels.length===1 ? 'Pack size '+labels[0]+'.' : 'Review the listed pack sizes and totals.';
    return {unit,heading,summary,description:row.name+'. '+summary};
  }
  const packs = counts+' '+(key==='nasal-sprays'?'spray ':'')+unit+'s';
  let summary, size;
  if (unit==='tip') {
    summary = 'Compare packs of '+counts+' tips by total price and cost per tip.';
  } else {
    const amounts = key==='capsules'
      ? sizes(specs.map(spec=>spec.split(' ')[0]))+' capsules'
      : sizes(specs.map(spec=>units(spec.split(' (')[0])));
    if (unit==='vial' && specs.length===1) size = amounts;
    const detail = specs.length===1 ? 'Each '+unit+' contains '+amounts+'.' : 'Choose '+amounts+' per '+unit+'.';
    summary = detail+' Compare packs of '+packs+'.';
  }
  const description = row.name+'. '+summary+(unit==='tip'?'':' See the total and price per '+unit+'.');
  return {unit,heading,summary,description,size};
}

function packOptions(row,key,slug,url,target,image,unit) {
  const id = 'format-'+key+'-'+encodeURIComponent(row.name);
  const variants = [];
  const rows = row.variants.map(label=>{
    const price = supplyPrice(id,label);
    const count = quantity(label);
    const link = url+'?size='+encodeURIComponent(label);
    const item = {'@type':'Product','@id':link+'#product',name:row.name+' '+label,size:label,
      sku:skuKey(slug,label),url:link,image,brand:{'@type':'Brand',name:'PURE'}};
    let cell = '<td>Unavailable</td><td>—</td>';
    let option = escape(label);
    if (price) {
      if (![price.usdCents,price.cadCents].every(n=>Number.isSafeInteger(n)&&n>0)) throw Error('Invalid pack price '+id+' '+label);
      item.offers = {'@type':'Offer','@id':link+'#offer',url:link,priceCurrency:'USD',price:(price.usdCents/100).toFixed(2)};
      // No-script readers get a complete, labelled USD table. With script
      // enabled the first visible prices come from the settled locale.
      const perUnit = count ? usd.format(Math.round(price.usdCents/count)/100) : '—';
      cell = `<td data-pack-usd="${price.usdCents}" data-pack-cad="${price.cadCents}"><noscript>${packDisplay(id,label,'USD')}</noscript></td>`+
        `<td data-pack-count="${count||''}"><noscript>${perUnit}</noscript></td>`;
      option = `<a href="/?size=${encodeURIComponent(label)}${target.slice(1)}">${option}</a>`;
    }
    variants.push(item);
    return '<tr><th scope="row">'+option+'</th>'+cell+'</tr>';
  });
  const table = `<table aria-labelledby="packs" data-pack-table>
    <thead><tr><th scope="col">Pack option</th><th scope="col">Total</th><th scope="col">Per ${unit}</th></tr></thead>
    <tbody>${rows.join('')}</tbody></table>`;
  return {table,variants};
}

// The format pages are added after public asset optimization. Match its
// classic-script semantics and cache keys without touching the native URLs.
function publishAssets(destination) {
  const assets = path.join(destination,'assets');
  fs.mkdirSync(path.join(assets,'pure-static'),{recursive:true});
  function compact(file) {
    return transformSync(fs.readFileSync(file,'utf8'),{
      sourcefile:file,loader:path.extname(file).slice(1),target:'esnext',charset:'utf8',
      legalComments:'inline',minifyWhitespace:true,minifySyntax:false,minifyIdentifiers:false,treeShaking:false
    }).code;
  }
  for (const name of ['format-page.css','format-page-prices.js']) {
    fs.writeFileSync(path.join(assets,name),compact(path.join(__dirname,name)));
  }
  function shared(name) {
    const code = compact(path.join(__dirname,'..',name+'.js'));
    const hash = createHash('sha256').update(code).digest('hex').slice(0,16);
    const file = name+'.'+hash+'.js';
    fs.writeFileSync(path.join(assets,'pure-static',file),code);
    return '/assets/pure-static/'+file;
  }
  return {pricing:shared('display-pricing'),locale:shared('locale')};
}

function render(row,group,key,url,slug,assets) {
  row = {...row, variants:[...row.variants].sort(bySize.compare)};
  const format = group==='Products'?'Vials':group;
  // The select ID contains an encoded name. Escape the whole ID for a URL fragment.
  const target = '/#'+encodeURIComponent('option-format-'+key+'-'+encodeURIComponent(row.name));
  const copy = packCopy(row,key);
  const subject = copy.unit==='vial' ? 'Vial prices' : copy.unit==='stack' ? 'Stack price' : 'Pack prices';
  const fullTitle = row.name+(copy.size?' '+copy.size:'')+' | '+subject+' | PURE';
  const title = fullTitle.length>60 ? row.name+' | PURE' : fullTitle;
  const description = copy.description;
  const {src,html} = artwork(row,key);
  const image = new URL(src,url).href;
  const {table,variants} = packOptions(row,key,slug,url,target,image,copy.unit);
  const data = {'@context':'https://schema.org',category:format,description,image,
    ...(variants.length===1 ? variants[0] : {'@type':'ProductGroup','@id':url+'#product-group',name:row.name,url,
      productGroupID:slug,variesBy:['https://schema.org/size'],hasVariant:variants})};
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)}</title><meta name="description" content="${escape(description)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website"><meta property="og:url" content="${url}">
<meta property="og:title" content="${escape(title)}"><meta property="og:description" content="${escape(description)}">
<meta property="og:image" content="${image}"><meta property="og:image:alt" content="Illustrative PURE packaging for ${escape(format.toLowerCase())}">
<meta name="twitter:card" content="summary"><meta name="twitter:image" content="${image}">
<link rel="stylesheet" href="/assets/plain-store.css"><link rel="stylesheet" href="/assets/pure-light.css">
<link rel="stylesheet" href="/assets/format-page.css">
<script defer src="/assets/plain-store.js"></script>
<script defer src="${assets.pricing}"></script><script defer src="${assets.locale}"></script>
<script defer src="/assets/format-page-prices.js"></script>
<script type="application/ld+json" data-pack-schema>${JSON.stringify(data).replaceAll('<','\\u003c')}</script>
</head><body>${header}<main class="pack-page">
<div class="pack-intro">
  <p class="pack-category"><a href="/#catalog">Catalog</a> / ${format}</p>
  <h1>${escape(row.name)}</h1>
  ${html}
  <p class="pack-note">For laboratory research only. Not for human or animal use.</p>
</div>
<div class="pack-options">
  <div class="pack-heading"><h2 id="packs">${escape(copy.heading)}</h2><span data-pack-currency aria-live="polite"><noscript>USD</noscript></span></div>
  <p class="pack-note">${escape(copy.summary)}</p>
  ${table}
  <p class="pack-note">${copy.unit==='stack'?'Select the stack to review it in the catalog.':'Select a pack to review it in the catalog. Unit prices are rounded to the nearest cent.'}</p>
  <div class="pack-actions"><a class="ap-button" data-pack-target href="${target}">View in catalog</a><a href="/coas">Lab reports</a></div>
</div>
</main>${footer}</body></html>\n`;
}

function publish(destination, products) {
  const sitemap = path.join(destination,'sitemap.xml');
  const xml = fs.readFileSync(sitemap,'utf8');
  if (!xml.includes('</urlset>')) throw Error('Missing sitemap closing tag');
  const ids = new Set(products.map(product=>product.id));
  const routes = new Set();
  const entries = [];
  const assets = publishAssets(destination);
  fs.mkdirSync(path.join(destination,'product'),{recursive:true});
  for (const group of groups) {
    const key = group.toLowerCase().replaceAll(' ','-');
    const rows = require('../nextzy-app/lib/variants/'+(key==='products'?'vials':key)+'.json');
    for (const row of rows) {
      if (ids.has(row.productId) || row.variants.every(label=>catalogPacks.some(p=>p.name===row.name && p.label===label))) continue;
      const slug = 'format-'+key+'-'+row.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
      if (routes.has(slug) || ids.has(slug)) throw Error('Duplicate product route '+slug);
      routes.add(slug);
      const url = 'https://getpurelabs.com/product/'+slug;
      fs.writeFileSync(path.join(destination,'product',slug+'.html'),render(row,group,key,url,slug,assets));
      if (!xml.includes('<loc>'+url+'</loc>')) entries.push('  <url><loc>'+url+'</loc></url>');
    }
  }
  if (entries.length) fs.writeFileSync(sitemap,xml.replace('</urlset>',entries.join('\n')+'\n</urlset>'));
  console.log('Published '+routes.size+' format pages and added '+entries.length+' sitemap entries.');
}
module.exports = {publish};
