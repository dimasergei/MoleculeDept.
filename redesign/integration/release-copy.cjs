'use strict';

// The portable demo keeps its own explanatory copy. Only the integrated
// storefront uses these phrases, where the native PURE cart is available.
const releaseText = new Map([
  // Normalize labels embedded in the original layout archive without changing routes.
  ['Reconstitution Solution', 'Recon'],
  ['Reconstitution solution', 'Recon'],
  ['Recon Solution', 'Recon'],
  [' research | Canadian Research Catalog | PURE', ' Research Materials | PURE'],
  ['Research blends | Canadian Research Catalog | PURE', 'Research Blends by Component | PURE'],
  // ChEBI publishes oxidized NAD under its primary accession, with a literal colon.
  ['https://www.ebi.ac.uk/chebi/CHEBI%3A7422', 'https://www.ebi.ac.uk/chebi/CHEBI:15846'],
  ['© 2026 PURE · Private preview', '© 2026 PURE'],
  ['Which currency does the catalogue show?', 'How do I see the price for a vial size?'],
  ['Catalogue prices in this preview are in US dollars. Each vial size displays its own price.', 'Select a size to see its price and currency. Your cart shows the subtotal for the quantity selected.'],
  ['This preview catalog displays US dollars. On a real order, check the final total, payment currency, delivery charge and taxes at checkout.', 'Compare prices in the same currency. At checkout, confirm the order total, payment currency, delivery charge and taxes.'],
  ['Ce catalogue de démonstration affiche les prix en dollars américains. Pour une commande réelle, vérifiez le montant, la devise de paiement, les frais de livraison et les taxes à la caisse.', 'Comparez les prix dans la même devise. À la caisse, vérifiez le montant total, la devise de paiement, les frais de livraison et les taxes.'],
  ['There is no size-matched supplier record in this preview.', 'We have not published a supplier report for this labelled size.'],
  ['to demo cart', 'to cart'],
  // Supply current carrier information in the archived pages, JSON-LD and
  // guide directory. The original source package is kept intact.
  ['Shipping and pickup', 'Shipping'],
  [' To arrange local service, <a href="/local" data-preview-href="#/locations/waterloo">contact PURE in Waterloo</a> with the item, size and postal code.', ' Enter your address at checkout to see shipping options and rates.'],
  ['Delivery and pickup', 'Shipping across Canada'],
  ['View national shipping and local service.', 'Check shipping options by destination.'],
  ['Ontario delivery and local service', 'Shipping in Ontario'],
  ['Order by parcel or arrange local service in Waterloo Region.', 'Check carrier shipping options for your address in Ontario.'],
  ['Arranged pickup and free local delivery', 'Carrier shipping and order support'],
  ['Prearranged pickup and local delivery', 'Carrier shipping and order support'],
  ['Free local delivery by arrangement', 'Parcel shipping'],
  ['Local delivery by arrangement', 'Parcel shipping'],
  ['Nearby service areas', 'Other shipping destinations'],
  ...['Kitchener','Cambridge'].map(city => [
    'Free local delivery in '+city+' by prior arrangement. PURE confirms the materials and delivery window directly.',
    'Enter your '+city+' shipping address at checkout to compare carrier services and rates before payment.'
  ]),
  ['<dt>Service hours</dt><dd>Daily, 9 a.m.–7 p.m. Eastern</dd>', '<dt>Shipping method</dt><dd>Carrier parcel</dd>'],
  ['<h2>Request local delivery</h2><p>Include your city, postal code, material, strength and preferred time. PURE confirms coverage and availability for your address before payment.</p>', '<h2>Check the shipping address</h2><p>Include the recipient’s name, street address, unit or department, city and postal code. Check the address before submitting your order.</p>'],
  ['<a class="ed-btn ed-ext" href="https://getpurelabs.com/local#local-request" target="_blank" rel="noopener noreferrer">Open local request form <span aria-hidden="true">↗</span></a>', '<a class="ed-btn" href="/shipping-policy">Shipping policy</a>'],
  ['<h2>Pickup in Waterloo</h2><p>For collection instead of delivery, arrange a time with PURE in Waterloo. Wait for the meeting details before travelling.</p>', '<h2>Follow your shipment</h2><p>Processing begins after payment confirmation. Use the tracking number from your shipping confirmation to follow the parcel after dispatch.</p>'],
  ['href="/local" data-preview-href="#/locations/waterloo">View Waterloo pickup', 'href="/track-order">Track an order'],
  ['Browse materials for a local request', 'Browse research materials'],
  ['Research peptide pickup and delivery in Kitchener–Waterloo', 'Research peptide shipping to Kitchener–Waterloo'],
  ['Choose prearranged local service or a parcel shipment to the receiving department in Waterloo Region.', 'Check your shipping address and receiving instructions for a parcel sent to Waterloo Region.'],
  ['Local timing and confirmation', 'Address and tracking'],
  ['Waterloo Region service hours are 9 a.m. to 7 p.m. Eastern each day. Provide the material, quantity and preferred time. PURE confirms the meeting details privately before travel.', 'Check the unit or department, street and postal code at checkout. After dispatch, use the carrier tracking number to follow the parcel.'],
  ['Arrange Waterloo pickup', 'Waterloo shipping'],
  ['Kitchener delivery', 'Kitchener shipping'],
  ['Cambridge delivery', 'Cambridge shipping'],
  ['Local arrangement or campus receiving', 'Campus receiving instructions'],
  ['PURE offers arranged pickup in Waterloo and local delivery in Waterloo, Kitchener and Cambridge. The team confirms timing and location privately. ', ''],
  ['For local service, confirm availability directly before travelling. For campus carrier delivery, provide the department’s receiving instructions and save the waybill.', 'For campus shipments, include the department’s receiving instructions and save the waybill.'],
  ['Arranging a Waterloo Region order', 'Shipping an order to Waterloo Region'],
  ['What to send for collection in Waterloo or local delivery.', 'Check the delivery address, select a shipping service and track your parcel.'],
  ['Find the compound and listed vial size. Local availability is confirmed for your request.', 'Check the compound, vial size and quantity against your order before checkout.'],
  ['Include the material, size, quantity and preferred time. For delivery, include your city and postal code.', 'Enter the recipient’s name, street address, unit or department, city and postal code. Choose a carrier service at checkout.'],
  ['PURE confirms the collection location or delivery window directly. Pickup is arranged in Waterloo. Delivery covers Waterloo, Kitchener and Cambridge.', 'Save the order confirmation. After dispatch, check the carrier tracking number for updates on your parcel.'],
  [' For a local arrangement, confirm the order details directly with PURE.', ''],
  ['<p>In Waterloo Region, arrange collection in Waterloo or request free local delivery in Waterloo, Kitchener or Cambridge. Include your postal code and wait for availability and timing to be confirmed before travelling.</p>', ''],
  ['<a class="ed-btn ed-alt" href="/local" data-preview-href="#/locations/waterloo">Arrange Waterloo service</a>', ''],
  ['<p>Dans la région de Waterloo, la collecte se fait sur rendez-vous à Waterloo. La livraison locale est offerte gratuitement à Waterloo, à Kitchener et à Cambridge. Transmettez votre code postal et attendez la confirmation de la disponibilité et du créneau avant de vous déplacer.</p>', ''],
  ['<a class="ed-btn ed-alt" href="/local" data-preview-href="#/locations/waterloo">Demander le service local (en anglais)</a>', ''],
]);

function polishReleaseCopy(source) {
  for (const [review, integrated] of releaseText) source=source.replaceAll(review, integrated);
  return source;
}

module.exports = {polishReleaseCopy};
