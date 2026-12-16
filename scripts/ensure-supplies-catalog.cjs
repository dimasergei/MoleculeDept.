'use strict';

const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const catalogPath = path.join(root, 'lib', 'catalog.json');
const imageMapPath = path.join(root, 'product-images.js');
const publicBuildPath = path.join(root, 'public-build');
const finalize = process.argv.includes('--finalize');
// The pricing API and saved carts key variants by their exact size strings.
// Publish the same options and photos that the storefront exposes.
const {products} = require('../nextzy-app/lib/products.ts');
// The two legacy solutions already have authoritative checkout IDs, bulk prices
// and product images. Only supplement the catalog with accessory records.
const existing = new Set(require('../config/catalog-availability-20261209.json').variants.map(v => v.product_id));
const accessories = products.filter(product => product.group === 'Supplies' && !existing.has(product.id));
const supplies = accessories.map(({id, code, name, group, variants}) => ({
  id, sku_code: code, name, category: 'supplies', group, form: 'supply',
  blurb: variants[0].size,
  variants: variants.map(({size, priceUSD}) => ({size, price: priceUSD}))
}));
const supplyImages = Object.fromEntries(accessories.map(({id, image}) => [id, image.replace(/^\//, '')]));

function quoteJs(value) {
  return JSON.stringify(String(value));
}

function injectSuppliesIntoBrowserCatalog(source) {
  if (!source.includes('id: "insulin-syringes"')) {
    const marker = '\n].map((product) => ({';
    const index = source.indexOf(marker);
    if (index < 0) return { source, changed: false };
    const blocks = supplies.map(item => `  {\n    id: ${quoteJs(item.id)},\n    sku_code: ${quoteJs(item.sku_code)},\n    name: ${quoteJs(item.name)},\n    category: "supplies",\n    group: "Supplies",\n    form: "supply",\n    blurb: ${quoteJs(item.blurb)},\n    variants: [[${quoteJs(item.variants[0].size)}, ${item.variants[0].price}]],\n  },`).join('\n');
    source = source.slice(0, index) + '\n' + blocks + source.slice(index);
  }
  if (!source.includes('  "Supplies",\n];')) {
    const groupMarker = '  "Reconstitution Solution & Supplies",\n];';
    if (source.includes(groupMarker)) {
      source = source.replace(groupMarker, '  "Reconstitution Solution & Supplies",\n  "Supplies",\n];');
    }
  }
  return { source, changed: true };
}

function updateBuiltBrowserCatalogs() {
  const candidates = [path.join(publicBuildPath, 'products.js')];
  const staticDir = path.join(publicBuildPath, 'assets', 'pure-static');
  if (fs.existsSync(staticDir)) {
    for (const name of fs.readdirSync(staticDir)) {
      if (/^products\.[a-f0-9]{16}\.js$/.test(name)) candidates.push(path.join(staticDir, name));
    }
  }
  let patched = 0;
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    const original = fs.readFileSync(file, 'utf8');
    const result = injectSuppliesIntoBrowserCatalog(original);
    if (!result.source.includes('id: "insulin-syringes"')) continue;
    if (result.source !== original) fs.writeFileSync(file, result.source);
    patched += 1;
  }
  if (fs.existsSync(publicBuildPath) && patched === 0) {
    throw new Error('Could not inject supplies into a built browser catalog.');
  }
  return patched;
}

function updateCatalog() {
  const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
  for (const item of supplies) {
    const index = catalog.findIndex(entry => entry && entry.id === item.id);
    if (index >= 0) catalog[index] = item;
    else catalog.push(item);
  }
  fs.writeFileSync(catalogPath, JSON.stringify(catalog));
}

// The static storefront reads the manifest and root assets before Next exports.
function updateSupplyArtwork() {
  const manifestPath = path.join(root, 'assets/products-pure/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    .filter(row => !Object.hasOwn(supplyImages, row.product_id));
  for (const {id, name, variants} of supplies) {
    const file = supplyImages[id];
    const destination = path.join(root, file);
    fs.mkdirSync(path.dirname(destination), {recursive: true});
    fs.copyFileSync(path.join(root, 'nextzy-app/public', file), destination);
    for (const {size} of variants) {
      manifest.push({product_id: id, name, size, file, label: 'white', contents: 'supply'});
    }
  }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
}

function updateImageMap() {
  let imageMap = fs.readFileSync(imageMapPath, 'utf8');
  if (imageMap.includes('"insulin-syringes"')) return;

  const fallbackLines = Object.entries(supplyImages)
    .map(([id, src]) => `  "${id}": "${src}",`)
    .join('\n');
  const fallbackEnd = imageMap.indexOf('\n};', imageMap.indexOf('const PRODUCT_IMAGE_FALLBACKS'));
  if (fallbackEnd < 0) throw new Error('Could not locate PRODUCT_IMAGE_FALLBACKS terminator.');
  imageMap = imageMap.slice(0, fallbackEnd) + '\n' + fallbackLines + imageMap.slice(fallbackEnd);

  const variantLines = supplies.map(item => {
    const src = supplyImages[item.id];
    const size = item.variants[0].size.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
    return `  "${item.id}": {\n    "${size}": "${src}"\n  }`;
  }).join(',\n');
  const productEnd = imageMap.lastIndexOf('\n};');
  if (productEnd < 0) throw new Error('Could not locate PRODUCT_IMAGES terminator.');
  imageMap = imageMap.slice(0, productEnd) + ',\n' + variantLines + imageMap.slice(productEnd);
  fs.writeFileSync(imageMapPath, imageMap);
}

function main() {
  if (!finalize) updateSupplyArtwork();
  updateCatalog();
  updateImageMap();
  const browserCatalogs = finalize ? updateBuiltBrowserCatalogs() : 0;
  console.log(`Catalog supplies ready: ${supplies.length}; browser catalogs patched: ${browserCatalogs}`);
}

try {
  main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
