'use strict';

// Draw the ad images from the same vials, type and colors as the store.
// node scripts/lab-store/ads.cjs <published folder> <output folder>
// No picture names a prescription drug, a use, a dose or an effect.
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const {brand, colors, text} = require('./brand.cjs');
const notice = ['For laboratory research only.', 'Not for human or animal use.'];
const sizes = {landscape: [1200, 628], square: [1200, 1200], portrait: [960, 1200], story: [1080, 1920]};
const row = (value, options) => text(value, {weight: 'bold', tracking: -.045, ...options}).svg;
const headline = (rows, {size, left, top, max, fill}) => rows.map((value, index) => row(value, {size, left, baseline: top + size * (.76 + index * .94), max, fill})).join('');

function layout(name, [width, height], concept) {
  const wide = name === 'landscape', edge = Math.round(width * .055), {ground, ink, rows} = concept;
  const size = {landscape: 104, square: 156, portrait: 132, story: 168}[name];
  // Story keeps clear of the bars that apps draw over the top and bottom.
  const top = name === 'story' ? 270 : edge, bottom = name === 'story' ? height - 340 : height - edge;
  const word = row(brand.name, {size: wide ? 44 : 54, left: edge, baseline: top + (wide ? 34 : 42), fill: ink});
  const titleTop = wide ? 190 : top + 120, room = wide ? 700 : width - edge * 2;
  const small = notice.map((value, index) => text(value, {size: wide ? 24 : 28, left: edge, baseline: bottom - (1 - index) * (wide ? 32 : 38), fill: ink}).svg).join('');
  const vialTop = wide ? 30 : titleTop + size * .94 * rows.length + 40, tall = wide ? height * 1.18 : (height - vialTop) * (name === 'story' ? 1 : 1.45);
  // Digits stand .72 of their size tall. The largest pair fills what the headline leaves.
  const digits = wide ? 430 : Math.min((width - edge * 2) / 1.12, (bottom - 130 - vialTop) / .74);
  const figure = concept.figure ? row(concept.figure, {size: digits, tracking: -.06, left: width - edge, baseline: wide ? height - edge : vialTop + 30 + digits * .72, fill: ink, end: true}) : '';
  const art = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${ground}"/>${word}${headline(rows, {size, left: edge, top: titleTop, max: room, fill: ink})}${figure}${small}</svg>`;
  return {art, vialTop, tall, right: wide ? 70 : edge * .4};
}

async function ads(published, out) {
  const count = fs.readFileSync(path.join(published, 'lab-reports.html'), 'utf8').match(/>(\d+) supplier reports/)[1];
  const concepts = [
    {name: 'materials', ground: colors.yellow, ink: colors.ink, rows: ['Peptides for', 'laboratories.'], vial: 'll-37-5mg'},
    {name: 'lot', ground: colors.ink, ink: colors.yellow, rows: ['Look up', 'the lot.'], vial: 'nad-500mg'},
    {name: 'reports', ground: colors.yellow, ink: colors.ink, rows: ['Lab reports,', 'all public.'], figure: String(count)}
  ];
  fs.mkdirSync(out, {recursive: true});
  const made = [];
  for (const concept of concepts) for (const [name, size] of Object.entries(sizes)) {
    const [width, height] = size, plan = layout(name, size, concept), layers = [];
    if (concept.vial) {
      const vial = await sharp(path.join(published, 'assets/lab-store/vials', concept.vial + '.webp')).resize({height: Math.round(plan.tall)}).png().toBuffer({resolveWithObject: true});
      const left = Math.round(width - vial.info.width - plan.right), top = Math.round(plan.vialTop), seen = Math.min(vial.info.height, height - top);
      layers.push({input: await sharp(vial.data).extract({left: 0, top: 0, width: vial.info.width, height: seen}).toBuffer(), left, top});
    }
    const file = path.join(out, `${concept.name}-${name}-${width}x${height}.jpg`);
    await sharp(Buffer.from(plan.art)).composite(layers).jpeg({quality: 90, mozjpeg: true, chromaSubsampling: '4:4:4'}).toFile(file);
    made.push(file);
  }
  const logo = async (name, width, height, rows, size) => {
    const lines = rows.map((value, index) => ({value, line: text(value, {weight: 'bold', size, tracking: -.045, left: 0, baseline: 0, fill: colors.ink}), index}));
    const across = Math.max(...lines.map(({line}) => line.width)), left = (width - across) / 2, top = (height - size * (.72 + (rows.length - 1) * .92)) / 2;
    const file = path.join(out, `logo-${name}-${width}x${height}.png`);
    await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${colors.yellow}"/>${rows.map((value, index) => row(value, {size, left, baseline: top + size * (.72 + index * .92), fill: colors.ink})).join('')}</svg>`)).png().toFile(file);
    made.push(file);
  };
  await logo('square', 1200, 1200, brand.name.split(' '), 185);
  await logo('wide', 1200, 300, [brand.name], 150);
  return made;
}
module.exports = {ads, notice, sizes};
if (require.main === module) ads(path.resolve(process.argv[2]), path.resolve(process.argv[3])).then(made => console.log(`Drew ${made.length} ad images.`)).catch(error => {console.error(error); process.exitCode = 1;});
