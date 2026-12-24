'use strict';

// Facts a reader can check from the label text alone: residues, elements and the
// average mass they add up to. Nothing here comes from a supplier or a report.
const residues = {A: ['Ala', 71.0788], R: ['Arg', 156.1875], N: ['Asn', 114.1038], D: ['Asp', 115.0886], C: ['Cys', 103.1388], E: ['Glu', 129.1155], Q: ['Gln', 128.1307],
  G: ['Gly', 57.0519], H: ['His', 137.1411], I: ['Ile', 113.1594], L: ['Leu', 113.1594], K: ['Lys', 128.1741], M: ['Met', 131.1926], F: ['Phe', 147.1766],
  P: ['Pro', 97.1167], S: ['Ser', 87.0782], T: ['Thr', 101.1051], W: ['Trp', 186.2132], Y: ['Tyr', 163.176], V: ['Val', 99.1326]};
const elements = {C: ['Carbon', 12.011], H: ['Hydrogen', 1.008], N: ['Nitrogen', 14.007], O: ['Oxygen', 15.999], P: ['Phosphorus', 30.974], S: ['Sulfur', 32.06]};
const water = 18.0153;

function chemistry({code}) {
  const line = code.join('');
  const letters = line === 'Lys-Pro-Val' ? 'KPV' : line.replace(/\+ Cu$/, '');
  if (/^[ACDEFGHIKLMNPQRSTVWY]+$/.test(letters) && !/THYMOSIN/.test(line)) {
    const copper = line.endsWith('+ Cu');
    return {kind: 'sequence', letters, count: letters.length, copper,
      tiles: [...[...letters].map((letter, index) => ({mark: letter, name: residues[letter][0], note: index + 1})), ...(copper ? [{mark: 'Cu', name: 'Copper', note: '+'}] : [])],
      // The copper to peptide ratio is not on the label, so a complex has no single mass here.
      mass: copper ? null : [...letters].reduce((sum, letter) => sum + residues[letter][1], water)};
  }
  const atoms = [...line.matchAll(/([CHNOPS])(?:_(\d+))?/g)];
  if (line.includes('_') && atoms.map(row => row[0]).join('') === line) return {kind: 'formula',
    tiles: atoms.map(([, symbol, count]) => ({mark: symbol, name: elements[symbol][0], note: Number(count || 1)})),
    mass: atoms.reduce((sum, [, symbol, count]) => sum + elements[symbol][1] * (count || 1), 0)};
  return null;
}
module.exports = {chemistry};
