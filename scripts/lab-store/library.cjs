'use strict';

// A library of compounds people search for by name, and four guides that tie it together.
// Identity data (CAS, UNII, sequence) was read from the FDA Global Substance Registration System and
// approval dates from the FDA's Drugs@FDA data on 26 December 2026. A formula given for a sequence is
// computed here from that sequence, so the page cannot drift from the chemistry.
// See docs/seo/competitor-links-and-keywords-20261226.md for why these pages exist.
const {store, esc, list, day, mass, formula, table} = require('./html.cjs');
const {about} = require('./facts.cjs');
const {average, chain, monoisotopic, ions, residues} = require('./chemistry.cjs');

const since = '2026-12-26', read = day(since, 'long');
const atoms = text => [...text.matchAll(/([A-Z][a-z]?)(\d*)/g)].map(([, symbol, number]) => [symbol, Number(number || 1)]);
// Adds and removes groups from a formula: an acyl group, the hydrogens lost to a disulfide bridge.
function adjust(base, plus = '', minus = '') {
  const total = {};
  for (const [symbol, number] of atoms(base)) total[symbol] = (total[symbol] || 0) + number;
  for (const [symbol, number] of atoms(plus)) total[symbol] = (total[symbol] || 0) + number;
  for (const [symbol, number] of atoms(minus)) total[symbol] -= number;
  return ['C', 'H', 'N', 'O', 'P', 'S'].filter(symbol => total[symbol]).map(symbol => symbol + (total[symbol] > 1 ? total[symbol] : '')).join('');
}
const three = letters => [...letters].map(letter => residues[letter][0]).join('-');

// name: as people search it. what: one clause that follows "is". brief: the same in a few words.
const compounds = [
  {slug: 'ipamorelin', name: 'Ipamorelin', also: ['NNC 26-0161'], cas: '170851-70-4', unii: 'Y9M3S784Z6', formula: 'C38H49N9O5', count: 5,
    what: 'a synthetic peptide of five amino acids, three of which do not occur in natural proteins', brief: 'A synthetic peptide of five amino acids',
    sequence: 'Aib-His-D-2-Nal-D-Phe-Lys-NH<sub>2</sub>', more: 'Aib is 2-aminoisobutyric acid, and D-2-Nal is D-3-(2-naphthyl)alanine. The C-terminus is an amide. In the literature it is classed as a growth hormone secretagogue, a compound that binds the ghrelin receptor.'},
  {slug: 'sermorelin', name: 'Sermorelin', also: ['GRF (1-29) amide'], cas: '86168-78-7', unii: '89243S03TE', letters: 'YADAIFTNSYRKVLGQLSARKLLQDIMSR', amide: true,
    what: 'a synthetic peptide of 29 amino acids: the first 29 residues of human growth hormone-releasing hormone (GHRH), with an amide at the C-terminus', brief: 'The first 29 residues of human GHRH',
    fda: ['1990-12-28', 'Geref', '019863', 'sermorelin acetate', true]},
  {slug: 'tesamorelin', name: 'Tesamorelin', also: ['TH9507'], cas: '218949-48-5', unii: 'MQG94M5EEO', letters: 'YADAIFTNSYRKVLGQLSARKLLQDIMSRQQGESNQERGARARL', amide: true, plus: 'C6H8O',
    what: 'a synthetic peptide of 44 amino acids: the full sequence of human GHRH with a trans-3-hexenoyl group on the first residue and an amide at the C-terminus', brief: 'Human GHRH (1-44) with a hexenoyl group',
    front: 'trans-3-hexenoyl-', more: 'With 44 residues it is longer than the 40 that the FDA uses as the line between a peptide and a protein. That is why its application number starts with BLA, for a biological product.',
    fda: ['2010-11-10', 'Egrifta', '022505', 'tesamorelin acetate']},
  {slug: 'cjc-1295', name: 'CJC-1295', also: ['CJC-1295 with DAC', 'DAC:GRF'], cas: '446262-90-4', unii: '62RC32V9N7', letters: 'YADAIFTQSYRKVLAQLSARKLLQDILSRK', amide: true, plus: 'C7H5NO3',
    what: 'a synthetic analog of GHRH (1-29) with four changed residues and an added lysine that carries a maleimidopropionyl group, the “drug affinity complex” or DAC', brief: 'A 30-residue analog of GHRH (1-29)',
    sequence: 'Tyr-D-Ala-Asp-Ala-Ile-Phe-Thr-Gln-Ser-Tyr-Arg-Lys-Val-Leu-Ala-Gln-Leu-Ser-Ala-Arg-Lys-Leu-Leu-Gln-Asp-Ile-Leu-Ser-Arg-Lys(maleimidopropionyl)-NH<sub>2</sub>',
    more: 'Some suppliers print the CAS number 863288-34-0 for the same name. The FDA’s substance registry lists 446262-90-4.',
    extra: () => {
      const bare = chain('YADAIFTQSYRKVLAQLSARKLLQDILSR', {amide: true}), full = adjust(chain('YADAIFTQSYRKVLAQLSARKLLQDILSRK', {amide: true}), 'C7H5NO3');
      return ['What is the difference between CJC-1295 with DAC and without DAC?', table('CJC-1295 with and without DAC', ['', 'With DAC', 'Without DAC'], [
        ['Also sold as', 'CJC-1295 DAC', 'Mod GRF (1-29), CJC-1295 no DAC'], ['Residues', '30', '29'], ['Last residue', 'Lysine that carries a maleimidopropionyl group', 'Arginine'],
        ['Formula', formula(full), formula(bare)], ['Average mass', mass(average(full)) + ' g/mol', mass(average(bare)) + ' g/mol']]),
      `The two share the same first 29 residues. The form with DAC has one more lysine and the group attached to it, which adds ${mass(average(full) - average(bare))} g/mol. A label that says only “CJC-1295” does not tell you which one is in the vial, so read the mass on the lab report: the two cannot be confused there.`];
    }},
  {slug: 'pt-141', name: 'PT-141', full: 'PT-141 (Bremelanotide)', also: ['bremelanotide'], cas: '189691-06-3', unii: '6Y24O4F92S', formula: 'C50H68N14O10', count: 7,
    what: 'the code name of bremelanotide, a synthetic cyclic peptide of seven amino acids modeled on the hormone alpha-MSH', brief: 'Bremelanotide, a cyclic peptide of seven amino acids',
    sequence: 'Ac-Nle-cyclo(Asp-His-D-Phe-Arg-Trp-Lys)-OH', more: 'Nle is norleucine. The ring is closed by an amide bond between the side chains of aspartic acid and lysine. It differs from <a href="/reference/melanotan-ii">Melanotan II</a> at one point: its C-terminus is a free acid, and that of Melanotan II is an amide.',
    fda: ['2019-06-21', 'Vyleesi', '210557', 'bremelanotide acetate'], kin: 'kpv'},
  {slug: 'melanotan-ii', name: 'Melanotan II', also: ['MT-II', 'MT-2'], cas: '121062-08-6', unii: 'UPF5CJ93X7', formula: 'C50H69N15O9', count: 7,
    what: 'a synthetic cyclic peptide of seven amino acids modeled on the hormone alpha-MSH', brief: 'A cyclic peptide of seven amino acids',
    sequence: 'Ac-Nle-cyclo(Asp-His-D-Phe-Arg-Trp-Lys)-NH<sub>2</sub>', more: 'Nle is norleucine. It differs from bremelanotide (<a href="/reference/pt-141">PT-141</a>) at one point: its C-terminus is an amide, and that of bremelanotide is a free acid. The two masses are about 1 g/mol apart, so a lab report has to be read to the last digit to tell them apart.', kin: 'kpv'},
  {slug: 'melanotan-1', name: 'Melanotan I', full: 'Melanotan I (Afamelanotide)', also: ['afamelanotide', 'NDP-alpha-MSH', 'MT-I'], cas: '75921-69-6', unii: 'QW68W3J66U', formula: 'C78H111N21O19', count: 13,
    what: 'an older name for afamelanotide, a synthetic linear peptide of 13 amino acids: the hormone alpha-MSH with norleucine at position 4 and D-phenylalanine at position 7', brief: 'Afamelanotide, a linear peptide of 13 amino acids',
    sequence: 'Ac-Ser-Tyr-Ser-Nle-Glu-His-D-Phe-Arg-Trp-Gly-Lys-Pro-Val-NH<sub>2</sub>', more: 'Unlike <a href="/reference/melanotan-ii">Melanotan II</a>, it is not a ring and it keeps all 13 positions of the natural hormone.',
    fda: ['2019-10-08', 'Scenesse', '210797', 'afamelanotide'], kin: 'kpv'},
  {slug: 'dsip', name: 'DSIP', full: 'DSIP (Delta Sleep-Inducing Peptide)', also: ['delta sleep-inducing peptide', 'emideltide'], cas: '62568-57-4', unii: 'YN28Z5YZ73', letters: 'WAGGDASGE',
    what: 'short for delta sleep-inducing peptide, a peptide of nine amino acids; its international name is emideltide', brief: 'Delta sleep-inducing peptide, nine amino acids'},
  {slug: 'thymosin-alpha-1', name: 'Thymosin alpha-1', also: ['thymalfasin'], cas: '62304-98-7', unii: 'W0B22ISQ1C', letters: 'SDAAVDTSSEITTKDLKEKKEVVEEAEN', acetyl: true,
    what: 'a peptide of 28 amino acids with an acetyl group on its first residue; its international name is thymalfasin', brief: 'Thymalfasin, an acetylated peptide of 28 amino acids',
    more: 'It is not related to thymosin beta-4 or TB-500, which share only the first word of the name. See <a href="/reference/tb-500-vs-thymosin-beta-4">TB-500 vs. thymosin beta-4</a>.', kin: 'tb-500'},
  {slug: 'kisspeptin-10', name: 'Kisspeptin-10', also: ['metastin (45-54)'], cas: '374675-21-5', unii: 'FS1N52VS3S', letters: 'YNWNSFGLRF', amide: true,
    what: 'the last ten residues of the human protein kisspeptin-54, with an amide at the C-terminus', brief: 'The last ten residues of human kisspeptin'},
  {slug: 'oxytocin', name: 'Oxytocin', also: [], cas: '50-56-6', unii: '1JQS135EYN', letters: 'CYIQNCPLG', amide: true, minus: 'H2',
    what: 'a natural hormone peptide of nine amino acids, with a disulfide bridge between its two cysteines and an amide at the C-terminus', brief: 'A natural hormone peptide of nine amino acids',
    more: 'The bridge joins the cysteines at positions 1 and 6 and makes a ring of six residues with a tail of three.', fda: ['1980-04-17', 'Syntocinon', '018245', 'oxytocin', false, true]},
  {slug: 'aod-9604', name: 'AOD-9604', also: ['LAT-8881', 'Tyr-hGH (177-191)'], cas: '221231-10-3', unii: '7UP768IP4M', letters: 'YLRIVQCRSVEGSCGF', minus: 'H2',
    what: 'a synthetic peptide of 16 amino acids: residues 177 to 191 of human growth hormone with a tyrosine added at the front, and a disulfide bridge between its two cysteines', brief: 'A 16-residue piece of human growth hormone',
    more: 'It is a small piece of the hormone and not the hormone. Human growth hormone has 191 residues: see <a href="/reference/is-hgh-a-peptide">is HGH a peptide?</a>'},
  {slug: 'ss-31', name: 'SS-31', full: 'SS-31 (Elamipretide)', also: ['elamipretide', 'MTP-131'], cas: '736992-21-5', unii: '87GWG91S09', formula: 'C32H49N9O5', count: 4,
    what: 'the code name of elamipretide, a synthetic peptide of four amino acids', brief: 'Elamipretide, a peptide of four amino acids',
    sequence: 'D-Arg-Dmt-Lys-Phe-NH<sub>2</sub>', more: 'Dmt is 2′,6′-dimethyltyrosine, and the C-terminus is an amide.', fda: ['2025-09-19', 'Forzinity', '215244', 'elamipretide hydrochloride']},
  {slug: 'hexarelin', name: 'Hexarelin', also: ['examorelin'], cas: '140703-51-1', unii: '09QF37C617', formula: 'C47H58N12O6', count: 6,
    what: 'a synthetic peptide of six amino acids; its international name is examorelin', brief: 'Examorelin, a synthetic peptide of six amino acids',
    sequence: 'His-D-2-methyl-Trp-Ala-Trp-D-Phe-Lys-NH<sub>2</sub>', more: 'It is <a href="/reference/ghrp-6">GHRP-6</a> with one methyl group added to the tryptophan at position 2, which adds about 14 g/mol.'},
  {slug: 'ghrp-2', name: 'GHRP-2', full: 'GHRP-2 (Pralmorelin)', also: ['pralmorelin', 'KP-102'], cas: '158861-67-7', unii: 'E6S6E1F19M', formula: 'C45H55N9O6', count: 6,
    what: 'a synthetic peptide of six amino acids; its international name is pralmorelin', brief: 'Pralmorelin, a synthetic peptide of six amino acids',
    sequence: 'D-Ala-D-2-Nal-Ala-Trp-D-Phe-Lys-NH<sub>2</sub>', more: 'D-2-Nal is D-3-(2-naphthyl)alanine. The last four residues are the same as in <a href="/reference/ghrp-6">GHRP-6</a>.'},
  {slug: 'ghrp-6', name: 'GHRP-6', also: ['growth hormone-releasing peptide 6', 'SKF-110679'], cas: '87616-84-0', unii: '4H7N4I6X6A', formula: 'C46H56N12O6', count: 6,
    what: 'a synthetic peptide of six amino acids, two of them in the mirror-image D form', brief: 'A synthetic peptide of six amino acids',
    sequence: 'His-D-Trp-Ala-Trp-D-Phe-Lys-NH<sub>2</sub>', more: 'The FDA’s substance registry files it under the cosmetic ingredient name Hexapeptide-2. <a href="/reference/hexarelin">Hexarelin</a> is the same chain with one added methyl group.'},
  {slug: 'vip', name: 'VIP', full: 'VIP (Vasoactive Intestinal Peptide)', also: ['vasoactive intestinal peptide', 'aviptadil'], cas: '40077-57-4', unii: 'A67JUW790C', letters: 'HSDAVFTDNYTRLRKQMAVKKYLNSILN', amide: true,
    what: 'short for vasoactive intestinal peptide, a natural peptide of 28 amino acids with an amide at the C-terminus; its international name is aviptadil', brief: 'Vasoactive intestinal peptide, 28 amino acids'},
  {slug: 'ara-290', name: 'ARA-290', full: 'ARA-290 (Cibinetide)', also: ['cibinetide'], cas: '1208243-50-8', unii: '9W5677JKDA', letters: 'QEQLERALNSS', minus: 'NH3',
    what: 'the code name of cibinetide, a synthetic peptide of 11 amino acids that starts with pyroglutamic acid', brief: 'Cibinetide, a synthetic peptide of 11 amino acids',
    sequence: 'pGlu-Glu-Gln-Leu-Glu-Arg-Ala-Leu-Asn-Ser-Ser', more: 'Pyroglutamic acid (pGlu) is a glutamine that has closed into a ring and lost one ammonia, 17 g/mol.'},
  {slug: 'snap-8', name: 'SNAP-8', full: 'SNAP-8 (Acetyl Octapeptide-3)', also: ['acetyl octapeptide-3'], cas: '868844-74-0', unii: '8K14HJF88S', letters: 'EEMQRRAD', acetyl: true, amide: true,
    what: 'a trade name for acetyl octapeptide-3, a synthetic peptide of eight amino acids with an acetyl group at one end and an amide at the other', brief: 'Acetyl octapeptide-3, eight amino acids',
    status: 'No, and it is not a medicine. It is listed as a cosmetic ingredient. The FDA does not approve cosmetic ingredients before they are sold, apart from color additives, so “approved” does not apply to it either way.', cite: 'cosmetics'},
  {slug: 'gonadorelin', name: 'Gonadorelin', also: ['GnRH', 'LHRH'], cas: '33515-09-2', unii: '9O7312W37G', letters: 'QHWSYGLRPG', amide: true, minus: 'NH3',
    what: 'the synthetic form of gonadotropin-releasing hormone (GnRH), a peptide of ten amino acids that starts with pyroglutamic acid and ends in an amide', brief: 'Synthetic GnRH, a peptide of ten amino acids',
    sequence: 'pGlu-His-Trp-Ser-Tyr-Gly-Leu-Arg-Pro-Gly-NH<sub>2</sub>', fda: ['1982-09-30', 'Factrel', '018123', 'gonadorelin hydrochloride', true]},
  {slug: '5-amino-1mq', name: '5-Amino-1MQ', also: ['5-amino-1-methylquinolinium'], cas: '685079-15-6', unii: 'PMX593N4N3', formula: 'C10H11N2', count: 0, cation: true,
    what: 'short for 5-amino-1-methylquinolinium, a small molecule and not a peptide', brief: 'A small molecule, not a peptide',
    more: 'It is one quinoline ring system with a methyl group on the ring nitrogen and an amino group at position 5. It has no amino acids and no peptide bond. The ion carries one positive charge, so it is always sold as a salt, often the iodide, and the weight of the powder includes that counterion.'}
];
for (const item of compounds) {
  if (item.letters) {
    item.formula = adjust(chain(item.letters, {acetyl: item.acetyl, amide: item.amide}), item.plus, item.minus);
    item.count = item.letters.length;
    item.sequence ||= (item.front || (item.acetyl ? 'Ac-' : '')) + three(item.letters) + (item.amide ? '-NH<sub>2</sub>' : '');
  }
  item.path = '/reference/' + item.slug;
  item.title = item.full || item.name;
}

// The oldest single-ingredient application for each peptide in the FDA's Drugs@FDA data, read 26 December 2026.
const approved = [['Glucagon', 'Glucagon', '1960-11-14', '012122'], ['Desmopressin', 'DDAVP', '1978-02-21', '017922'], ['Calcitonin salmon', 'Calcimar', '1978-04-17', '017769'], ['Oxytocin', 'Syntocinon', '1980-04-17', '018245'],
  ['Gonadorelin', 'Factrel', '1982-09-30', '018123'], ['Leuprolide', 'Lupron', '1985-04-09', '019010'], ['Octreotide', 'Sandostatin', '1988-10-21', '019667'], ['Sermorelin', 'Geref', '1990-12-28', '019863'],
  ['Eptifibatide', 'Integrilin', '1998-05-18', '020718'], ['Bivalirudin', 'Angiomax', '2000-12-15', '020873'], ['Teriparatide', 'Forteo', '2002-11-26', '021318'], ['Enfuvirtide', 'Fuzeon', '2003-03-13', '021481'],
  ['Ziconotide', 'Prialt', '2004-12-28', '021060'], ['Pramlintide', 'Symlin', '2005-03-16', '021332'], ['Exenatide', 'Byetta', '2005-04-28', '021773'], ['Lanreotide', 'Somatuline Depot', '2007-08-30', '022074'],
  ['Degarelix', 'Firmagon', '2008-12-24', '022201'], ['Liraglutide', 'Victoza', '2010-01-25', '022341'], ['Tesamorelin', 'Egrifta', '2010-11-10', '022505'], ['Icatibant', 'Firazyr', '2011-08-25', '022150'],
  ['Linaclotide', 'Linzess', '2012-08-30', '202811'], ['Teduglutide', 'Gattex', '2012-12-21', '203441'], ['Vasopressin', 'Vasostrict', '2014-04-17', '204485'], ['Plecanatide', 'Trulance', '2017-01-19', '208745'],
  ['Abaloparatide', 'Tymlos', '2017-04-28', '208743'], ['Semaglutide', 'Ozempic', '2017-12-05', '209637'], ['Bremelanotide', 'Vyleesi', '2019-06-21', '210557'], ['Afamelanotide', 'Scenesse', '2019-10-08', '210797'],
  ['Setmelanotide', 'Imcivree', '2020-11-25', '213793'], ['Difelikefalin', 'Korsuva', '2021-08-23', '214916'], ['Vosoritide', 'Voxzogo', '2021-11-19', '214938'], ['Tirzepatide', 'Mounjaro', '2022-05-13', '215866'],
  ['Motixafortide', 'Aphexda', '2023-09-08', '217159'], ['Zilucoplan', 'Zilbrysq', '2023-10-17', '216834'], ['Elamipretide', 'Forzinity', '2025-09-19', '215244'], ['Cagrilintide', 'Glemway', '2026-12-17', '220573']];
const record = number => `https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=overview.process&ApplNo=${number}`;
const year = date => date.slice(0, 4);
const names = {A: 'Alanine', R: 'Arginine', N: 'Asparagine', D: 'Aspartic acid', C: 'Cysteine', E: 'Glutamic acid', Q: 'Glutamine', G: 'Glycine', H: 'Histidine', I: 'Isoleucine', L: 'Leucine', K: 'Lysine', M: 'Methionine',
  F: 'Phenylalanine', P: 'Proline', S: 'Serine', T: 'Threonine', W: 'Tryptophan', Y: 'Tyrosine', V: 'Valine'};

const sources = {
  drugsfda: ['FDA, Drugs@FDA: approved drugs database', 'https://www.accessdata.fda.gov/scripts/cder/daf/'],
  openfda: ['openFDA, the Drugs@FDA data used for the dates on this page', 'https://open.fda.gov/apis/drug/drugsfda/'],
  cosmetics: ['FDA, Authority over cosmetics: how cosmetics are not FDA-approved, but are FDA-regulated', 'https://www.fda.gov/cosmetics/cosmetics-laws-regulations/fda-authority-over-cosmetics-how-cosmetics-are-not-fda-approved-are-fda-regulated'],
  openstaxProteins: ['OpenStax, Biology 2e, section 3.4: Proteins', 'https://openstax.org/books/biology-2e/pages/3-4-proteins'],
  iupacCodes: ['IUPAC-IUB, Nomenclature and symbolism for amino acids and peptides: the one-letter system', 'https://iupac.qmul.ac.uk/AminoAcid/AA1n2.html'],
  iupacList: ['IUPAC-IUB, Names and symbols of the common amino acids', 'https://iupac.qmul.ac.uk/AminoAcid/A2021.html'],
  somatropin: ['FDA Global Substance Registration System, somatropin (UNII NQX9KB6PCL)', 'https://gsrs.ncats.nih.gov/ginas/app/ui/substances/NQX9KB6PCL'],
  humatrope: ['Drugs@FDA, Humatrope (application 019640)', record('019640')]
};
for (const item of compounds) {
  sources['gsrs-' + item.slug] = [`FDA Global Substance Registration System, ${item.name} (UNII ${item.unii})`, `https://gsrs.ncats.nih.gov/ginas/app/ui/substances/${item.unii}`];
  if (item.fda) sources['fda-' + item.slug] = [`Drugs@FDA, ${item.fda[1]} (application ${item.fda[2]})`, record(item.fda[2])];
}

module.exports = ({paragraph, bullets, numbered, signal}) => {
  // What the FDA's records say about one compound, in words.
  const status = item => {
    if (item.status) return item.status;
    if (!item.fda) return `No. The FDA’s database of approved drugs lists no application for ${item.name} (read ${read}). It has no approved use in people in the United States, and it is sold as a laboratory chemical for research only.`;
    const [date, brand, number, salt, gone, oldest] = item.fda, when = day(date, 'long');
    if (oldest) return `Yes, as a medicine. ${item.name} is the active ingredient of approved prescription medicines. The oldest application in the FDA’s database, for the brand ${brand}, is dated ${when}. An approval covers the finished medicine of its license holder. It does not cover a research chemical with the same name.`;
    if (gone) return `It was. The FDA approved ${salt} as the medicine ${brand} on ${when} (application ${number}). That product is now listed as discontinued. An approval covers the finished medicine of its license holder, and it never covered a research chemical with the same name.`;
    return `Yes, as a medicine. The FDA approved ${salt} as ${brand} on ${when} (application ${number}). That approval covers the finished medicine of its license holder. It does not cover a research chemical with the same name.`;
  };
  const short = item => item.status ? 'It is a cosmetic ingredient and not a medicine.' : !item.fda ? 'It is not an FDA-approved medicine.' : item.fda[4] ? `The FDA approved it as ${item.fda[1]} in ${year(item.fda[0])}, and that product is now discontinued.` : item.fda[5] ? 'It is the active ingredient of approved medicines.' : `The FDA approved it as the medicine ${item.fda[1]} in ${year(item.fda[0])}.`;
  // The signals a mass spectrometer should show, worked out from the formula.
  const peaks = item => {
    const exact = monoisotopic(item.formula);
    if (item.cation) return `The ion already carries one positive charge, so it needs no added proton. A mass spectrum should show it near m/z ${(exact - 0.00055).toFixed(2)}. The counterion of the salt, such as iodide, does not appear in that signal.`;
    const rows = ions(exact);
    return `The mass of the lightest isotopes (the monoisotopic mass) is ${mass(exact, 2)}. A mass spectrum should show ${list(rows.map(ion => `${signal(ion)} near m/z ${ion.mz.toFixed(2)}`))}. A report with a different mass describes a different compound, a salt or a modified form. Our <a href="/reference/peptide-calculator">mass calculator</a> gives these values for any sequence.`;
  };
  // The longest title that still shows in full beside the store name.
  const heads = item => { const last = item.count ? 'Sequence' : 'Structure';
    return [`${item.title}: CAS Number, Formula, Mass and ${last}`, `${item.title}: CAS, Formula, Mass and ${last}`, `${item.title}: CAS, Formula and Mass`, `${item.name}: CAS Number, Formula, Mass and ${last}`].find(text => text.length <= 53); };
  // Names the opening sentence has not used yet.
  const other = item => item.also.filter(name => !item.what.toLowerCase().includes(name.toLowerCase()));
  const compoundGuide = item => ({
    path: item.path, since, group: 'library', title: heads(item), heading: `${item.title}: formula, mass and ${item.count ? 'sequence' : 'structure'}`,
    card: `${item.brief}. CAS ${item.cas}.`,
    description: `${item.name}: CAS ${item.cas}, formula ${item.formula}${item.cation ? '+' : ''}, mass ${mass(average(item.formula))} g/mol. ${item.brief}. FDA status and lab checks.`,
    answer: `${item.name} is ${item.what}. Its formula is ${formula(item.formula)}${item.cation ? '<sup>+</sup>' : ''}, its average mass is ${mass(average(item.formula))} g/mol and its CAS number is ${item.cas}. ${short(item)} ${store} does not sell it.`,
    sections: ({products}) => {
      const kin = item.kin && products.find(row => row.id === item.kin);
      return [
        [`What is ${item.name}?`, `${item.name} is ${item.what}.${other(item).length ? ` It is also written as ${list(other(item))}.` : ''}`, ...(item.more ? [item.more] : [])],
        [`${item.name} at a glance`, table(`Identity data for ${item.name}`, ['', item.name], [
          ['CAS number', item.cas], ['UNII (FDA substance code)', item.unii], ['Formula', formula(item.formula) + (item.cation ? '<sup>+</sup>' : '')], ['Average mass', mass(average(item.formula)) + ' g/mol'], ['Monoisotopic mass', mass(monoisotopic(item.formula), 2)],
          ['Amino acids', item.count || 'None: not a peptide'], ...(item.sequence ? [['Sequence', item.sequence]] : []), ...(item.letters && !item.front && !/pGlu|maleimido/.test(item.sequence) ? [['One-letter code', item.letters]] : []), ...(item.also.length ? [['Other names', esc(list(item.also))]] : [])]),
        'The formula and masses describe the bare compound. A salt such as acetate, and the water a powder holds, add weight that this table leaves out. See <a href="/reference/peptide-counterion">the salt on a peptide</a>.'],
        ...(item.extra ? [item.extra()] : []),
        [`Is ${item.name} approved by the FDA?`, status(item)],
        [`What mass should a lab report show for ${item.name}?`, peaks(item)],
        [`How is ${item.name} stored?`, item.count ? 'As a dry powder: sealed, dark and at −20 °C, like other lyophilized peptides. Let a cold vial reach room temperature before you open it, so that water from the air does not settle on the powder. See <a href="/reference/peptide-storage">peptide storage</a>.' : 'Follow the storage line on the supplier’s data sheet for the salt you have. As a rule, keep the dry powder sealed, dark and cold.'],
        [`Does ${store} sell ${item.name}?`, `No. This page is a reference entry and not a product. Our catalog has ${products.length} materials, and each has its own page with every size, price and lab report: <a href="/peptides">see all peptides</a>.${kin ? ` A related item in the catalog is <a href="/product/${kin.id}">${esc(kin.name)}</a>.` : ''}`]
      ];
    },
    sources: ['gsrs-' + item.slug, ...(item.fda ? ['fda-' + item.slug] : ['drugsfda']), ...(item.cite ? [item.cite] : []), ...(item.count ? ['sigma'] : [])],
    related: ['/reference/fda-approved-peptides', '/reference/peptide-coa', '/reference']
  });

  const pick = (...slugs) => slugs.map(slug => compounds.find(item => item.slug === slug));
  const link = item => `<a href="${item.path}">${esc(item.name)}</a>`;
  const guides = [
    {
      path: '/reference/fda-approved-peptides', since, title: `FDA-Approved Peptides: A Checked List of ${approved.length} Medicines`, heading: 'Which peptides are FDA approved?', card: `${approved.length} medicines, with dates from FDA records.`,
      description: `Which peptides are FDA approved? A list of ${approved.length} peptide medicines with the brand and date in FDA records, and which research peptides are not approved.`,
      answer: `Yes, many peptides are FDA approved, but only as finished medicines. The FDA’s own data lists approved applications for the ${approved.length} peptide medicines in the table below, from ${approved[0][0].toLowerCase()} in ${year(approved[0][2])} to ${approved.at(-1)[0].toLowerCase()} in ${day(approved.at(-1)[2], 'long').replace(/ \d+,/, '')}. Peptides sold as research chemicals, such as BPC-157 and TB-500, are not approved.`,
      sections: ({products}) => {
        const plain = products.filter(item => !['semaglutide', 'tirzepatide', 'retatrutide', 'nad', 'glutathione'].includes(item.id) && about(item).residues).map(item => item.name);
        return [
          ['Which peptides has the FDA approved?', table('Peptide medicines in FDA records', ['Peptide', 'Brand of the oldest application', 'Approved', 'Application'], approved.map(([name, brand, date, number]) => [name, brand, day(date), `<a href="${record(number)}" rel="noopener" target="_blank">${number}</a>`])),
            `Each date is that of the oldest single-ingredient application for the peptide in the FDA’s Drugs@FDA data, read on ${read}. Some products are older than the database, a brand can be discontinued while others stay on sale, and the list is not complete. It leaves out long chains that the FDA counts as proteins, such as insulin and <a href="/reference/is-hgh-a-peptide">growth hormone</a>.`],
          ['Are research peptides FDA approved?', `No. ${list(plain)} have no approved application in the FDA’s database. They are sold as laboratory chemicals, for research only. Our page on <a href="/reference/are-peptides-legal">whether peptides are legal</a> explains how the law separates the two.`],
          ['Which popular names are approved, and which are not?', table('Approval of peptides people search for', ['Name', 'Approved medicine?', 'In FDA records'], compounds.filter(item => item.count).map(item => [link(item), item.status ? 'No, a cosmetic ingredient' : !item.fda ? 'No' : item.fda[4] ? 'It was' : 'Yes', item.status || !item.fda ? 'No application found' : `${item.fda[1]}, ${year(item.fda[0])}${item.fda[4] ? ', now discontinued' : ''}`]))],
          ['Does an approval cover a research vial?', 'No. An approval belongs to one finished medicine from one license holder: its factory, its formula and its label. A research vial that names the same compound is a different product. It is not approved, and it cannot stand in for the medicine.'],
          ['Why is a peptide of more than 40 amino acids filed differently?', `Since March 2020 the FDA has counted a chain of more than 40 amino acids as a protein, and a protein is licensed as a biological product. ${link(pick('tesamorelin')[0])} has 44 residues, so its application number starts with BLA and not NDA.`],
          ['How can you check an approval yourself?', 'Search the name in Drugs@FDA, the FDA’s public database. An approved medicine has an application number, a license holder and a label you can open. If a seller says a compound is “FDA approved” and the database has no entry, the claim is false.']
        ];
      },
      sources: ['drugsfda', 'openfda', 'protein40'], related: ['/reference/are-peptides-legal', '/reference/is-it-a-peptide', '/reference/research-use-only']
    },
    {
      path: '/reference/peptide-bond', since, title: 'What Is a Peptide Bond? How Amino Acids Join', heading: 'What is a peptide bond?', card: 'The link between two amino acids, and how to count it.',
      description: 'A peptide bond is the amide bond that joins two amino acids, formed with the loss of one water. How it forms, why it is rigid, how it breaks and how to count.',
      answer: 'A peptide bond is the covalent bond that joins two amino acids in a chain. It forms between the carboxyl group of one amino acid and the amino group of the next, and one molecule of water is released each time. Chemically it is an amide bond. A chain of n amino acids has n − 1 peptide bonds.',
      sections: ({products}) => {
        const rows = ['pinealon', 'epithalon', 'semax', 'bpc-157', 'mots-c', 'll-37'].map(key => products.find(item => item.id === key)).filter(Boolean).map(item => {const count = about(item).residues; return [`<a href="/product/${item.id}">${esc(item.name)}</a>`, count, count - 1, mass((count - 1) * average('H2O'), 1) + ' g/mol'];});
        return [
          ['How does a peptide bond form?', 'Every amino acid has an amino group at one end and a carboxyl group at the other. When two of them join, the carboxyl carbon of the first bonds to the amino nitrogen of the second, and the atoms left over leave as one molecule of water. Chemists call this a condensation, or dehydration, reaction. What stays in the chain is called a residue: the amino acid without that water.',
            'In a cell, the ribosome makes the bonds one at a time. In a laboratory, peptides are built by solid-phase synthesis, which adds one protected amino acid per cycle. See <a href="/reference/what-is-a-peptide">what a peptide is</a>.'],
          ['How many peptide bonds does a peptide have?', 'One fewer than its number of amino acids, if the chain is linear. A ring has as many bonds as residues, because its two ends are joined as well.', table('Peptide bonds in six catalog materials', ['Material', 'Amino acids', 'Peptide bonds', 'Water lost in forming them'], rows),
            `Each bond removes one water, ${mass(average('H2O'), 3)} g/mol. That is why the mass of a peptide is the sum of its amino acids minus one water per bond. Our <a href="/reference/amino-acid-codes">table of amino acid codes</a> lists the mass each residue adds.`],
          ['Why is a peptide bond rigid?', 'The electrons of the bond are shared between the oxygen, the carbon and the nitrogen, which gives the carbon-nitrogen link some of the character of a double bond. It cannot rotate freely, so the six atoms around it lie in one plane. The bonds on either side of it can still turn, and that is what lets a chain fold.', 'Almost every peptide bond takes the trans form, with the two neighboring alpha carbons on opposite sides. Proline is the usual exception: the bond in front of it is found in the cis form more often than any other.'],
          ['How is a peptide bond broken?', 'By hydrolysis, the reverse of its formation: one water is added back and the chain splits in two. At neutral pH and room temperature this is very slow. Strong acid with heat breaks every bond in a chain, which is how a laboratory measures amino acid content. Enzymes called proteases cut specific bonds quickly.', 'For a peptide in solution, slow hydrolysis is one of the reasons to keep it cold and to use it soon. See <a href="/reference/peptide-storage">peptide storage</a>.'],
          ['Which statements about peptide bonds are true?', bullets('It joins the carboxyl carbon of one amino acid to the amino nitrogen of the next. True.', 'It forms with the loss of one molecule of water. True.', 'It is a covalent amide bond. True. It is not an ionic bond and not a hydrogen bond.', 'It is planar and does not rotate freely. True.', 'It is usually in the trans form. True.', 'It is broken by hydrolysis. True.', 'It forms between side chains. False for an ordinary peptide bond, which joins the backbone.'),
            'One catalog material bends the last rule. In <a href="/product/glutathione">glutathione</a> the first bond uses the side-chain carboxyl group of glutamate, which is the “gamma” in its chemical name.'],
          ['Is a peptide bond the same as an amide bond?', 'A peptide bond is one kind of amide bond: the one between two amino acids. Every peptide bond is an amide bond, but an amide bond elsewhere, such as the amide that caps the C-terminus of many synthetic peptides, is not called a peptide bond.']
        ];
      },
      sources: ['openstaxProteins', 'synthesis', 'bachem'], related: ['/reference/what-is-a-peptide', '/reference/amino-acid-codes', '/reference/peptide-vs-protein']
    },
    {
      path: '/reference/amino-acid-codes', since, title: 'Amino Acid Codes: One-Letter and Three-Letter Table', heading: 'Amino acid codes: one-letter and three-letter', card: 'All 20 codes, with the mass each residue adds.',
      description: 'The one-letter and three-letter codes of the 20 amino acids, with the formula and mass each residue adds to a peptide, and what Ac-, -NH2, D- and pGlu mean.',
      answer: 'Each of the 20 standard amino acids has a three-letter code, such as Gly, and a one-letter code, such as G. A peptide sequence is written from the N-terminus to the C-terminus in either code. The table below gives both, with the formula and mass that each residue adds to a chain.',
      sections: () => {
        const rows = Object.keys(names).sort((a, b) => names[a].localeCompare(names[b])).map(letter => [names[letter], residues[letter][0], letter, formula(residues[letter][1]), mass(average(residues[letter][1]), 2), mass(monoisotopic(residues[letter][1]), 4)]);
        const gap = Math.abs(monoisotopic(residues.K[1]) - monoisotopic(residues.Q[1]));
        return [
          ['What are the codes of the 20 amino acids?', table('Amino acid codes and residue masses', ['Amino acid', 'Three-letter', 'One-letter', 'Residue formula', 'Average mass', 'Monoisotopic mass'], rows),
            `The masses are those of the residue: the amino acid as it sits in a chain, after it has lost one water. To get the mass of a peptide, add its residues and then add one water, ${mass(average('H2O'), 3)} g/mol, for the two free ends. Our <a href="/reference/peptide-calculator">calculator</a> does this for any sequence.`],
          ['How do you read a peptide sequence?', 'From left to right, starting at the N-terminus, the end with the free amino group. GEPPPGKPADDAGLV and Gly-Glu-Pro-Pro-Pro-Gly-Lys-Pro-Ala-Asp-Asp-Ala-Gly-Leu-Val are the same 15 residues, those of <a href="/product/bpc-157">BPC-157</a>. Reading it backwards names a different peptide with the same mass.'],
          ['What do Ac-, -NH<sub>2</sub>, D-, Aib, Nle and pGlu mean?', table('Symbols found in catalog sequences', ['Symbol', 'Meaning', 'Change in mass'], [
            ['Ac-', 'An acetyl group on the N-terminus', '+' + mass(average('C2H2O'), 2)], ['-NH<sub>2</sub>', 'An amide in place of the acid at the C-terminus', '−' + mass(average('O') - average('NH'), 2)], ['-OH', 'A free acid at the C-terminus, the default', 'None'],
            ['D-', 'The mirror-image form of the residue that follows', 'None'], ['Aib', '2-Aminoisobutyric acid, not one of the 20', mass(average('C4H7NO'), 2) + ' as a residue'], ['Nle', 'Norleucine, an isomer of leucine', mass(average('C6H11NO'), 2) + ' as a residue'],
            ['pGlu', 'Pyroglutamic acid, a glutamine or glutamic acid closed into a ring', mass(average('C5H5NO2'), 2) + ' as a residue'], ['cyclo( )', 'The residues inside the brackets form a ring', 'Depends on the ring']]),
            'A D-residue weighs exactly the same as its L form, so a mass spectrum cannot tell them apart. The same holds for leucine and isoleucine, which share one formula.'],
          ['Which pairs are easy to confuse by mass?', `Leucine and isoleucine have the same formula and the same mass. Lysine and glutamine differ by only ${gap.toFixed(4)} in monoisotopic mass, which a low-resolution instrument does not resolve. A matching mass supports an identity and does not prove a sequence: see <a href="/reference/peptide-coa">how to read a peptide COA</a>.`],
          ['What do B, Z, X, U and O stand for?', 'They are not among the 20. B means aspartic acid or asparagine, and Z means glutamic acid or glutamine, for cases where an analysis could not tell the two apart. X stands for an unknown or unspecified residue. U is selenocysteine and O is pyrrolysine, two rare amino acids that some organisms build into proteins.']
        ];
      },
      sources: ['iupacCodes', 'iupacList', 'openstaxProteins'], related: ['/reference/peptide-bond', '/reference/peptide-calculator', '/reference/what-is-a-peptide']
    },
    {
      path: '/reference/is-hgh-a-peptide', since, title: 'Is HGH a Peptide? Why It Counts as a Protein', heading: 'Is HGH a peptide?', card: 'No: 191 amino acids make it a protein.',
      description: 'HGH is a chain of 191 amino acids, so it is a protein and not a peptide by the FDA’s 40-residue line. How it differs from AOD-9604, sermorelin and ipamorelin.',
      answer: 'Not by the usual definition. Human growth hormone (HGH, or somatropin) is one chain of 191 amino acids with a mass of about 22,125 g/mol. The FDA counts any chain of more than 40 amino acids as a protein, so HGH is a protein. It is still called a “peptide hormone” in a looser sense, because it is built from amino acids and not from a steroid ring.',
      sections: () => {
        const others = pick('aod-9604', 'sermorelin', 'tesamorelin', 'cjc-1295', 'ipamorelin', 'ghrp-6', 'ghrp-2', 'hexarelin');
        return [
          ['How big is HGH next to a peptide?', table('HGH and peptides often named with it', ['Compound', 'Amino acids', 'Average mass', 'Peptide or protein?'], [['HGH (somatropin)', '191', '22,125 g/mol', 'Protein'], ...others.map(item => [link(item), item.count, mass(average(item.formula)) + ' g/mol', item.count > 40 ? 'Protein, by the FDA’s line' : 'Peptide'])]),
            'None of the others is HGH. They are different compounds with their own sequences, and a lab report tells them apart by mass at a glance.'],
          ['Why does the FDA call HGH a protein?', 'Since March 2020 the FDA has defined a protein as a chain of more than 40 amino acids, and it licenses proteins as biological products. HGH has 191. The same rule puts insulin, with 51 residues in two chains, on the protein side.', 'By that line <a href="/reference/tesamorelin">tesamorelin</a>, with 44 residues, is filed as a biological product too, although most people call it a peptide.'],
          ['Is HGH a peptide hormone?', 'In textbooks, yes. Hormones are sorted by what they are made of: some are built from amino acid chains, and some from cholesterol. The first group is often called “peptide hormones” whatever the length of the chain, and it includes HGH and insulin. So “HGH is a peptide hormone” and “HGH is a protein” are both in use, and they do not contradict each other. See <a href="/reference/peptides-vs-steroids">peptides vs. steroids</a>.'],
          ['Is an HGH fragment a peptide?', `Yes. ${link(others[0])} is ${others[0].count} residues long: positions 177 to 191 of the hormone with one tyrosine added. That is well under 40, so it is a peptide. It is a small piece of the chain and not the hormone.`],
          ['Are sermorelin and ipamorelin the same as HGH?', `No. ${list(others.slice(1).map(link))} are separate compounds. In the literature they are described as acting on the release of growth hormone, and none of them contains its sequence. Their masses run from ${mass(Math.min(...others.slice(1).map(item => average(item.formula))))} to ${mass(Math.max(...others.slice(1).map(item => average(item.formula))))} g/mol, against about 22,125 for the hormone.`],
          ['Is HGH FDA approved?', `Yes, as a prescription medicine. The oldest somatropin application in the FDA’s database is Humatrope, dated ${day('1986-10-16', 'long')}. See the list of <a href="/reference/fda-approved-peptides">FDA-approved peptides</a> for shorter chains.`],
          [`Does ${store} sell HGH?`, 'No. We do not sell growth hormone or any of the compounds in the table above. Our catalog is on the <a href="/peptides">peptides page</a>.']
        ];
      },
      sources: ['somatropin', 'humatrope', 'protein40', 'hgh'], related: ['/reference/is-it-a-peptide', '/reference/peptide-vs-protein', '/reference/aod-9604']
    },
    ...compounds.map(compoundGuide)
  ];
  return {sources, guides, compounds};
};
