'use strict';

// Reference pages: one table of every material, short guides and a calculator.
// Every figure is computed here from published data or carries a source below the text.
const {store, origin, esc, list, day, mass, formula, id, outside, table, crumbs, plain} = require('./html.cjs');
const {about, care, facts} = require('./facts.cjs');
const {average, chain, monoisotopic, ions, residues} = require('./chemistry.cjs');
const {matched, reportFile} = require('./parts.cjs');
const comparisons = require('../../config/comparisons.json');

const published = '2026-12-24', updated = '2026-12-24';
const paragraph = part => /^<(?:ul|ol|div|table)\b/.test(part) ? part : `<p>${part}</p>`;
const bullets = (...rows) => `<ul>${rows.map(row => `<li>${row}</li>`).join('')}</ul>`;
const numbered = (...rows) => `<ol>${rows.map(row => `<li>${row}</li>`).join('')}</ol>`;
const mz = ion => `[M+${ion.charge === 1 ? '' : ion.charge}H]${ion.charge === 1 ? '' : ion.charge}+`;
const signal = ion => `[M+${ion.charge === 1 ? '' : ion.charge}H]<sup>${ion.charge === 1 ? '' : ion.charge}+</sup>`;

const sources = {
  sigma: ['Merck, Handling and storage of peptides', 'https://www.sigmaaldrich.com/US/en/technical-documents/technical-article/research-and-disease-areas/cell-and-developmental-biology-research/handling-and-storage'],
  sigmaTwo: ['Merck, Peptide handling and storage protocol', 'https://www.sigmaaldrich.com/US/en/technical-documents/technical-article/protein-biology/protein-quantitation/handling-storage'],
  bachem: ['Bachem, Quality control of amino acids and peptides', 'https://www.bachem.com/knowledge-center/quality-control-of-amino-acids-peptides-a-guide/'],
  anaspec: ['AnaSpec, Peptide questions and answers', 'https://www.anaspec.com/en/faqs/cat7_peptides'],
  ambio: ['AmbioPharm, How net peptide content is calculated', 'https://www.ambiopharm.com/?p=10700'],
  genscript: ['GenScript, Recommended peptide purity', 'https://www.genscript.com/recommended_peptide_purity.html'],
  iowa: ['University of Iowa Pharmaceuticals, Lyophilization technology (PDF)', 'https://uip.pharmacy.uiowa.edu/sites/uip.pharmacy.uiowa.edu/files/2025-10/Lyophilization-Technology_UIP.pdf'],
  label: ['DailyMed, label for water with 0.9% benzyl alcohol', 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=87d6e9dc-fe3b-4593-ac9a-d7493d1959c7'],
  tb: ['FDA review of TB-500 (PDF)', 'https://www.fda.gov/media/193349/download'],
  esposito: ['Esposito et al., Drug Testing and Analysis, 2012', 'https://pubmed.ncbi.nlm.nih.gov/22962027/'],
  ho: ['Ho et al., Journal of Chromatography A, 2012', 'https://pubmed.ncbi.nlm.nih.gov/23084823/'],
  ahk: ['MedChemExpress, copper tripeptide-3', 'https://www.medchemexpress.com/copper-tripeptide-3.html'],
  ghk: ['PubChem record 73587, GHK', 'https://pubchem.ncbi.nlm.nih.gov/compound/73587'],
  bachemSol: ['Bachem, Peptide solubility', 'https://www.bachem.com/knowledge-center/peptide-solubility/'],
  counterion: ['Dorst et al., Pharmaceuticals, 2025: analysis and exchange of TFA as a counterion', 'https://www.mdpi.com/1424-8247/18/8/1163'],
  cornish: ['Cornish et al., American Journal of Physiology, 1999', 'https://pubmed.ncbi.nlm.nih.gov/10567002/'],
  cfr312: ['21 CFR 312.160, drugs for investigational use in laboratory research animals or in vitro tests', 'https://www.ecfr.gov/current/title-21/section-312.160'],
  cfr809: ['21 CFR 809.10, labeling for in vitro diagnostic products', 'https://www.ecfr.gov/current/title-21/section-809.10'],
  fdaRuo: ['FDA guidance, distribution of in vitro diagnostic products labeled research use only', 'https://www.fda.gov/regulatory-information/search-fda-guidance-documents/distribution-in-vitro-diagnostic-products-labeled-research-use-only-or-investigational-use-only'],
  fdaGlp: ['FDA, concerns with unapproved GLP-1 drugs used for weight management', 'https://www.fda.gov/drugs/postmarket-drug-safety-information-patients-and-providers/fdas-concerns-unapproved-glp-1-drugs-used-weight-loss'],
  gram: ['FDA warning letter to Gram Peptides, 31 March 2026', 'https://www.fda.gov/inspections-compliance-enforcement-and-criminal-investigations/warning-letters/gram-peptides-721806-03312026'],
  protein40: ['Federal Register, 21 February 2020: what counts as a protein', 'https://www.govinfo.gov/content/pkg/FR-2020-02-21/html/2020-03505.htm'],
  synthesis: ['Bachem, Introduction to peptide synthesis methods', 'https://www.bachem.com/knowledge-center/peptide-guide/introduction-to-peptide-synthesis-methods/'],
  making: ['Bachem, Peptide manufacturing step by step', 'https://www.bachem.com/knowledge-center/peptide-manufacturing-step-by-step-guide/'],
  hgh: ['KEGG record D02691, somatropin', 'https://www.kegg.jp/entry/D02691'],
  kegg: ['KEGG record D10025, semaglutide', 'https://www.kegg.jp/entry/D10025'],
  hklaw: ['Holland & Knight, Peptides at a crossroads, October 2026', 'https://www.hklaw.com/en/insights/publications/2026/10/peptides-at-a-crossroads-what-wellness-providers-need-to-know'],
  royal: ['FDA warning letter to Royal Peptides, 24 August 2026', 'https://www.fda.gov/inspections-compliance-enforcement-and-criminal-investigations/warning-letters/royal-peptides-llc-734884-08242026'],
  bpcFda: ['FDA review of BPC-157 (PDF)', 'https://www.fda.gov/media/193343/download'],
  epitalonFda: ['FDA review of Epitalon (PDF)', 'https://www.fda.gov/media/193345/download'],
  pinealonPub: ['PubChem record 10273502, Pinealon', 'https://pubchem.ncbi.nlm.nih.gov/compound/10273502'],
  kost: ['Kost et al., Bioorganicheskaia Khimiia, 2001: the sequences of Semax and Selank', 'https://pubmed.ncbi.nlm.nih.gov/11443939/'],
  kolomin: ['Kolomin et al., Neuroscience and Medicine, 2013', 'https://www.scirp.org/journal/paperinformation.aspx?paperid=40560'],
  blends: ['Drugs.com, What are GLOW and KLOW peptide blends? Updated 9 November 2026', 'https://www.drugs.com/medical-answers/what-glow-klow-peptide-blends-safe-3583313/'],
  reports: ['Our lab reports page, with a link to every original', '/lab-reports']
};

// What the published supplier reports say, counted here so the words cannot drift from the data.
function figures(reports) {
  const mean = values => values.reduce((sum, value) => sum + Number(value), 0) / values.length;
  const middle = values => {const row = [...values].sort((a, b) => a - b), at = row.length >> 1; return row.length % 2 ? row[at] : (row[at - 1] + row[at]) / 2;};
  const purity = reports.filter(report => report.purity.length).map(report => mean(report.purity));
  const amounts = reports.filter(report => report.content.length).map(report => ({...report, label: parseFloat(report.size), found: mean(report.content), share: mean(report.content) / parseFloat(report.size)}));
  const ordered = [...amounts].sort((a, b) => a.share - b.share);
  return {count: reports.length, low: Math.min(...purity), high: Math.max(...purity), median: middle(purity), amounts, under: amounts.filter(row => row.share < 1).length, over: amounts.filter(row => row.share > 1).length,
    wide: amounts.filter(row => Math.abs(row.share - 1) > .1).length, medianShare: middle(amounts.map(row => row.share)), least: ordered[0], most: ordered.at(-1)};
}
const amount = value => value.toLocaleString('en-US', {maximumFractionDigits: 2}) + ' mg';

// Acidic against basic residues, with a free amine or acid at each end. Peptides we cannot spell in one-letter code are left out.
function netCharge(item) {
  const data = about(item), chain = data.letters || (/^[A-Z]+$/.test(facts[item.id].chain || '') ? facts[item.id].chain : '');
  // A chain shorter than the residue count means the sequence carries residues one letter cannot spell, and the count would mislead.
  if (!chain || (data.residues && data.residues !== chain.length)) return null;
  const acid = [...chain].filter(letter => 'DE'.includes(letter)).length + 1;
  const base = [...chain].filter(letter => 'KRH'.includes(letter)).length + (/^Ac-/.test(data.sequence || '') ? 0 : 1);
  return {residues: chain.length, acid, base, kind: acid > base ? 'Acidic' : base > acid ? 'Basic' : 'Near neutral'};
}

function byProduct(products, reports) {
  return products.map(product => ({product, own: reports.filter(report => report.product === product.id)})).filter(row => row.own.length).map(({product, own}) => {
    const purity = own.flatMap(report => report.purity.map(Number)), shares = figures(own).amounts.map(row => row.share * 100);
    const range = (values, digits) => values.length ? [Math.min(...values), Math.max(...values)].map(value => value.toFixed(digits)).filter((value, index, all) => !index || value !== all[0]).join(' to ') + '%' : 'Not stated';
    return [`<a href="/product/${product.id}#reports">${esc(product.name)}</a>`, own.length, range(purity, 2), range(shares, 0)];
  });
}

// A blend is a seller's name for several compounds in one vial. These rows describe each
// compound from the same data as its product page, so a blend page cannot drift from them.
function blend(ids, {products, reports}) {
  const parts = ids.map(name => products.find(item => item.id === name)), data = parts.map(about);
  const weight = facts => facts.mass ? mass(facts.mass) + ' g/mol' : `${mass(average(facts.free.formula))} g/mol <small>without copper</small>`;
  const rows = parts.map((item, index) => [`<a href="/product/${item.id}">${esc(item.name)}</a>`, data[index].residues, esc(data[index].sequence), data[index].cas, weight(data[index])]);
  const seen = parts.map((item, index) => data[index].ions ? `${signal(data[index].ions[0])} at m/z ${data[index].ions[0].mz.toFixed(2)} for ${item.name}` : (ion => `${signal(ion)} at m/z ${ion.mz.toFixed(2)} for ${data[index].free.name}, the peptide of ${item.name} without its copper, which a separate metal test measures`)(ions(monoisotopic(data[index].free.formula))[0]));
  const sold = parts.map(item => `<a href="/product/${item.id}">${esc(item.name)}</a> in ${list(item.variants.map(variant => variant.sizeLabel))}`);
  const filed = parts.reduce((sum, item) => sum + reports.filter(report => report.product === item.id).length, 0);
  return {links: rows.map(row => row[0]), residues: data.map(row => row.residues), weights: data.map(weight), ions: data.map(row => row.ions), names: parts.map(item => item.name), grid: label => table(label, ['Compound', 'Residues', 'Sequence', 'CAS number', 'Average mass'], rows), seen, sold, filed};
}
const unapproved = 'Drugs.com reviewed both blends in November 2026. It found that neither is approved by the FDA, that no compound in them is an approved drug, and that it could find no human studies of either blend. Everything we sell is for laboratory research only.';
const counted = 'A single purity figure for a mixture says little, because it does not say which peaks were counted. Our guide to <a href="/reference/peptide-coa">reading a COA</a> goes through each line.';

const guides = [
  {
    path: '/reference/what-is-a-peptide', since: '2026-12-25', title: 'What Is a Peptide? Structure, Size and Synthesis', heading: 'What is a peptide?', card: 'Bonds, size, names and how they are made.',
    description: 'What a peptide is, how it differs from a protein and an amino acid, how peptides are named and made, and how a laboratory checks one.',
    answer: 'A peptide is a short chain of amino acids joined by peptide bonds. Chains of two to about 40 amino acids are usually called peptides, and longer ones proteins. The order of the amino acids, called the sequence, is what makes one peptide different from another.',
    sections: ({products}) => {
      const sized = products.map(item => [item, about(item)]).filter(([, data]) => data.residues || data.free).map(([item, data]) => [item, data.residues || data.free.name.length]).sort((a, b) => a[1] - b[1]);
      return [
        ['What is a peptide bond?', 'It is the link between two amino acids. The acid end of one joins the amine end of the next, and one molecule of water leaves. That is why a chain weighs less than its amino acids added together: 18.02 g/mol less for every bond.', 'What is left of an amino acid inside a chain is called a residue. A peptide with seven residues has six peptide bonds.'],
        ['What is the difference between a peptide and a protein?', 'Mostly length. US drug law draws the line at 40: the FDA defines a protein as a chain of more than 40 amino acids with a specific sequence. Chemists use the words more loosely, and many reserve “protein” for a chain that folds into a stable shape. See <a href="/reference/peptide-vs-protein">peptide vs. protein</a>.',
          table('Amino acid, peptide and protein compared', ['', 'Amino acid', 'Peptide', 'Protein'], [['Residues', '1', '2 to about 40', 'More than 40'], ['Typical mass', '75 to 204 g/mol', 'About 130 to 5,000 g/mol', 'Above about 5,000 g/mol'], ['How it is usually made', 'Fermentation or synthesis', 'Chemical synthesis', 'Living cells'], ['Example', 'Glycine', 'BPC-157, 15 residues', 'Insulin, 51 residues in two chains']])],
        ['How long are common research peptides?', 'From three residues to 39 in our catalog. The count comes from the published sequence of each one.', table('Peptides by number of residues', ['Peptide', 'Residues'], sized.map(([item, count]) => [`<a href="/product/${item.id}">${esc(item.name)}</a>`, count]))],
        ['How are peptides made?', 'Almost all research peptides come from solid-phase synthesis. The chain grows on small beads of resin, one amino acid at a time, starting from its last residue.',
          numbered('<strong>Anchor.</strong> The last amino acid of the sequence is fixed to the resin.', '<strong>Uncover.</strong> The group that protects its amine end is removed, and the beads are washed.', '<strong>Couple.</strong> The next protected amino acid is activated and joined on, and the beads are washed again. These steps repeat for every residue.', '<strong>Release.</strong> Trifluoroacetic acid cuts the finished chain from the resin and removes the other protecting groups.', '<strong>Purify.</strong> Preparative HPLC separates the right chain from shorter and damaged ones.', '<strong>Dry.</strong> The solution is freeze-dried to the <a href="/reference/lyophilized-peptides">powder</a> that is sold in vials.'),
          'By-products build up with every step, so long chains are harder to make clean. Bachem puts the practical limit of the method at about 80 residues.'],
        ['How are peptides named?', 'By sequence, read from the free amine end. Gly-His-Lys, or GHK in one-letter code, is glycine, histidine and lysine. Many also carry a laboratory code or a trade name, and a name can cover more than one molecule. <a href="/reference/tb-500-vs-thymosin-beta-4">TB-500</a> is the best-known example.'],
        ['How does a laboratory check a peptide?', 'Mass spectrometry shows whether the mass fits the sequence, and HPLC shows how clean the sample is. A third figure, the amount in the vial, has to be measured on its own. Our guide to <a href="/reference/peptide-coa">reading a peptide COA</a> goes through all three.']
      ];
    },
    sources: ['protein40', 'synthesis', 'making', 'bachem'], related: ['/reference/is-it-a-peptide', '/reference/lyophilized-peptides', '/reference/peptide-calculator']
  },
  {
    path: '/reference/is-it-a-peptide', since: '2026-12-25', title: 'Is It a Peptide? GLP-1, Ozempic, NAD+, HGH and More', heading: 'Is it a peptide?', card: 'A yes or no for 13 names people ask about.',
    description: 'Is Ozempic a peptide? Is NAD+, tirzepatide, HGH, insulin, creatine or a steroid? A yes or no for each, with the reason in its structure.',
    answer: 'Semaglutide (the active ingredient of Ozempic), tirzepatide, retatrutide, GLP-1, glutathione and BPC-157 are peptides. Insulin and HGH are built the same way but are long enough to count as proteins. NAD+, creatine and steroids are not peptides.',
    sections: () => [
      ['The short answers', table('Which compounds are peptides', ['Compound', 'Peptide?', 'Why'], [
        ['GLP-1', 'Yes', 'A natural hormone chain of 30 or 31 amino acids'], ['Ozempic', 'Yes', 'Its active ingredient is semaglutide'], ['Semaglutide', 'Yes', '31 residues, with a fatty side chain'], ['Tirzepatide', 'Yes', '39 residues, with a fatty side chain'], ['Retatrutide', 'Yes', '39 residues, with a fatty side chain'],
        ['BPC-157', 'Yes', '15 residues'], ['GHK-Cu', 'Yes', 'Three residues that hold a copper ion'], ['Glutathione', 'Yes', 'Three residues, one joined by an unusual bond'],
        ['Insulin', 'A small protein', '51 residues in two linked chains'], ['HGH', 'A protein', 'One chain of 191 residues'], ['NAD+', 'No', 'Two nucleotides, not amino acids'], ['Creatine', 'No', 'One small molecule with no peptide bond'], ['Steroids', 'No', 'Four fused carbon rings']
      ]), 'The test is simple: a peptide is a short chain of amino acids joined by <a href="/reference/what-is-a-peptide">peptide bonds</a>. The FDA counts a chain of more than 40 amino acids as a protein.'],
      ['Is Ozempic a peptide?', 'Yes. Ozempic is a brand name for semaglutide, a peptide of 31 residues modeled on the hormone GLP-1. Two residues differ from the natural hormone, and one lysine carries a fatty side chain. Ozempic is an approved medicine made by Novo Nordisk. A research vial of <a href="/product/semaglutide">semaglutide</a> is not that medicine and cannot stand in for it.'],
      ['Is GLP-1 a peptide?', 'Yes. The letters stand for glucagon-like peptide-1. The active hormone has 30 or 31 amino acids. “GLP-1” is also used loosely for the whole group of compounds that act at the same receptor, and most of those are peptides too. See <a href="/reference/glp-1-vs-peptides">GLP-1 vs. peptides</a>.'],
      ['Is tirzepatide a peptide?', 'Yes. <a href="/product/tirzepatide">Tirzepatide</a> has 39 residues, two of them an amino acid that does not occur in natural proteins, and a fatty side chain on one lysine. Its average mass is about 4,814 g/mol.'],
      ['Is NAD+ a peptide?', 'No. <a href="/product/nad">NAD+</a> is a dinucleotide: two nucleotides joined through their phosphate groups. It has no amino acids and no peptide bond. It is often sold beside peptides because it comes as a freeze-dried powder and is stored in much the same way. See <a href="/reference/is-nad-a-peptide">what NAD+ is instead</a>.'],
      ['Is glutathione a peptide?', 'Yes. <a href="/product/glutathione">Glutathione</a> is a tripeptide of glutamate, cysteine and glycine. The first bond is unusual, because it uses the side chain of glutamate. That is the “gamma” in its chemical name.'],
      ['Is HGH a peptide?', 'It is a chain of amino acids, but a long one. Human growth hormone has 191 residues and weighs about 22,000 g/mol, so it is a protein. “Peptide hormone” is still used for it in a wider sense. We do not sell it.'],
      ['Is insulin a peptide?', 'It sits on the border. Insulin has 51 residues in two linked chains. The FDA adds the two chains together and counts it as a protein.'],
      ['Are peptides steroids?', 'No. A steroid is built on four fused carbon rings, like cholesterol, and contains no amino acids. A peptide is a chain of amino acids. They differ in structure, in how they are made and in how a laboratory tests them. See <a href="/reference/peptides-vs-steroids">peptides vs. steroids</a>.'],
      ['Is creatine a peptide?', 'No. Creatine is one small molecule, made in the body from amino acids, but it is not a chain of them.']
    ],
    sources: ['protein40', 'hgh', 'kegg'], related: ['/reference/what-is-a-peptide', '/reference/are-peptides-legal', '/peptides']
  },
  {
    path: '/reference/are-peptides-legal', since: '2026-12-25', title: 'Are Peptides Legal in the US? The 2026 Position', heading: 'Are peptides legal in the US?', card: 'Approved medicines, compounding and research sale.',
    description: 'Are peptides legal in the US? What the law says about approved medicines, compounded peptides and research-only sales, with FDA steps through 2026.',
    answer: 'It depends on what the peptide is sold for. Approved peptide medicines are legal with a prescription. Selling a peptide as a laboratory chemical, for research only, is a different thing from selling it for use in people, which needs FDA approval. The words “research use only” do not settle it: the FDA looks at everything the seller says and does.',
    sections: () => [
      ['What does the law say about each kind of sale?', table('Peptides under US federal law', ['Sold as', 'Position'], [
        ['An approved medicine', 'Legal with a prescription. Semaglutide and tirzepatide are active ingredients of approved medicines'], ['A pharmacy-made (compounded) peptide', 'Only within strict limits. No peptide had been added to the FDA’s list of bulk substances for compounding by October 2026'],
        ['A research chemical', 'For laboratory use. It must not be promoted or intended for people'], ['A product for people without approval', 'Not legal. The FDA calls it an unapproved drug, whatever its label says']
      ]), 'This page covers federal law on sale. It is general information and not legal advice, and state rules and sports rules can be stricter.'],
      ['What changed in 2026?', bullets('<strong>April 15.</strong> The FDA said that it would take 12 peptides off the list of bulk substances that it considers a significant safety risk. That did not allow anyone to compound them.', '<strong>July 23 and 24.</strong> An FDA advisory committee voted to recommend six for the compounding list: BPC-157, KPV, TB-500, MOTS-c, Epitalon and Semax. The vote is advice, and the FDA still has to decide and write a rule.', '<strong>August 24.</strong> The FDA sent five warning letters to online peptide sellers whose products were labelled for research use.', '<strong>October 14.</strong> A policy on interim access through compounding went to the White House budget office for review. It had not been issued when our source was written.')],
      ['Does “research use only” make a sale legal?', 'Not by itself. In its letters of August 2026 the FDA wrote that the products were intended as drugs for people despite the label. It pointed to health claims, comparisons of results in people, and tools and supplies that help someone prepare a product for use.', 'Our guide to <a href="/reference/research-use-only">what “research use only” means</a> covers the rules behind the phrase.'],
      ['Is BPC-157 legal?', 'BPC-157 is not an approved drug, so it cannot be sold as one. The committee vote in July 2026 did not change that. It can be sold to a laboratory as a research chemical, which is how <a href="/product/bpc-157">we sell it</a>.'],
      ['Is retatrutide legal?', 'It is not approved. The FDA wrote in December 2026 that retatrutide is not part of any approved drug and cannot be used in compounding. It has received reports of harm, including deaths, linked to products sold under that name.'],
      ['Who can buy research peptides?', `Laboratories and businesses that use them in research. ${store} sells to approved US accounts only, declines personal use, and gives no advice on use in people. <a href="/lab-accounts">See who qualifies</a>.`]
    ],
    sources: ['hklaw', 'royal', 'fdaGlp', 'gram'], related: ['/reference/research-use-only', '/reference/choose-peptide-supplier', '/reference/is-it-a-peptide']
  },
  {
    path: '/reference/peptide-prices', since: '2026-12-25', title: 'Peptide Prices: Cost per mg Compared', heading: 'Peptide prices', card: 'Cost per mg for every size, and at other stores.',
    description: 'How much do peptides cost? US prices per vial and per mg for every research peptide we sell, with BPC-157 and TB-500 compared across stores.',
    answer: '',
    sections: ({products}) => {
      const usd = value => '$' + value.toFixed(2), vials = products.filter(item => item.variants.every(variant => / mg$/.test(variant.sizeLabel)));
      const rate = variant => variant.priceUSD / parseFloat(variant.sizeLabel), rows = vials.map(item => {const best = [...item.variants].sort((a, b) => rate(a) - rate(b))[0], low = [...item.variants].sort((a, b) => a.priceUSD - b.priceUSD)[0]; return {item, best, low};}).sort((a, b) => a.item.name.localeCompare(b.item.name));
      const get = name => products.find(item => item.id === name).variants.find(variant => variant.sizeLabel === '10 mg'), shown = comparisons.filter(page => /^\$/.test(page.theirs.bpc) && /^\d{4}/.test(page.checked)), first = text => /^\$[\d.]+/.test(text) ? /^\$[\d.]+/.exec(text)[0] + (/sale price/.test(text) ? ' (sale)' : /43-residue/.test(text) ? ' (43-residue form)' : /second vial free/.test(text) ? ' (second vial free)' : /40% code/.test(text) ? ' (before a 40% code)' : '') : esc(text.split('.')[0]);
      // Stores are checked on different days, so the sentence gives the first and the last.
      const days = [...new Set(shown.map(page => page.checked))].sort(), when = days.length > 1 ? `between ${day(days[0], 'long')} and ${day(days.at(-1), 'long')}` : `on ${day(days[0], 'long')}`;
      return [
        ['How much does each peptide cost?', table('Research peptide prices by material', ['Peptide', 'From', 'Lowest price per mg', 'At size'], rows.map(({item, best, low}) => [`<a href="/product/${item.id}#prices">${esc(item.name)}</a>`, `${usd(low.priceUSD)} for ${low.sizeLabel}`, usd(rate(best)), best.sizeLabel])), 'These are our own US prices for one vial. Buying 3, 5 or 10 of the same material lowers them further. Every offer is on our <a href="/discounts">discounts page</a>.'],
        ['How do prices compare between stores?', `One 10 mg vial, before shipping, as shown on each store’s own site ${when}. Sale prices end, so look again before you order. “TB-500” is not one molecule: some stores sell the 43-residue peptide under that name and others, like us, the seven-residue one. <a href="/reference/tb-500-vs-thymosin-beta-4">Check the mass</a> first.`,
          table('Price of a 10 mg vial by store', ['Store', 'BPC-157', 'TB-500'], [[store, usd(get('bpc-157').priceUSD), usd(get('tb-500').priceUSD)], ...shown.map(page => [`<a href="/compare/${page.slug}">${esc(page.name)}</a>`, first(page.theirs.bpc), first(page.theirs.tb500)])])],
        ['How do you compare two peptide prices?', numbered('Divide the price by the milligrams on the label.', 'Adjust for the amount a laboratory found. A 10 mg vial that holds 8 mg costs a quarter more per milligram than it seems.', 'Add shipping, and take off any volume discount.', 'Check that both prices are for the same molecule and the same salt.'), 'The lowest price per milligram is only a bargain if a <a href="/reference/peptide-coa">lab report</a> shows that the milligrams are there.'],
        ['Why do some peptides cost more?', bullets('<strong>Length.</strong> Every residue is another round of synthesis, and by-products add up. LL-37 has 37 residues and GHK has three.', '<strong>Unusual parts.</strong> Fatty side chains and amino acids that do not occur in nature cost more to buy and to join.', '<strong>Purity.</strong> The last few percent take the most HPLC work and lose the most material.', '<strong>Vial size.</strong> Filling, drying and closing a vial costs about the same for 5 mg as for 50 mg, so small vials cost more per milligram.')]
      ];
    },
    sources: ['reports', 'synthesis'], related: ['/reference/wholesale-peptides', '/reference/where-to-buy-research-peptides', '/reference/bpc-157-vs-tb-500']
  },
  {
    path: '/reference/bpc-157-vs-tb-500', since: '2026-12-25', title: 'BPC-157 vs. TB-500: How the Two Compare', heading: 'BPC-157 vs. TB-500', card: 'Fifteen residues against seven, and why they are paired.',
    description: 'BPC-157 and TB-500 compared: sequence, CAS number, mass, LC-MS signals, charge, storage and lab reports, and what to check in a blend of both.',
    answer: 'BPC-157 and TB-500 are two unrelated synthetic peptides. BPC-157 has 15 residues and a mass of about 1,420 g/mol. TB-500 has seven, with an acetyl group at one end, and a mass of about 889 g/mol. They share no sequence, so any mass spectrometer tells them apart.',
    sections: ({products, reports}) => {
      const pair = ['bpc-157', 'tb-500'].map(name => products.find(item => item.id === name)), data = pair.map(about), own = item => reports.filter(report => report.product === item.id);
      const line = (label, value) => [label, ...pair.map((item, index) => value(data[index], item))];
      return [
        ['How do they compare?', table('BPC-157 and TB-500 compared', ['', 'BPC-157', 'TB-500'], [
          line('Residues', facts => facts.residues), line('Sequence', facts => facts.sequence), line('CAS number', facts => facts.cas), line('Formula', facts => formula(facts.formula)), line('Average mass', facts => mass(facts.mass) + ' g/mol'),
          line('Main LC-MS signals', facts => facts.ions.map(ion => `${signal(ion)} ${ion.mz.toFixed(2)}`).join('<br>')), line('Fragile residues', (facts, item) => list(care(item).found).replace(/^./, letter => letter.toUpperCase()) || 'None of the five'),
          line('Sizes here', (facts, item) => list(item.variants.map(variant => variant.sizeLabel))), line('Lab reports here', (facts, item) => `<a href="/product/${item.id}#reports">${own(item).length} supplier ${own(item).length === 1 ? 'report' : 'reports'}</a>`)
        ])],
        ['Where does each one come from?', 'Researchers at the University of Zagreb first described BPC-157 in 1993, as a 15-residue piece of a larger protein found in human gastric juice. What is sold today is made by synthesis. The letters stand for “body protection compound”, which is a name and not a finding. TB-500 is the usual name for a seven-residue piece of thymosin beta-4, positions 17 to 23, with an acetyl group added.', 'The name TB-500 is also used for the full 43-residue peptide. Our guide to <a href="/reference/tb-500-vs-thymosin-beta-4">TB-500 and thymosin beta-4</a> shows how to tell which one a vial holds.'],
        ['What should you check in a blend of both?', 'A blend of BPC-157 and TB-500 needs two of everything: two measured masses, two amounts and a purity that says how both peaks were counted. One purity figure for a mixture tells you little. Ask for the milligrams of each peptide, not only the total.', 'We sell the two in separate vials, so each has its own reports.'],
        ['How can a laboratory tell them apart?', `By mass. In positive mode, look for ${pair.map((item, index) => `${signal(data[index].ions[0])} at m/z ${data[index].ions[0].mz.toFixed(2)} for ${item.name}`).join(' and ')}. HPLC separates them too, but a retention time only names a compound when it is compared with a standard.`],
        ['Do they store the same way?', 'As dry powders, yes: sealed, dark and at −20 °C. In solution TB-500 needs a little more care, because it ends in glutamine, one of the residues that break down in water. BPC-157 has none of the five fragile ones. The <a href="/reference/peptide-storage">storage guide</a> has the temperatures.']
      ];
    },
    sources: ['tb', 'esposito', 'bpcFda', 'reports'], related: ['/product/bpc-157', '/product/tb-500', '/reference/tb-500-vs-thymosin-beta-4', '/reference/wolverine-stack']
  },
  {
    path: '/reference/wolverine-stack', since: '2026-12-26', title: 'Wolverine Stack: BPC-157 and TB-500 Explained', heading: 'What is the Wolverine stack?', card: 'Two peptides behind one nickname.',
    description: 'The Wolverine stack is a nickname for BPC-157 and TB-500 together. See each peptide’s sequence, CAS number and mass, and what a blend report must show.',
    answer: 'The Wolverine stack is a nickname for two peptides listed together: BPC-157 and TB-500. It is not a compound, a standard or a medicine. The name is borrowed from a comic-book character and says nothing about what a vial holds.',
    sections: data => {
      const pair = blend(['bpc-157', 'tb-500'], data);
      return [
        ['What is in the Wolverine stack?', pair.grid('The two peptides in the Wolverine stack'), 'The two share no sequence. BPC-157 has 15 residues and TB-500 has seven, so their masses are far apart. Our <a href="/reference/bpc-157-vs-tb-500">side-by-side comparison</a> has the rest.'],
        ['Is it one vial or two?', 'Either. Some sellers put both peptides in one vial, and others list two vials as a pair. No standard sets the amounts, so the milligrams of each are the seller’s choice. Ask for the amount of each peptide, not only a total.', `We sell the two in separate vials: ${list(pair.sold)}. Each has its own lab reports.`],
        ['Which TB-500 is it?', 'Ask, because the name covers two peptides. A published analysis of a preparation labelled TB-500 found a seven-residue fragment, with a mass near 889 g/mol. Some sellers use the name for the full 43-residue thymosin beta-4, near 4,963 g/mol. A listing for the stack rarely says which. Our guide to <a href="/reference/tb-500-vs-thymosin-beta-4">TB-500 and thymosin beta-4</a> shows how to tell.'],
        ['What should a lab report for a blend show?', `Two identities and two amounts. In positive mode, look for ${list(pair.seen)}.`, counted],
        ['How is it related to GLOW and KLOW?', 'They build on it. <a href="/reference/glow-peptide">GLOW</a> is a seller’s name for the same pair with GHK-Cu added. <a href="/reference/klow-peptide">KLOW</a> adds GHK-Cu and KPV.'],
        ['Is the Wolverine stack an approved medicine?', 'No. Neither peptide is an FDA-approved drug, and the FDA has published a review of each. Both are linked below. Everything we sell is for laboratory research only.']
      ];
    },
    sources: ['blends', 'bpcFda', 'tb', 'esposito', 'reports'], related: ['/reference/bpc-157-vs-tb-500', '/reference/glow-peptide', '/reference/klow-peptide', '/product/bpc-157', '/product/tb-500']
  },
  {
    path: '/reference/glow-peptide', since: '2026-12-26', title: 'GLOW Peptide: What Is in the Blend?', heading: 'What is the GLOW peptide blend?', card: 'Three compounds under one name.',
    description: 'GLOW is a seller’s name for a blend of GHK-Cu, BPC-157 and TB-500. See each compound’s sequence, CAS number and mass, and what a lab report must show.',
    answer: 'GLOW is not one peptide. It is a seller’s name for three compounds in one vial: GHK-Cu, BPC-157 and TB-500. No standard sets the amounts, so the milligrams of each differ from seller to seller.',
    sections: data => {
      const mix = blend(['ghk-cu', 'bpc-157', 'tb-500'], data);
      return [
        ['What is in GLOW?', mix.grid('The three compounds in the GLOW blend'), 'GHK-Cu is a copper complex of a tripeptide. BPC-157 and TB-500 are unrelated synthetic peptides of 15 and seven residues. None of the three shares a sequence with another.'],
        ['How much of each compound is in a vial?', 'There is no standard. Many listings give one total for the vial, such as 70 mg, and the split behind it is the seller’s choice. Ask for the milligrams of each compound, and for a report that measured each one.'],
        ['What should a lab report for GLOW show?', `Three identities and three amounts. Each compound has its own mass, so a mass spectrometer can find all three. In positive mode, look for ${list(mix.seen)}.`, counted],
        ['How is GLOW different from KLOW?', 'By one compound. <a href="/reference/klow-peptide">KLOW</a> is the same three with KPV added, a tripeptide of lysine, proline and valine. BPC-157 and TB-500 listed as a pair are often called the <a href="/reference/wolverine-stack">Wolverine stack</a>.'],
        ['Is GLOW an approved medicine?', 'No. ' + unapproved],
        ['Do you sell GLOW?', `No. We sell the three compounds in separate vials: ${list(mix.sold)}. Separate vials mean separate reports, and we publish ${mix.filed} supplier reports for these three.`]
      ];
    },
    sources: ['blends', 'ghk', 'reports'], related: ['/reference/glow-vs-klow', '/reference/klow-peptide', '/reference/wolverine-stack', '/product/ghk-cu', '/product/bpc-157', '/product/tb-500']
  },
  {
    path: '/reference/klow-peptide', since: '2026-12-26', title: 'KLOW Peptide: What Is in the Blend?', heading: 'What is the KLOW peptide blend?', card: 'Four compounds under one name.',
    description: 'KLOW is a seller’s name for a blend of GHK-Cu, BPC-157, TB-500 and KPV. See each compound’s sequence, CAS number and mass, and what a lab report must show.',
    answer: 'KLOW is not one peptide. It is a seller’s name for four compounds in one vial: GHK-Cu, BPC-157, TB-500 and KPV. GLOW is the same blend without KPV. No standard sets the amounts, so the milligrams of each differ from seller to seller.',
    sections: data => {
      const mix = blend(['ghk-cu', 'bpc-157', 'tb-500', 'kpv'], data);
      return [
        ['What is in KLOW?', mix.grid('The four compounds in the KLOW blend'), 'GHK-Cu is a copper complex of a tripeptide. BPC-157 and TB-500 are unrelated synthetic peptides of 15 and seven residues. KPV is a tripeptide of lysine, proline and valine.'],
        ['How is KLOW different from GLOW?', 'By one compound. <a href="/reference/glow-peptide">GLOW</a> names GHK-Cu, BPC-157 and TB-500. KLOW adds KPV, and the K in the name is usually explained that way. BPC-157 and TB-500 listed as a pair are often called the <a href="/reference/wolverine-stack">Wolverine stack</a>.'],
        ['How much of each compound is in a vial?', 'There is no standard. Many listings give one total for the vial, such as 80 mg, and the split behind it is the seller’s choice. Ask for the milligrams of each compound, and for a report that measured each one.'],
        ['What should a lab report for KLOW show?', `Four identities and four amounts. Each compound has its own mass, so a mass spectrometer can find all four. In positive mode, look for ${list(mix.seen)}.`, counted],
        ['Is KLOW an approved medicine?', 'No. ' + unapproved],
        ['Do you sell KLOW?', `No. We sell the four compounds in separate vials: ${list(mix.sold)}. Separate vials mean separate reports, and we publish ${mix.filed} supplier reports for these four.`]
      ];
    },
    sources: ['blends', 'ghk', 'reports'], related: ['/reference/glow-vs-klow', '/reference/glow-peptide', '/reference/wolverine-stack', '/product/ghk-cu', '/product/kpv', '/product/bpc-157']
  },
  {
    path: '/reference/glow-vs-klow', since: '2026-12-26', title: 'GLOW vs. KLOW: What Is the Difference?', heading: 'GLOW vs. KLOW', card: 'Two blend names, one compound apart.',
    description: 'GLOW and KLOW are seller’s names for peptide blends. KLOW is GLOW plus KPV. Compare the compounds, their masses and what a lab report for each must show.',
    answer: 'KLOW is GLOW with one compound added. GLOW names three compounds in one vial: GHK-Cu, BPC-157 and TB-500. KLOW names the same three plus KPV. Neither name is a standard, so the milligrams of each compound differ from seller to seller.',
    sections: data => {
      const mix = blend(['ghk-cu', 'bpc-157', 'tb-500', 'kpv'], data), kpv = mix.ions[3][0];
      return [
        ['How do GLOW and KLOW compare?', table('GLOW and KLOW compared', ['Compound', 'In GLOW', 'In KLOW', 'Residues', 'Average mass'], mix.links.map((link, index) => [link, index === 3 ? 'No' : 'Yes', 'Yes', mix.residues[index], mix.weights[index]])),
          'Three rows are the same. The only difference is KPV, a tripeptide of lysine, proline and valine.'],
        ['What does the K in KLOW stand for?', 'It is usually explained as KPV, the compound that KLOW adds. Neither name is an official one. Both are names sellers gave to a mix, and BPC-157 with TB-500 by themselves are often called the <a href="/reference/wolverine-stack">Wolverine stack</a>.'],
        ['Are the amounts different?', 'Usually, by the KPV. Many listings give one total for the vial, such as 70 mg for GLOW and 80 mg for KLOW. No standard sets the split behind either total, so ask for the milligrams of each compound.'],
        ['How does a lab report tell them apart?', `By one signal. In positive mode KPV shows ${signal(kpv)} at m/z ${kpv.mz.toFixed(2)}. A report for KLOW needs four identities and four amounts, and a report for GLOW needs three.`, counted],
        ['Is GLOW or KLOW an approved medicine?', 'No. ' + unapproved],
        ['Which one do you sell?', `Neither as a blend. We sell the four compounds in separate vials: ${list(mix.sold)}. The guides to <a href="/reference/glow-peptide">GLOW</a> and <a href="/reference/klow-peptide">KLOW</a> describe each blend by itself.`]
      ];
    },
    sources: ['blends', 'ghk', 'reports'], related: ['/reference/glow-peptide', '/reference/klow-peptide', '/reference/wolverine-stack', '/product/kpv']
  },
  {
    path: '/reference/peptide-coa', title: 'How to Read a Peptide COA, Line by Line', heading: 'How to read a peptide COA', card: 'What each line means and how to check it.',
    description: 'What each line on a peptide certificate of analysis means, how to check it with the laboratory, and what our published reports show.',
    answer: 'A peptide COA, or certificate of analysis, is a laboratory’s record of what it found in one sample: which compound it is, how clean it is and, on many reports, how much was in the vial. It covers that sample only. It says nothing about a vial from another lot.',
    sections: ({reports}) => {
      const data = figures(reports);
      return [
        ['Check these seven lines', table('Lines on a peptide COA', ['Line', 'What it should tell you', 'Look closer if'], [
          ['Sample', 'The material and vial size in front of you', 'The strength differs, or the name covers two compounds, as TB-500 does'],
          ['Lot', 'The lot printed on your vial', 'There is no lot, or it does not match'],
          ['Laboratory', 'A name and report number the laboratory can confirm', 'Only the seller can vouch for the document'],
          ['Date', 'When the sample was tested', 'The report is older than the stock it is shown with'],
          ['Identity', 'A measured mass that fits the compound', 'It names a method but prints no mass'],
          ['Purity', 'HPLC area percent, with method and wavelength', 'There is a percentage but no chromatogram'],
          ['Amount', 'Milligrams found in the vial', 'It repeats the label and gives no measurement']
        ])],
        ['What does the purity figure mean?', 'On almost every peptide COA it is an HPLC area percent: the area of the main peak divided by the area of all peaks. A result of 99% means that 99% of what the detector saw was the main compound. It is not the share of the powder that is peptide, because water and counter-ions do not show up. <a href="/reference/peptide-purity">Purity and net peptide content</a> are two different figures.'],
        ['What does the identity test show?', `A mass spectrometer weighs the molecules, and the laboratory compares the result with the calculated mass. For BPC-157, for example, a signal near m/z ${ions(monoisotopic('C62H98N16O22'))[1].mz.toFixed(2)} fits the ion that carries two charges. Two peptides with the same amino acids in a different order weigh the same, so a matching mass supports the identity but does not prove the sequence. Our <a href="/reference/peptide-calculator">mass calculator</a> gives the values to expect.`],
        [`What do ${data.count} real reports show?`, `We read every supplier report on our <a href="/lab-reports">lab reports page</a>. Purity ran from ${data.low.toFixed(1)}% to ${data.high.toFixed(2)}%, with a median of ${data.median.toFixed(1)}%.`,
          `The amount in the vial varied far more. Of the ${data.amounts.length} reports that state it, ${data.under} found less than the label and ${data.over} found more, and ${data.wide} were more than 10% away from the label. The extremes were ${amount(data.least.found)} in a ${data.least.size} ${esc(data.least.name)} vial and ${amount(data.most.found)} in a ${data.most.size} ${esc(data.most.name)} vial.`,
          `So a high purity figure tells you little about the amount. If your calculation depends on the amount, use the measured one. You can <a href="${reportFile}" download>download every figure as a CSV</a>.`],
        ['How do you verify a COA?', numbered('Find the report number and the name of the laboratory.', 'Look the report up on the laboratory’s own website. Type the address yourself and do not follow the seller’s link.', 'Compare every field with the copy you were given, not only the purity.', 'Match the lot on the report to the lot on your vial.', 'If the lots differ, ask the seller what exists for your lot.')],
        ['What does a COA leave out?', 'Most peptide COAs cover identity, purity and sometimes the amount. Unless the report names a test for sterility, endotoxin, residual solvents or heavy metals, assume it was not done. A COA also cannot tell you how a vial was stored after the test.']
      ];
    },
    sources: ['bachem', 'reports'], related: ['/reference/peptide-purity', '/reference/tb-500-vs-thymosin-beta-4', '/lab-reports']
  },
  {
    path: '/reference/choose-peptide-supplier', since: '2026-12-25', title: 'How to Choose a Research Peptide Supplier', heading: 'How to choose a research peptide supplier', card: 'Nine checks, and how we do on each.',
    description: 'Nine checks for a US laboratory choosing a research peptide supplier, what a good answer looks like, and how Molecule Dept. does on each one.',
    answer: 'A good research peptide supplier names the laboratory behind every report, matches the report to the lot you receive, states the amount found as well as the purity, and shows its prices and terms before you sign up. Check those four first. The table below has five more, with our own answers.',
    sections: ({products, reports}) => {
      const data = figures(reports), tested = name => reports.filter(report => report.lab === name).length, labs = [...new Set(reports.map(report => report.lab))].sort((a, b) => tested(b) - tested(a)).slice(0, 4), from = Math.min(...products.flatMap(item => item.variants.map(row => row.priceUSD)));
      return [
        ['Nine checks before you order', table('Supplier checks and our answers', ['Check', 'A good answer', store], [
          ['Who tested it?', 'A named laboratory that confirms the report', `Yes. ${data.count} reports, each with its laboratory`],
          ['Is the report for my lot?', 'The lot on the vial is on the report', 'Yes, by lot number. <a href="/lab-reports">Search the lot on your vial</a>'],
          ['Is the amount measured?', 'Milligrams found, next to the label', `On ${data.amounts.length} of ${data.count} reports`],
          ['Are weak results shown?', 'Low results are published too', `Yes. ${data.wide} are more than 10% from the label`],
          ['Is the compound defined?', 'CAS number, formula and sequence, with a source', 'Yes, on every product page'],
          ['Are prices public?', 'Every size and price without a login', `Yes, from $${from.toFixed(2)}`],
          ['Who may buy?', 'The supplier checks that you are a laboratory', 'Approved lab accounts only'],
          ['What does it say about use?', 'Laboratory research only, and no advice on anything else', 'Laboratory research only'],
          ['Can you reach a person?', 'A working contact and written policies', `<a href="/support">Support form</a> and email`]
        ])],
        ['How do I check a report myself?', `Look up the report number with the laboratory, not with the seller. Compare the sample name, size, lot and date with what you are buying. Our <a href="/reference/peptide-coa">guide to reading a peptide COA</a> goes through it line by line.`],
        ['Which laboratories test research peptides?', `The laboratories behind most of the reports we publish are ${list(labs.map(esc))}. A laboratory’s name on a page proves little until it confirms the report number.`],
        ['Is a higher purity always better?', `No. Purity covers what the detector saw, and most reports look alike: the median of ours is ${data.median.toFixed(1)}%. The amount in the vial varies far more, from ${Math.round(data.least.share * 100)}% to ${Math.round(data.most.share * 100)}% of the label in the reports we publish. Compare both. <a href="/reference/peptide-purity">Purity and net peptide content</a> explains the difference.`],
        ['What are the warning signs?', bullets('Health claims or before-and-after photos next to a “research only” label', 'One report shown for every lot, or a report made for another company and not marked as one', 'Reviews on its own site only, with no way to check them', 'No lot number on the vial', 'Payment only by bank app or cryptocurrency, with no written refund policy')],
        ['How do I compare prices?', `Divide the price by the milligrams on the label, then adjust for the amount the laboratory found. Add shipping, which we list on the <a href="/shipping-policy">shipping page</a>, and any volume discount. Our <a href="/peptides">price list</a> shows every size.`]
      ];
    },
    sources: ['reports', 'bachem', 'ambio'], related: ['/reference/peptide-companies', '/reference/where-to-buy-research-peptides', '/reference/peptide-coa']
  },
  {
    path: '/reference/peptide-purity', title: 'Peptide Purity and Net Peptide Content', heading: 'Peptide purity and net peptide content', card: 'Two figures that are easy to confuse.',
    description: 'What an HPLC purity figure covers, what net peptide content adds, how to work out the real amount in a vial, and data from 43 lab reports.',
    answer: 'Peptide purity tells you how much of the peptide in a sample is the right peptide. Net peptide content tells you how much of the powder is peptide at all. A powder can be 99% by HPLC and still be only 80% peptide by weight, because the rest is water and counter-ions that HPLC does not count.',
    sections: ({products, reports}) => {
      const data = figures(reports);
      return [
        ['How is peptide purity measured?', 'By reversed-phase HPLC. The sample is separated on a column, a UV detector reads it at 214 or 220 nm, where the peptide bond absorbs, and purity is the area of the main peak divided by the area of all peaks.', 'The figure depends on the method. A different column, gradient or wavelength can hide or reveal a small peak, so compare two purity figures only when the method is the same.'],
        ['What is net peptide content?', 'It is the share of the weighed powder that is peptide, usually 60% to 90%. The rest is mostly residual water and counter-ions such as acetate or trifluoroacetate, which stay attached to the charged parts of a peptide. Laboratories measure it by amino acid analysis or nitrogen analysis. Water is measured separately by Karl Fischer titration.', 'Peptides with more basic residues (arginine, lysine and histidine) hold more counter-ions, so their net content tends to be lower.'],
        ['How do you work out the real amount?', 'Multiply the three figures: weight × net peptide content × purity.', 'With 5 mg of powder, 84% net content and 96% purity, the vial holds 5 × 0.84 × 0.96 = 4.03 mg of the target peptide. A solution made from the 5 mg on the label would be about 19% weaker than planned.', 'Some reports skip the steps and state the amount found directly in milligrams. That is the figure to use. The <a href="/reference/peptide-calculator">calculator</a> takes either one.'],
        ['What purity is high enough?', 'It depends on the assay. GenScript’s published guide suggests 70% or more for antibody work, 85% or more for enzyme and biological assays, and 98% or more for structure work such as crystallography. The more a small impurity could change your result, the higher the figure you need.'],
        [`What do ${data.count} lab reports show?`, `These are the supplier reports we publish, by product. Purity is steady: every one is above ${Math.floor(data.low)}%. The amount found is not. It has a median of ${Math.round(data.medianShare * 100)}% of the label and runs from ${Math.round(data.least.share * 100)}% to ${Math.round(data.most.share * 100)}%.`,
          table('Purity and amount found by product', ['Product', 'Reports', 'HPLC purity', 'Amount found, as a share of the label'], byProduct(products, reports)), matched(reports)]
      ];
    },
    sources: ['bachem', 'ambio', 'anaspec', 'genscript', 'reports'], related: ['/reference/peptide-coa', '/reference/peptide-calculator', '/lab-reports']
  },
  {
    path: '/reference/peptide-storage', title: 'Peptide Storage: Temperature, Light and Time', heading: 'How to store peptides', card: 'Temperatures, solutions and fragile residues.',
    description: 'How to store lyophilized peptides and peptide solutions: temperatures, moisture, freeze-thaw cycles, and which sequences need the most care.',
    answer: 'Keep lyophilized peptides dry, dark and at −20 °C. For long storage, −80 °C is better. Let a cold vial reach room temperature before you open it. Split a solution into single-use portions before you freeze it, so that no portion is thawed twice.',
    sections: ({products}) => {
      const rows = products.map(item => [item, care(item)]).filter(([, own]) => own).map(([item, {found, oxidizes}]) => [`<a href="/product/${item.id}">${esc(item.name)}</a>`,
        found.length ? list(found).replace(/^./, letter => letter.toUpperCase()) : 'None of the five', oxidizes ? 'Oxidizes in air. Close under nitrogen or argon.' : found.length ? 'Keep time in solution short.' : 'Usual storage.']);
      return [
        ['Which temperature for which form?', table('Peptide storage temperatures', ['Form', 'Where', 'Why'], [
          ['Lyophilized, for weeks', '−20 °C, sealed and dark', 'Cold and dry conditions slow every breakdown reaction'],
          ['Lyophilized, for months or longer', '−80 °C, sealed and dark', 'Merck prefers it for long storage'],
          ['In solution, for days', '4 °C, for up to a week', 'Water starts hydrolysis and lets microbes grow'],
          ['In solution, for longer', '−20 °C or colder, in single-use portions', 'Each thaw costs some peptide']
        ])],
        ['Why let the vial warm up first?', 'Opening a cold vial pulls moisture from the air onto the powder. Lyophilized peptides take up water quickly, and that water adds weight and starts breakdown. Let the closed vial reach room temperature, open it, take what you need and close it again right away.'],
        ['Which peptides need the most care?', 'Five amino acids cause most storage problems. Methionine, tryptophan and cysteine oxidize in air. Asparagine and glutamine break down in solution. This is how the peptides in our catalog compare:',
          table('Fragile residues by product', ['Peptide', 'Contains', 'What it means'], rows)],
        ['How should peptide solutions be stored?', bullets('Make only what you will use, because a dry peptide keeps longer than a dissolved one.', 'Use sterile water or buffer, so that nothing grows in it.', 'Divide the stock into single-use portions before you freeze it.', 'Label each portion with the peptide, lot, concentration and date.', 'Throw away what is left of a thawed portion.')],
        ['How long do peptides last in the fridge?', 'In solution, plan on days: up to about a week at 4 °C. For longer, freeze the solution in single-use portions. Dry peptide keeps far longer than a solution, but the freezer is still the better place for it, because a fridge is damp and opened often.'],
        ['How long do lyophilized peptides last?', 'No single figure is right for every peptide. It depends on the sequence, on how much moisture is left in the powder and on every hour the vial has spent warm. If a result matters and the vial is old, test the purity again. A <a href="/reference/peptide-coa">COA</a> describes the sample on the day it was tested.']
      ];
    },
    sources: ['sigma', 'sigmaTwo'], related: ['/reference/how-long-do-peptides-last', '/reference/lyophilized-peptides', '/reference/bacteriostatic-water-vs-sterile-water']
  },
  {
    path: '/reference/lyophilized-peptides', title: 'Lyophilized Meaning: Powder and Peptides Explained', heading: 'What does lyophilized mean?', card: 'How freeze-drying works and what the powder is.',
    description: 'Lyophilized means freeze-dried. What lyophilized powder and peptides are, how a lyophilizer works and why a vial can look empty.',
    answer: 'Lyophilized means freeze-dried. Lyophilized peptides are peptides dried by freezing them and then removing the ice under vacuum. What stays in the vial is a dry powder, a thin film or a light cake. Dry peptides keep far longer than peptides in solution, which is why most research peptides are sold this way.',
    sections: () => [
      ['What is a lyophilizer?', 'A freeze dryer. It holds the frozen vials on cooled shelves in a vacuum chamber, and a much colder condenser catches the vapor as ice. Lyophilization is the name of the process, and a lyophilized vial is one that has been through it.'],
      ['What is lyophilized powder?', 'Lyophilized powder is any material dried by freeze-drying, and lyophilized simply means freeze-dried. Laboratories use it for proteins, enzymes and bacteria as well as peptides, because taking the water out at low temperature leaves fragile molecules intact.'],
      ['How does freeze-drying work?', numbered('<strong>Freezing.</strong> The peptide solution is frozen in its vial, and the water turns to ice.', '<strong>Primary drying.</strong> Under vacuum the ice becomes vapor without melting first. This is the longest step.', '<strong>Secondary drying.</strong> Gentle warmth removes most of the water still bound to the solid.'), 'The vial is then closed. The heat of ordinary drying, which can damage a peptide, is never needed.'],
      ['Why does the vial look almost empty?', 'Because a few milligrams is very little material. Ten milligrams of powder can dry as a film on the glass that is hard to see. Some makers add a filler such as mannitol to give a fuller cake, so the size of the cake tells you nothing about the amount of peptide. The amount found on a <a href="/reference/peptide-coa">lab report</a> does.'],
      ['Does a broken or shrunken cake matter?', 'Usually not. A cake can crack or come loose in transit. A powder that looks wet, sticky or melted is a different matter, because it may have taken up water. Keep that vial aside and ask for a test before you use it.'],
      ['What else is in the powder?', 'Some water, and counter-ions such as acetate or trifluoroacetate left from purification. The peptide itself is usually 60% to 90% of the weight. That is why <a href="/reference/peptide-purity">net peptide content</a> matters when you need an exact concentration.'],
      ['How do you make a solution of known concentration?', 'Work from the amount of peptide, not the weight of the cake. Concentration in mg/mL is the milligrams of peptide divided by the milliliters of liquid. For molar units, divide by the molar mass as well.', 'For example, 10 mg of BPC-157 (1,419.6 g/mol) in 5 mL of buffer is 2 mg/mL, or 1.41 mM. The <a href="/reference/peptide-calculator">calculator</a> does this for any sequence.'],
      ['How should lyophilized peptides be stored?', 'Dry, dark and at −20 °C or colder, and only opened once they reach room temperature. The <a href="/reference/peptide-storage">storage guide</a> covers solutions, freeze-thaw cycles and the sequences that need the most care.']
    ],
    sources: ['iowa', 'sigma', 'ambio'], related: ['/reference/peptide-storage', '/reference/peptide-purity', '/peptides']
  },
  {
    path: '/reference/bacteriostatic-water-vs-sterile-water', title: 'Bacteriostatic Water vs. Sterile Water', heading: 'Bacteriostatic water vs. sterile water', card: 'One preservative, and how long each one keeps.',
    description: 'The difference between bacteriostatic and sterile water, how long bacteriostatic water is good for after opening, and when benzyl alcohol matters.',
    answer: 'Bacteriostatic water contains 0.9% benzyl alcohol, a preservative that keeps bacteria from multiplying. Sterile water contains no preservative. That decides how long an opened container can be used: up to 28 days for bacteriostatic water, and once for sterile water.',
    sections: () => [
      ['What is the difference?', table('Bacteriostatic and sterile water compared', ['', 'Bacteriostatic water', 'Sterile water'], [
        ['Preservative', 'Benzyl alcohol, usually 0.9% (9 mg/mL)', 'None'], ['After opening', 'Up to 28 days', 'One use, then discard the rest'], ['Container', 'Multi-use', 'Single-use'],
        ['Seen by a UV detector', 'Yes. Benzyl alcohol gives its own peak', 'No'], ['Better for', 'Stocks opened several times', 'Cell culture and other assays that a preservative could affect']
      ])],
      ['How long is bacteriostatic water good for?', '<strong>Opened, 28 days.</strong> The limit comes from USP &lt;797&gt;, the US pharmacy standard, which gives an opened multi-use container with a preservative 28 days unless its maker says otherwise. Write the opening date on the container.', '<strong>Unopened, until the date on its label.</strong> After that date the maker no longer vouches for the preservative or the seal. See <a href="/reference/how-long-does-bacteriostatic-water-last">every case in one table</a>.'],
      ['Does bacteriostatic water expire or go bad?', 'Yes, in both senses. An unopened container has an expiry date on its label. Once it has been opened, every entry can bring in microbes, and the preservative loses the race in the end, which is why the 28-day limit applies even if the water still looks clear. Throw it away sooner if it is cloudy, has particles in it or has been left uncovered.'],
      ['Where can a laboratory buy bacteriostatic water?', 'From a laboratory supplier or a scientific distributor. Check the benzyl alcohol content, the container size and the expiry date. Our <a href="/product/bacteriostatic-water">bacteriostatic water</a> comes in 3 mL, 10 mL and 30 mL and is sold to approved US labs for research only. It is not a medical product and cannot replace one.'],
      ['Does bacteriostatic water need to be refrigerated?', 'Not before it is opened. The Hospira label, one of the main US brands, says to store it at 20 to 25 °C (68 to 77 °F). Keep it out of direct light and do not freeze it. Once you have dissolved a peptide in it, follow the <a href="/reference/peptide-storage">storage rules for that peptide</a>.'],
      ['What does benzyl alcohol do?', 'It holds growth back. “Bacteriostatic” means that bacteria stop multiplying, not that they are all killed. The preservative cannot make a contaminated container safe to use, so handle it with the same care as sterile water.'],
      ['When does the preservative matter in an assay?', bullets('<strong>HPLC and UV work.</strong> Benzyl alcohol absorbs UV light and shows up as a separate peak. Run a blank.', '<strong>Cell-based assays.</strong> Benzyl alcohol can affect cells on its own. Use sterile water or buffer, or include a control with the same amount.', '<strong>Enzyme assays.</strong> Check that the preservative does not change the activity you are measuring.')],
      ['Is bac water the same thing?', 'Yes. Bac water is a short name for bacteriostatic water. We sell it in <a href="/product/bacteriostatic-water">3 mL, 10 mL and 30 mL sizes</a> for laboratory research.']
    ],
    sources: ['label', 'sigma'], related: ['/reference/how-long-does-bacteriostatic-water-last', '/reference/peptide-storage', '/product/bacteriostatic-water']
  },
  {
    path: '/reference/ahk-cu-vs-ghk-cu', title: 'AHK-Cu vs. GHK-Cu: What Is the Difference?', heading: 'AHK-Cu vs. GHK-Cu', card: 'One residue apart, and why their masses disagree.',
    description: 'AHK-Cu and GHK-Cu compared: sequence, CAS number, formula, mass and other names, plus why published masses for copper peptides disagree.',
    answer: 'AHK-Cu and GHK-Cu are copper complexes of two three-residue peptides that differ in their first position. AHK-Cu starts with alanine and GHK-Cu with glycine. That adds one CH<sub>2</sub> group, about 14 g/mol. The other two residues, histidine and lysine, are the same.',
    sections: ({products, reports}) => {
      const get = name => products.find(product => product.id === name), own = name => reports.filter(report => report.product === name).length;
      const size = name => list(get(name).variants.map(variant => variant.sizeLabel)), count = value => value ? `<a href="/product/ghk-cu#reports">${value} supplier reports</a>` : 'None on file';
      const pair = ['C15H26N6O4', 'C14H24N6O4'];
      return [
        ['How do they compare?', table('AHK-Cu and GHK-Cu compared', ['', 'AHK-Cu', 'GHK-Cu'], [
          ['Sequence', 'Ala-His-Lys', 'Gly-His-Lys'], ['Also called', 'Copper tripeptide-3', 'Copper tripeptide-1, prezatide copper'], ['CAS number of the complex', '767286-83-9', '89030-95-5'],
          ['Peptide without copper', ...pair.map(value => `${formula(value)}, ${mass(average(value))} g/mol`)], ['One copper to one peptide', `${formula('C15H24CuN6O4')}, 415.9 g/mol`, `${formula('C14H22CuN6O4')}, 401.9 g/mol`],
          ['Peptide ion to look for', ...pair.map(value => {const [ion] = ions(monoisotopic(value)); return `${signal(ion)} at m/z ${ion.mz.toFixed(2)}`;})], ['Sizes here', size('ahk-cu'), size('ghk-cu')], ['Lab reports here', count(own('ahk-cu')), count(own('ghk-cu'))]
        ])],
        ['Why do published masses disagree?', 'Copper peptides exist in more than one form. PubChem alone lists GHK-Cu as one peptide with one copper, as a charged version of the same, and as two peptides sharing one copper. Suppliers also sell acetate and hydrochloride salts. Each form has its own mass, so a mass only helps when you know which form it belongs to. Ask for the form and the copper content before you calculate a molar concentration.'],
        ['How can a laboratory tell them apart?', 'By mass. The two peptides differ by 14.02, the mass of one CH<sub>2</sub> group, which any mass spectrometer resolves. Acid in the mobile phase can strip the copper, so the report may show the free peptide and not the complex. A separate metal test, such as ICP-OES or ICP-MS, measures the copper.'],
        ['Where do the names come from?', 'AHK and GHK are the one-letter codes of the three amino acids. “Copper tripeptide-1” and “copper tripeptide-3” are ingredient names for the same two complexes. Cu is the symbol for copper.']
      ];
    },
    sources: ['ahk', 'ghk'], related: ['/product/ahk-cu', '/product/ghk-cu', '/reference/peptide-coa']
  },
  {
    path: '/reference/tb-500-vs-thymosin-beta-4', title: 'TB-500 vs. Thymosin Beta-4', heading: 'TB-500 vs. thymosin beta-4', card: 'Seven residues or 43, under one name.',
    description: 'TB-500 and thymosin beta-4 are not the same substance. Compare residues, sequence, CAS number and mass, and see how to tell them apart on a report.',
    answer: 'They are not the same substance. Thymosin beta-4 is a natural peptide with 43 residues and a mass near 4,963 g/mol. TB-500 is a seven-residue piece of it, Ac-LKKTETQ, with a mass of 889 g/mol. Some sellers use the name TB-500 for the full-length peptide too, so check the mass on the report.',
    sections: () => {
      const small = ions(monoisotopic('C38H68N10O14')), large = ions(monoisotopic('C212H350N56O78S'));
      return [
        ['How do they compare?', table('TB-500 and thymosin beta-4 compared', ['', 'TB-500', 'Thymosin beta-4'], [
          ['Residues', '7', '43'], ['Sequence', 'Ac-Leu-Lys-Lys-Thr-Glu-Thr-Gln', 'The full natural chain. TB-500 matches positions 17 to 23'], ['CAS number', '885340-08-9', '77591-33-4'],
          ['Formula', formula('C38H68N10O14'), formula('C212H350N56O78S')], ['Average mass', mass(average('C38H68N10O14')) + ' g/mol', mass(average('C212H350N56O78S')) + ' g/mol'],
          ['Ions to look for', small.slice(0, 2).map(ion => `${signal(ion)} ${ion.mz.toFixed(1)}`).join('<br>'), large.slice(1).map(ion => `${signal(ion)} ${ion.mz.toFixed(1)}`).join('<br>')]
        ])],
        ['Why are the names mixed up?', 'TB-500 began as a product name, not a scientific one. In 2012 chemists analyzed a product labelled TB-500 and found the short acetylated fragment, positions 17 to 23 of thymosin beta-4. Many sellers still describe TB-500 as thymosin beta-4, or use the name for the full-length peptide. The FDA states that the two “are not the same substance.”'],
        ['How can you tell which one a vial holds?', 'Look at the measured mass on the <a href="/reference/peptide-coa">lab report</a>. A signal near 889 is the fragment. A mass near 4,963 is the full-length peptide. Some reports, including <a href="/product/tb-500#reports">the one on our TB-500 page</a>, name the method but print no mass. Ask the laboratory for the spectrum.'],
        ['Why does it matter in the lab?', 'The two differ almost six times in mass, so the same number of milligrams holds almost six times as many molecules of the fragment. A molar concentration worked out for the wrong one is off by the same factor. The <a href="/reference/peptide-calculator">calculator</a> shows both.']
      ];
    },
    sources: ['tb', 'esposito', 'ho'], related: ['/product/tb-500', '/reference/peptide-coa', '/reference/peptide-calculator']
  },
  {
    path: '/reference/semax-vs-selank', since: '2026-12-25', title: 'Semax vs. Selank: Sequence, Mass and Charge', heading: 'Semax vs. Selank', card: 'Seven residues each, and the same last three.',
    description: 'Semax and Selank compared: sequence, CAS number, formula, mass, LC-MS signals, charge and storage, with the lab reports we publish for each.',
    answer: 'Semax and Selank are two different synthetic peptides of seven amino acids. Both end in Pro-Gly-Pro. The first four residues set them apart: Met-Glu-His-Phe in Semax, and Thr-Lys-Pro-Arg in Selank. They differ by about 62 g/mol, so a mass spectrometer tells them apart at once.',
    sections: ({products, reports}) => {
      const get = name => products.find(product => product.id === name), semax = get('semax'), selank = get('selank'), pair = [semax, selank], data = pair.map(about);
      const own = item => reports.filter(report => report.product === item.id), purity = item => own(item).flatMap(report => report.purity.map(Number));
      const line = (label, value) => [label, ...pair.map((item, index) => value(data[index], item))];
      return [
        ['How do they compare?', table('Semax and Selank compared', ['', 'Semax', 'Selank'], [
          line('Sequence', facts => facts.sequence), line('One-letter code', facts => facts.letters), line('Based on', (facts, item) => item === semax ? 'A fragment of the hormone ACTH' : 'The natural peptide tuftsin'),
          line('CAS number', facts => facts.cas), line('Acetate salt', facts => 'CAS ' + facts.salt[1]), line('Formula', facts => formula(facts.formula)), line('Average mass', facts => mass(facts.mass) + ' g/mol'),
          line('Main LC-MS signals', facts => facts.ions.map(ion => `${signal(ion)} ${ion.mz.toFixed(2)}`).join('<br>')), line('Charge', (facts, item) => netCharge(item).kind),
          line('Fragile residues', (facts, item) => list(care(item).found).replace(/^./, letter => letter.toUpperCase()) || 'None of the five'), line('Sizes here', (facts, item) => list(item.variants.map(variant => variant.sizeLabel))),
          line('Lab reports here', (facts, item) => own(item).length ? `<a href="/product/${item.id}#reports">${own(item).length} supplier reports</a>` : 'None on file')
        ])],
        ['Where do the two sequences come from?', 'A 2013 review describes Semax as an analog of ACTH(4-10), a fragment of the adrenocorticotropic hormone, and Selank as built on tuftsin. Tuftsin is Thr-Lys-Pro-Arg, which is how Selank begins. Semax keeps the four residues Met-Glu-His-Phe from ACTH.', 'Both then carry the same three-residue ending, Pro-Gly-Pro. None of the four residues before it sit in the same place in both.'],
        ['How can a laboratory tell them apart?', `By mass. In positive mode, look for ${pair.map((item, index) => `${signal(data[index].ions[0])} at m/z ${data[index].ions[0].mz.toFixed(2)} for ${item.name}`).join(' and ')}. HPLC purity alone does not name the compound, so check that the <a href="/reference/peptide-coa">lab report</a> prints a measured mass.`],
        ['Do they store and dissolve the same way?', 'Not quite. Semax starts with methionine, which oxidizes in air, so close an opened vial under nitrogen or argon. Selank has none of the five residues that cause most storage problems.', 'Selank is basic, with one lysine and one arginine. Semax is close to neutral. Both are short, and buffer near pH 7 is the first thing to try. The <a href="/reference/peptide-solubility">guide to dissolving a peptide</a> explains the next step if a sample stays cloudy.'],
        ['What do our lab reports show?', `${pair.map(item => `For ${item.name}, ${own(item).length} supplier samples ran from ${Math.min(...purity(item)).toFixed(2)}% to ${Math.max(...purity(item)).toFixed(2)}% by HPLC`).join('. ')}. Match the lot on your vial to the lot on the report.`]
      ];
    },
    sources: ['kost', 'kolomin', 'reports'], related: ['/product/semax', '/product/selank', '/reference/peptide-solubility']
  },
  {
    path: '/reference/peptide-testing-labs', since: '2026-12-25', title: 'Peptide Testing Labs: Who Tests, and What They Report', heading: 'Peptide testing labs', card: 'Every laboratory behind our reports, side by side.',
    description: 'Which laboratories test research peptides, what their reports measure, and how to confirm a result, with counts from the supplier reports we publish.',
    answer: 'A peptide testing lab checks three things: which compound is in the vial, how clean it is and how much is there. Identity comes from mass spectrometry, and purity and amount from HPLC. The table below lists every laboratory behind the reports we publish, with what each one tested.',
    sections: ({reports}) => {
      const data = figures(reports), names = [...new Set(reports.map(report => report.lab))], of = name => reports.filter(report => report.lab === name);
      const month = value => new Date(value + 'T00:00:00Z').toLocaleString('en-US', {month: 'short', year: 'numeric', timeZone: 'UTC'});
      const rows = names.sort((a, b) => of(b).length - of(a).length || a.localeCompare(b)).map(name => {
        const own = of(name), dates = own.map(report => report.date).sort();
        return [esc(name), own.length, `${own.filter(report => report.content.length).length} of ${own.length}`, list([...new Set(own.map(report => report.name))].map(esc)), month(dates.at(-1))];
      });
      return [
        ['Which laboratories test research peptides?', `These ${names.length} names are printed on the ${data.count} supplier reports on our <a href="/lab-reports">lab reports page</a>. Each name stands exactly as the report prints it.`,
          table('Laboratories on the reports we publish', ['Laboratory', 'Reports', 'State the amount', 'Materials tested', 'Latest'], rows),
          'The order is by number of reports, not by quality. The samples came from different suppliers, so the figures compare vials and not laboratories.'],
        ['What does each test tell you?', table('Tests on a peptide report', ['Test', 'Question it answers', 'What it misses'], [
          ['Mass spectrometry', 'Is this the right compound?', 'Two sequences with the same residues weigh the same'],
          ['HPLC purity', 'How much of what the detector saw is the main compound?', 'Water, salts and the amount in the vial'],
          ['HPLC amount', 'How many milligrams are in the vial?', 'Anything the method was not calibrated for'],
          ['Endotoxin, sterility, metals', 'Is one named impurity present?', 'Everything the report does not name']
        ])],
        ['How do you confirm a report with the laboratory?', numbered('Find the laboratory’s own website yourself, not through the seller’s link.', 'Enter the report number or key in its lookup page, or email it.', 'Compare the sample name, size, lot, date and every figure with the copy you were given.', 'Check who sent the sample. A report made for another company describes that company’s vial.')],
        ['How do you choose a testing laboratory?', bullets('Ask whether it measures the amount as well as the purity.', 'Ask which reference standard it uses for your compound, and whether the report prints the measured mass.', 'Ask for its accreditation certificate and read the scope. ISO/IEC 17025 covers the methods listed there and no others.', 'Ask how a third party can look the report up.', 'Send two vials from the same lot if the result matters. One vial says nothing about the spread.')],
        ['How much do the results vary?', `Purity barely moves. Every report we publish is above ${Math.floor(data.low)}%, with a median of ${data.median.toFixed(1)}%. The amount found varies far more, from ${Math.round(data.least.share * 100)}% to ${Math.round(data.most.share * 100)}% of the label. You can <a href="${reportFile}" download>download every figure as a CSV</a>.`]
      ];
    },
    sources: ['reports', 'bachem', 'genscript'], related: ['/reference/peptide-coa', '/reference/peptide-purity', '/lab-reports']
  },
  {
    path: '/reference/peptide-solubility', since: '2026-12-25', title: 'How to Dissolve a Peptide: Solvent and Charge', heading: 'How to dissolve a peptide', card: 'Which solvent to try first, and why.',
    description: 'Which solvent to try first for a peptide, how the sequence decides it, why dissolving can take hours, and the charge of every material we sell.',
    answer: 'Start from the sequence. Count the acidic residues, aspartic acid and glutamic acid, and the basic ones, lysine, arginine and histidine. Up to about 1 mg/mL, buffer near pH 7 dissolves most short peptides. Above that, a mostly basic peptide goes into a drop of acid and is then diluted, a mostly acidic one into a drop of base, and a neutral or strongly water-shy one into an organic solvent first.',
    sections: ({products}) => {
      const rows = products.map(item => [item, netCharge(item)]).filter(([, charge]) => charge).map(([item, {residues, acid, base, kind}]) => [`<a href="/product/${item.id}">${esc(item.name)}</a>`, residues, acid, base, kind,
        kind === 'Basic' ? 'A drop of dilute acetic acid, then dilute with water' : kind === 'Acidic' ? 'A drop of 0.1% aqueous ammonia, then dilute with water' : 'A little DMSO or acetic acid, then dilute with water']);
      const oxidize = products.filter(item => care(item)?.oxidizes);
      return [
        ['Which solvent should you try first?', table('First solvent by peptide charge', ['The peptide is', 'Try first', 'If it stays cloudy'], [
          ['Mostly basic: more lysine, arginine and histidine than acidic residues', 'Water or PBS at pH 7.0 to 7.4, up to about 1 mg/mL', 'A small volume of dilute acetic acid, then dilute to the concentration you want'],
          ['Mostly acidic: more aspartic and glutamic acid', 'Water or PBS at pH 7.0 to 7.4, up to about 1 mg/mL', 'A small volume of 0.1% aqueous ammonia, then dilute'],
          ['Near neutral, or high in water-shy residues', 'A small volume of DMSO, DMF, acetonitrile or an alcohol', 'Dilute into water or buffer afterwards, and keep the organic solvent low'],
          ['Carrying a free cysteine', 'A degassed acidic buffer', 'Above pH 7 the thiol oxidises to a disulfide within minutes']
        ]), 'Bachem, which publishes this rule, calls the amino acid composition a first indication, not an answer. Test a few milligrams before you commit a whole vial.'],
        ['What is the charge of each material we sell?', table('Acidic and basic residues by material', ['Material', 'Residues', 'Acidic', 'Basic', 'Net', 'If water is slow'], rows),
          'The counts include the two ends of the chain: a free amine counts as basic and a free acid as acidic, and an acetylated end counts as neither. GHK-Cu and AHK-Cu are sold as copper complexes, so the count describes the bare peptide. NAD+ and bacteriostatic water are not peptides, and the three long modified peptides carry side chains the count would not describe.'],
        ['Why does it take so long?', 'Dissolving a freeze-dried peptide can take minutes or several hours. Let the closed vial reach room temperature first, add the solvent down the wall, and leave it still rather than shaking it hard.',
          'A few minutes in a water bath with ultrasound helps break up larger particles. Do not warm the sample to force it: heat costs you more than the time saved.'],
        ['Which materials need protecting from air?', `Methionine, tryptophan and cysteine oxidise in air, and asparagine and glutamine are the first residues to break down in solution. Of what we sell, ${list(oxidize.map(item => `<a href="/product/${item.id}">${esc(item.name)}</a>`))} hold at least one of the first three.`,
          'For those, use oxygen-free water or buffer, or add a reducing agent such as DTT, and keep the time in solution short. Our <a href="/reference/peptide-storage">storage guide</a> covers what to do with the rest of the vial.'],
        ['How much solvent do you need?', 'Work from the amount the laboratory found, not from the number on the label. Our <a href="/reference/peptide-calculator">calculator</a> turns milligrams and millilitres into mg/mL and mM, and <a href="/reference/peptide-purity">purity and net peptide content</a> explains why the two figures differ.',
          'Divide the solution into single-use portions before freezing. A portion that is thawed twice is a different sample from the one you measured.'],
        ['What should you avoid?', bullets('Leaving a high concentration of DMSO or another organic solvent in a cell system: it is what the solvent does, not the peptide', 'Urea and guanidinium chloride unless aggregation leaves you no choice, because they interfere with most biological systems', 'Warming a vial to speed it up', 'Water with a preservative where the preservative itself could affect the assay, which our <a href="/reference/bacteriostatic-water-vs-sterile-water">comparison</a> covers')]
      ];
    },
    sources: ['bachemSol', 'sigma', 'bachem'], related: ['/reference/peptide-storage', '/reference/peptide-calculator', '/reference/peptide-counterion']
  },
  {
    path: '/reference/peptide-counterion', since: '2026-12-25', title: 'TFA and Acetate: The Salt on a Peptide', heading: 'The salt on a peptide', card: 'What a TFA or acetate salt changes.',
    description: 'Why synthetic peptides arrive as TFA or acetate salts, how much of the powder that is, what residual TFA does in cell work, and how it is exchanged.',
    answer: 'A synthetic peptide is almost never the bare molecule. Trifluoroacetic acid is used to cut the chain off the resin and again to separate it, so the powder usually arrives as a trifluoroacetate, or TFA, salt. Measured on real peptides, the trifluoroacetate reached 35% of the weight of the salt. It is part of what you weigh out, and in cell work it is not inert.',
    sections: ({products}) => {
      const salts = products.map(item => [item, about(item).salt]).filter(([, salt]) => salt);
      return [
        ['Where does the salt come from?', 'Peptides are built on a solid support, one residue at a time. Trifluoroacetic acid releases the finished chain and removes the protecting groups, and it is then used again as the ion-pairing agent in reversed-phase HPLC. Both steps leave trifluoroacetate behind, paired with the positive charges on the peptide.',
          'Acetate is the usual alternative, and most approved peptide medicines are supplied as a hydrochloride or an acetate rather than a trifluoroacetate.'],
        ['How much of the powder is counterion?', 'A 2025 study in Pharmaceuticals measured it on four synthesised peptides by three methods. Trifluoroacetate reached 35% of the total weight of the peptide salt, and chloride, after exchange, reached 10%. The number of counterions tracked the number of positive charges in each sequence.',
          'That weight is one of the reasons a powder can read 99% on an HPLC trace and still be well under 99% peptide by weight. <a href="/reference/peptide-purity">Purity and net peptide content</a> sets out the three figures you need to work out the real amount.'],
        ['Does the salt change a result?', 'It can. Cornish and colleagues reported in 1999 that trifluoroacetate at 10<sup>−8</sup> to 10<sup>−7</sup> M reduced cell numbers and thymidine uptake in fetal rat osteoblast cultures within 24 hours, with the same effect in articular chondrocytes and in mouse calvariae, so it was not specific to one cell type or species.',
          'In the same work, the trifluoroacetate salts of amylin and calcitonin gave consistently less osteoblast proliferation than the hydrochloride salts of the same peptides. The authors’ conclusion was that an effect was either missed or read backwards, and that peptides used above 10<sup>−9</sup> M should be converted to a hydrochloride or an equivalent salt first. The 2025 review notes that residual trifluoroacetate has been reported both to raise and to lower cell proliferation, which is the harder problem: the direction is not predictable.'],
        ['Which salt do our materials carry?', salts.length ? table('Materials with a published salt form', ['Material', 'Salt', 'CAS number of the salt'], salts.map(([item, salt]) => [`<a href="/product/${item.id}">${esc(item.name)}</a>`, salt[0][0].toUpperCase() + salt[0].slice(1), salt[1]]))
          : 'No material we sell has a separate salt CAS number on file.',
          `The supplier reports we publish on our <a href="/lab-reports">lab reports page</a> state purity and the amount found. None of them states the counterion or the water content. If your work is sensitive to the salt, ask us which lot is in stock and what its documentation says before you order, through the <a href="/support">support form</a>.`],
        ['How is trifluoroacetate exchanged?', numbered('Dissolve the peptide in dilute hydrochloric acid and freeze-dry it. The 2025 study found 10 mM to be the best concentration, with one cycle enough to put the trifluoroacetate below what any of its three methods could quantify, and no loss of purity at any concentration it tried.',
          'Repeat the freeze-drying from water alone to remove trifluoroacetate that is not bound to the peptide, which the same study found in excess of the amount the charges could hold.',
          'Anion-exchange columns, and HPLC run with a different counterion, do the same job by another route.'),
          'Before that study there was no agreed recipe: published protocols used 2 to 100 mM acid and one to five cycles.'],
        ['What should a report say?', bullets('Which salt the material is, named on the certificate rather than assumed', 'How much counterion is present, measured by <sup>19</sup>F NMR, infrared spectroscopy or HPLC with an evaporative light-scattering detector', 'How much water is present, usually by Karl Fischer titration', 'The amount of peptide found in the vial, which is the figure your calculation needs'),
          'A report that gives only an HPLC percentage leaves all four open. Our guide to <a href="/reference/peptide-coa">reading a peptide COA</a> goes through the lines one by one.']
      ];
    },
    sources: ['counterion', 'cornish', 'ambio', 'reports'], related: ['/reference/peptide-purity', '/reference/peptide-solubility', '/reference/peptide-coa']
  },
  {
    path: '/reference/research-use-only', since: '2026-12-25', title: 'What “Research Use Only” Means in the US', heading: 'What “research use only” means', card: 'The actual labels, and what they do not do.',
    description: 'The two label texts US regulations specify, why the words alone decide nothing, what the FDA said in its 2026 letters to peptide sellers, and how we apply it.',
    answer: 'Two US regulations set out the wording. A drug shipped for laboratory research or for animal tests carries a caution that names its purpose and says it is not for use in humans. A product for in vitro diagnostics in development carries “For Research Use Only. Not for use in diagnostic procedures.” Neither sentence is a shield: what a seller says elsewhere about a product decides how it is treated.',
    sections: () => [
      ['What do the two labels say?', table('Research-use labels in US regulation', ['Rule', 'It covers', 'The label it specifies'], [
        ['<a href="https://www.ecfr.gov/current/title-21/section-312.160">21 CFR 312.160</a>', 'A drug shipped only for tests in vitro or in laboratory research animals', '“CAUTION: Contains a new drug for investigational use only in laboratory research animals, or for tests in vitro. Not for use in humans.”'],
        ['<a href="https://www.ecfr.gov/current/title-21/section-809.10">21 CFR 809.10(c)</a>', 'An in vitro diagnostic product still in the laboratory research phase', '“For Research Use Only. Not for use in diagnostic procedures.”']
      ]), 'The first rule also tells the sender to take care that the buyer actually runs such tests. That duty sits with the seller, not with the label.'],
      ['Does the label settle anything?', 'No. US law classifies a product partly by what its seller intends it for, and intent is read from everything the seller publishes, not from one sentence on a vial.',
        'The FDA put that plainly in its letter of 31 March 2026 to Gram Peptides. Despite the firm’s “Research Use Only” and “not intended for human consumption” wording, the agency wrote that evidence from the website established the products were intended as drugs for human use. It also said that offering bacteriostatic water for sale next to those products was itself evidence of the intended use.',
        'So the test is the whole shop window: the claims, the comparisons, the photographs, what is sold alongside, and what the seller tells buyers to do with it.'],
      ['Why has this come up since 2025?', 'Because of the GLP-1 materials. The FDA’s own page on unapproved GLP-1 drugs says it has warned companies that sold semaglutide, tirzepatide, retatrutide, survodutide or mazdutide falsely labelled “for research purposes” or “not for human consumption”, sold to people with instructions for use.',
        'The same page says the agency has received adverse event reports, including deaths, from people who used retatrutide products, among them products labelled as being for research or not for human use. That is the background to every letter sent to a peptide seller since.'],
      ['What does a research-only seller look like?', bullets('It checks who is buying, instead of selling to anyone with a card',
        'It publishes identity and quality data, and says what each document covers and what it does not',
        'It says nothing about human use: no quantities for people, no comparisons with medicines, no before-and-after photographs, no reviews describing personal use',
        'It sells the materials and nothing that only makes sense for use in a person',
        'Its written policies say the same thing as its product pages')],
      ['How we apply it', `${store} sells to approved laboratories and businesses in the United States, and every account is checked before it can order. We publish identity data and the supplier reports we hold, and we match those reports to our vials by lot number.`,
        'We give no guidance on human use of any kind, and we will not answer questions about it. Our <a href="/research-use-policy">research use policy</a> and <a href="/terms-and-conditions">terms</a> say so in the same words, and our <a href="/reference/choose-peptide-supplier">supplier checklist</a> is the test we expect to be held to as well.']
    ],
    sources: ['cfr312', 'cfr809', 'fdaRuo', 'gram', 'fdaGlp'], related: ['/reference/choose-peptide-supplier', '/reference/peptide-coa', '/lab-reports']
  },
  {
    path: '/reference/peptide-calculator', title: 'Peptide Calculator: Concentration, Dilution, Mass', heading: 'Peptide calculator', card: 'Concentration, dilution, molarity and mass.', since: '2026-12-25', script: 'calculator',
    description: 'Free peptide calculator for the laboratory: mg/mL and mM concentration, stock dilution, mg to µg conversion, molecular weight, exact mass and m/z.',
    answer: 'Work out the concentration of a peptide solution in mg/mL and mM, dilute a stock, convert mass units, and get the molecular weight, exact mass and m/z of any sequence. Concentration in mg/mL is the milligrams of peptide divided by the milliliters of liquid.',
    before: () => {
      const example = 'GEPPPGKPADDAGLV', whole = chain(example), row = (label, name, value) => `<div><dt>${label}</dt><dd data-out="${name}">${value}</dd></div>`;
      return `<form class="lab-form lab-calculator" data-calculator novalidate><label class="lab-wide-field">Sequence<textarea name="sequence" rows="2" maxlength="600" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="sequence-help">${example}</textarea></label>
<p class="lab-hint lab-wide-field" id="sequence-help">One-letter code, or three letters with hyphens, such as Gly-Glu-Pro.</p><p class="lab-problem lab-wide-field" data-calculator-problem role="alert"></p>
<label>N-terminus<select name="start"><option value="">Free amine (H-)</option><option value="acetyl">Acetyl (Ac-)</option></select></label><label>C-terminus<select name="end"><option value="">Free acid (-OH)</option><option value="amide">Amide (-NH2)</option></select></label>
<label>Peptide, mg<input name="amount" inputmode="decimal" autocomplete="off" value="10"></label><label>Volume, mL<input name="volume" inputmode="decimal" autocomplete="off" value="5"></label>
<label class="lab-wide-field">Target concentration, mM (optional)<input name="target" inputmode="decimal" autocomplete="off"></label></form>
<div class="lab-results" data-results role="status"><dl class="lab-facts">${row('Residues', 'count', example.length)}${row('Formula', 'formula', formula(whole))}${row('Molecular weight', 'average', mass(average(whole), 2) + ' g/mol')}${row('Exact mass', 'exact', mass(monoisotopic(whole), 4))}${row('Expected m/z', 'ions', ions(monoisotopic(whole)).map(ion => signal(ion) + ' ' + ion.mz.toFixed(3)).join('<br>'))}${row('Concentration', 'strength', '2 mg/mL, 1.409 mM')}<div data-target-row hidden><dt>Volume for the target</dt><dd data-out="needed"></dd></div></dl></div></section>
<section class="lab-section lab-tool" id="dilution"><form class="lab-form lab-calculator" data-dilution novalidate><h2 class="lab-wide-field">Dilute a stock solution</h2><label>Stock, mg/mL<input name="stock" inputmode="decimal" autocomplete="off" value="2"></label><label>Target, mg/mL<input name="goal" inputmode="decimal" autocomplete="off" value="0.5"></label><label class="lab-wide-field">Final volume, mL<input name="final" inputmode="decimal" autocomplete="off" value="10"></label></form>
<div class="lab-results" role="status"><dl class="lab-facts">${row('Stock to take', 'take', '2.5 mL')}${row('Solvent to add', 'add', '7.5 mL')}${row('Dilution factor', 'factor', '1 in 4')}</dl></div></section>
<section class="lab-section lab-tool" id="units"><form class="lab-form lab-calculator" data-units novalidate><h2 class="lab-wide-field">Convert mg, µg and ng</h2><label>Mass<input name="value" inputmode="decimal" autocomplete="off" value="5"></label><label>Unit<select name="unit"><option value="1000">g</option><option value="1" selected>mg</option><option value="0.001">µg (mcg)</option><option value="0.000001">ng</option></select></label></form>
<div class="lab-results" role="status"><dl class="lab-facts">${row('Milligrams', 'mg', '5 mg')}${row('Micrograms', 'ug', '5,000 µg')}${row('Nanograms', 'ng', '5,000,000 ng')}</dl></div>
<noscript><p>Turn on JavaScript to use the calculator. The method below works by hand.</p></noscript>`;
    },
    sections: () => [
      ['How do you calculate peptide concentration?', 'Divide the milligrams of peptide by the milliliters of liquid. A vial with 10 mg dissolved in 5 mL holds 10 ÷ 5 = 2 mg/mL, which is the same as 2,000 µg/mL or 2 µg/µL.', table('Concentration by amount and volume, in mg/mL', ['Peptide', '1 mL', '2 mL', '5 mL', '10 mL'], [5, 10, 20, 50].map(amount => [`${amount} mg`, ...[1, 2, 5, 10].map(volume => String(amount / volume))]))],
      ['How do you dilute a stock solution?', 'Use C1 × V1 = C2 × V2. The stock to take is the target concentration times the final volume, divided by the stock concentration. To make 10 mL at 0.5 mg/mL from a 2 mg/mL stock, take 0.5 × 10 ÷ 2 = 2.5 mL and add 7.5 mL of solvent.'],
      ['How is molecular weight calculated?', 'Add the mass of every residue, then add one water (18.02) for the two ends of the chain. An acetylated N-terminus adds 42.04. A C-terminal amide takes away 0.98.', 'Molecular weight uses the natural mix of isotopes. Use it for weighing and for molar concentrations. Exact mass uses only the lightest isotopes, and it is the one to compare with a high-resolution mass spectrum.'],
      ['How do you convert mg/mL to mM?', 'Divide mg/mL by the molecular weight in g/mol and multiply by 1,000. For BPC-157, 2 mg/mL ÷ 1,419.6 × 1,000 = 1.41 mM.', 'Enter the amount of peptide, not the weight of the powder. If your report gives a <a href="/reference/peptide-purity">net peptide content</a>, multiply the weight by it first.'],
      ['Which m/z values should you expect?', 'In positive mode a peptide picks up protons, and each one adds 1.007 to the mass and one to the charge. Short peptides mostly appear with one or two charges. Peptides of 30 residues or more usually carry three or more.'],
      ['What are the residue masses?', table('Residue masses', ['Residue', 'Code', 'Formula', 'Average', 'Exact'], Object.entries(residues).sort((a, b) => a[0].localeCompare(b[0])).map(([letter, [short, atoms]]) => [short, letter, formula(atoms), average(atoms).toFixed(2), monoisotopic(atoms).toFixed(4)]))],
      ['What does the calculator leave out?', 'Disulfide bonds, unusual amino acids, side-chain attachments, copper and salts. For those, start from the formula. The <a href="/reference">reference table</a> lists the published formula and mass for every material we sell. The calculator is for laboratory work only.']
    ],
    sources: ['bachem'], related: ['/reference', '/reference/peptide-purity', '/reference/peptide-coa']
  }
];
const demand = require('./demand.cjs')({paragraph, bullets, numbered, signal, figures, netCharge});
Object.assign(sources, demand.sources);
guides.splice(guides.findIndex(guide => guide.path === '/reference/peptide-calculator'), 0, ...demand.guides);
// Compounds people look up by name, most of which we do not sell, and the guides that link them.
const library = require('./library.cjs')({paragraph, bullets, numbered, signal});
Object.assign(sources, library.sources);
guides.splice(guides.findIndex(guide => guide.path === '/reference/peptide-calculator'), 0, ...library.guides);
const priced = ({products}) => {
  const rates = products.flatMap(item => item.variants.filter(variant => / mg$/.test(variant.sizeLabel)).map(variant => variant.priceUSD / parseFloat(variant.sizeLabel))).sort((a, b) => a - b), usd = value => '$' + value.toFixed(2);
  const vials = products.flatMap(item => item.variants).map(variant => variant.priceUSD);
  return `Research peptides cost from ${usd(Math.min(...vials))} to ${usd(Math.max(...vials))} a vial in our catalog. Per milligram, prices run from ${usd(rates[0])} to ${usd(rates.at(-1))}, and the middle price is ${usd(rates[rates.length >> 1])}. Compare by the milligram, because a bigger vial usually costs less for the same amount.`;
};
const lead = (guide, data) => guide.answer || priced(data);
for (const guide of guides) guide.text = data => plain(`<p>${lead(guide, data)}</p>` + guide.sections(data).map(([heading, ...body]) => `<h2>${heading}</h2>${body.map(paragraph).join('')}`).join(''));

const titleOf = (path, products) => guides.find(guide => guide.path === path)?.heading || {'/reference': 'Every material in one table', '/lab-reports': 'Browse the lab reports', '/discounts': 'Every discount', '/peptides': 'See all peptides'}[path]
  || (product => `${product.heading || product.name}, ${list(product.variants.map(variant => variant.sizeLabel))}`)(products.find(product => '/product/' + product.id === path));
const source = key => {const [label, href] = sources[key]; return href.startsWith('/') ? `<a href="${href}">${label}</a>` : outside(label, href);};

// The questions a guide answers, in the form search engines and assistants read. Only the words of
// each answer go in: a table stays on the page.
function asked(sections, url) {
  const rows = sections.filter(([heading]) => /\?$/.test(heading)).map(([heading, ...parts]) => [heading, plain(parts.filter(part => !/^<(?:div|table)\b/.test(part)).map(paragraph).join(''))]).filter(([, text]) => text);
  return rows.length < 2 ? [] : [{'@type': 'FAQPage', '@id': url + '#questions', mainEntity: rows.map(([name, text]) => ({'@type': 'Question', name: plain(name), acceptedAnswer: {'@type': 'Answer', text}}))}];
}
function guidePage(guide, data) {
  const sections = guide.sections(data), url = origin + guide.path;
  const body = `<article class="lab-article"><header class="lab-intro"><nav class="lab-crumbs" aria-label="Breadcrumb"><a href="/reference">Reference</a> / <span aria-current="page">${guide.heading}</span></nav><h1>${guide.heading}</h1><p>${lead(guide, data)}</p></header>
${guide.before ? `<section class="lab-section lab-tool">${guide.before()}</section>` : ''}<div class="lab-section lab-read"><nav class="lab-contents" aria-label="On this page"><h2>On this page</h2><ul>${sections.map(([heading]) => `<li><a href="#${id(heading)}">${heading}</a></li>`).join('')}</ul></nav>
<div class="lab-prose">${sections.map(([heading, ...parts]) => `<h2 id="${id(heading)}">${heading}</h2>${parts.map(paragraph).join('')}`).join('')}
<h2 id="sources">Sources</h2><ul>${guide.sources.map(key => `<li>${source(key)}</li>`).join('')}</ul><p class="lab-fine">Updated ${day(guide.since || updated, 'long')}. For laboratory research only. Found a mistake? See our <a href="/corrections-policy">corrections policy</a>.</p></div></div></article>
<section class="lab-section lab-soft"><h2>Keep reading</h2><ul class="lab-guides">${guide.related.map(path => {const other = guides.find(row => row.path === path); return `<li><a href="${path}"><strong>${esc(titleOf(path, data.products))}</strong><span>${other?.card || (path.startsWith('/product/') ? 'Sizes, prices and lab reports.' : path === '/lab-reports' ? 'Search by lot, laboratory or product.' : path === '/peptides' ? 'Every size and US price.' : path === '/discounts' ? 'Volume, monthly and first-order savings.' : 'CAS number, formula and mass.')}</span></a></li>`;}).join('')}</ul></section>`;
  const graph = [{'@type': 'Article', '@id': url + '#article', headline: guide.title, description: guide.description, image: origin + '/assets/lab-store/share.png', inLanguage: 'en-US', datePublished: guide.since || published, dateModified: guide.since || updated,
    author: {'@id': origin + '/#organization'}, publisher: {'@id': origin + '/#organization'}, mainEntityOfPage: {'@id': url + '#webpage'}, citation: guide.sources.map(key => sources[key][1]).filter(href => href.startsWith('https'))}, crumbs(guide.path, guide.heading, ['Reference', '/reference']), ...asked(sections, url)];
  return {path: guide.path, title: guide.title, description: guide.description, body, graph, script: guide.script, kind: 'article'};
}

function hub({products}) {
  const rows = products.map(item => {
    const facts = about(item), bare = facts.free?.formula, note = facts.of || (bare ? 'without copper' : ''), small = text => text ? ` <small>${text}</small>` : '';
    const sequence = !facts.residues ? '<small>Not a peptide</small>' : item.id === 'tb-500' ? 'Ac-LKKTETQ' : facts.residues < 17 ? esc(facts.letters || facts.sequence) + (bare ? ' + Cu' : '') : `<a href="/product/${item.id}#identity">Full sequence</a>`;
    return [`<a href="/product/${item.id}">${esc(item.name)}</a>`, facts.cas + small(facts.of), formula(bare || facts.formula) + small(note), mass(bare ? average(bare) : facts.mass) + small(note), facts.residues || '', sequence];
  });
  const card = guide => `<li><a href="${guide.path}"><strong>${guide.heading}</strong><span>${guide.card}</span></a></li>`;
  const body = `<section class="lab-intro"><h1>Peptide reference</h1><p>CAS number, formula, mass and sequence for every material we sell, checked against a published source. Below the table are short guides to reading, storing and measuring them.</p></section>
<section class="lab-section lab-first">${table('Identity data for every material', ['Material', 'CAS number', 'Formula', 'Average mass, g/mol', 'Residues', 'Sequence'], rows, 'lab-identity')}
<p class="lab-fine">Masses are calculated from the formula and leave out salts and water. The source for each line is on its product page. This table describes the named compound, not a lot or a vial.</p></section>
<section class="lab-section lab-soft"><h2>Guides</h2><ul class="lab-guides">${guides.filter(guide => !guide.group).map(card).join('')}</ul></section>
<section class="lab-section"><h2>Compound library</h2><p>Reference entries for compounds people look up by name. We do not sell these: each page gives the CAS number, formula, mass and sequence from a named source, and what the FDA’s records say.</p><ul class="lab-guides">${guides.filter(guide => guide.group).map(card).join('')}</ul></section>`;
  return {path: '/reference', title: 'Peptide Reference: CAS Numbers, Formulas, Sequences', description: `CAS number, molecular formula, mass and sequence for ${products.length} research materials, with guides to COAs, purity, storage and concentration.`, body,
    graph: [crumbs('/reference', 'Reference'), {'@type': 'ItemList', name: 'Guides', itemListElement: guides.map((guide, index) => ({'@type': 'ListItem', position: index + 1, name: guide.heading, url: origin + guide.path}))}]};
}
const referencePages = data => [hub(data), ...guides.map(guide => guidePage(guide, data))];
module.exports = {guides, referencePages, figures, signal, mz, amount, netCharge};
