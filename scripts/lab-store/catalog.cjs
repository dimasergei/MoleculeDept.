'use strict';

// Prices, sizes and availability come from the storefront's own product module.
// This file only adds plain identity text and label text for the current catalog.
const path = require('node:path');
const esbuild = require('esbuild');
const scope = require('../../config/storefront-scope.json');
const root = path.resolve(__dirname, '../..');

// What the material is. No effects, mechanisms, dosing or preparation.
const identity = {
  'bpc-157': 'Synthetic peptide with 15 amino acid residues.',
  'tb-500': 'Thymosin beta-4 fragment. Published analysis of a preparation labelled TB-500 identified an acetylated seven-residue fragment. The full-length parent peptide has 43 residues, so check which form a report identifies.',
  'kpv': 'Synthetic tripeptide: lysine, proline, valine (Lys-Pro-Val).',
  'll-37': 'Synthetic 37-residue peptide.',
  'ghk-cu': 'Copper complex of the tripeptide glycyl-L-histidyl-L-lysine.',
  'ahk-cu': 'Copper complex of the tripeptide L-alanyl-L-histidyl-L-lysine.',
  'semax': 'Synthetic seven-residue peptide: Met-Glu-His-Phe-Pro-Gly-Pro.',
  'selank': 'Synthetic seven-residue peptide: Thr-Lys-Pro-Arg-Pro-Gly-Pro.',
  'pinealon': 'Synthetic tripeptide: glutamate, aspartate, arginine (Glu-Asp-Arg).',
  'epithalon': 'Synthetic tetrapeptide: Ala-Glu-Asp-Gly. Also spelled Epitalon.',
  'mots-c': 'Synthetic 16-residue peptide.',
  'nad': 'Nicotinamide adenine dinucleotide, oxidized form. A dinucleotide, not a peptide.',
  'glutathione': 'Tripeptide of glutamate, cysteine and glycine with a gamma-glutamyl linkage.',
  'semaglutide': 'Synthetic modified peptide with amino acid substitutions and a fatty-acid-based side chain.',
  'tirzepatide': 'Synthetic modified peptide, also identified as LY3298176.',
  'retatrutide': 'Synthetic modified peptide with a 39-residue backbone, also identified as LY3437943.',
  'bacteriostatic-water': 'Water containing 0.9% benzyl alcohol. Supplied in 3 mL, 10 mL and 30 mL containers.'
};
// What the label prints: a fixed catalog number, then the one-letter sequence or
// the molecular formula. TB-500 is named, because sellers use that name for two
// different peptides. "_" sets the digits after it below the line.
const label = {
  'bpc-157': [1, 'GEPPP', 'GKPAD', 'DAGLV'],
  'tb-500': [2, 'THYMOSIN', 'BETA-4', 'FRAGMENT'],
  'kpv': [3, 'Lys-Pro-Val'],
  'll-37': [4, 'LLGDFFRKSK', 'EKIGKEFKRI', 'VQRIKDFLRN', 'LVPRTES'],
  'ghk-cu': [5, 'GHK', '+ Cu'],
  'ahk-cu': [6, 'AHK', '+ Cu'],
  'semax': [7, 'MEHFPGP'],
  'selank': [8, 'TKPRPGP'],
  'pinealon': [9, 'EDR'],
  'epithalon': [10, 'AEDG'],
  'mots-c': [11, 'MRWQEM', 'GYIFYP', 'RKLR'],
  'nad': [12, 'C_21H_27N_7', 'O_14P_2'],
  'glutathione': [13, 'C_10H_17N_3', 'O_6S'],
  'semaglutide': [14, 'C_187H_291', 'N_45O_59'],
  'tirzepatide': [15, 'C_225H_348', 'N_48O_68'],
  'retatrutide': [16, 'C_221H_342', 'N_46O_68'],
  'bacteriostatic-water': [17, 'H_2O +', '0.9% BnOH']
};
const sizeLabel = value => value.replace(/(\d)\s*(mg|mL)\b/g, '$1 $2');
const photo = (id, size) => `/assets/lab-store/vials/${id}-${size.replace(/\s/g, '').toLowerCase()}.webp`;
const waterIds = ['bac-3', 'bac-10'];
let cached;
function catalog() {
  if (cached) return cached;
  const [built] = esbuild.buildSync({entryPoints: [path.join(root, 'nextzy-app/lib/products.ts')], bundle: true, write: false,
    platform: 'node', format: 'cjs', tsconfig: path.join(root, 'nextzy-app/tsconfig.json')}).outputFiles;
  const mod = {exports: {}};
  Function('module', 'exports', 'require', built.text)(mod, mod.exports, require);
  const products = Object.entries(scope.products).flatMap(([group, ids]) => ids.filter(id => !waterIds.includes(id)).map(id => {
    const source = mod.exports.getProduct(id);
    if (!source || !identity[id] || !label[id]) throw Error('Missing current product: ' + id);
    return {...source, reports: [], volumeTiers: [], group: source.group, shelf: group, description: identity[id], number: label[id][0], code: label[id].slice(1),
      variants: source.variants.map(variant => ({id, size: variant.size, sizeLabel: sizeLabel(variant.sizeLabel ?? variant.size), priceUSD: variant.priceUSD, image: photo(id, sizeLabel(variant.sizeLabel ?? variant.size))}))};
  }));
  // The three volumes were sold under separate product IDs. Keep those IDs for
  // checkout and stock, and list them as sizes of one product.
  const water = products.find(product => product.id === 'bacteriostatic-water');
  water.variants.unshift(...waterIds.map(id => {
    const {size, priceUSD} = mod.exports.getProduct(id).variants[0];
    return {id, size, sizeLabel: sizeLabel(size), priceUSD, image: photo('bacteriostatic-water', size)};
  }));
  // Its own page and title spell out the name that labels and lists shorten.
  water.heading = 'Bacteriostatic Water';
  return cached = products;
}
function reports() {
  const names = new Map(catalog().map(product => [product.id, product.name])), results = require('../../data/supplier-coa-results.json').reports;
  return require('../../data/supplier-coas.json').reports.filter(row => names.has(row.product_id)).map(row => ({
    purity: results[row.id]?.purity || [], content: results[row.id]?.content || [],
    product: row.product_id, name: names.get(row.product_id), size: sizeLabel(row.size), lab: row.lab_name, report: row.report_id, date: row.report_date,
    lot: /^(NA\b|Not )/i.test(row.lot) ? null : row.lot, supplier: row.supplier, url: row.document_url
  })).sort((a, b) => a.name.localeCompare(b.name) || b.date.localeCompare(a.date));
}
module.exports = {catalog, reports, sizeLabel};
