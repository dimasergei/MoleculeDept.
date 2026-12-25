#!/usr/bin/env node
'use strict';
// Draw the iPhone app's icon and in-app mark from the store's own brand drawing.
// Run again after the brand in scripts/lab-store/brand.cjs changes.
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const {icon, colors} = require('./lab-store/brand.cjs');
const assets = path.join(__dirname, '../ios/PureStudio/Assets.xcassets');
const draw = (svg, size) => sharp(Buffer.from(svg), {density: 72 * size / 16}).resize(size, size);

(async () => {
  const set = path.join(assets, 'AppIcon.appiconset');
  const {images} = JSON.parse(await fs.readFile(path.join(set, 'Contents.json'), 'utf8'));
  // iOS cuts the corners itself, and the App Store refuses an icon with transparency.
  for (const {filename, size, scale} of images)
    await draw(icon({corner: 0}), parseFloat(size) * parseInt(scale, 10)).flatten({background: colors.yellow}).removeAlpha().png({compressionLevel: 9}).toFile(path.join(set, filename));
  await draw(icon(), 192).png({compressionLevel: 9}).toFile(path.join(assets, 'PureMark.imageset/mark.png'));
})();
