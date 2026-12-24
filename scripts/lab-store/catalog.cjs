'use strict';

// Prices, sizes and availability come from the storefront's own product module.
// This file only adds plain identity text for the current catalog.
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
const sizeLabel = value => value.replace(/(\d)\s*(mg|mL)\b/g, '$1 $2');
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
    if (!source || !identity[id]) throw Error('Missing current product: ' + id);
    return {...source, reports: [], volumeTiers: [], group: source.group, shelf: group, description: identity[id],
      variants: source.variants.map((variant, index) => ({id, size: variant.size, sizeLabel: sizeLabel(variant.sizeLabel ?? variant.size), priceUSD: variant.priceUSD,
        image: source.variants.length < 2 ? source.image : `/assets/pure-variants/${id}-${index}.webp`}))};
  }));
  // The three volumes were sold under separate product IDs. Keep those IDs for
  // checkout and stock, and list them as sizes of one product.
  const water = products.find(product => product.id === 'bacteriostatic-water');
  water.variants.unshift(...waterIds.map(id => {
    const {size, priceUSD} = mod.exports.getProduct(id).variants[0];
    return {id, size, sizeLabel: sizeLabel(size), priceUSD, image: `/assets/lab-store/${id}.webp`};
  }));
  return cached = products;
}
function reports() {
  const names = new Map(catalog().map(product => [product.id, product.name]));
  return require('../../data/supplier-coas.json').reports.filter(row => names.has(row.product_id)).map(row => ({
    product: row.product_id, name: names.get(row.product_id), size: sizeLabel(row.size), lab: row.lab_name, report: row.report_id, date: row.report_date,
    lot: /^(NA\b|Not )/i.test(row.lot) ? null : row.lot, supplier: row.supplier, url: row.document_url
  })).sort((a, b) => a.name.localeCompare(b.name) || b.date.localeCompare(a.date));
}
module.exports = {catalog, reports, sizeLabel};
