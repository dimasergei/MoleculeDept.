'use strict';

// Guides for the questions US searchers ask most and few pages answer well.
// Chosen from Semrush US volume and difficulty, 26 December 2026. See docs/seo/keyword-plan-20261226.md.
const {store, esc, list, day, mass, formula, table} = require('./html.cjs');
const {about, care} = require('./facts.cjs');
const {average, monoisotopic, ions} = require('./chemistry.cjs');
const {money, percent, shipping, volumeText} = require('./parts.cjs');
const {support} = require('../../config/brand.json');
const {config: {volume}, unitCents, volumeBps} = require('../../lib/savings');
const {company} = require('../../lib/lab-shell.cjs');
const comparisons = require('../../config/comparisons.json');

const since = '2026-12-26', read = day(since, 'long');
// The three materials the FDA watches most closely are left out of every buying guide.
const studied = ['semaglutide', 'tirzepatide', 'retatrutide'];
const site = (label, href) => `<a href="${href}" rel="noopener nofollow" target="_blank">${label}</a>`;

const sources = {
  dhs: ['Wisconsin Department of Health Services, 28-day calendar for opened multi-use containers (PDF)', 'https://www.dhs.wisconsin.gov/hai/multi-dose-vial-28-day-expiration-calendar.pdf'],
  genscriptStore: ['GenScript, Peptide storage and handling', 'https://www.genscript.com/peptide_storage_and_handling.html'],
  openstax: ['OpenStax, Anatomy and Physiology 2e, section 17.2: Hormones', 'https://openstax.org/books/anatomy-and-physiology-2e/pages/17-2-hormones'],
  orforglipron: ['HCPLive, FDA approval of orforglipron, December 2026', 'https://www.hcplive.com/view/fda-approves-oral-orforglipron-for-glycemic-control-in-t2d'],
  nadPdb: ['RCSB PDB ligand NAD', 'https://www.rcsb.org/ligand/NAD'],
  nadCayman: ['Cayman Chemical item 16077, NAD+', 'https://www.caymanchem.com/product/16077'],
  semaxFda: ['FDA review of Semax (PDF)', 'https://www.fda.gov/media/193348/download'],
  schedule: ['21 CFR 1308.13, Schedule III', 'https://www.ecfr.gov/current/title-21/section-1308.13'],
  bachemSites: ['Bachem, Our locations', 'https://www.bachem.com/about-bachem/our-locations/'],
  corden: ['CordenPharma, AmbioPharm acquisition', 'https://cordenpharma.com/about-us/ambiopharm-acquisition/'],
  cpc: ['CPC Scientific, Contact', 'https://cpcscientific.com/contact/'],
  anaspecSite: ['AnaSpec, Contact', 'https://www.anaspec.com/en/contact'],
  phoenix: ['Phoenix Pharmaceuticals', 'https://phoenixpeptide.com'],
  lifetein: ['LifeTein', 'https://www.lifetein.com/'],
  genscriptPep: ['GenScript, Peptide services', 'https://www.genscript.com/peptide-services.html']
};

module.exports = ({paragraph, bullets, numbered, signal, figures, netCharge}) => ({sources, guides: [
  {
    path: '/reference/how-long-does-bacteriostatic-water-last', since, title: 'How Long Does Bacteriostatic Water Last?', heading: 'How long does bacteriostatic water last?', card: '28 days opened, the label date unopened.',
    description: 'Bacteriostatic water is good for 28 days once opened, and until its label date unopened. Whether to refrigerate it, how to store it, and signs it is bad.',
    answer: 'Bacteriostatic water is good for 28 days after it is first opened, unless its maker gives another limit. Unopened, it lasts until the expiry date on its label. It does not need a fridge: the main US label says to store it at 20 to 25 °C (68 to 77 °F).',
    sections: () => [
      ['How long is it good for in each case?', table('How long bacteriostatic water lasts', ['Container', 'Good for', 'Where to keep it'], [
        ['Unopened', 'Until the expiry date on the label', 'Room temperature, 20 to 25 °C (68 to 77 °F)'], ['Opened', '28 days, unless the maker states otherwise', 'Room temperature, closed and out of direct light'],
        ['Opened, then kept in the fridge', 'Still 28 days. Cold does not reset the limit', 'Do not freeze it'], ['Mixed with a peptide', 'As long as that peptide lasts in solution, often days', 'See the <a href="/reference/how-long-do-peptides-last">peptide times</a>'], ['Cloudy, colored or with particles', 'Discard it now', 'None']
      ])],
      ['Why 28 days?', 'The limit is for the preservative, not for the water. Water does not go stale, but every time a container is entered, microbes can get in. The 0.9% benzyl alcohol keeps bacteria from multiplying. It does not kill all of them, and it does not work on everything. US health guidance therefore gives an opened multi-use container 28 days.', 'Write the date on the container the day you open it. Without a date nobody can tell on which day it runs out.'],
      ['Does bacteriostatic water need to be refrigerated?', 'No. The Hospira label, one of the main US brands, says to store it at 20 to 25 °C (68 to 77 °F). A fridge does no known harm, but it does not make an opened container last longer than 28 days. Do not freeze it, because water expands as it freezes and can crack the glass or lift the stopper.'],
      ['Does bacteriostatic water expire?', 'Yes. The expiry date covers an unopened container. After it, the maker no longer vouches for the preservative or the seal. The 28 days never extend that date: a container opened ten days before it expires is good for ten days.'],
      ['How can you tell that it has gone bad?', bullets('It is cloudy or has a color. It should look like clear water.', 'There are particles, threads or a film in it.', 'The stopper is loose, cracked or pushed in.', 'It has been open for more than 28 days, or nobody knows when it was opened.'), 'Clear water is not proof that it is clean. Bacteria can be present long before you can see them, so the date counts for more than the look.'],
      ['How long does sterile water last?', 'Once opened, it is used once. Plain sterile water has no preservative, so whatever is left is thrown away. Our guide <a href="/reference/bacteriostatic-water-vs-sterile-water">compares the two</a>.'],
      ['Which size wastes the least?', 'The one you will finish within 28 days. A 30 mL container costs less per milliliter, but not if half of it is thrown away. <a href="/product/bacteriostatic-water">We sell 3 mL, 10 mL and 30 mL</a> to approved US labs, for research only.', 'If a pharmacy gave you a medicine that has to be mixed, follow its own label or ask the pharmacist. Our product is not a medicine and cannot be used for one.']
    ],
    sources: ['label', 'dhs', 'sigma'], related: ['/reference/bacteriostatic-water-vs-sterile-water', '/reference/how-long-do-peptides-last', '/product/bacteriostatic-water']
  },
  {
    path: '/reference/how-long-do-peptides-last', since, title: 'How Long Do Peptides Last? Powder, Fridge, Freezer', heading: 'How long do peptides last?', card: 'Times for powder and solution, and when to refrigerate.',
    description: 'How long peptides last as a dry powder and in solution, at room temperature, in the fridge and in the freezer, and whether peptides must be refrigerated.',
    answer: 'As a dry powder at −20 °C, most peptides last for several years. Once dissolved, plan on about a week at 4 °C. Dry peptides can spend a short time at room temperature, such as in the mail, but they should go into a freezer when they arrive.',
    sections: ({products}) => {
      const rows = products.filter(item => !studied.includes(item.id)).map(item => [item, care(item)]).filter(([, own]) => own);
      return [
        ['How long does each form last?', table('How long peptides last', ['Form', 'Place', 'Plan on'], [
          ['Dry powder', 'Freezer, −20 °C', 'Several years for most, according to GenScript'], ['Dry powder', 'Deep freezer, −80 °C', 'Longest. Merck prefers it for anything past two months'], ['Dry powder', 'Fridge, 2 to 8 °C', 'Shorter than the freezer. Fine while you are using it'], ['Dry powder', 'Room temperature', 'Short trips only. No supplier we checked gives a safe number of weeks'],
          ['In solution', 'Fridge, 4 °C', 'Up to a week, according to Merck'], ['In solution', 'Freezer, in single-use portions', 'Longer than the fridge, if it is thawed only once'], ['In solution', 'Room temperature', 'The time of the experiment']
        ]), 'These are planning figures from two large suppliers. No single figure is right for every sequence.'],
        ['Do peptides need to be refrigerated?', 'A dissolved peptide does, always. A dry peptide is better off in the freezer than in the fridge. A fridge is damp and is opened all day, and moisture is what a dry peptide tolerates least.'],
        ['Do peptides need to be refrigerated before they are dissolved?', 'They should be kept cold, but a few days at room temperature in a sealed vial, as in shipping, is normal for a dry peptide. Put the vial in the freezer when it arrives. Let it reach room temperature before you open it again, so that no water condenses on the powder.'],
        ['What happens if a peptide is not refrigerated?', bullets('<strong>Dry:</strong> it takes up moisture slowly, and breakdown speeds up as it warms. Hours or days rarely matter. Months do.', '<strong>In solution:</strong> water cuts the chain at its weak points, some residues oxidize, and microbes can grow if nothing holds them back. Hours can matter.'), 'You cannot see most of this. A solution can stay clear while the peptide breaks down, so test the purity again if a result depends on it.'],
        ['Which peptides break down fastest?', 'Those with methionine, tryptophan or cysteine, which oxidize in air, and those with asparagine or glutamine, which break down in water. This is what the published sequences show:',
          table('What shortens the life of each peptide', ['Peptide', 'Fragile residues', 'Weak point'], rows.map(([item, {found, oxidizes}]) => [`<a href="/product/${item.id}">${esc(item.name)}</a>`, found.length ? list(found).replace(/^./, letter => letter.toUpperCase()) : 'None of the five', oxidizes ? 'Air' : found.length ? 'Time in solution' : 'None of note']))],
        ['How do you make a peptide last longer?', numbered('Leave it dry until you need it.', 'Dissolve only what you will use soon.', 'Split the rest into single-use portions and freeze them.', 'Write the peptide, lot, concentration and date on every portion.', 'Do not freeze a thawed portion again.'), 'The <a href="/reference/peptide-storage">storage guide</a> explains each step.'],
        ['Do peptides expire?', 'Yes, but not on one day. Purity falls slowly, and how fast depends on the sequence and on how it was kept. A <a href="/reference/peptide-coa">certificate of analysis</a> describes the sample on the day it was tested, so an old report says little about an old vial.']
      ];
    },
    sources: ['genscriptStore', 'sigmaTwo', 'sigma'], related: ['/reference/peptide-storage', '/reference/how-long-does-bacteriostatic-water-last', '/reference/lyophilized-peptides']
  },
  {
    path: '/reference/peptide-companies', since, title: 'US Peptide Companies: Who Makes and Who Sells', heading: 'Peptide companies in the US', card: 'Manufacturers, catalog houses and vial stores.',
    description: 'A list of US peptide companies by type: contract manufacturers, catalog and custom synthesis houses, and research vial stores, with locations and sources.',
    answer: 'Peptide companies in the US fall into three groups. Contract manufacturers such as Bachem and CordenPharma make peptides for medicines. Catalog and custom houses such as AnaSpec, GenScript and Phoenix Pharmaceuticals supply research laboratories. Online vial stores, of which we are one, sell small amounts of ready-made research peptides.',
    sections: ({products, reports}) => {
      const shown = comparisons.filter(page => /^\d{4}/.test(page.checked)), brief = text => text.split(/[;:]|, including| \(site/)[0];
      return [
        ['Which companies manufacture peptides in the US?', table('Peptide manufacturers and synthesis houses with US sites', ['Company', 'US site', 'What it does'], [
          [site('Bachem', sources.bachemSites[1]), 'Torrance and Vista, CA', 'Peptide ingredients for medicines under cGMP. Also a research catalog'], [site('CordenPharma', sources.corden[1]), 'North Augusta, SC (formerly AmbioPharm)', 'Peptide ingredients for medicines. Bought AmbioPharm in August 2026'],
          [site('CPC Scientific', sources.cpc[1]), 'Rocklin, CA', 'GMP and custom peptides, and a research catalog'], [site('AnaSpec', sources.anaspecSite[1]), 'Fremont, CA', 'Catalog and custom peptides, assay kits and dyes'],
          [site('Phoenix Pharmaceuticals', sources.phoenix[1]), 'Burlingame, CA', 'Research peptides, custom synthesis, antibodies and assay kits'], [site('LifeTein', sources.lifetein[1]), 'Somerset, NJ', 'Custom peptides, antibodies and peptide libraries'], [site('GenScript', sources.genscriptPep[1]), 'Not stated on its peptide page', 'Custom and cGMP peptides, and more than 200 catalog peptides']
        ]), `Listed by what each company says on its own site, read on ${read}. The order is not a ranking.`],
        ['Which companies sell research peptide vials?', table('Research peptide stores', ['Store', 'Company', 'Range', 'Lot matched to a report?'], [...shown.map(page => [`<a href="/compare/${page.slug}">${esc(page.name)}</a>`, esc(brief(page.theirs.company)), esc(brief(page.theirs.range)), /^Yes/.test(page.theirs.lots) ? 'Yes, by its own account' : /^Not stated/.test(page.theirs.lots) ? 'Not stated on its site' : /^No lot/.test(page.theirs.lots) ? 'No lot number shown' : 'Batch number on the report. The site does not say it is on the vial']),
          [`<a href="/about">${store}</a> (this site)`, `${esc(company.legalName)}, ${esc(company.city)}, ${esc(company.region)}`, `${products.length} materials`, `Not yet. ${reports.length} supplier reports are public`]]), `We run ${store}, so read this table as a competitor’s summary and check it yourself. Each name links to a full comparison with its sources. They were read ${(days => days.length > 1 ? `between ${day(days[0], 'long')} and ${day(days.at(-1), 'long')}` : `on ${day(days[0], 'long')}`)([...new Set(shown.map(page => page.checked))].sort())}.`],
        ['What is the difference between the three groups?', table('Three kinds of peptide company', ['', 'Contract manufacturer', 'Catalog or custom house', 'Vial store'], [
          ['Sells to', 'Drug companies', 'Universities, biotech and drug companies', 'Laboratories, in small amounts'], ['Typical order', 'Grams to kilograms', 'Milligrams, made to order or from stock', 'One vial or more, from stock'], ['Makes its own peptides?', 'Yes', 'Usually', 'Usually not. Ask who does'], ['Prices', 'By quote', 'In a catalog or by quote', 'On the product page'], ['Paperwork', 'Full batch record under cGMP', 'Certificate with each lot', 'Varies widely. Ask for the report for your lot']
        ])],
        ['Which peptide company is best?', 'The one that can prove what is in the vial you receive. For a medicine or a clinical study, that means a cGMP manufacturer. For a sequence nobody stocks, it means a custom house. For a few milligrams of a common peptide, compare stores on lot-matched reports first and price second. Our <a href="/reference/choose-peptide-supplier">nine supplier checks</a> work for all three groups.'],
        ['How can you tell if a peptide company is legitimate?', numbered('Find the legal name and postal address, and look the company up in the business register of its state.', 'Open a lab report and confirm its number with the laboratory, not with the seller.', 'Ask whether the lot on the report is the lot on your vial.', 'Read the refund policy before you pay.', 'Look for reviews on sites that the company does not control.'), 'Be careful with “top 10” lists. Many are written by a store or earn a commission from the ones they name.'],
        ['Are peptides made in the USA?', 'Some are. Several companies in the first table say that they make peptides at US sites. “Made in USA” on a vial can also mean that it was only filled or labelled here, so ask three things: who synthesized the peptide, where, and who filled the vial. We do not claim US synthesis for our own vials.']
      ];
    },
    sources: ['bachemSites', 'corden', 'cpc', 'anaspecSite', 'phoenix', 'lifetein', 'genscriptPep'], related: ['/reference/choose-peptide-supplier', '/reference/where-to-buy-research-peptides', '/reference/peptide-testing-labs']
  },
  {
    path: '/reference/where-to-buy-research-peptides', since, title: 'Where to Buy Research Peptides Online in the US', heading: 'Where to buy research peptides', card: 'Which source fits a lab, and what each one asks for.',
    description: 'Where a US laboratory can buy research peptides online: synthesis houses, catalog suppliers and vial stores, what each asks for, and prices per vial.',
    answer: 'A US laboratory can buy research peptides from a custom synthesis house, a scientific catalog supplier or an online vial store. Use a synthesis house for an unusual sequence, a catalog supplier when purchasing rules demand one, and a vial store for small amounts of common peptides. Peptides for use in people come only from a licensed prescriber and pharmacy.',
    sections: ({products, reports}) => {
      const usd = value => '$' + value.toFixed(2), vials = products.filter(item => !studied.includes(item.id) && item.id !== 'bacteriostatic-water');
      return [
        ['Which source fits your purpose?', table('Where to buy peptides, by purpose', ['What you need', 'Where to go', 'What it asks for'], [
          ['A common peptide in milligrams, for lab work', 'An online research peptide store', 'Varies. We need an approved lab account'], ['A peptide with full supplier paperwork', 'A scientific catalog supplier', 'An institutional account, often a purchase order'], ['A sequence nobody stocks', 'A custom synthesis house', 'The sequence, purity, amount and salt'], ['Grams or kilograms for a drug program', 'A cGMP manufacturer', 'A contract'],
          ['A peptide medicine for a person', 'A licensed prescriber and pharmacy. Not a research store', 'A prescription'], ['A cosmetic', 'A cosmetics seller. Not a research store', 'Nothing']
        ]), 'Our list of <a href="/reference/peptide-companies">peptide companies in the US</a> names firms in each group.'],
        ['What do research peptides cost?', table(`Research peptide prices at ${store}`, ['Peptide', 'Smallest vial', 'Lab reports'], vials.map(item => {const low = [...item.variants].sort((a, b) => a.priceUSD - b.priceUSD)[0], own = reports.filter(report => report.product === item.id).length; return [`<a href="/product/${item.id}">${esc(item.name)}</a>`, `${usd(low.priceUSD)} for ${low.sizeLabel}`, own ? `<a href="/product/${item.id}#reports">${own}</a>` : 'None yet'];})), 'These are our own prices for one vial, before volume savings. The <a href="/reference/peptide-prices">price guide</a> compares two peptides with other stores.'],
        ['What should you check before you order?', numbered('A legal company name and a postal address.', 'A report from a named laboratory, with a number that the laboratory confirms.', 'Whether that report covers the lot you will receive.', 'The amount found, not only the purity.', 'The CAS number or sequence, so that you know which molecule it is.', 'Shipping, returns and how you can pay.'), `Our own reports describe samples from a supplier and are not matched to our lots yet. Ask for the report for the lot in stock, from us or from anyone else.`],
        ['Can you buy peptides on Amazon or in a store?', 'Mostly you will find foods and cosmetics with “peptide” in the name there. Those are not research peptides. A food product is usually a mixture of protein fragments, while a research peptide is one defined sequence with a CAS number.'],
        ['How does ordering work here?', `Fill in the <a href="/lab-accounts">lab account form</a> with your work email, your organization and the research the materials are for. An answer that describes laboratory work is approved as soon as you send it, and a person reads any other first. Shipping within the US is ${shipping.price}, and free from ${shipping.freeFrom}. We decline orders for personal use.`],
        ['Is it legal to buy research peptides?', 'A laboratory can buy them as research chemicals. Selling them for use in people is a different matter and needs FDA approval, whatever the label says. Our guide covers <a href="/reference/are-peptides-legal">what US law says about peptides</a>.']
      ];
    },
    sources: ['reports', 'royal', 'hklaw'], related: ['/reference/peptide-companies', '/reference/choose-peptide-supplier', '/peptides']
  },
  {
    path: '/reference/wholesale-peptides', since, title: 'Wholesale Peptides: Bulk Prices for US Labs', heading: 'Wholesale and bulk peptides', card: 'Prices at 10 vials, and how to get a quote.',
    description: `Wholesale research peptides for US laboratories: the price of each vial at 10 or more, how to ask for a larger quote, and what to check on a bulk order.`,
    answer: `Bulk prices at ${store} start at ${volume[0].units} vials of one peptide and reach ${percent(volume.at(-1).bps)} off at ${volume.at(-1).units}. The table shows what each vial costs at that level. For more than 100 vials, email us for a quote.`,
    sections: ({products}) => {
      const top = volume.at(-1), each = variant => unitCents(Math.round(variant.priceUSD * 100), volumeBps(top.units)) / 100;
      const rows = products.filter(item => !studied.includes(item.id)).flatMap(item => item.variants.map((variant, index) => [index ? '' : `<a href="/product/${item.id}#prices">${esc(item.name)}</a>`, esc(variant.sizeLabel), money(variant.priceUSD), money(each(variant))]).map(row => [row[0] || esc(item.name), ...row.slice(1)]));
      return [
        [`What does each vial cost at ${top.units} or more?`, table('Bulk peptide prices by size', ['Material', 'Size', 'One vial', `Each, from ${top.units}`], rows), `Sizes of the same material count together. You save ${volumeText} vials, and the bag applies it by itself.`],
        ['How do you get a quote for a larger order?', `Email <a href="mailto:${support}?subject=${encodeURIComponent('Wholesale quote')}">${support}</a> with five things:`, numbered('The materials and vial sizes.', 'How many of each, and whether it is one order or a regular one.', 'Your organization and what the materials are used for.', 'The paperwork you need for each lot.', 'The US delivery address and the date you need it.')],
        ['What should you check on a bulk order?', bullets('<strong>One lot or several.</strong> Ask that every vial comes from one lot, or for a list of the lots.', '<strong>A report for that lot.</strong> A report for another lot says nothing about yours.', '<strong>The amount found.</strong> A shortfall of 10% on 100 vials is ten vials.', '<strong>Your own test.</strong> On a large order, sending one vial to an <a href="/reference/peptide-testing-labs">independent laboratory</a> costs little next to the order.', '<strong>Cold storage.</strong> Make sure you have freezer space for all of it before it ships.')],
        ['Who can buy wholesale?', 'Approved US laboratories and businesses, including resellers of laboratory supplies. We decline clinics, spas, gyms and sellers who supply materials for use in people or animals. <a href="/lab-accounts">See who qualifies</a>.'],
        ['Is a supplier in China cheaper?', 'The price per milligram is often lower. Add freight, duty, the time in customs and an independent test of the lot before you compare. You are also the importer, so the paperwork and the risk of a seizure are yours.'],
        ['Do monthly orders cost less?', 'Yes, and you can skip or cancel. A monthly order has its own discount, which does not add to the volume price. Both are on the <a href="/discounts">discounts page</a>.']
      ];
    },
    sources: ['reports'], related: ['/discounts', '/reference/peptide-prices', '/reference/peptide-companies']
  },
  {
    path: '/reference/pinealon-vs-epitalon', since, title: 'Pinealon vs. Epitalon: Sequence, Mass and Charge', heading: 'Pinealon vs. Epitalon', card: 'Three residues against four, with one pair in common.',
    description: 'Pinealon and Epitalon (Epithalon) compared: sequence, CAS number, formula, mass, LC-MS signals, charge and storage, and how a laboratory tells them apart.',
    answer: 'Pinealon is a peptide of three amino acids, Glu-Asp-Arg. Epitalon, also spelled Epithalon, has four: Ala-Glu-Asp-Gly. Both contain the pair Glu-Asp, but they are different molecules with different masses: about 418 g/mol for Pinealon and 390 g/mol for Epitalon.',
    sections: ({products, reports}) => {
      const pair = ['pinealon', 'epithalon'].map(name => products.find(item => item.id === name)), data = pair.map(about), charge = pair.map(netCharge), line = (label, value) => [label, ...pair.map((item, index) => value(data[index], item, charge[index]))];
      const count = item => reports.filter(report => report.product === item.id).length;
      return [
        ['How do they compare?', table('Pinealon and Epitalon compared', ['', 'Pinealon', 'Epitalon'], [line('Sequence', facts => facts.sequence), line('One-letter code', facts => facts.letters), line('Residues', facts => facts.residues), line('CAS number', facts => facts.cas), line('Formula', facts => formula(facts.formula)), line('Average mass', facts => mass(facts.mass) + ' g/mol'),
          line('Main LC-MS signals', facts => facts.ions.map(ion => `${signal(ion)} ${ion.mz.toFixed(2)}`).join('<br>')), line('Acidic and basic groups', (facts, item, net) => `${net.acid} and ${net.base}`), line('Sizes here', (facts, item) => list(item.variants.map(variant => variant.sizeLabel))), line('Lab reports here', (facts, item) => count(item) ? `<a href="/product/${item.id}#reports">${count(item)}</a>` : 'None on file')])],
        ['What do they have in common?', 'The pair Glu-Asp, or ED in one-letter code. It sits at the start of Pinealon (EDR) and in the middle of Epitalon (AEDG). Both are short, and neither contains any of the five residues that cause most storage problems.'],
        ['How do they differ in solution?', `Pinealon ends in arginine, a strongly basic residue. Epitalon has no basic residue at all. Counting the ends of the chain, Pinealon has ${charge[0].acid} acidic and ${charge[0].base} basic groups, and Epitalon has ${charge[1].acid} and ${charge[1].base}. Epitalon is the more acidic of the two, so the buffer and its pH matter more. See <a href="/reference/peptide-solubility">how to dissolve a peptide</a>.`],
        ['How can a laboratory tell them apart?', `By mass. In positive mode, look for ${pair.map((item, index) => `${signal(data[index].ions[0])} at m/z ${data[index].ions[0].mz.toFixed(2)} for ${index ? 'Epitalon' : 'Pinealon'}`).join(' and ')}. Neither has tryptophan or tyrosine, so read them at 214 or 220 nm and not at 280 nm.`],
        ['Is Epithalon the same as Epitalon?', 'Yes. They are two spellings of one name. Epithalamin is something else: an extract and not a single peptide, so a report for one does not cover the other.'],
        ['Which one costs less?', `Per milligram, Epitalon. Our 10 mg vial of Epitalon is ${money(pair[1].variants[0].priceUSD)}, and 10 mg of Pinealon is ${money(pair[0].variants[0].priceUSD)}. Every size is in the <a href="/reference/peptide-prices">price guide</a>.`]
      ];
    },
    sources: ['epitalonFda', 'pinealonPub'], related: ['/product/pinealon', '/product/epithalon', '/reference/semax-vs-selank']
  },
  {
    path: '/reference/peptides-vs-steroids', since, title: 'Peptides vs. Steroids: What Is the Difference?', heading: 'Peptides vs. steroids', card: 'Two chemical families, compared line by line.',
    description: 'Peptides and steroids compared: structure, solubility, where each binds on a cell, how each is tested, and what US law says about them.',
    answer: 'Peptides and steroids are two different kinds of molecule. A peptide is a chain of amino acids. A steroid is built on four fused carbon rings and is made from cholesterol. Peptides mostly dissolve in water and bind to the outside of a cell, while steroids do not dissolve in water and act inside it.',
    sections: () => [
      ['How do they compare?', table('Peptides and steroids compared', ['', 'Peptide', 'Steroid'], [
        ['Built from', 'Amino acids in a chain', 'Four fused carbon rings'], ['Made in the body from', 'A gene, like any protein', 'Cholesterol'], ['Dissolves in water', 'Mostly yes', 'No'], ['Travels in blood', 'Mostly free', 'Bound to a carrier protein'], ['Receptor', 'On the outside of the cell', 'Inside the cell'], ['Lasts in blood', 'Usually shorter', 'Usually longer'], ['Typical mass', '300 to 5,000 g/mol', 'About 250 to 500 g/mol'], ['Examples', 'GLP-1, oxytocin, glucagon', 'Testosterone, cortisol, estradiol'], ['Laboratory test', 'HPLC and mass spectrometry of the chain', 'GC-MS or LC-MS of the ring system']
      ])],
      ['Are peptides steroids?', 'No. They share no structure, and one cannot turn into the other. The two get mixed up because both groups include hormones, and because both appear on the lists of banned substances in sport.'],
      ['What is the difference between peptide and steroid hormones?', 'Where they work. A steroid hormone passes through the cell membrane and binds a receptor inside, which then switches genes on or off. A peptide hormone cannot pass the membrane. It binds a receptor on the surface, and the cell relays the signal with a second messenger such as cAMP.'],
      ['Does US law put them in one group?', 'No. Anabolic steroids are controlled substances in Schedule III. Most peptides are not scheduled, but that does not make them approved. A peptide sold for use in people without FDA approval is an unapproved drug. See <a href="/reference/are-peptides-legal">are peptides legal in the US</a>.'],
      ['Are peptides safer than steroids?', 'Nobody can say that of a whole class. Safety is shown for one substance at a time, in studies on people, and most research peptides have few or none. Neither group should be used without a licensed clinician. We sell peptides for laboratory research only.'],
      ['What about SARMs?', 'They are a third group. SARMs are small synthetic molecules that bind the androgen receptor. They are neither peptides nor steroids. We do not sell steroids or SARMs.']
    ],
    sources: ['openstax', 'schedule', 'protein40'], related: ['/reference/what-is-a-peptide', '/reference/is-it-a-peptide', '/reference/are-peptides-legal']
  },
  {
    path: '/reference/glp-1-vs-peptides', since, title: 'GLP-1 vs. Peptides: Is There a Difference?', heading: 'GLP-1 vs. peptides', card: 'One is a member of the other. What people mean.',
    description: 'GLP-1 is a peptide, so the two are not rivals. What each word means, which GLP-1 compounds are peptides, and how an approved medicine differs from a vial.',
    answer: 'GLP-1 is a peptide, so “GLP-1 vs. peptides” compares one member with the whole family. “Peptide” is a chemical word for any short chain of amino acids. “GLP-1” is one hormone in that family, and also the everyday name for medicines that act at its receptor.',
    sections: () => [
      ['What does each word cover?', table('GLP-1 and peptides compared', ['', 'Peptides', 'GLP-1 compounds'], [
        ['What the word means', 'A structure: a short chain of amino acids', 'An action: binding the GLP-1 receptor'], ['How many there are', 'Thousands', 'A handful'], ['Examples', 'Oxytocin, glutathione, BPC-157, GLP-1', 'Semaglutide, liraglutide, tirzepatide'], ['Approved medicines among them', 'Some', 'Several'], ['Always a peptide?', 'Yes', 'Mostly. A few newer ones are small molecules']
      ])],
      ['Is every GLP-1 medicine a peptide?', 'Most are. Semaglutide has 31 amino acids and tirzepatide has 39, both with a fatty side chain. Tirzepatide also acts at a second receptor, GIP. Orforglipron, approved in April 2026, is an exception: it acts at the GLP-1 receptor but is a small molecule and not a chain of amino acids.'],
      ['Is every peptide like GLP-1?', 'No. Peptides share a type of bond and nothing else. What one does depends on its sequence, so evidence for a GLP-1 medicine says nothing about another peptide.'],
      ['What do people mean by “peptides” here?', 'Usually research peptides sold online, as opposed to an approved medicine from a pharmacy. That difference is not chemical but legal and practical. An approved medicine has been tested in people, is made under inspection and comes with a prescription and a label. A research vial has none of that.'],
      ['Can a research vial replace a GLP-1 medicine?', 'No. The FDA warns about unapproved GLP-1 products, including those falsely labeled “for research purposes”, and has received reports of harm. If you are thinking about a GLP-1 medicine, talk to a licensed clinician. We do not sell anything for use in people.'],
      ['How do you know if something is a peptide?', 'Look at its structure and not its name. If it is a chain of amino acids joined by peptide bonds, it is one. Our <a href="/reference/is-it-a-peptide">list of 13 names</a> gives a yes or no for each.']
    ],
    sources: ['fdaGlp', 'kegg', 'orforglipron', 'protein40'], related: ['/reference/is-it-a-peptide', '/reference/what-is-a-peptide', '/reference/are-peptides-legal']
  },
  {
    path: '/reference/is-nad-a-peptide', since, title: 'Is NAD+ a Peptide? What It Is Instead', heading: 'Is NAD+ a peptide?', card: 'No. Two nucleotides, not amino acids.',
    description: 'NAD+ is not a peptide. It is a coenzyme made of two nucleotides. How its structure differs, why stores list it with peptides, and how a lab checks it.',
    answer: 'No, NAD+ is not a peptide. It is a coenzyme built from two nucleotides joined through their phosphate groups. A peptide is a chain of amino acids, and NAD+ contains none. Stores list it beside peptides because it is sold the same way, as a freeze-dried powder in a vial.',
    sections: ({products}) => {
      const item = products.find(row => row.id === 'nad'), facts = about(item), bpc = about(products.find(row => row.id === 'bpc-157'));
      return [
        ['How does NAD+ differ from a peptide?', table('NAD+ and a peptide compared', ['', 'NAD+', 'A peptide, such as BPC-157'], [['Built from', 'Two nucleotides', 'Amino acids'], ['Joined by', 'A bridge of two phosphate groups', 'Peptide bonds'], ['Residues', 'None', bpc.residues], ['CAS number', facts.cas, bpc.cas], ['Formula', formula(facts.formula), formula(bpc.formula)], ['Average mass', mass(facts.mass) + ' g/mol', mass(bpc.mass) + ' g/mol'], ['Type of compound', 'Dinucleotide, coenzyme', 'Peptide'], ['Read by UV at', '260 nm', '214 to 220 nm']])],
        ['What is NAD+?', 'The letters stand for nicotinamide adenine dinucleotide, and the plus sign marks the oxidized form. One half carries adenine and the other nicotinamide. Cells use it to move electrons from one molecule to another. When it picks up a pair of electrons it becomes NADH, the reduced form.'],
        ['Why is NAD+ sold with peptides?', 'For practical reasons. It is freeze-dried, comes in the same vials, is stored cold and is bought by the same laboratories. That is a shelf in a store and not a chemical family. “NAD+ peptide” is a common search and a wrong name.'],
        ['How does a laboratory check NAD+?', 'With the same instruments and different settings. The adenine ring absorbs at 260 nm, where most peptides are almost invisible. A mass spectrum should show the NAD+ mass and not a peptide sequence. A report that gives a sequence for NAD+ is wrong.'],
        ['How is NAD+ stored?', 'Dry, sealed, dark and at −20 °C. It is less stable in water than most short peptides. Cayman Chemical does not recommend storing a solution in water for more than one day, so make it fresh.'],
        ['What does NAD+ cost?', `In our catalog, ${list(item.variants.map(variant => `${variant.sizeLabel} is ${money(variant.priceUSD)}`))}. See the <a href="/product/nad">NAD+ page</a> for its lab reports and volume prices. It is sold for laboratory research only.`]
      ];
    },
    sources: ['nadPdb', 'nadCayman', 'protein40'], related: ['/product/nad', '/reference/is-it-a-peptide', '/reference/what-is-a-peptide']
  },
  {
    path: '/reference/peptide-vs-protein', since, title: 'Peptide vs. Protein vs. Amino Acid: The Difference', heading: 'Peptide vs. protein', card: 'Length, folding and the 40-residue line.',
    description: 'The difference between a peptide, a protein and an amino acid: length, folding, mass and how each is made, with the 40-residue line the FDA uses.',
    answer: 'The difference is mostly length. An amino acid is a single unit, a peptide is a short chain of them, and a protein is a long chain that usually folds into a fixed shape. US drug law draws the line at 40: a chain of more than 40 amino acids with a defined sequence counts as a protein.',
    sections: ({products}) => {
      const pick = ['ghk-cu', 'bpc-157', 'mots-c', 'll-37'].map(name => products.find(item => item.id === name)), size = item => {const facts = about(item); return facts.residues || facts.free.name.length;};
      return [
        ['How do the three compare?', table('Amino acid, peptide and protein compared', ['', 'Amino acid', 'Peptide', 'Protein'], [['Units', '1', '2 to 40', 'More than 40'], ['Typical mass', '75 to 204 g/mol', 'About 130 to 5,000 g/mol', 'Above about 5,000 g/mol'], ['Shape', 'One small molecule', 'Mostly flexible', 'Usually folded'], ['Made by', 'Fermentation or synthesis', 'Chemical synthesis', 'Living cells'], ['Harmed by heat', 'Rarely', 'Sometimes', 'Often, because it unfolds'], ['Example', 'Glycine', 'BPC-157', 'Hemoglobin']])],
        ['Where is the line between a peptide and a protein?', 'There are several, and they do not agree. The FDA uses more than 40 amino acids. Many textbooks say about 50. Chemists often go by shape and call a chain a protein once it folds into a stable structure. Insulin, with 51 residues in two chains, sits right on the border.'],
        ['What is a polypeptide?', 'One long, unbranched chain of amino acids. Every protein is made of one or more polypeptides. The word says nothing about folding, so a polypeptide is a chain, and a protein is a chain in its working shape.'],
        ['What is an oligopeptide?', 'A short peptide, usually up to about 20 residues. A dipeptide has two, a tripeptide three and a tetrapeptide four.'],
        ['How long are common research peptides?', table('Length of four research peptides', ['Peptide', 'Residues'], pick.map(item => [`<a href="/product/${item.id}">${esc(item.name)}</a>`, size(item)])), 'All four are below the 40-residue line. The <a href="/reference">reference table</a> has every one we sell.'],
        ['Why does the difference matter in a laboratory?', bullets('<strong>Making it.</strong> Peptides are built one residue at a time on resin. Proteins are usually grown in cells.', '<strong>Identifying it.</strong> A mass that fits the sequence goes a long way for a peptide. A protein also needs a check that it is folded.', '<strong>Storing it.</strong> Freezing and thawing can unfold a protein. A short peptide has no fold to lose, but it can still oxidize or break.')]
      ];
    },
    sources: ['protein40', 'synthesis'], related: ['/reference/what-is-a-peptide', '/reference/is-it-a-peptide', '/reference/peptides-vs-steroids']
  },
  {
    path: '/reference/semax-vs-n-acetyl-semax-amidate', since, title: 'Semax vs. N-Acetyl Semax Amidate: The Difference', heading: 'Semax vs. N-acetyl Semax amidate', card: 'Same seven residues, both ends capped.',
    description: 'Semax and N-acetyl Semax amidate share one sequence. The second has both ends capped, which changes its mass, charge and LC-MS signals.',
    answer: 'They have the same seven amino acids, Met-Glu-His-Phe-Pro-Gly-Pro. In N-acetyl Semax amidate both ends of the chain are capped: an acetyl group on the first residue and an amide on the last. That makes it about 41 g/mol heavier and changes its charge. They are two different molecules.',
    sections: ({products}) => {
      const item = products.find(row => row.id === 'semax'), plainForm = about(item).formula, capped = 'C39H54N10O10S';
      const one = [plainForm, capped], line = (label, value) => [label, ...one.map(value)];
      return [
        ['How do they compare?', table('Semax and N-acetyl Semax amidate compared', ['', 'Semax', 'N-acetyl Semax amidate'], [['Sequence', 'MEHFPGP', 'Ac-MEHFPGP-NH<sub>2</sub>'], ['Start of the chain', 'Free amine', 'Acetyl group'], ['End of the chain', 'Free acid', 'Amide'], line('Formula', value => formula(value)), line('Average mass', value => mass(average(value)) + ' g/mol'), line('Exact mass', value => mass(monoisotopic(value), 3)), line('First LC-MS signal', value => `${signal(ions(monoisotopic(value))[0])} ${ions(monoisotopic(value))[0].mz.toFixed(2)}`), ['Sold here', '<a href="/product/semax">Yes</a>', 'No']])],
        ['What do the caps do?', 'They remove the two charges at the ends of the chain. Acetyl takes away the free amine, and the amide takes away the free acid. Enzymes that cut a peptide from its ends need those free groups, so chemists often cap a chain when they want it to last longer in a biological sample. How much that helps has to be measured for each peptide.'],
        ['How can a laboratory tell them apart?', `By mass. The capped form is ${(monoisotopic(capped) - monoisotopic(plainForm)).toFixed(2)} heavier: 42.01 for the acetyl group, less 0.98 for the amide. Any mass spectrometer resolves that. A report for one does not cover the other.`],
        ['What about N-acetyl Semax without the amide?', 'That is a third molecule, with only the first end capped. Names are often shortened in listings, so ask for the measured mass. It settles which of the three is in the vial.'],
        ['Do they store the same way?', 'Yes, as dry powders: sealed, dark and at −20 °C. Both contain methionine, which oxidizes in air, so close an opened vial under nitrogen or argon. See <a href="/reference/how-long-do-peptides-last">how long peptides last</a>.'],
        ['Is either one an approved drug in the US?', 'No. The FDA has not approved Semax or its capped form. We sell <a href="/product/semax">Semax</a> as a laboratory material, not for human or animal use.']
      ];
    },
    sources: ['kost', 'semaxFda', 'synthesis'], related: ['/product/semax', '/reference/semax-vs-selank', '/reference/peptide-calculator']
  }
]});
