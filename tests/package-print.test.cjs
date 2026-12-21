'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {catalogInk, packPrint} = require('../nextzy-app/lib/ink.js');
const capsules = require('../nextzy-app/lib/variants/capsules.json');
const sprays = require('../nextzy-app/lib/variants/nasal-sprays.json');

test('container labels retain compound and strength, excluding outer pack counts', () => {
  assert.deepEqual(packPrint('bottle','BPC-157 Capsules','60 Caps (500 Mcg Each) / 10 Bottles'),
    {title:'BioCaps',compound:'BPC-157',amount:'60 Caps 500mcg'});
  assert.deepEqual(packPrint('bottle','KPV Capsules','60 Capsules (500mcg/capsule) / 3 Bottles'),
    {title:'BioCaps',compound:'KPV',amount:'60 Caps 500mcg'});
  assert.deepEqual(packPrint('bottle','BPC-157 + KPV Capsules','120 Caps (500mcg+500mcg Each) / 1 Bottle'),
    {title:'BioCaps',compound:'BPC-157 + KPV',amount:'120 Caps 500mcg+500mcg'});
  assert.deepEqual(packPrint('spray','Semax Nasal Spray','30mg / 5 Sprays'),
    {title:'NeuroMist',compound:'Semax',amount:'30mg'});
  assert.deepEqual(packPrint('spray','CJC-1295 + Ipamorelin Nasal Spray','5mg+5mg (83mcg+83mcg/spray) / 1 Spray'),
    {title:'NeuroMist',compound:'CJC-1295 + Ipamorelin',amount:'5mg+5mg'});
  assert.equal(packPrint('bottle','Vitamin B12','10 mL / 1 Bottle'),null);
});

test('every capsule and atomizer variant produces a complete, stable family label', () => {
  for (const [shape,rows] of [['bottle',capsules],['spray',sprays]]) {
    const titles = new Set();
    for (const {name,variants} of rows) {
      const sizes = new Map();
      for (const selection of variants) {
        const {compound,amount} = packPrint(shape,name,selection);
        assert.doesNotMatch(compound,/capsules?|nasal spray/i);
        assert.match(amount,shape==='bottle'?/^\d+ Caps \d+mc?g(?:\+\d+mc?g)*$/:/^\d+mc?g(?:\+\d+mc?g)*$/);
        const print = catalogInk(shape,name,selection);
        assert.equal(print.logo.match(/M/g).length,3);
        assert.match(print.spec,/^[MLQZ0-9 .-]+$/);
        titles.add(print.title);
        if (sizes.has(amount)) assert.equal(print.spec,sizes.get(amount));
        sizes.set(amount,print.spec);
      }
      assert.equal(new Set(sizes.values()).size,sizes.size);
    }
    assert.equal(titles.size,1);
  }
});
