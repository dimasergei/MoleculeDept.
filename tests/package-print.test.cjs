'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {catalogInk, packPrint} = require('../nextzy-app/lib/ink.js');
const {formatTitle} = require('../nextzy-app/lib/format-title.ts');
const artwork = require('../scripts/series/art.cjs');
const capsules = require('../nextzy-app/lib/variants/capsules.json');
const sprays = require('../nextzy-app/lib/variants/nasal-sprays.json');
const creams = require('../nextzy-app/lib/variants/creams.json');

// Include the control points, so even the outer hull of a curved stroke has
// to stay within its own line on the cylinder.
function checkLines(print) {
  let bottom = 0;
  for (const path of [print.logo,print.title,print.spec]) {
    const points = path.match(/-?\d+(?:\.\d+)?/g).map(Number);
    const x = points.filter((_,i)=>i%2===0), y = points.filter((_,i)=>i%2===1);
    assert(Math.min(...x)>0 && Math.max(...x)<print.width);
    assert(Math.min(...y)>bottom && Math.max(...y)<print.height);
    bottom = Math.max(...y);
  }
}

test('container labels retain compound and strength, excluding outer pack counts', () => {
  assert.deepEqual(packPrint('bottle','BPC-157 Capsules','60 Caps (500 Mcg Each) / 10 Bottles'),
    {title:'Caps',compound:'BPC-157',amount:'60 Caps 500mcg'});
  assert.deepEqual(packPrint('bottle','KPV Capsules','60 Capsules (500mcg/capsule) / 3 Bottles'),
    {title:'Caps',compound:'KPV',amount:'60 Caps 500mcg'});
  assert.deepEqual(packPrint('bottle','BPC-157 + KPV Capsules','120 Caps (500mcg+500mcg Each) / 1 Bottle'),
    {title:'Caps',compound:'BPC-157 + KPV',amount:'120 Caps 500mcg+500mcg'});
  assert.deepEqual(packPrint('spray','Semax Nasal Spray','30mg / 5 Sprays'),
    {title:'Mist',compound:'Semax',amount:'30mg'});
  assert.deepEqual(packPrint('spray','CJC-1295 + Ipamorelin Nasal Spray','5mg+5mg (83mcg+83mcg/spray) / 1 Spray'),
    {title:'Mist',compound:'CJC-1295 + Ipamorelin',amount:'5mg+5mg'});
  assert.equal(packPrint('bottle','Vitamin B12','10 mL / 1 Bottle'),null);
});

test('every capsule and atomizer variant produces a complete, stable family label', () => {
  for (const [shape,rows] of [['bottle',capsules],['spray',sprays]]) {
    const titles = new Set();
    for (const {name,variants} of rows) {
      const sizes = new Map();
      for (const selection of variants) {
        const {title,compound,amount} = packPrint(shape,name,selection);
        assert.equal(title,shape==='bottle'?'Caps':'Mist');
        assert.doesNotMatch(compound,/capsules?|nasal spray/i);
        assert.match(amount,shape==='bottle'?/^\d+ Caps \d+mc?g(?:\+\d+mc?g)*$/:/^\d+mc?g(?:\+\d+mc?g)*$/);
        const print = catalogInk(shape,name,selection);
        checkLines(print);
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

test('Veil and Veil⁸ print the same base word with a raised 8 only for Snap-8', () => {
  for (const {name,variants} of creams) {
    const snap = name.includes('Snap-8');
    const title = formatTitle(name);
    assert.equal(title,snap?'Veil⁸':'Veil');
    for (const variant of variants) {
      const amount = variant.split(' / ')[0].replace('ml',' mL');
      const print = catalogInk('jar',name,amount);
      checkLines(print);
      assert.equal(print.logo.match(/M/g).length,3);
      assert.deepEqual(print,catalogInk('jar',title,amount));
      const base = catalogInk('jar','Veil',amount);
      assert(print.title.startsWith(base.title));
      assert.equal(print.title.length>base.title.length,snap);
      assert.equal(print.spec,base.spec);
    }
  }
});

test('the photographed home tiles use the current family ink and icon', () => {
  assert.deepEqual([...artwork.nasal.matchAll(/data-print="([^"]+)"/g)].map(m=>m[1]),['Mist','Semax','30mg']);
  assert.match(artwork.nasal,/class="packaging-mark".*<use href="#PureMark"/);
  assert.match(artwork.blend,/aria-label="Play Stack video"/);
  for (const [art,shape,name,size] of [
    ['caps','bottle','BPC-157 Capsules','60 Caps 500mcg'],
    ['caps','bottle','KPV Capsules','60 Caps 500mcg'],
    ['cream','jar','Veil','30 mL'],
    ['cream','jar','Veil⁸','60 mL']
  ]) {
    const print = catalogInk(shape,name,size);
    assert(artwork[art].includes(print.logo+print.title+print.spec));
  }
});
