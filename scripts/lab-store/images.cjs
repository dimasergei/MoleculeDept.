'use strict';

// Print each label on a photograph of a blank vial. Every word comes from the
// product record, so a new size or price list never needs new artwork.
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const {brand, colors, text, formula, brandImages} = require('./brand.cjs');
const masters = path.resolve(__dirname, '../../assets/products-pure/masters');
const frame = {width: 1081, height: 1455, top: 40, crop: 1351};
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

module.exports = async function images(out, products) {
  const folder = path.join(out, 'assets/lab-store/vials');
  fs.mkdirSync(folder, {recursive: true});
  const blank = Object.fromEntries(['black-blank', 'white-blank'].map(name => [name, fs.readFileSync(path.join(masters, name + '.webp'))]));
  const print = async (product, variant) => {
    const light = product.shelf !== 'Peptides';
    const layers = [{input: labelArt(product, variant.sizeLabel, light)}];
    if (/-cu$/.test(product.id)) layers.unshift({input: copper, blend: 'multiply'});
    const photo = await sharp(blank[light ? 'white-blank' : 'black-blank']).composite(layers).png({compressionLevel: 1}).toBuffer();
    await sharp(photo).extract({left: 0, top: frame.top, width: frame.width, height: frame.crop}).resize(960).webp({quality: 86}).toFile(path.join(out, variant.image));
  };
  await Promise.all([brandImages(out), ...products.flatMap(product => product.variants.map(variant => print(product, variant)))]);
};
module.exports.labelArt = labelArt;
