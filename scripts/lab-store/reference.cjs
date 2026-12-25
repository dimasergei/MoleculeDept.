'use strict';

// Reference pages: one table of every material, eight guides and a calculator.
// Every figure is computed here from published data or carries a source below the text.
const {store, origin, esc, list, day, mass, formula, id, outside, table, crumbs, plain} = require('./html.cjs');
const {about, care} = require('./facts.cjs');
const {average, chain, monoisotopic, ions, residues} = require('./chemistry.cjs');
const {reportFile} = require('./parts.cjs');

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

function byProduct(products, reports) {
  return products.map(product => ({product, own: reports.filter(report => report.product === product.id)})).filter(row => row.own.length).map(({product, own}) => {
    const purity = own.flatMap(report => report.purity.map(Number)), shares = figures(own).amounts.map(row => row.share * 100);
    const range = (values, digits) => values.length ? [Math.min(...values), Math.max(...values)].map(value => value.toFixed(digits)).filter((value, index, all) => !index || value !== all[0]).join(' to ') + '%' : 'Not stated';
    return [`<a href="/product/${product.id}#reports">${esc(product.name)}</a>`, own.length, range(purity, 2), range(shares, 0)];
  });
}

const guides = [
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
    answer: 'A good research peptide supplier names the laboratory behind every report, matches the report to the lot you receive, states the amount found as well as the purity, and shows its prices and terms before you sign up. Check those four first. The table below has five more, with our own answers, including where we fall short.',
    sections: ({products, reports}) => {
      const data = figures(reports), tested = name => reports.filter(report => report.lab === name).length, labs = [...new Set(reports.map(report => report.lab))].sort((a, b) => tested(b) - tested(a)).slice(0, 4), from = Math.min(...products.flatMap(item => item.variants.map(row => row.priceUSD)));
      return [
        ['Nine checks before you order', table('Supplier checks and our answers', ['Check', 'A good answer', store], [
          ['Who tested it?', 'A named laboratory that confirms the report', `Yes. ${data.count} reports, each with its laboratory`],
          ['Is the report for my lot?', 'The lot on the vial is on the report', 'Not yet. Ours describe supplier samples'],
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
    sources: ['reports', 'bachem', 'ambio'], related: ['/reference/peptide-coa', '/lab-reports', '/peptides']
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
          table('Purity and amount found by product', ['Product', 'Reports', 'HPLC purity', 'Amount found, as a share of the label'], byProduct(products, reports)), `These reports describe samples a supplier sent for testing. They are not matched to a ${store} inventory lot.`]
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
        ['How long do lyophilized peptides last?', 'No single figure is right for every peptide. It depends on the sequence, on how much moisture is left in the powder and on every hour the vial has spent warm. If a result matters and the vial is old, test the purity again. A <a href="/reference/peptide-coa">COA</a> describes the sample on the day it was tested.']
      ];
    },
    sources: ['sigma', 'sigmaTwo'], related: ['/reference/lyophilized-peptides', '/reference/peptide-purity', '/reference/bacteriostatic-water-vs-sterile-water']
  },
  {
    path: '/reference/lyophilized-peptides', title: 'What Are Lyophilized Peptides?', heading: 'What are lyophilized peptides?', card: 'How freeze-drying works and what the powder is.',
    description: 'What lyophilized peptides are, how freeze-drying works, why a vial can look almost empty, and how to turn the powder into a known concentration.',
    answer: 'Lyophilized peptides are peptides dried by freezing them and then removing the ice under vacuum. What stays in the vial is a dry powder, a thin film or a light cake. Dry peptides keep far longer than peptides in solution, which is why most research peptides are sold this way.',
    sections: () => [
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
      ['How long is bacteriostatic water good for?', '<strong>Opened, 28 days.</strong> The limit comes from USP &lt;797&gt;, the US pharmacy standard, which gives an opened multi-use container with a preservative 28 days unless its maker says otherwise. Write the opening date on the container.', '<strong>Unopened, until the date on its label.</strong> After that date the maker no longer vouches for the preservative or the seal.'],
      ['Does bacteriostatic water need to be refrigerated?', 'Not before it is opened. The Hospira label, one of the main US brands, says to store it at 20 to 25 °C (68 to 77 °F). Keep it out of direct light and do not freeze it. Once you have dissolved a peptide in it, follow the <a href="/reference/peptide-storage">storage rules for that peptide</a>.'],
      ['What does benzyl alcohol do?', 'It holds growth back. “Bacteriostatic” means that bacteria stop multiplying, not that they are all killed. The preservative cannot make a contaminated container safe to use, so handle it with the same care as sterile water.'],
      ['When does the preservative matter in an assay?', bullets('<strong>HPLC and UV work.</strong> Benzyl alcohol absorbs UV light and shows up as a separate peak. Run a blank.', '<strong>Cell-based assays.</strong> Benzyl alcohol can affect cells on its own. Use sterile water or buffer, or include a control with the same amount.', '<strong>Enzyme assays.</strong> Check that the preservative does not change the activity you are measuring.')],
      ['Is bac water the same thing?', 'Yes. Bac water is a short name for bacteriostatic water. We sell it in <a href="/product/bacteriostatic-water">3 mL, 10 mL and 30 mL sizes</a> for laboratory research.']
    ],
    sources: ['label', 'sigma'], related: ['/product/bacteriostatic-water', '/reference/peptide-storage', '/reference/peptide-calculator']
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
    path: '/reference/peptide-calculator', title: 'Peptide Molecular Weight and Molarity Calculator', heading: 'Peptide mass and molarity calculator', card: 'Mass, m/z and concentration for any sequence.', script: 'calculator',
    description: 'Type a peptide sequence to get its molecular weight, exact mass and m/z values. Add an amount and a volume to get mg/mL and molar concentration.',
    answer: 'Type a sequence in one-letter code to get its molecular weight, exact mass and the m/z values to look for. Add an amount and a volume to get the concentration.',
    before: () => {
      const example = 'GEPPPGKPADDAGLV', whole = chain(example), row = (label, name, value) => `<div><dt>${label}</dt><dd data-out="${name}">${value}</dd></div>`;
      return `<form class="lab-form lab-calculator" data-calculator novalidate><label class="lab-wide-field">Sequence<textarea name="sequence" rows="2" maxlength="600" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="sequence-help">${example}</textarea></label>
<p class="lab-hint lab-wide-field" id="sequence-help">One-letter code, or three letters with hyphens, such as Gly-Glu-Pro.</p><p class="lab-problem lab-wide-field" data-calculator-problem role="alert"></p>
<label>N-terminus<select name="start"><option value="">Free amine (H-)</option><option value="acetyl">Acetyl (Ac-)</option></select></label><label>C-terminus<select name="end"><option value="">Free acid (-OH)</option><option value="amide">Amide (-NH2)</option></select></label>
<label>Peptide, mg<input name="amount" inputmode="decimal" autocomplete="off" value="10"></label><label>Volume, mL<input name="volume" inputmode="decimal" autocomplete="off" value="5"></label>
<label class="lab-wide-field">Target concentration, mM (optional)<input name="target" inputmode="decimal" autocomplete="off"></label></form>
<div class="lab-results" data-results role="status"><dl class="lab-facts">${row('Residues', 'count', example.length)}${row('Formula', 'formula', formula(whole))}${row('Molecular weight', 'average', mass(average(whole), 2) + ' g/mol')}${row('Exact mass', 'exact', mass(monoisotopic(whole), 4))}${row('Expected m/z', 'ions', ions(monoisotopic(whole)).map(ion => signal(ion) + ' ' + ion.mz.toFixed(3)).join('<br>'))}${row('Concentration', 'strength', '2 mg/mL, 1.409 mM')}<div data-target-row hidden><dt>Volume for the target</dt><dd data-out="needed"></dd></div></dl></div>
<noscript><p>Turn on JavaScript to use the calculator. The method below works by hand.</p></noscript>`;
    },
    sections: () => [
      ['How is molecular weight calculated?', 'Add the mass of every residue, then add one water (18.02) for the two ends of the chain. An acetylated N-terminus adds 42.04. A C-terminal amide takes away 0.98.', 'Molecular weight uses the natural mix of isotopes. Use it for weighing and for molar concentrations. Exact mass uses only the lightest isotopes, and it is the one to compare with a high-resolution mass spectrum.'],
      ['How do you convert mg/mL to mM?', 'Divide mg/mL by the molecular weight in g/mol and multiply by 1,000. For BPC-157, 2 mg/mL ÷ 1,419.6 × 1,000 = 1.41 mM.', 'Enter the amount of peptide, not the weight of the powder. If your report gives a <a href="/reference/peptide-purity">net peptide content</a>, multiply the weight by it first.'],
      ['Which m/z values should you expect?', 'In positive mode a peptide picks up protons, and each one adds 1.007 to the mass and one to the charge. Short peptides mostly appear with one or two charges. Peptides of 30 residues or more usually carry three or more.'],
      ['What are the residue masses?', table('Residue masses', ['Residue', 'Code', 'Formula', 'Average', 'Exact'], Object.entries(residues).sort((a, b) => a[0].localeCompare(b[0])).map(([letter, [short, atoms]]) => [short, letter, formula(atoms), average(atoms).toFixed(2), monoisotopic(atoms).toFixed(4)]))],
      ['What does the calculator leave out?', 'Disulfide bonds, unusual amino acids, side-chain attachments, copper and salts. For those, start from the formula. The <a href="/reference">reference table</a> lists the published formula and mass for every material we sell. The calculator is for laboratory work only.']
    ],
    sources: ['bachem'], related: ['/reference', '/reference/peptide-purity', '/reference/peptide-coa']
  }
];
for (const guide of guides) guide.text = data => plain(`<p>${guide.answer}</p>` + guide.sections(data).map(([heading, ...body]) => `<h2>${heading}</h2>${body.map(paragraph).join('')}`).join(''));

const titleOf = (path, products) => guides.find(guide => guide.path === path)?.heading || {'/reference': 'Every material in one table', '/lab-reports': 'Browse the lab reports', '/peptides': 'See all peptides'}[path]
  || (product => `${product.heading || product.name}, ${list(product.variants.map(variant => variant.sizeLabel))}`)(products.find(product => '/product/' + product.id === path));
const source = key => {const [label, href] = sources[key]; return href.startsWith('/') ? `<a href="${href}">${label}</a>` : outside(label, href);};

function guidePage(guide, data) {
  const sections = guide.sections(data), url = origin + guide.path;
  const body = `<article class="lab-article"><header class="lab-intro"><nav class="lab-crumbs" aria-label="Breadcrumb"><a href="/reference">Reference</a> / <span aria-current="page">${guide.heading}</span></nav><h1>${guide.heading}</h1><p>${guide.answer}</p></header>
${guide.before ? `<section class="lab-section lab-tool">${guide.before()}</section>` : ''}<div class="lab-section lab-read"><nav class="lab-contents" aria-label="On this page"><h2>On this page</h2><ul>${sections.map(([heading]) => `<li><a href="#${id(heading)}">${heading}</a></li>`).join('')}</ul></nav>
<div class="lab-prose">${sections.map(([heading, ...parts]) => `<h2 id="${id(heading)}">${heading}</h2>${parts.map(paragraph).join('')}`).join('')}
<h2 id="sources">Sources</h2><ul>${guide.sources.map(key => `<li>${source(key)}</li>`).join('')}</ul><p class="lab-fine">Updated ${day(guide.since || updated, 'long')}. For laboratory research only. Found a mistake? See our <a href="/corrections-policy">corrections policy</a>.</p></div></div></article>
<section class="lab-section lab-soft"><h2>Keep reading</h2><ul class="lab-guides">${guide.related.map(path => {const other = guides.find(row => row.path === path); return `<li><a href="${path}"><strong>${esc(titleOf(path, data.products))}</strong><span>${other?.card || (path.startsWith('/product/') ? 'Sizes, prices and lab reports.' : path === '/lab-reports' ? 'Search by lot, laboratory or product.' : path === '/peptides' ? 'Every size and US price.' : 'CAS number, formula and mass.')}</span></a></li>`;}).join('')}</ul></section>`;
  const graph = [{'@type': 'Article', '@id': url + '#article', headline: guide.title, description: guide.description, image: origin + '/assets/lab-store/share.png', inLanguage: 'en-US', datePublished: guide.since || published, dateModified: guide.since || updated,
    author: {'@id': origin + '/#organization'}, publisher: {'@id': origin + '/#organization'}, mainEntityOfPage: {'@id': url + '#webpage'}, citation: guide.sources.map(key => sources[key][1]).filter(href => href.startsWith('https'))}, crumbs(guide.path, guide.heading, ['Reference', '/reference'])];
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
<section class="lab-section lab-soft"><h2>Guides</h2><ul class="lab-guides">${guides.map(card).join('')}</ul></section>`;
  return {path: '/reference', title: 'Peptide Reference: CAS Numbers, Formulas, Sequences', description: `CAS number, molecular formula, mass and sequence for ${products.length} research materials, with guides to COAs, purity, storage and concentration.`, body,
    graph: [crumbs('/reference', 'Reference'), {'@type': 'ItemList', name: 'Guides', itemListElement: guides.map((guide, index) => ({'@type': 'ListItem', position: index + 1, name: guide.heading, url: origin + guide.path}))}]};
}
const referencePages = data => [hub(data), ...guides.map(guide => guidePage(guide, data))];
module.exports = {guides, referencePages, figures, signal, mz, amount};
