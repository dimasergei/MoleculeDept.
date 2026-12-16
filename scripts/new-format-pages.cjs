'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {header,footer} = require('../lib/plain-shell.cjs');
const {catalogPacks} = require('../nextzy-app/lib/catalog-packs.ts');
const groups = ['Products','Nasal sprays','Capsules','Pens','Creams','Supplies'];
const escape = value => value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

const {supplyPrice,packDisplay} = require('../nextzy-app/lib/supply-prices.ts');
const {skuKey} = require('../lib/commerce-eligibility.js');

function packOptions(row,key,slug,url) {
  const id = 'format-'+key+'-'+encodeURIComponent(row.name);
  const variants = [];
  const rows = row.variants.map(label=>{
    const price = supplyPrice(id,label);
    const link = url+'?size='+encodeURIComponent(label);
    const item = {'@type':'Product','@id':link+'#product',name:row.name+' '+label,size:label,
      sku:skuKey(slug,label),url:link,brand:{'@type':'Brand',name:'PURE'}};
    let cell = '<td>Unavailable</td>';
    if (price) {
      if (![price.usdCents,price.cadCents].every(n=>Number.isSafeInteger(n)&&n>0)) throw Error('Invalid pack price '+id+' '+label);
      item.offers = {'@type':'Offer','@id':link+'#offer',url:link,priceCurrency:'USD',price:(price.usdCents/100).toFixed(2)};
      cell = '<td data-pack-usd="'+price.usdCents+'" data-pack-cad="'+price.cadCents+'">'+packDisplay(id,label,'USD')+'</td>';
    }
    variants.push(item);
    return '<tr><th scope="row">'+escape(label)+'</th>'+cell+'</tr>';
  });
  const table = '<table aria-labelledby="packs" data-pack-table><thead><tr><th scope="col">Pack option</th><th scope="col">Price (<span data-pack-currency>USD</span>)</th></tr></thead><tbody>'+rows.join('')+'</tbody></table>';
  return {table,variants};
}

function render(row,group,key,url,slug) {
  const format = group==='Products'?'Vials':group;
  // The select ID contains an encoded name. Escape the whole ID for a URL fragment.
  const target = '/#'+encodeURIComponent('option-format-'+key+'-'+encodeURIComponent(row.name));
  const title = row.name+' | '+format+' | Pure';
  const description = row.variants.length===1 ? row.name+' in the Pure catalog. Pack option '+row.variants[0]+'.' : 'View '+row.variants.length+' pack options for '+row.name+' in the Pure catalog, including '+row.variants[0]+'.';
  const {table,variants} = packOptions(row,key,slug,url);
  const data = {'@context':'https://schema.org',category:format,description,
    ...(variants.length===1 ? variants[0] : {'@type':'ProductGroup','@id':url+'#product-group',name:row.name,url,
      productGroupID:slug,variesBy:['https://schema.org/size'],hasVariant:variants})};
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)}</title><meta name="description" content="${escape(description)}">
<link rel="canonical" href="${url}">
<link rel="stylesheet" href="/assets/plain-store.css"><link rel="stylesheet" href="/assets/pure-light.css">
<script defer src="/assets/plain-store.js"></script>
<script defer src="/display-pricing.js"></script><script defer src="/locale.js"></script>
<script defer src="/assets/format-page-prices.js"></script>
<script type="application/ld+json" data-pack-schema>${JSON.stringify(data).replaceAll('<','\\u003c')}</script>
</head><body>${header}<main>
<p class="guide-meta"><a href="/#catalog">Catalog</a> / ${format}</p>
<h1>${escape(row.name)}</h1>
<p class="guide-meta">For laboratory research only. Not for human or animal use.</p>
<h2 id="packs">Pack options</h2>
${table}
<p><a class="ap-button" data-pack-target href="${target}">View in catalog</a></p>
</main>${footer}</body></html>\n`;
}

function publish(destination, products) {
  const sitemap = path.join(destination,'sitemap.xml');
  const xml = fs.readFileSync(sitemap,'utf8');
  if (!xml.includes('</urlset>')) throw Error('Missing sitemap closing tag');
  const ids = new Set(products.map(product=>product.id));
  const routes = new Set();
  const entries = [];
  fs.mkdirSync(path.join(destination,'assets'),{recursive:true});
  fs.copyFileSync(path.join(__dirname,'format-page-prices.js'),path.join(destination,'assets','format-page-prices.js'));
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
      fs.writeFileSync(path.join(destination,'product',slug+'.html'),render(row,group,key,url,slug));
      if (!xml.includes('<loc>'+url+'</loc>')) entries.push('  <url><loc>'+url+'</loc></url>');
    }
  }
  if (entries.length) fs.writeFileSync(sitemap,xml.replace('</urlset>',entries.join('\n')+'\n</urlset>'));
  console.log('Published '+routes.size+' format pages and added '+entries.length+' sitemap entries.');
}
module.exports = {publish};
