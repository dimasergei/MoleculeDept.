'use strict';
const path = require('node:path');
const sharp = require('sharp');

// The three water photos share one vial and label layout. Give the 3 mL and
// 10 mL photos the same product name as the 30 mL one.
module.exports = async function waterImages(out) {
  const photo = name => path.join(out, 'assets/yeezy-products', name + '.webp');
  const name = {left: 420, top: 806, width: 420, height: 86};
  const label = await sharp(photo('bac-water')).extract(name).png().toBuffer();
  for (const id of ['bac-3', 'bac-10'])
    await sharp(photo(id)).composite([{input: label, left: name.left, top: name.top}]).webp({quality: 92}).toFile(path.join(out, 'assets/lab-store', id + '.webp'));
};
