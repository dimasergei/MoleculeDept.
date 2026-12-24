'use strict';

// Print each label on a photograph of a blank vial, then lift the vial off its
// backdrop so it can stand on any color. Every word comes from the product
// record, so a new size or price list never needs new artwork.
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const {brand, colors, text, formula, brandImages} = require('./brand.cjs');
const masters = path.resolve(__dirname, '../../assets/products-pure/masters');
const frame = {width: 1081, height: 1455};
// The vial and its shadow within the photograph, and the published size.
const cut = {left: 212, top: 100, width: 660, height: 1320}, size = {width: 600, height: 1200};
const label = {left: 345, right: 738, width: 393};
const notice = ['For laboratory research only.', 'Not for human or animal use.'];

function labelArt({name, code, number}, sizeLabel, light) {
  const fill = light ? colors.ink : colors.white, [first, ...rest] = brand.name.split(' ');
  const word = {weight: 'bold', size: 47, tracking: -.045, left: label.left, fill};
  const tag = text('No. ' + String(number).padStart(2, '0'), {weight: 'bold', size: 22, left: label.right - 13, baseline: 622, fill: colors.ink, end: true});
  const size = text(sizeLabel, {size: 32, left: label.left + 18, baseline: 868, fill});
  const step = code.length > 3 ? 45 : 56, codeSize = code.length > 3 ? 36 : 43;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${frame.width}" height="${frame.height}">
${text(first, {...word, baseline: 625}).svg}${text(rest.join(' '), {...word, baseline: 672}).svg}
<rect x="${label.right - tag.width - 26}" y="594" width="${tag.width + 26}" height="40" fill="${colors.yellow}"/>${tag.svg}
${text(name, {weight: 'bold', size: 78, tracking: -.035, left: label.left - 2, baseline: 788, max: label.width, fill}).svg}
<rect x="${label.left + 1.5}" y="826" width="${size.width + 36}" height="60" fill="none" stroke="${fill}" stroke-width="3"/>${size.svg}
${code.map((row, index) => formula(row, {size: codeSize, left: label.left, baseline: 958 + index * step, max: label.width, fill: light ? colors.ink : colors.yellow})).join('')}
<g opacity=".82">${notice.map((row, index) => text(row, {size: 21, left: label.left, baseline: 1138 + index * 29, fill}).svg).join('')}</g></svg>`);
}
// The two copper peptides are blue powders.
const copper = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${frame.width}" height="${frame.height}"><defs><filter id="b"><feGaussianBlur stdDeviation="9"/></filter></defs><rect width="100%" height="100%" fill="#fff"/><path filter="url(#b)" fill="#7ea6dd" d="M318 1190H764V1232Q744 1250 694 1252H388Q338 1250 318 1232Z"/></svg>`);

// Cap, collar, label and powder hide what is behind them. Glass and shadow do not.
const solid = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${frame.width}" height="${frame.height}"><g fill="#fff">
<path d="M321 174Q324 117 542 117Q761 117 764 174V247Q763 261 749 268V352Q749 372 736 380Q722 388 704 387Q694 357 542 326Q392 357 383 387Q360 387 347 379Q336 371 335 352V268Q322 261 321 247Z"/>
<path d="M300 551Q340 514 542 513Q745 514 785 551L788 1193Q542 1203 292 1193Z"/>
<path d="M322 1196H762V1222Q752 1248 690 1256H394Q332 1248 322 1222Z"/></g></svg>`);

// The whole vial. Nothing outside it but the shadow below is kept.
const body = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${frame.width}" height="${frame.height}"><g fill="#fff">
<path d="M321 174Q324 117 542 117Q761 117 764 174V247Q763 261 749 268V352Q748 372 736 379Q722 387 703 387V440Q704 455 722 464Q776 492 779 547L787 551L789 1195L785 1200V1243Q783 1274 742 1282H340Q298 1274 295 1243V1200L291 1195L299 551L305 547Q309 492 364 464Q382 455 384 440V387Q360 386 347 378Q336 371 335 352V268Q322 261 321 247Z"/></g></svg>`);

// Divide out the backdrop. What is darker than it becomes ink over a clear
// ground, what is brighter becomes a highlight, and solid parts stay as shot.
async function lift(photo) {
  const {width, height} = frame;
  const shot = await sharp(photo).removeAlpha().raw().toBuffer();
  const [mask, whole] = await Promise.all([solid, body].map(shape => sharp(shape).blur(.8).extractChannel('alpha').raw().toBuffer()));
  const clear = [...Array(262).keys(), ...Array.from({length: 250}, (_, i) => width - 1 - i)];
  const out = Buffer.alloc(width * height * 4);
  // A straight line across each row follows the light falling off to one side.
  const rows = Array.from({length: height}, (_, y) => {
    const fit = [];
    for (let c = 0; c < 3; c++) {
      let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (const x of clear) {const v = shot[(y * width + x) * 3 + c]; n++; sx += x; sy += v; sxx += x * x; sxy += x * v;}
      const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
      fit.push([(sy - slope * sx) / n, slope]);
    }
    return fit;
  });
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = y * width + x, o = at * 4, ratio = [0, 1, 2].map(c => shot[at * 3 + c] / (rows[y][c][0] + rows[y][c][1] * x));
    const inside = mask[at] / 255, low = Math.min(...ratio), high = (ratio[0] + ratio[1] + ratio[2]) / 3;
    // The shadow falls on the shelf below the vial and fades out at its sides.
    const shade = y < 1285 ? 0 : Math.max(0, Math.min(1, (y - 1285) / 4, (x - 290) / 60, (800 - x) / 60, (1415 - y) / 60));
    const edge = Math.max(whole[at] / 255, shade);
    let alpha = Math.max(0, Math.min(1, (1 - low - .035) / .965)) * edge, color = ratio.map(v => alpha ? Math.max(0, Math.min(1, (v - (1 - alpha)) / alpha)) : 0);
    if (shade) color = [0, 0, 0];
    else if (high > 1.02) {alpha = Math.min(.8, (high - 1.02) * 5) * edge; color = [1, 1, 1];}
    const total = inside + alpha * (1 - inside);
    for (let c = 0; c < 3; c++) out[o + c] = total ? Math.round((shot[at * 3 + c] * inside + color[c] * 255 * alpha * (1 - inside)) / total) : 0;
    out[o + 3] = Math.round(total * 255);
  }
  return sharp(out, {raw: {width, height, channels: 4}}).png({compressionLevel: 1}).toBuffer();
}

const place = async (image, height) => sharp(image).resize({height: Math.round(height)}).png({compressionLevel: 1}).toBuffer();
// Link previews and structured data need a picture with a ground of its own.
async function cards(out, product, image) {
  const base = path.join(out, 'assets/lab-store');
  const sheet = (width, height, inner = '') => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${colors.yellow}"/>${inner}</svg>`));
  const name = text(product.name, {weight: 'bold', size: 132, tracking: -.045, left: 64, baseline: 330, max: 660, fill: colors.ink});
  const line = text('Laboratory research only', {size: 36, left: 68, baseline: 400, fill: colors.ink}), word = text(brand.name, {weight: 'bold', size: 52, tracking: -.045, left: 66, baseline: 106, fill: colors.ink});
  const wide = await place(image, 590), square = await place(image, 1080);
  await Promise.all([
    sheet(1200, 630, name.svg + line.svg + word.svg).composite([{input: wide, left: 838, top: 24}]).jpeg({quality: 84, mozjpeg: true}).toFile(path.join(base, 'share', product.id + '.jpg')),
    sheet(1200, 1200).composite([{input: square, left: 330, top: 60}]).jpeg({quality: 84, mozjpeg: true}).toFile(path.join(base, 'square', product.id + '.jpg'))
  ]);
}

module.exports = async function images(out, products) {
  for (const name of ['vials', 'share', 'square']) fs.mkdirSync(path.join(out, 'assets/lab-store', name), {recursive: true});
  const photo = name => fs.readFileSync(path.join(masters, name + '.webp'));
  const blue = await sharp(photo('black-blank')).composite([{input: copper, blend: 'multiply'}]).png().toBuffer();
  const [black, white, tinted] = await Promise.all([photo('black-blank'), photo('white-blank'), blue].map(lift));
  const print = async (product, variant) => {
    const light = product.shelf !== 'Peptides', blank = light ? white : /-cu$/.test(product.id) ? tinted : black;
    const printed = await sharp(blank).composite([{input: labelArt(product, variant.sizeLabel, light)}]).png({compressionLevel: 1}).toBuffer();
    const vial = await sharp(printed).extract(cut).resize(size).png({compressionLevel: 1}).toBuffer();
    const file = path.join(out, variant.image);
    // Cards and lists show the vial much smaller, so they load a smaller copy.
    await Promise.all([[600, 86], [400, 82, '-m'], [160, 82, '-s']].map(([width, quality, name = '']) =>
      sharp(vial).resize({width}).webp({quality, alphaQuality: 90}).toFile(file.replace(/(?=\.webp$)/, name))));
    if (variant === product.variants[0]) await cards(out, product, vial);
  };
  // The vial on the "page not found" page.
  const lost = {id: '404', name: '404', number: 404, code: ['Not found'], shelf: 'Peptides', variants: []};
  await Promise.all([brandImages(out), print(lost, {sizeLabel: '0 mg', image: '/assets/lab-store/vials/404-0mg.webp'}), ...products.flatMap(product => product.variants.map(variant => print(product, variant)))]);
};
module.exports.labelArt = labelArt;
