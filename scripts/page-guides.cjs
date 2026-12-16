'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

// Keep editorial content separate from the live lists, prices and form fields.
const guides = {
  'collections/cellular-ageing-research': [
    'How to tell similar listings apart',
    'Epithalon and SS-31 both appear in 10 mg and 50 mg sizes. Both descriptions mention a tetrapeptide, which means the chain contains four amino acids. Those details leave two possible matches. Use the complete material name when searching the <a href="/coas">supplier reports</a>.',
    'NAD+ and glutathione both appear under redox research. The catalogue spells out NAD+ as nicotinamide adenine dinucleotide. Look for that full name if the document uses a different abbreviation. Keep the material name and the mass on the same line in your purchasing record.',
    'For MOTS-C, the listing offers three sizes. Check the selected size again when comparing a quotation with a previous order. The <a href="/research-documentation/report-traceability">report traceability guide</a> explains how to follow a sample reference back to its lot.'
  ],
  'collections/digital-gifts': [
    'How to send and claim a digital gift card',
    'On the <a href="/gift-cards">gift card page</a>, choose an amount and select “Send as a gift” or “For myself”. For a gift, confirm the recipient’s email address with them first. They’ll need to verify that same address to claim the credit.',
    'Check the preferred date carefully. Gift dates use UTC, so the calendar day may change earlier than it does in your time zone. If the page offers an availability inquiry, sending the inquiry doesn’t complete a purchase.',
    'Once PURE confirms payment and the selected date arrives, the recipient can sign in and open “View or claim a gift card”. Claiming adds the amount to their store credit. They can spend part of it at an eligible checkout and keep the balance for later.',
    'If the message is missing, check the scheduled date and the recipient address on the confirmation. Ask the recipient to check their junk folder. If you need help, send <a href="/customer-care">customer care</a> the order number without forwarding a claim code.'
  ],
  'collections/featured-compounds': [
    'Reading the sizes on featured listings',
    'The size selector can show a single amount or a pair of amounts. Ipamorelin and CJC/Ipamorelin illustrate the difference. The first listing offers a choice of sizes for one material. The second lists 10 mg of each component in one premixed vial. Keep both amounts together when you copy that entry into a purchase request.',
    'KLOW uses another convention. The 80 mg label gives the combined amount for a four-component blend. To check the amount of an individual component, open the product record and review the breakdown. Dividing the total into four equal parts would assume that each component contributes the same amount.',
    'See the <a href="/research-documentation/single-materials-and-blends">guide to single materials and blends</a> for more examples. When you look up the supplier paperwork, search for the full name on the vial. A document for an individual component alone can’t identify the finished blend.'
  ],
  'collections/solution-formats': [
    'How to compare the two sizes',
    'For a price per millilitre, divide the price of one vial by its labelled volume. Divide by 3 for the smaller vial and by 10 for the larger one. Compare prices in the same currency and list shipping separately.',
    'Record the number of vials alongside the volume per vial. Three 3 mL vials add up to 9 mL, so that order contains one millilitre less than a single 10 mL vial.'
  ],
  'collections/tb500-identity': [
    'Check which sample the report covers',
    'Copy the lot number exactly as it appears on the vial, including any letters and leading zeros. Match it to the sample details on the supplier report. A matching product name and vial size alone can’t identify a batch.',
    'If the numbers differ, keep both references and <a href="/contact">ask PURE about the discrepancy</a>. Include the size you selected and the report number so the team can check the specific record.'
  ],
  contact: [
    'What to include in your request',
    'For a delivery question, include the order number, the email you used at checkout and the last tracking update you saw. If the parcel arrived with an item missing, list what you ordered and what you received, including the size and quantity of each item.',
    'For a document request, start with the <a href="/coas">certificate library</a>. If you can’t match a report to your label, send the product name, size and lot number exactly as printed. Include the report number if you found a possible match.',
    'For a <a href="/programmes/wholesale-brief">wholesale enquiry</a>, list each size on a separate line and add the destination postal code. Leave passwords, verification codes and payment card details out of your message.'
  ],
  locations: [
    'Planning a delivery to a Canadian laboratory',
    'Start with the address where a carrier can hand over the parcel. If your institution uses a central receiving desk, ask the desk which street address and department details to put on the label. Your billing office may have a different address.',
    'Use the <a href="/service-directory">receiving directory</a> for campus and mailroom guidance in other Canadian cities. If your city has no guide, enter the full destination at checkout to see which services the carrier offers for that postal code.',
    'When planning around a deadline, allow time for order processing and any transfer from the receiving desk to your laboratory. See <a href="/research-documentation/dispatch-vs-delivery">how dispatch and delivery dates differ</a>.'
  ],
  'locations/ontario': [
    'Which Ontario delivery guide should I use?',
    'For a street address in Waterloo Region, choose the city on the recipient’s mailing address. If a university receives parcels for several departments, check the <a href="/delivery/ontario/kitchener-waterloo">Kitchener–Waterloo campus guide</a> before entering a building or room number.',
    'The <a href="/service-directory">receiving directory</a> also covers destinations in Toronto, Mississauga, Hamilton, London, Kingston and Ottawa. Pick the guide for the site that will receive the parcel, even if the person placing the order is based in another city.',
    'If the institution has more than one campus, confirm the receiving address and postal code together. Ask whether the mailroom needs a department name or an internal reference to route the parcel.'
  ],
  'locations/ontario/cambridge': [
    'When the parcel goes to a receiving desk',
    'Ask the Cambridge recipient which entrance accepts courier deliveries. Some sites use a different street address for receiving than the one on the company letterhead. Check the postal code against that entrance and include the name the desk will recognise.',
    'Once the carrier marks the parcel as delivered, share the tracking number and delivery time with the desk so staff can check their receiving log.'
  ],
  'locations/ontario/kitchener': [
    'Ordering for a Kitchener campus',
    'If your department works across Kitchener and Waterloo, check the <a href="/delivery/ontario/kitchener-waterloo">campus receiving instructions</a> for the building that will accept the parcel. Ask the recipient whether couriers go directly to that building or to a central mailroom.',
    'Confirm the mailing city and postal code for that delivery point before comparing services. If a mailroom handles the final handoff, include the department and room number for internal routing.'
  ],
  memberships: [
    'How to compare PURE WHITE and PURE BLACK',
    'Use a recent order as an example. Check which items qualify for each plan’s discount, then compare the savings on those items with the membership fee. For a fair comparison, use the same currency and the same period for both plans.',
    'If you order only a few times a year, compare the annual fee with the cost of monthly access for the months you expect to order. Review the <a href="/membership-terms">membership terms</a> for the conditions on credits and shipping benefits.',
    'Membership checkout is separate from your product order. Once PURE confirms the membership payment, return to your saved cart using the same account. Check the eligible benefits in your order summary before paying for the products.'
  ],
  'payment-options': [
    'Checking your payment before submitting an order',
    'Start with the order summary at checkout. Match each product and quantity to your cart, then check the shipping charge, any taxes and the currency beside the final total. If you change your delivery address, review the updated total before choosing a payment method.',
    'If the option you expected is missing, check that you’ve entered the full delivery address. Use the choices that appear for your order at checkout.',
    'If a payment appears to have gone through but you haven’t received confirmation, check your email before trying again. <a href="/contact">Contact PURE</a> with your checkout email, the approximate time of the attempt and any order reference. Keep card numbers and verification codes private.'
  ],
  'programmes/partner-enrolment': [
    'Keeping track of your referral codes',
    'If you use separate codes for a newsletter and a website, record which code belongs to each channel. Save a copy of the link and the date you first shared it. This gives you a reference when you review an invoice in the dashboard.',
    'Before publishing, check that the disclosure appears alongside the link and review the <a href="/partner-terms">current partner agreement</a> for the rules on eligible referrals.'
  ],
  'programmes/volume-estimate': [
    'Example with two strengths',
    'Suppose your request includes six vials of one strength and four of another strength of the same compound. Enter 6 in the first field and 4 in the second. The combined count is ten vials, which reaches the first bulk tier.',
    'The price per vial can still differ between strengths. In the <a href="/volume-pricing">bulk order builder</a>, multiply each discounted unit price by its own quantity, then add the two line totals. If you also need a different compound, run a separate estimate for it.',
    'To compare two estimates, keep the quantity of each strength visible beside its unit price. An average across all ten vials can hide a change in the mix. Check the currency and the date of each estimate before you compare the totals.'
  ],
  'programmes/wholesale-brief': [
    'What to attach to the request',
    'If your purchasing team needs a specific supplier report, include the document number and the lot it covers. Note which line of the request it belongs to. For two sizes with separate reports, keep each reference beside the corresponding size.',
    'For a campus delivery, use the <a href="/service-directory">receiving directory</a> to check the shipping address and include the name of the department accepting the parcel.'
  ],
  'service-directory': [
    'Using the directory for a purchase request',
    'Start with the destination city and match the institution and campus to your recipient. Check which building accepts courier shipments and who handles the final handoff. If the guide lists several receiving points, confirm the correct one with your department.',
    'Put that address in your <a href="/programmes/wholesale-brief">purchasing brief</a> alongside the contact who can answer delivery questions. For a shipment going to a different site, check the <a href="/locations">delivery areas</a> and confirm the address at checkout.'
  ],
  'skin-research': [
    'Reading copper peptide and blend labels',
    'GHK-Cu and AHK-Cu share the same two size options, 50 mg and 100 mg. Their names differ by one letter because one amino acid differs. Keep the full name, including the copper suffix, when you look up the supplier report. A search by size alone can return both products.',
    'Glow combines three components in a 70 mg vial. KLOW combines four in an 80 mg vial. These figures describe the total for each blend. The <a href="/research-documentation/glow-vs-klow">Glow and KLOW comparison</a> walks through the component lists so you can match the label to the right record.',
    'For Snap8, the catalogue also uses the name acetyl octapeptide-3. When a document uses the longer name, check the lot reference against the vial before filing it with your order.',
    'A product name can also appear on different formats. The GHK-Cu cream listings give a jar volume in millilitres, while the vial listings give a mass in milligrams. Include the format and unit when you request a document so the two records stay separate.'
  ],
  support: [
    'Which reference do I need?',
    'For an order update, use the order reference from your confirmation email. After dispatch, the carrier’s tracking number identifies the parcel. If the tracking page shows delivery to a shared receiving desk, ask the desk to check its log for that number.',
    'For a <a href="/coas">lab report</a>, look for the lot or batch number on the product label. If you need help finding it, the <a href="/research-documentation/batch-numbers-and-lot-labels">lot label guide</a> explains which details to copy.'
  ]
};

const nativeFiles = {
  contact: 'contact.html',
  memberships: 'memberships.html'
};

function addGuide(doc, route, [heading, ...paragraphs]) {
  const main = doc.querySelector('main');
  if (!main) throw Error('Missing main on /' + route);
  const guide = doc.createElement('section');
  guide.dataset.pageGuide = route;
  const title = doc.createElement('h2');
  title.textContent = heading;
  guide.append(title);
  for (const copy of paragraphs) {
    const paragraph = doc.createElement('p');
    paragraph.innerHTML = copy;
    guide.append(paragraph);
  }

  // Both native clients replace #ap-main. Contact preserves its reference
  // node on refresh. Give the membership comparison its own mount inside main.
  if (route === 'contact') guide.setAttribute('data-workspace-reference', '');
  if (route === 'memberships' && main.id === 'ap-main') {
    const mount = doc.createElement('div');
    mount.id = main.id;
    mount.tabIndex = -1;
    main.removeAttribute('id');
    mount.append(...main.childNodes);
    main.append(mount);
  }
  const current = main.querySelector('[data-page-guide]');
  if (current) current.replaceWith(guide);
  else main.append(guide);
}

function publish(destination) {
  for (const [route, copy] of Object.entries(guides)) {
    const file = path.join(destination, nativeFiles[route] || path.join('__pure_design', 'pages', route, 'index.html'));
    const original = fs.readFileSync(file, 'utf8');
    const dom = new JSDOM(original);
    try {
      addGuide(dom.window.document, route, copy);
      const html = dom.serialize();
      if (html !== original) fs.writeFileSync(file, html);
    } finally { dom.window.close(); }
  }
}

module.exports = { publish };
