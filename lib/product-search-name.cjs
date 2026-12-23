'use strict';

// Search-facing names for page titles and descriptions. Catalog names, labels
// and cart records keep their existing wording.
const searchNames = {
  'bpc-tb-500': 'Wolverine Peptide Blend (BPC-157 & TB-500)',
  glow: 'GLOW Peptide Blend',
  klow: 'KLOW Peptide Blend',
  'cjc-ipamorelin': 'CJC-1295 & Ipamorelin Peptide Blend',
  'tesa-ipa': 'Tesamorelin & Ipamorelin Peptide Blend',
  'semax-selank': 'Semax & Selank Peptide Blend',
  'cjc-1295-dac': 'CJC-1295 With DAC Peptide',
  snap8: 'Snap-8 Peptide',
  'mots-c': 'MOTS-c Peptide',
  'melanotan-ii': 'Melanotan II (MT2) Peptide',
  'melanotan-1': 'Melanotan 1 (MT1) Peptide',
  // These are small molecules, not peptides.
  '5-amino-1mq': '5-Amino-1MQ NNMT Inhibitor',
  nad: 'NAD+ Redox Coenzyme',
  'b-12': 'Vitamin B-12 Vial'
};

// Supplies use the full product term when the printed name is abbreviated.
const supplyTitles = {
  'bacteriostatic-water': ['Bacteriostatic Water (Bac Water), 30 mL', '30 mL bacteriostatic water with 0.9% benzyl alcohol. Laboratory supply for research use. See the current U.S. price.'],
  'bac-3': ['Reconstitution Solution (Recon), 3 mL', '3 mL Recon reconstitution solution vial for laboratory research. See the current price and supplier records.'],
  'bac-10': ['Reconstitution Solution (Recon), 10 mL', '10 mL Recon reconstitution solution vial for laboratory research. See the current price and supplier records.'],
  'insulated-travel-pouch': ['Peptide Vial Travel Case, 9 Slots', 'Zippered peptide vial travel case with a mesh pocket and foam insert for six 3 mL vials and three 10 mL vials.'],
  'portable-peptide-fridge': ['Portable Peptide Fridge, 5 L', 'Compact white 5 L portable fridge with a recessed door latch, for storing peptide vials and laboratory supplies.']
};

const productSearchName = product => searchNames[product.id] || product.name + ' Peptide';

function productSearchTitle(product, brand) {
  const label = productSearchName(product) + ' for Research';
  const sizes = product.variants.map(variant => variant.size.replace(/(\d)(mg|mcg|mL|IU)\b/gi, '$1 $2')).join(' & ');
  const suffix = ' | ' + brand;
  const full = label + ', ' + sizes + suffix;
  return full.length <= 65 ? full : label + suffix;
}

module.exports = {searchNames, supplyTitles, productSearchName, productSearchTitle};
