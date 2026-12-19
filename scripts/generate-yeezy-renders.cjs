'use strict';

const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { createHash } = require('node:crypto');
const {products} = require('../nextzy-app/lib/products.ts');
const {catalogInk,catalogBackInk} = require('../nextzy-app/lib/ink.js');
const catalog = require('../lib/catalog.json');
const artwork = require('../assets/products-pure/manifest.json');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'nextzy-app/public/assets/yeezy-products');
const variantOutput = path.join(root, 'nextzy-app/public/assets/pure-variants');
const source = filename => sharp(path.join(__dirname, 'studio-products', filename));

// Keep the studio crop and rotation surface aligned on both sides.
const powder = {front:'vial.webp',back:'vial-back.webp',labelWidth:538,labelHeight:580,labelTop:493};
const water = {front:'water.webp',back:'water.webp',labelWidth:466,labelHeight:490,labelTop:535};
const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const mark = (x,y,scale) => `<g transform="translate(${x} ${y}) scale(${scale})"><g fill="#070709" transform="matrix(1 0 -0.3333333333 1 10.6666666667 7)"><rect x="0" y="4" width="4" height="10"/><rect x="6" y="0" width="4" height="18"/><rect x="12" y="2" width="4" height="14"/></g></g>`;
function strengthLabel(product){
  const variant=[...product.variants].sort((a,b)=>parseFloat(a.size)-parseFloat(b.size))[0];
  if(!variant)throw Error('Missing product variant: '+product.id);
  return (variant.sizeLabel||variant.size).replace(/(\d)(mg|mL|mcg|IU|mm)\b/g,'$1 $2').replace(/\s*\/\s*/g,' / ');
}
function names(name,max=22){
  const words=name.split(/\s+/), lines=[];
  for(const word of words){
    const previous=lines.at(-1);
    if(previous&&previous.length+word.length+1<=max)lines[lines.length-1]+=' '+word;
    else lines.push(word);
  }
  return lines;
}
function flatLabel(width,height,product){
  const brandSize=Math.round(width*.08), x=Math.round(width*.17);
  // The visible mark spans x=6..26, y=7..25 of the original 32-unit glyph.
  const brandY=Math.round(height*.22);
  const scale=brandSize*.78/18;
  const brandX=Math.round(x+20*scale+brandSize*.14);
  const nameLines=names(product.name);
  const maxChars=Math.max(...nameLines.map(line=>line.length));
  const nameSize=Math.min(Math.round(width*.125),Math.floor((width-x-24)/(maxChars*.62)));
  const spec=strengthLabel(product);
  const specSize=Math.min(Math.round(width*.098),Math.floor((width-x-24)/(spec.length*.61)));
  const bottom=height-Math.round(height*.10);
  const nameY=bottom-specSize-23-(nameLines.length-1)*(nameSize+5);
  const svg = content => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${content}</svg>`);
  const paper = `
    <rect width="${width}" height="${height}" rx="${Math.round(width*.04)}" fill="#f7f8fa" stroke="#d3d6df" stroke-width="1"/>`;
  const ink = `
    <g font-family="Arial, Helvetica, sans-serif" fill="#070709">
      ${mark(x-6*scale,brandY-25*scale,scale)}
      <text x="${brandX}" y="${brandY}" font-size="${brandSize}" font-weight="700" letter-spacing="-2">Pure</text>
      ${nameLines.map((line,i)=>`<text x="${x}" y="${nameY+i*(nameSize+5)}" font-size="${nameSize}" font-weight="700" letter-spacing="-1">${escape(line)}</text>`).join('')}
      <text x="${x}" y="${bottom}" font-size="${specSize}">${escape(spec)}</text>
    </g>`;
  return svg(paper + ink);
}

// Project the whole print before rasterizing so the selected size and the
// studio image use identical outlines on every build machine. The first and
// last 5% stay clear of ink for the paper sample and rotation in vial-turn.tsx.
async function printVial(vial,product,rear,fill){
  const {labelWidth:width,labelHeight:height,labelTop:top}=vial;
  const shape=vial===water?'water':'vial';
  const ink=rear?catalogBackInk(shape):catalogInk(shape,product.name,strengthLabel(product),null);
  if(ink.width!==width||ink.height!==height)throw Error('Unexpected label bounds for '+product.id);
  const svg=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><linearGradient id="paper">
 <stop stop-color="#101011"/><stop offset=".023" stop-color="#2a2a2c"/><stop offset=".09" stop-color="#49494c"/>
 <stop offset=".17" stop-color="#2a2a2c"/><stop offset=".37" stop-color="#1c1c1e"/><stop offset=".72" stop-color="#111113"/>
 <stop offset=".87" stop-color="#080809"/><stop offset=".944" stop-color="#252528"/><stop offset=".981" stop-color="#444447"/><stop offset="1" stop-color="#131314"/>
</linearGradient></defs>
    <path d="${ink.paper}" fill="url(#paper)"/>
    <path d="${ink.logo}" fill="#fff" stroke="#fff" stroke-width="1.2"/>
    ${rear?`<path d="${ink.notice}" fill="#f7f7f8"/>`:`<path d="${ink.title}" fill="#fff"/><path d="${ink.spec}" fill="#f7f7f8"/>`}
  </svg>`);
  const label=await sharp(svg,{density:144}).resize(width,height).png().toBuffer();
  // Match the blue contents of the two BluCu photos. Texture sheets are
  // reused by other products, so colour a private copy and retain its alpha.
  if(fill && (product.id==='ghk-cu' || product.id==='glow')){
    const input=Buffer.from(fill.input);
    for(let i=0;i<input.length;i+=4){
      input[i]=Math.round(input[i]*.32);
      input[i+1]=Math.round(input[i+1]*.62);
      input[i+2]=Math.min(255,Math.round(input[i+2]*1.08));
    }
    fill={...fill,input};
  }
  const layers=fill?[fill]:[];
  layers.push({input:label,left:627-Math.floor(width/2),top});
  return encode(source(rear?vial.back:vial.front).composite(layers));
}

// Center these accessories at the existing scale. The storefront supplies
// their names and specs, so keep both views free of extra printed captions.
const photoOnlySupplyIds = new Set([
  'insulin-syringes', 'vial-organizer', 'insulated-travel-pouch',
  'sharps-container', 'silicone-vial-caps', 'portable-peptide-fridge'
]);
async function brandSupply(bytes,product){
  const size=1254;
  const photo=await sharp(bytes).resize(940,940,{fit:'contain',background:'#fff'}).toBuffer();
  const photoOnly=photoOnlySupplyIds.has(product.id);
  const layers=[{input:photo,left:157,top:photoOnly?157:0}];
  if(!photoOnly) layers.push({input:flatLabel(460,240,product),left:397,top:985});
  return encode(sharp({create:{width:size,height:size,channels:3,background:'#fff'}})
   .composite(layers));
}

// Only the alcohol pads still come from the original multi-product sheets.
// Each crop is [source, left, top, side]. All other accessories have paired files.
const sheetPhotos = {
  'alcohol-pads': [['accessories.webp', 682, 68, 504], ['backs-1.webp', 1]]
};

const encode = image => image.webp({quality: 95, effort: 5, smartSubsample: true}).toBuffer();

// One vial per row, front on the left and back on the right. The feathered
// edges meet the inner wall of the glass. Keep pairs stable if products move.
const powderSheets = {
  'powder-1.webp': ['RT-01', 'TZ-01', 'SM-01'],
  'powder-2.webp': ['TB-01', 'CG-01', 'KP-01'],
  'powder-3.webp': ['GH-01', 'BP-01', 'WV-01'],
  'powder-4.webp': ['GL-01', 'CI-01', 'ND-01']
};

async function powderPairs() {
  const pairs = new Map();
  const unique = new Set();
  const width = 516, height = 324;
  for (const [sheet, codes] of Object.entries(powderSheets)) {
    const photo = source(sheet);
    const size = await photo.metadata();
    if (size.width !== 2 * width || size.height !== codes.length * height || !size.hasAlpha) {
      throw Error('Check powder sheet dimensions and transparency for ' + sheet);
    }
    for (const [row, code] of codes.entries()) {
      async function layer(column) {
        const crop = photo.clone().extract({left: column * width, top: row * height, width, height});
        const input = await crop.raw().toBuffer();
        const hash = createHash('sha256').update(input).digest('hex');
        if (unique.has(hash)) throw Error('Duplicate powder photograph for ' + code);
        unique.add(hash);
        return {input, raw: {width, height, channels: 4}, left: 369, top: 820};
      }
      pairs.set(code, {front: await layer(0), back: await layer(1)});
    }
  }
  return pairs;
}

// Keep the original twelve studio pairs. Restored vials reuse a matched
// front/back powder texture, with a stable choice independent of catalog order.
// The inscription always comes from the grouped product, never the texture.
function powderPair(product, fills) {
  const {id, code, variants} = product;
  if (fills.has(code)) return fills.get(code);
  const sku = /^PU-(\d+)$/.exec(code);
  const record = catalog.find(item => item.id === id);
  if (!sku || record?.sku_code !== code || !variants.every(({size}) =>
    record.variants.some(variant => variant.size === size) &&
    artwork.some(view => view.product_id === id && view.size === size && view.contents === 'lyophilized compound')
  )) throw Error('Unverified vial code, form or strength for ' + id);
  return Array.from(fills.values())[Number(sku[1]) % fills.size];
}

function vialFor({id, code, group, variants}, file) {
  if (id === 'bac-3' || id === 'bac-10') {
    const volume = id.slice(4);
    if (group !== 'Supplies' || file !== id || code !== 'RS-' + volume.padStart(2, '0') ||
        variants.length !== 1 || variants[0].size !== volume + ' mL') {
      throw Error('Check reconstitution solution artwork and volume for ' + id);
    }
    return water;
  }
  if (file === 'bac-water') return water;
  return group === 'Products' ? powder : null;
}

async function supplyPhotos(file) {
  const pair = sheetPhotos[file];
  if (!pair) {
    // Web-ready supplier photos. Preserve the original print on the syringe.
    return Promise.all(['', '-back'].map(async suffix => {
      const photo = path.join(__dirname, 'studio-products', 'supplies', file + suffix + '.webp');
      const bytes = await fs.promises.readFile(photo);
      const {format, width, height} = await sharp(bytes).metadata();
      if (format !== 'webp' || width !== height) throw Error('Expected a square WebP: ' + photo);
      return bytes;
    }));
  }
  const [[front, left, top, side], [rear, index]] = pair;
  const {width, height} = await source(rear).metadata();
  if (width !== height || width % 2) throw Error('Expected a square 2×2 sheet: ' + rear);
  const half = width / 2;
  return Promise.all([
    encode(source(front).extract({left, top, width: side, height: side})),
    encode(source(rear).extract({left: (index % 2) * half, top: Math.floor(index / 2) * half, width: half, height: half}))
  ]);
}

async function main() {
  fs.mkdirSync(output, {recursive: true});
  fs.mkdirSync(variantOutput, {recursive: true});
  // The hero and three mobile best sellers use the same background. Keep
  // their HTML labels sharp and ship just one phone-sized raster for all four.
  await source('vial.webp').resize({width:720,withoutEnlargement:true})
    .webp({quality:88,effort:5}).toFile(path.join(output,'..','pure-vial-mobile.webp'));
  if (!products.length || ['id', 'code', 'image'].some(key =>
    new Set(products.map(product => product[key])).size !== products.length
  )) throw Error('Check product artwork mapping.');
  const fills = await powderPairs();
  const unique = new Set();
  const uniqueVariantViews = new Set();
  let variantImageCount = 0, uniqueCatalogViews = 0;
  let variantCount = 0;
  for (const product of products) {
    const {id, image, variants} = product;
    const file = path.basename(image, '.webp');
    const vial = vialFor(product, file);
    const pair = vial === powder ? powderPair(product, fills) : null;
    const photos = vial ? null : await supplyPhotos(file);
    const render = (item, existingBack) => vial ? Promise.all([
      printVial(vial, item, false, pair?.front),
      existingBack || printVial(vial, item, true, pair?.back)
    ]) : Promise.all(photos.map(photo=>brandSupply(photo,item)));
    const [data, back] = await render(product);
    if (!back || data.equals(back)) throw Error('Expected a distinct back view for ' + file);
    // Standardized vial backs may have identical pixels; front and accessory checks stay strict.
    for (const view of (vial ? [data] : [data, back])) {
      unique.add(createHash('sha256').update(view).digest('hex'));
      uniqueCatalogViews++;
    }
    fs.writeFileSync(path.join(output, file + '.webp'), data);
    fs.writeFileSync(path.join(output, file + '-back.webp'), back);

    if (variants.length < 2) continue;
    if (!/^[a-z0-9-]+$/.test(id)) throw Error('Invalid variant image ID: ' + id);
    // Filename indices follow the picker order, independently of the default artwork's lowest strength.
    const defaultLabel = strengthLabel(product);
    for (const [index, variant] of variants.entries()) {
      const selected = {...product, variants: [variant]};
      const views = strengthLabel(selected) === defaultLabel ? [data, back] : await render(selected, vial ? back : undefined);
      for (const [side, bytes] of views.entries()) {
        const filename = id + '-' + index + (side ? '-back' : '') + '.webp';
        const hash = createHash('sha256').update(bytes).digest('hex');
        if (!vial || !side) {
          if (uniqueVariantViews.has(hash)) throw Error('Duplicate variant artwork: ' + filename);
          uniqueVariantViews.add(hash);
        }
        variantImageCount++;
        fs.writeFileSync(path.join(variantOutput, filename), bytes);
      }
      variantCount++;
    }
  }
  if (unique.size !== uniqueCatalogViews) throw Error('Duplicate product artwork.');
  console.log('Verified front and back artwork for ' + products.length + ' products.');
  console.log('Verified ' + variantImageCount + ' images for ' + variantCount + ' selectable variants.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
