'use strict';

const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { createHash } = require('node:crypto');
const {products} = require('../nextzy-app/lib/products.ts');
const catalog = require('../lib/catalog.json');
const artwork = require('../assets/products-pure/manifest.json');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'nextzy-app/public/assets/yeezy-products');
const variantOutput = path.join(root, 'nextzy-app/public/assets/pure-variants');
const source = filename => sharp(path.join(__dirname, 'studio-products', filename));

// The paper label follows the live hero's visual system: white satin
// gradient, Pure wordmark, full name, plain strength and the black PURE mark.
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
function heroLabel(width,height,product,rear=false,flat=false){
  const brandSize=Math.round(width*(flat?.08:.16)), x=Math.round(width*.17);
  // The visible mark spans x=6..26, y=7..25 of the original 32-unit glyph.
  const brandY=Math.round(height*(flat?.22:.20));
  const scale=brandSize*.78/18;
  const brandX=Math.round(x+20*scale+brandSize*.14);
  const reverse=rear&&!flat;
  const nameLines=names(product.name);
  const maxChars=Math.max(...nameLines.map(line=>line.length));
  const nameSize=Math.min(Math.round(width*.125),Math.floor((width-x-24)/(maxChars*.62)));
  const spec=strengthLabel(product);
  const specSize=Math.min(Math.round(width*.098),Math.floor((width-x-24)/(spec.length*.61)));
  const bottom=height-Math.round(height*.10);
  const nameY=bottom-specSize-23-(nameLines.length-1)*(nameSize+5);
  const svg = content => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${content}</svg>`);
  const paper = `
    <defs><linearGradient id="paper"><stop stop-color="#c6cad5"/><stop offset=".12" stop-color="#f8faff"/><stop offset=".4" stop-color="#fff"/><stop offset=".65" stop-color="#f2f4fa"/><stop offset=".83" stop-color="#d3d6e0"/><stop offset=".94" stop-color="#eeeef2"/><stop offset="1" stop-color="#c5c8d4"/></linearGradient></defs>
    <rect width="${width}" height="${height}" rx="${Math.round(width*.04)}" fill="${flat?'#f7f8fa':'url(#paper)'}" stroke="#d3d6df" stroke-width="1"/>`;
  const ink = `
    <g font-family="Arial, Helvetica, sans-serif" fill="#070709">
      ${mark(x-6*scale,brandY-25*scale,scale)}
      <text x="${brandX}" y="${brandY}" font-size="${brandSize}" font-weight="700" letter-spacing="-2">Pure</text>
      ${reverse?`<path stroke="#73757e" stroke-width="2" d="M${x} ${height*.29}H${width-x}"/>
      <text x="${x}" y="${height*.39}" font-size="${Math.round(width*.054)}">Catalog code</text>
      <text x="${x}" y="${height*.49}" font-size="${Math.round(width*.082)}" font-weight="700">${escape(product.code)}</text>`:''}
      ${nameLines.map((line,i)=>`<text x="${x}" y="${nameY+i*(nameSize+5)}" font-size="${nameSize}" font-weight="700" letter-spacing="-1">${escape(line)}</text>`).join('')}
      <text x="${x}" y="${bottom}" font-size="${specSize}">${escape(spec)}</text>
    </g>`;
  return flat ? svg(paper + ink) : {paper:svg(paper), ink:svg(ink)};
}

// Invert the camera's cylindrical projection into the flat, double-resolution
// print. The paper and its reflections must stay fixed for the rotating viewer.
async function wrapInk(ink,width,height){
  const source=await sharp(ink,{density:144}).ensureAlpha().raw().toBuffer();
  const input=Buffer.alloc(width*height*4), radius=width/2, stride=width*2*4;
  const halfAngle=1.08, depth=radius*.11;
  // Leave the blank reference row sampled by vial-turn.tsx untouched.
  const first=Math.round(height*.05)+1, last=Math.round(height*.05)+Math.round(height*.90);
  for(let x=0;x<width;x++){
    const u=(x+.5-radius)/radius, angle=Math.asin(u);
    if(Math.abs(angle)>=halfAngle)continue;
    const sx=width*(1+angle/halfAngle)-.5;
    if(sx<0||sx>=width*2-1)continue;
    const sy=.5+2*depth*(1-Math.cos(angle));
    const dx=sx-Math.floor(sx), dy=sy-Math.floor(sy);
    const a=(1-dx)*(1-dy), b=dx*(1-dy), c=(1-dx)*dy, d=dx*dy;
    for(let y=first;y<last;y++){
      const i=(2*y+Math.floor(sy))*stride+Math.floor(sx)*4, j=i+stride;
      // Interpolate in premultiplied alpha so fine strokes keep their colour.
      const p=a*source[i+3], q=b*source[i+7], r=c*source[j+3], s=d*source[j+7];
      const opacity=p+q+r+s;
      if(opacity<.5)continue;
      const out=(y*width+x)*4;
      for(let k=0;k<3;k++){
        input[out+k]=Math.round((p*source[i+k]+q*source[i+4+k]+r*source[j+k]+s*source[j+4+k])/opacity);
      }
      input[out+3]=Math.round(opacity);
    }
  }
  return {input,raw:{width,height,channels:4}};
}
async function printVial(vial,product,rear,fill){
  const layers=[];
  if(fill)layers.push(fill);
  const {labelWidth:width,labelHeight:height,labelTop:top}=vial;
  const {paper,ink}=heroLabel(width,height,product,rear);
  const left=627-Math.floor(width/2);
  layers.push({input:paper,left,top},{...await wrapInk(ink,width,height),left,top});
  return encode(source(rear?vial.back:vial.front).composite(layers));
}

// Center these accessories at the existing scale. The storefront supplies
// their names and specs, so keep both views free of extra printed captions.
const photoOnlySupplyIds = new Set([
  'insulin-syringes', 'vial-organizer', 'insulated-travel-pouch',
  'sharps-container', 'silicone-vial-caps', 'portable-peptide-fridge'
]);
async function brandSupply(bytes,product,rear){
  const size=1254;
  const photo=await sharp(bytes).resize(940,940,{fit:'contain',background:'#fff'}).toBuffer();
  const photoOnly=photoOnlySupplyIds.has(product.id);
  const layers=[{input:photo,left:157,top:photoOnly?157:0}];
  if(!photoOnly) layers.push({input:heroLabel(460,240,product,rear,true),left:397,top:985});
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
  const variantImages = new Set();
  let variantCount = 0;
  for (const product of products) {
    const {id, image, variants} = product;
    const file = path.basename(image, '.webp');
    const vial = vialFor(product, file);
    const pair = vial === powder ? powderPair(product, fills) : null;
    const photos = vial ? null : await supplyPhotos(file);
    const render = item => vial ? Promise.all([
      printVial(vial, item, false, pair?.front),
      printVial(vial, item, true, pair?.back)
    ]) : Promise.all(photos.map((photo,index)=>brandSupply(photo,item,index===1)));
    const [data, back] = await render(product);
    if (!back || data.equals(back)) throw Error('Expected a distinct back view for ' + file);
    for (const view of [data, back]) unique.add(createHash('sha256').update(view).digest('hex'));
    fs.writeFileSync(path.join(output, file + '.webp'), data);
    fs.writeFileSync(path.join(output, file + '-back.webp'), back);

    if (variants.length < 2) continue;
    if (!/^[a-z0-9-]+$/.test(id)) throw Error('Invalid variant image ID: ' + id);
    // Filename indices follow the picker order, independently of the default artwork's lowest strength.
    const defaultLabel = strengthLabel(product);
    for (const [index, variant] of variants.entries()) {
      const selected = {...product, variants: [variant]};
      const views = strengthLabel(selected) === defaultLabel ? [data, back] : await render(selected);
      for (const [side, bytes] of views.entries()) {
        const filename = id + '-' + index + (side ? '-back' : '') + '.webp';
        const hash = createHash('sha256').update(bytes).digest('hex');
        if (variantImages.has(hash)) throw Error('Duplicate variant artwork: ' + filename);
        variantImages.add(hash);
        fs.writeFileSync(path.join(variantOutput, filename), bytes);
      }
      variantCount++;
    }
  }
  if (unique.size !== products.length * 2) throw Error('Duplicate product artwork.');
  console.log('Verified front and back artwork for ' + products.length + ' products.');
  console.log('Verified ' + variantImages.size + ' images for ' + variantCount + ' selectable variants.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
