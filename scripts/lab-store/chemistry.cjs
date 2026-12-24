'use strict';

// Facts a reader can check from the label text alone: residues, elements and the
// masses they add up to. Nothing here comes from a supplier or a report.
// A residue is the amino acid without the water it loses in the chain.
const residues = {A: ['Ala', 'C3H5NO'], R: ['Arg', 'C6H12N4O'], N: ['Asn', 'C4H6N2O2'], D: ['Asp', 'C4H5NO3'], C: ['Cys', 'C3H5NOS'], E: ['Glu', 'C5H7NO3'], Q: ['Gln', 'C5H8N2O2'],
  G: ['Gly', 'C2H3NO'], H: ['His', 'C6H7N3O'], I: ['Ile', 'C6H11NO'], L: ['Leu', 'C6H11NO'], K: ['Lys', 'C6H12N2O'], M: ['Met', 'C5H9NOS'], F: ['Phe', 'C9H9NO'],
  P: ['Pro', 'C5H7NO'], S: ['Ser', 'C3H5NO2'], T: ['Thr', 'C4H7NO2'], W: ['Trp', 'C11H10N2O'], Y: ['Tyr', 'C9H9NO2'], V: ['Val', 'C5H9NO']};
const elements = {C: ['Carbon', 12.011], H: ['Hydrogen', 1.008], N: ['Nitrogen', 14.007], O: ['Oxygen', 15.999], P: ['Phosphorus', 30.974], S: ['Sulfur', 32.06]};
// The mass of the lightest isotopes, which is what a mass spectrometer resolves.
const lightest = {C: 12, H: 1.00782503, N: 14.0030740, O: 15.9949146, P: 30.9737620, S: 31.9720712}, proton = 1.00727647;
const count = formula => [...formula.matchAll(/([A-Z][a-z]?)(\d*)/g)].map(([, symbol, number]) => [symbol, Number(number || 1)]);
const average = formula => count(formula).reduce((sum, [symbol, number]) => sum + elements[symbol][1] * number, 0);
const monoisotopic = formula => count(formula).reduce((sum, [symbol, number]) => sum + lightest[symbol] * number, 0);
// The formula of a chain: every residue, and one water for its two ends.
function chain(letters, {acetyl = false, amide = false} = {}) {
  const atoms = {};
  const add = (formula, sign = 1) => {for (const [symbol, number] of count(formula)) atoms[symbol] = (atoms[symbol] || 0) + sign * number;};
  for (const letter of letters) add(residues[letter][1]);
  add('H2O');
  if (acetyl) add('C2H2O');
  if (amide) {add('NH'); add('O', -1);}
  return Object.keys(elements).filter(symbol => atoms[symbol]).map(symbol => symbol + (atoms[symbol] > 1 ? atoms[symbol] : '')).join('');
}
// The first three charge states that fall below m/z 1700, where most instruments look.
const ions = mass => {
  const lowest = Math.ceil(mass / 1690);
  return [lowest, lowest + 1, lowest + 2].map(charge => ({charge, mz: (mass + charge * proton) / charge})).filter(({mz}, index) => !index || mz > 300);
};

function chemistry({code}) {
  const line = code.join('');
  const letters = line === 'Lys-Pro-Val' ? 'KPV' : line.replace(/\+ Cu$/, '');
  if (/^[ACDEFGHIKLMNPQRSTVWY]+$/.test(letters) && !/THYMOSIN/.test(line)) {
    const copper = line.endsWith('+ Cu');
    return {kind: 'sequence', letters, count: letters.length, copper, names: [...letters].map(letter => residues[letter][0]).join('-') + (copper ? ' + Cu' : ''),
      tiles: [...[...letters].map((letter, index) => ({mark: letter, name: residues[letter][0], note: index + 1})), ...(copper ? [{mark: 'Cu', name: 'Copper', note: '+'}] : [])],
      // The copper to peptide ratio is not on the label, so a complex has no single mass here.
      mass: copper ? null : average(chain(letters))};
  }
  const atoms = [...line.matchAll(/([CHNOPS])(?:_(\d+))?/g)];
  if (line.includes('_') && atoms.map(row => row[0]).join('') === line) return {kind: 'formula',
    tiles: atoms.map(([, symbol, count]) => ({mark: symbol, name: elements[symbol][0], note: Number(count || 1)})),
    mass: average(line.replaceAll('_', ''))};
  return null;
}
module.exports = {chemistry, chain, average, monoisotopic, ions, residues, lightest, proton};
