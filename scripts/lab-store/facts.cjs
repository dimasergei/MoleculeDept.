'use strict';

// Published identity data for each material, with the source it was read from.
// It describes the named compound. It says nothing about a vial or a lot.
const {average, monoisotopic, ions, chemistry} = require('./chemistry.cjs');

const fda = (number, name) => [`FDA review of ${name} (PDF)`, `https://www.fda.gov/media/${number}/download`];
const pubchem = cid => ['PubChem record ' + cid, 'https://pubchem.ncbi.nlm.nih.gov/compound/' + cid];
const facts = {
  'bpc-157': {what: 'a synthetic peptide of 15 amino acids', ask: ['What is the sequence of BPC-157?', 'Gly-Glu-Pro-Pro-Pro-Gly-Lys-Pro-Ala-Asp-Asp-Ala-Gly-Leu-Val, or GEPPPGKPADDAGLV in one-letter code. That is 15 residues, read from the N-terminus.'],
    cas: '137525-51-0', formula: 'C62H98N16O22', cid: 9941957, unii: '8ED8NXK95P', salt: ['acetate', '216441-37-1'], sources: [fda(193343, 'BPC-157')]},
  'tb-500': {what: 'the usual name for Ac-LKKTETQ, an acetylated peptide of seven amino acids that matches positions 17 to 23 of thymosin beta-4', chain: 'LKKTETQ', ask: ['Is TB-500 the same as thymosin beta-4?', 'No. Thymosin beta-4 has 43 residues and a mass near 4,963 g/mol, and TB-500 has seven and a mass of 889 g/mol. Some sellers use the name for either one, so ask for the measured mass. Our guide <a href="/reference/tb-500-vs-thymosin-beta-4">compares the two</a>.'],
    also: ['Ac-LKKTETQ', 'acetylated thymosin beta-4 fragment (17-23)'], cas: '885340-08-9', formula: 'C38H68N10O14', cid: 62707662, unii: 'QHK6Z47GTG', residues: 7, sequence: 'Ac-Leu-Lys-Lys-Thr-Glu-Thr-Gln',
    sources: [fda(193349, 'TB-500'), ['Esposito et al., Drug Testing and Analysis, 2012', 'https://pubmed.ncbi.nlm.nih.gov/22962027/']]},
  'kpv': {what: 'a synthetic peptide of three amino acids: lysine, proline and valine', ask: ['What does KPV stand for?', 'It is the one-letter code of its three residues: lysine (K), proline (P) and valine (V). The same three residues end the natural peptide alpha-MSH, at positions 11 to 13.'],
    also: ['Lys-Pro-Val', 'alpha-MSH (11-13)'], cas: '67727-97-3', formula: 'C16H30N4O4', cid: 125672, sources: [fda(193346, 'KPV')]},
  'll-37': {what: 'a peptide of 37 amino acids, the end piece of the human protein hCAP18', ask: ['Why is it called LL-37?', 'The name gives its first two residues, both leucine (L), and its length, 37 residues.'],
    also: ['cathelicidin LL-37'], cas: '154947-66-7', formula: 'C205H340N60O53', cid: 16198951, sources: [['MedChemExpress data sheet HY-P1222 (PDF)', 'https://file.medchemexpress.com/batch_PDF/HY-P1222/LL-37-human-DataSheet-MedChemExpress.pdf']]},
  'ghk-cu': {what: 'a copper complex of the tripeptide glycine, histidine and lysine', ask: ['What is the difference between GHK-Cu and AHK-Cu?', 'The first residue. GHK-Cu starts with glycine and AHK-Cu with alanine, which adds one CH<sub>2</sub> group, about 14 g/mol. Our guide <a href="/reference/ahk-cu-vs-ghk-cu">compares the two</a>.'],
    also: ['copper tripeptide-1', 'prezatide copper'], cas: '89030-95-5', unii: '6BJQ43T1I9', free: {name: 'GHK', cas: '49557-75-7', formula: 'C14H24N6O4', cid: 73587}, sources: []},
  'ahk-cu': {what: 'a copper complex of the tripeptide alanine, histidine and lysine', ask: ['What is the difference between AHK-Cu and GHK-Cu?', 'The first residue. AHK-Cu starts with alanine and GHK-Cu with glycine, so AHK-Cu is one CH<sub>2</sub> group heavier, about 14 g/mol. Our guide <a href="/reference/ahk-cu-vs-ghk-cu">compares the two</a>.'],
    also: ['copper tripeptide-3'], cas: '767286-83-9', free: {name: 'AHK', formula: 'C15H26N6O4'}, sources: [['MedChemExpress, copper tripeptide-3', 'https://www.medchemexpress.com/copper-tripeptide-3.html'], ['Cayman Chemical item 45777', 'https://www.caymanchem.com/product/45777']]},
  'semax': {what: 'a synthetic peptide of seven amino acids', ask: ['What is the sequence of Semax?', 'Met-Glu-His-Phe-Pro-Gly-Pro, or MEHFPGP in one-letter code. That is seven residues, read from the N-terminus.'],
    cas: '80714-61-0', formula: 'C37H51N9O10S', cid: 9811102, unii: 'I5FAL2585H', salt: ['acetate', '2828433-33-4'], sources: [fda(193348, 'Semax')]},
  'selank': {what: 'a synthetic peptide of seven amino acids', ask: ['What is the sequence of Selank?', 'Thr-Lys-Pro-Arg-Pro-Gly-Pro, or TKPRPGP in one-letter code. It shares its last three residues, Pro-Gly-Pro, with Semax.'],
    cas: '129954-34-3', formula: 'C33H57N11O9', cid: 11765600, unii: 'TS9JR8EP1G', salt: ['acetate', '2703745-90-6'], sources: []},
  'pinealon': {what: 'a synthetic peptide of three amino acids: glutamic acid, aspartic acid and arginine', ask: ['What is the sequence of Pinealon?', 'Glu-Asp-Arg, or EDR in one-letter code. It is one of the smallest peptides we sell, at 418.4 g/mol.'],
    also: ['Glu-Asp-Arg'], cas: '175175-23-2', formula: 'C15H26N6O8', cid: 10273502, sources: []},
  'epithalon': {what: 'a synthetic peptide of four amino acids, also spelled Epitalon', ask: ['Is Epithalon the same as Epitalon?', 'Yes. They are two spellings of one name, for the peptide Ala-Glu-Asp-Gly (AEDG). Epithalamin is a different material, so do not read the names as the same thing.'],
    also: ['Epitalon', 'Ala-Glu-Asp-Gly'], cas: '307297-39-8', formula: 'C14H22N4O9', cid: 219042, unii: 'O65P17785G', salt: ['acetate', '307297-40-1'], sources: [fda(193345, 'Epitalon')]},
  'mots-c': {what: 'a peptide of 16 amino acids that is encoded in mitochondrial DNA', ask: ['What does MOTS-c stand for?', 'Mitochondrial open reading frame of the 12S rRNA type-c. The name says where its code was found: inside the gene for the 12S ribosomal RNA in mitochondrial DNA.'],
    cas: '1627580-64-6', formula: 'C101H152N28O22S2', cid: 146675088, unii: 'A5CV6JFB78', sources: [fda(193347, 'MOTS-c')]},
  'nad': {what: 'nicotinamide adenine dinucleotide in its oxidized form', keep: 'Keep the dry powder sealed, dark and at −20 °C. Cayman Chemical does not recommend storing a solution in water for more than one day, so make it fresh.', ask: ['Is NAD+ a peptide?', 'No. It is a dinucleotide: two nucleotides, one with adenine and one with nicotinamide, joined through their phosphate groups.'],
    also: ['beta-NAD', 'nadide', 'diphosphopyridine nucleotide'], cas: '53-84-9', formula: 'C21H27N7O14P2', unii: '0U46U6E8UK', sources: [['RCSB PDB ligand NAD', 'https://www.rcsb.org/ligand/NAD'], ['Cayman Chemical item 16077', 'https://www.caymanchem.com/product/16077']]},
  'glutathione': {what: 'a tripeptide of glutamate, cysteine and glycine, here in its reduced form', chain: 'ECG', keep: 'Keep the dry powder sealed and dark. Sigma-Aldrich lists it for storage at 2 to 8 °C. It contains cysteine, and a solution in water oxidizes quickly in air, so make it fresh.', ask: ['Is glutathione a peptide?', 'Yes. It is a tripeptide of glutamate, cysteine and glycine. This is the reduced form, also written GSH. The label shows C<sub>10</sub>H<sub>17</sub>N<sub>3</sub>O<sub>6</sub>S, and the oxidized form, GSSG, is two of these joined by a sulfur bridge and has about twice the mass.'],
    also: ['GSH', 'reduced glutathione'], cas: '70-18-8', formula: 'C10H17N3O6S', cid: 124886, unii: 'GAN16C9B8O', residues: 3, sequence: 'gamma-Glu-Cys-Gly', sources: [['Sigma-Aldrich G4251', 'https://www.sigmaaldrich.com/US/en/product/sial/g4251']]},
  'semaglutide': {what: 'a modified peptide of 31 amino acids with a fatty di-acid side chain', ask: ['How is semaglutide modified?', 'It has 31 residues, numbered 7 to 37 after natural GLP-1. Lysine 26 carries a spacer and a C18 fatty di-acid, and positions 8 and 34 differ from the natural sequence. That is why its label shows a formula and not a one-letter sequence.'],
    cas: '910463-68-2', formula: 'C187H291N45O59', cid: 56843331, unii: '53AXN4NNHX', residues: 31, chain: 'HGTFTSDVSSYLEGQAAKEFIAWLVRGRG',
    sequence: 'His-Aib-Glu-Gly-Thr-Phe-Thr-Ser-Asp-Val-Ser-Ser-Tyr-Leu-Glu-Gly-Gln-Ala-Ala-Lys(AEEA-AEEA-gamma-Glu-C18 diacid)-Glu-Phe-Ile-Ala-Trp-Leu-Val-Arg-Gly-Arg-Gly', sources: [['KEGG record D10025', 'https://www.kegg.jp/entry/D10025']]},
  'tirzepatide': {what: 'a modified peptide of 39 amino acids with a C20 fatty di-acid side chain', ask: ['How is tirzepatide modified?', 'It has 39 residues, with aminoisobutyric acid (Aib) at positions 2 and 13 and an amide at the C-terminus. Lysine at position 20 carries a C20 fatty di-acid on a linker. That is why its label shows a formula and not a one-letter sequence.'],
    also: ['LY3298176'], cas: '2023788-19-2', formula: 'C225H348N48O68', unii: 'OYN3CCI6QE', residues: 39, chain: 'YEGTFTSDYSILDKIAQKAFVQWLIAGGPSSGAPPPS',
    sequence: 'Tyr-Aib-Glu-Gly-Thr-Phe-Thr-Ser-Asp-Tyr-Ser-Ile-Aib-Leu-Asp-Lys-Ile-Ala-Gln-Lys(AEEA-AEEA-gamma-Glu-C20 diacid)-Ala-Phe-Val-Gln-Trp-Leu-Ile-Ala-Gly-Gly-Pro-Ser-Ser-Gly-Ala-Pro-Pro-Pro-Ser-NH2', sources: [['ChEBI record 194186', 'https://www.ebi.ac.uk/chebi/CHEBI:194186'], ['NCATS record OYN3CCI6QE', 'https://drugs.ncats.io/substance/OYN3CCI6QE']]},
  'retatrutide': {what: 'a modified peptide of 39 amino acids with a C20 fatty di-acid side chain', chain: 'YQGTFTSDYSILLDKKAQAFIEYLLEGGPSSGAPPPS', ask: ['What is the sequence of retatrutide?', 'It has 39 residues. Aminoisobutyric acid (Aib) sits at positions 2 and 20, alpha-methyl-leucine at position 13, and lysine at position 17 carries a C20 fatty di-acid on a linker. The full sequence is in the table on this page.'],
    also: ['LY3437943'], cas: '2381089-83-2', formula: 'C221H342N46O68', unii: 'NOP2Y096GV', residues: 39,
    sequence: 'Tyr-Aib-Gln-Gly-Thr-Phe-Thr-Ser-Asp-Tyr-Ser-Ile-(alpha-Me-Leu)-Leu-Asp-Lys-Lys(AEEA-gamma-Glu-C20 diacid)-Ala-Gln-Aib-Ala-Phe-Ile-Glu-Tyr-Leu-Leu-Glu-Gly-Gly-Pro-Ser-Ser-Gly-Ala-Pro-Pro-Pro-Ser-NH2',
    sources: [['ChEBI record 759046', 'https://www.ebi.ac.uk/chebi/CHEBI:759046'], ['Cayman Chemical item 46529', 'https://www.caymanchem.com/product/46529/retatrutide-acetate']]},
  'bacteriostatic-water': {what: 'water with 0.9% benzyl alcohol, a preservative that keeps bacteria from multiplying',
    also: ['bac water'], cas: '100-51-6', of: 'benzyl alcohol', formula: 'C7H8O', cid: 244, unii: 'LKG8494WBH',
    sources: [['DailyMed label, 0.9% benzyl alcohol', 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=87d6e9dc-fe3b-4593-ac9a-d7493d1959c7']]}
};

// Everything a page needs to describe one material.
function about(item) {
  const known = facts[item.id], read = chemistry(item);
  if (!known) throw Error('No identity data for ' + item.id);
  const row = {...known, also: known.also || [], sources: [...known.sources, ...(known.cid ? [pubchem(known.cid)] : known.free?.cid ? [pubchem(known.free.cid)] : [])]};
  if (known.formula) Object.assign(row, {mass: average(known.formula), exact: monoisotopic(known.formula), ions: ions(monoisotopic(known.formula))});
  // The label and the published record have to describe the same molecule.
  if (read?.mass && known.formula && Math.abs(read.mass - row.mass) > .3) throw Error(`The label of ${item.id} does not match its published formula`);
  if (read?.kind === 'sequence') Object.assign(row, {letters: read.letters, residues: read.count, sequence: read.names});
  return row;
}
// Merck names five residues that shorten the life of a peptide in storage.
const fragile = {M: 'methionine', W: 'tryptophan', C: 'cysteine', N: 'asparagine', Q: 'glutamine'};
function care(item) {
  const chain = about(item).letters || facts[item.id].chain;
  if (!chain) return null;
  const found = Object.keys(fragile).filter(letter => chain.includes(letter));
  return {found: found.map(letter => fragile[letter]), oxidizes: found.some(letter => 'MWC'.includes(letter))};
}
module.exports = {about, care, facts};
