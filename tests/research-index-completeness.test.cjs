'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {publicResourceIndex} = require('../redesign/integration/resource-discovery.cjs');
const origin = 'https://getpurelabs.com';
function record(url, flags = {}) {
  return {url, canonical:url, indexable:true, heading:'Record [review]', description:'Public record', ...flags};
}
const core = ('research-documentation research-glossary research-tools coas testing-process ' +
  'research-documentation/reading-a-coa research-documentation/purity-identity-and-assay ' +
  'research-documentation/report-traceability research-documentation/batch-numbers-and-lot-labels ' +
  'research-documentation/supplier-checklist buying-in-canada fr/guide-achat-canada locations ' +
  'research-use-policy shipping-policy refund-policy privacy-policy about corrections-policy contact')
  .split(' ').map(path => record('/'+path));

test('only published canonical guides and collections appear once in the index', () => {
  const extra = ['/research-library/laboratory-records','/research-documentation/lab-accreditation-and-scope',
    '/research-documentation/reading-research-studies'].map(url => record(url));
  const content = publicResourceIndex([...core, ...extra, ...extra,
    record('/research-library/draft', {indexable:false}),
    record('/research-documentation/alias', {canonical:'/research-documentation'}),
    record('/research-library/x?private'), record('/account'), record('/research-documentation/x/test')
  ], origin);
  for (const {url} of [...core,...extra]) assert.equal(content.split('('+origin+url+')').length, 2, url);
  assert.doesNotMatch(content,/draft|alias|private|account|x\/test/);
  assert.ok(content.indexOf('lab-accreditation-and-scope') < content.indexOf('laboratory-records'));
  assert.equal(publicResourceIndex([...core,...extra], origin), publicResourceIndex([...core,...extra.reverse()], origin));
});
test('unpublished core guides are still rejected', () => {
  assert.throws(()=>publicResourceIndex(core.slice(1),origin), /published canonical/);
});
