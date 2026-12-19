'use strict';

const usGuide = '/buying-in-the-united-states';
const caGuide = '/buying-in-canada';
const frGuide = '/fr/guide-achat-canada';
const buyingGuides = {'en-US': usGuide, 'en-CA': caGuide, 'fr-CA': frGuide};
const carrierPairs = [
  {'en-CA': '/delivery/quebec', 'fr-CA': '/fr/livraison/quebec'},
  {'en-CA': '/delivery/quebec/montreal', 'fr-CA': '/fr/livraison/montreal'},
  {'en-CA': '/delivery/quebec/quebec-city', 'fr-CA': '/fr/livraison/ville-de-quebec'}
];
// A Canadian citation alone does not make a scientific explanation a regional page.
// These guides answer a Canadian regulatory, shipping, or labelling question.
const canadianArticles = new Set([
  'waterloo-orders', 'dispatch-vs-delivery', 'read-cosmetic-ingredient-lists',
  'customs-documents-research-materials', 'whmis-reading-peptide-hazards',
  'comparing-domestic-and-imported-supply', 'classifying-canadian-cosmetic-claims',
  'import-eligibility-for-peptide-products', 'peptide-tariff-classification-canada',
  'canadian-cosmetic-notification-record', 'canadian-finished-cosmetic-label-review',
  'checking-canada-cosmetic-ingredient-hotlist', 'biosimilar-status-and-research-peptides',
  'canadian-peptide-patent-records', 'ingredient-declarations-for-peptide-cosmetics',
  'reading-a-copper-peptide-serum-label', 'checking-peptide-product-status-in-canada'
]);

function languageForRoute(route) {
  if (route.startsWith('/fr/')) return 'fr-CA';
  if (route === caGuide || route === '/local' || route === '/service-directory' || /^\/(locations|ca)(\/|$)/.test(route) || /^\/delivery\/(quebec)(\/|$)/.test(route)) return 'en-CA';
  if (route.startsWith('/research-documentation/') && canadianArticles.has(route.split('/').at(-1))) return 'en-CA';
  return 'en-US';
}

function equivalents(route, published) {
  const product = /^\/(?:ca\/)?product\/([a-z0-9-]+)$/.exec(route);
  const cluster = product
    ? {'en-US': '/product/' + product[1], 'en-CA': '/ca/product/' + product[1]}
    : [buyingGuides, ...carrierPairs].find(group => Object.values(group).includes(route));
  return cluster && Object.values(cluster).every(path => published.has(path)) ? cluster : {};
}

module.exports = {usGuide, caGuide, frGuide, buyingGuides, languageForRoute, equivalents};
