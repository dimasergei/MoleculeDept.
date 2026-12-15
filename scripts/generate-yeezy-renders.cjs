'use strict';

const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { createHash } = require('node:crypto');
const mono = require('./label-type/storefront.json');
const {products} = require('../nextzy-app/lib/products.ts');
const catalog = require('../lib/catalog.json');
const artwork = require('../assets/products-pure/manifest.json');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'nextzy-app/public/assets/yeezy-products');
const source = filename => sharp(path.join(__dirname, 'studio-products', filename));

// Geometry in pixels on the square 1254px studio photographs.
const powder = {front: 'vial.webp', back: 'vial-back.webp', radius: 278, highlight: 158, refraction: 1.035, printWidth: 510, printHeight: 200, center: 720};
const water = {front: 'water.webp', back: 'water.webp', radius: 243, highlight: 147, refraction: 1.12, printWidth: 440, printHeight: 132, center: 755};
const samples = 4;

// The catalog lists equal-part blends by component. Never silently collapse
// unequal amounts, volumes or concentrations into a single strength.
function lowestStrength({code, variants}) {
  const amounts = variants.map(({size}) => {
    const parts = size.split('/');
    if (!/^[1-9]\d*mg$/.test(parts[0]) || !parts.every(part => part === parts[0])) {
      throw Error('Check glass strength for ' + code + ' (' + size + ')');
    }
    return Number(parts[0].slice(0, -2));
  });
  if (!amounts.length) throw Error('Missing variants for ' + code);
  return String(Math.min(...amounts));
}

// Rasterize the storefront's JetBrains Mono outlines once per code. Both
// views use this same physical print, including its .08em tracking.
function lettering(text, fontSize) {
  const tracking = mono.unitsPerEm * 0.08;
  const step = mono.advance + tracking;
  const width = text.length * step - tracking;
  const scale = Math.min(fontSize / mono.unitsPerEm, 364 / width);
  const paths = Array.from(text, (letter, index) => {
    if (!mono.paths[letter]) throw Error('Missing glass lettering for ' + text);
    return `<path transform="translate(${index * step - width / 2} 0)" d="${mono.paths[letter]}"/>`;
  });
  return {
    width: width * scale,
    at(x, y) {
      const baseline = y + mono.capHeight * scale / 2;
      return `<g transform="translate(${x} ${baseline}) scale(${scale} ${-scale})">${paths.join('')}</g>`;
    }
  };
}

function printMask({printWidth, printHeight}, code, strength) {
  // Center the whole inscription before projecting it around the glass.
  // Measure the actual digits so 5, 10 and 500 get the same gap.
  const title = lettering(code, strength ? 105 : 132);
  const superscript = strength ? lettering(strength, 56) : null;
  const gap = 3;
  const x = printWidth / 2;
  if (superscript && title.width + gap + superscript.width > printWidth) {
    throw Error('Glass inscription too wide for ' + code);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${printWidth * samples}" height="${printHeight * samples}" viewBox="0 0 ${printWidth} ${printHeight}">
    ${superscript ? title.at(x - (superscript.width + gap) / 2, 111) : title.at(x, printHeight / 2)}
    ${superscript ? superscript.at(x + (title.width + gap) / 2, 65) : ''}
  </svg>`;
  return sharp(Buffer.from(svg)).ensureAlpha().extractChannel('alpha').raw().toBuffer();
}

async function printVial(vial, mask, rear, fill) {
  const {radius, highlight, refraction, printWidth, printHeight} = vial;
  const width = printWidth * samples, height = printHeight * samples;
  const projected = Buffer.alloc(width * height);
  // Inverse projection of a cylindrical wall. Viewed through the opposite
  // wall, the same ink is horizontally mirrored, refracted and out of focus.
  for (let x = 0; x < width; x++) {
    const offset = (x + .5 - width / 2) / samples;
    const angle = Math.asin(offset / radius / (rear ? -refraction : 1));
    const u = Math.floor(width / 2 + radius * angle * samples);
    if (u < 0 || u >= width) continue;
    const rise = Math.round((rear ? -14 : 16) * (1 - Math.cos(angle)) * samples);
    for (let y = Math.max(0, -rise); y < Math.min(height, height - rise); y++) {
      projected[y * width + x] = mask[(y + rise) * width + u];
    }
  }
  const alpha = await sharp(projected, {raw: {width, height, channels: 1}})
    .resize(printWidth, printHeight).blur(rear ? 1.45 : .45).greyscale().raw().toBuffer();
  // Anchor the reflected light to the softboxes visible in each photograph.
  // The front ink is satin black. The far print sits behind the bright glass.
  const input = Buffer.alloc(printWidth * printHeight * 4);
  for (let x = 0; x < printWidth; x++) {
    const distance = Math.abs(x + .5 - printWidth / 2);
    const light = Math.exp(-.5 * ((distance - highlight) / 25) ** 2);
    const edge = (distance / radius) ** 2;
    const tone = rear ? 75 + 58 * light + 44 * edge : 17 + 23 * light + 16 * edge;
    for (let i = x; i < alpha.length; i += printWidth) {
      input[4*i] = input[4*i+1] = input[4*i+2] = Math.round(tone);
      input[4*i+3] = alpha[i];
    }
  }
  const raw = {width: printWidth, height: printHeight, channels: 4};
  const left = 627 - printWidth / 2;
  const top = vial.center - (rear ? 20 : 0) - printHeight / 2;
  const layers = [{input, raw, left, top}];
  if (fill) layers.push(fill);
  return encode(source(rear ? vial.back : vial.front).composite(layers));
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
  if (!products.length || ['id', 'code', 'image'].some(key =>
    new Set(products.map(product => product[key])).size !== products.length
  )) throw Error('Check product artwork mapping.');
  const fills = await powderPairs();
  const unique = new Set();
  for (const product of products) {
    const {code, image} = product;
    const file = path.basename(image, '.webp');
    let data, back;
    const vial = vialFor(product, file);
    if (vial) {
      const pair = vial === powder ? powderPair(product, fills) : null;
      const mask = await printMask(vial, code, pair && lowestStrength(product));
      data = await printVial(vial, mask, false, pair?.front);
      back = await printVial(vial, mask, true, pair?.back);
    } else {
      [data, back] = await supplyPhotos(file);
    }
    if (!back || data.equals(back)) throw Error('Expected a distinct back view for ' + file);
    for (const view of [data, back]) unique.add(createHash('sha256').update(view).digest('hex'));
    fs.writeFileSync(path.join(output, file + '.webp'), data);
    fs.writeFileSync(path.join(output, file + '-back.webp'), back);
  }
  if (unique.size !== products.length * 2) throw Error('Duplicate product artwork.');
  console.log('Verified front and back artwork for ' + products.length + ' products.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
