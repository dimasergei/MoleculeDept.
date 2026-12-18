'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const lab = require('../laboratory-calculations.js');

function approximately(actual, expected, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * tolerance, `${actual} differs from ${expected}`);
}
function fails(fn, field, code) {
  assert.throws(fn, error => error instanceof lab.CalculationError && (!field || error.field === field) && (!code || error.code === code));
}
const concentration = extra => ({ mass: '4', massUnit: 'mg', volume: '20', volumeUnit: 'mL', outputUnit: 'mg/mL', ...extra });
const molar = extra => ({ mass: '18.0156', massUnit: 'g', volume: '1', volumeUnit: 'L', molarMass: '180.156', outputUnit: 'M', ...extra });
const dilution = extra => ({ stockConcentration: '20', targetConcentration: '2', concentrationUnit: 'mg/mL', finalVolume: '50', volumeUnit: 'mL', ...extra });

test('mass conversions match SI decimal prefix examples and retain the chosen dimension', () => {
  for (const [value, fromUnit, toUnit, expected] of [
    [1, 'g', 'mg', 1000], [0.125, 'mg', 'ug', 125], [3000, 'ng', 'ug', 3], [1250000, 'ug', 'g', 1.25]
  ]) approximately(lab.convertUnits({ dimension: 'mass', value, fromUnit, toUnit }).value, expected);
  fails(() => lab.convertUnits({ dimension: 'mass', value: 1, fromUnit: 'mg', toUnit: 'mL' }), 'toUnit', 'invalid-unit');
  fails(() => lab.convertUnits({ dimension: 'volume', value: 1, fromUnit: 'mg', toUnit: 'mL' }), 'fromUnit', 'invalid-unit');
});

test('volume conversions match litre prefix examples', () => {
  for (const [value, fromUnit, toUnit, expected] of [
    [1, 'L', 'mL', 1000], [250, 'uL', 'mL', 0.25], [1.25, 'mL', 'uL', 1250], [250000, 'uL', 'L', 0.25]
  ]) approximately(lab.convertUnits({ dimension: 'volume', value, fromUnit, toUnit }).value, expected);
});

test('zero is a valid unit conversion but a tiny nonzero string is not silently changed to zero', () => {
  assert.equal(lab.convertUnits({ dimension: 'mass', value: '0.000e10', fromUnit: 'mg', toUnit: 'ng' }).value, 0);
  assert.equal(lab.convertUnits({ dimension: 'mass', value: -0, fromUnit: 'mg', toUnit: 'ng' }).value, 0);
  fails(() => lab.convertUnits({ dimension: 'mass', value: '1e-1000', fromUnit: 'mg', toUnit: 'ng' }), 'value', 'number-range');
});

test('unit conversion rejects invalid dimensions and prototype names', () => {
  for (const dimension of ['massConcentration', 'constructor', '__proto__', '', null]) {
    fails(() => lab.convertUnits({ dimension, value: 1, fromUnit: 'g', toUnit: 'mg' }), 'dimension', 'invalid-dimension');
  }
  for (const fromUnit of ['constructor', '__proto__', 'kg', 'MG', null]) {
    fails(() => lab.convertUnits({ dimension: 'mass', value: 1, fromUnit, toUnit: 'mg' }), 'fromUnit', 'invalid-unit');
  }
});

test('blank, malformed, nonnumeric and nonfinite values are rejected', () => {
  for (const value of ['', ' ', '\n', '1,000', '0x10', '10mg', '1/2', '<b>1</b>', 'Infinity', '1e309', NaN, Infinity, -Infinity, null, true, [], {}, undefined]) {
    fails(() => lab.convertUnits({ dimension: 'mass', value, fromUnit: 'g', toUnit: 'mg' }), 'value');
  }
  fails(() => lab.convertUnits({ dimension: 'mass', value: -2, fromUnit: 'g', toUnit: 'mg' }), 'value');
});

test('scientific notation and ordinary decimal syntax work without a locale-dependent parser', () => {
  approximately(lab.convertUnits({ dimension: 'mass', value: ' 2.5e-3 ', fromUnit: 'g', toUnit: 'mg' }).value, 2.5);
  approximately(lab.convertUnits({ dimension: 'volume', value: '+.5', fromUnit: 'L', toUnit: 'mL' }).value, 500);
});

test('conversion overflow and underflow return errors rather than Infinity or zero', () => {
  fails(() => lab.convertUnits({ dimension: 'mass', value: Number.MAX_VALUE, fromUnit: 'g', toUnit: 'ng' }), null, 'result-range');
  fails(() => lab.convertUnits({ dimension: 'mass', value: Number.MIN_VALUE, fromUnit: 'ng', toUnit: 'g' }), null, 'result-range');
  assert.equal(lab.convertUnits({ dimension: 'mass', value: Number.MAX_VALUE, fromUnit: 'g', toUnit: 'g' }).value, Number.MAX_VALUE);
});

test('mass concentration uses final solution volume and converts output units', () => {
  approximately(lab.massConcentration(concentration()).value, 0.2);
  approximately(lab.massConcentration(concentration({ outputUnit: 'ug/mL' })).value, 200);
  approximately(lab.massConcentration(concentration({ outputUnit: 'mg/L' })).value, 200);
  approximately(lab.massConcentration(concentration({ outputUnit: 'g/L' })).value, 0.2);
  approximately(lab.massConcentration(concentration({ mass: 250, massUnit: 'ug', volume: 2.5, outputUnit: 'ug/mL' })).value, 100);
  assert.match(lab.massConcentration(concentration()).note, /final solution volume/);
});

test('concentration ratios avoid unnecessary intermediate underflow and overflow', () => {
  approximately(lab.massConcentration(concentration({ mass: '1e-300', massUnit: 'ng', volume: '1e-300', volumeUnit: 'uL', outputUnit: 'g/L' })).value, 0.001);
  approximately(lab.molarConcentration(molar({ mass: '1e300', molarMass: '1e300', volume: '1e300' })).value, 1e-300);
});

test('mass concentration rejects zero or negative quantities and incompatible output units', () => {
  for (const field of ['mass', 'volume']) {
    for (const value of [0, -1, ' ', 'not a number']) fails(() => lab.massConcentration(concentration({ [field]: value })), field);
  }
  fails(() => lab.massConcentration(concentration({ outputUnit: 'M' })), 'outputUnit', 'invalid-unit');
  fails(() => lab.massConcentration(concentration({ volumeUnit: 'mg' })), 'volumeUnit', 'invalid-unit');
});

test('molar concentration uses molar mass and final volume with correct milli/micro/nano scaling', () => {
  approximately(lab.molarConcentration(molar()).value, 0.1);
  approximately(lab.molarConcentration(molar({ outputUnit: 'mM' })).value, 100);
  approximately(lab.molarConcentration(molar({ outputUnit: 'uM' })).value, 100000);
  approximately(lab.molarConcentration(molar({ outputUnit: 'nM' })).value, 100000000);
  approximately(lab.molarConcentration(molar({ mass: 2, massUnit: 'ug', volume: 100, volumeUnit: 'uL', molarMass: 1000, outputUnit: 'uM' })).value, 20);
  assert.match(lab.molarConcentration(molar()).note, /exact chemical form/);
});

test('molar concentration does not accept missing, zero, negative or unit-appended molar masses', () => {
  for (const value of [undefined, '', 0, -500, '500 g/mol', Infinity]) fails(() => lab.molarConcentration(molar({ molarMass: value })), 'molarMass');
  fails(() => lab.molarConcentration(molar({ outputUnit: 'mg/mL' })), 'outputUnit', 'invalid-unit');
});

test('single-step dilution returns stock and diluent volumes with conserved final volume', () => {
  const answer = lab.dilution(dilution());
  approximately(answer.stockVolume, 5);
  approximately(answer.diluentVolume, 45);
  approximately(answer.stockVolume + answer.diluentVolume, 50);
  approximately(20 * answer.stockVolume, 2 * answer.finalVolume);
  const micro = lab.dilution(dilution({ stockConcentration: 100, targetConcentration: 5, concentrationUnit: 'mM', finalVolume: 100, volumeUnit: 'uL' }));
  approximately(micro.stockVolume, 5);
  approximately(micro.diluentVolume, 95);
  assert.equal(micro.unit, 'µL');
  assert.match(answer.note, /additive volumes/);
});

test('identical target and stock concentration means no dilution', () => {
  const answer = lab.dilution(dilution({ targetConcentration: 20 }));
  assert.equal(answer.stockVolume, 50);
  assert.equal(answer.diluentVolume, 0);
});

test('an unreachable stronger target and zero/negative dilution inputs are rejected', () => {
  fails(() => lab.dilution(dilution({ targetConcentration: 21 })), 'targetConcentration', 'impossible-dilution');
  for (const field of ['stockConcentration', 'targetConcentration', 'finalVolume']) {
    for (const value of [0, -1]) fails(() => lab.dilution(dilution({ [field]: value })), field);
  }
  fails(() => lab.dilution(dilution({ concentrationUnit: 'mg' })), 'concentrationUnit', 'invalid-unit');
});

test('extreme dilution results are checked and close unequal concentrations never imply a zero diluent', () => {
  fails(() => lab.dilution(dilution({ stockConcentration: '1e308', targetConcentration: '1e-300', finalVolume: '1e-300' })), null, 'result-range');
  const answer = lab.dilution(dilution({ stockConcentration: '1e300', targetConcentration: '1e-300', finalVolume: '1e300' }));
  approximately(answer.stockVolume, 1e-300);
  approximately(answer.diluentVolume, 1e300);
  const close = lab.dilution(dilution({ stockConcentration: 1, targetConcentration: 0.999999999999, finalVolume: 1 }));
  assert.ok(close.stockVolume < close.finalVolume);
  assert.ok(close.diluentVolume > 0);
});

test('display formatting uses up to 12 significant digits and preserves tiny nonzero values', () => {
  assert.equal(lab.formatNumber(1 / 3), '0.333333333333');
  assert.equal(lab.formatNumber(0), '0');
  assert.notEqual(Number(lab.formatNumber(Number.MIN_VALUE)), 0);
  assert.equal(lab.formatNumber(1000), '1000');
  fails(() => lab.formatNumber(Infinity), null, 'result-range');
});

test('average peptide mass uses residue weights and one pair of free termini per chain', () => {
  const calculate = sequence => lab.peptideMolecularWeight({sequence});
  assert.equal(calculate('G').value, 75.0666);
  for (const sequence of ['GA', 'AG', 'g a', 'G\n\tA']) {
    const result = calculate(sequence);
    assert.equal(result.value, 146.1445);
    assert.equal(result.unit, 'g/mol');
    assert.match(result.note, /free termini/);
  }
  assert.equal(calculate('I').value, calculate('L').value);
  assert.equal(calculate('G'.repeat(500)).value, 28543.6653);
  for (const value of [undefined, '', ' ', 'B', 'Z', 'X', 'J', 'U', 'O', 'Aγ', 'Gly-Ala', 'G(A)', 'GA-NH2', 'G'.repeat(501), ' '.repeat(2001)]) {
    fails(() => calculate(value), 'sequence');
  }
});

const serial = extra => ({
  stockConcentration: 16, concentrationUnit: 'mg/L', stockVolume: 5, transferVolume: 2,
  finalVolume: 8, volumeUnit: 'mL', stages: 3, ...extra
});

test('fixed serial dilutions conserve total volume and solute across every retained portion', () => {
  const result = lab.serialDilution(serial());
  assert.equal(result.stockRemaining, 3);
  assert.deepEqual(result.rows.map(r => [r.factor, r.concentration, r.transfer, r.diluent, r.remaining]), [
    [4, 4, 2, 6, 6], [16, 1, 2, 6, 6], [64, 0.25, 2, 6, 8]
  ]);
  for (const [transfer, finalVolume, stages] of [[1, 3, 10], [0.3, 1.7, 24], [1, 11, 1]]) {
    const value = lab.serialDilution(serial({transferVolume: transfer, finalVolume, stages}));
    const total = value.rows.reduce((sum, r) => sum + r.remaining, value.stockRemaining);
    approximately(total, 5 + stages * (finalVolume - transfer));
    const solute = value.rows.reduce((sum, r) => sum + r.remaining * r.concentration, value.stockRemaining * 16);
    approximately(solute, 5 * 16);
    assert.equal(value.rows.at(-1).remaining, finalVolume);
  }
});

test('serial calculations reject incompatible dimensions, impossible quantities and nonrepresentable factors', () => {
  for (const [key, values] of Object.entries({
    stockConcentration: [0, NaN, '1e1000'], concentrationUnit: ['g', 'mL'], stockVolume: [0, 1],
    transferVolume: [0, 8, 9], finalVolume: [0, 1], volumeUnit: ['M', 'mg'], stages: [0, -1, 2.5, 25, Infinity]
  })) {
    for (const bad of values) assert.throws(() => lab.serialDilution(serial({[key]: bad})), lab.CalculationError);
  }
  assert.throws(() => lab.serialDilution(serial({transferVolume: 1e-200, finalVolume: 1, stages: 3})), {code:'result-range'});
  assert.throws(() => lab.serialDilution(serial({stockConcentration:'1e-300', transferVolume: 1, finalVolume:1e20, stages:2})), {code:'result-range'});
  const one = lab.serialDilution(serial({stockVolume:2, stages:1}));
  assert.equal(one.stockRemaining, 0);
  assert.equal(one.rows[0].remaining, 8);
});

test('equivalent mass concentrations give the same molarity in every output unit', () => {
  const reference = {mass: 2, massUnit: 'ug/mL', molarMass: 500, outputUnit: 'uM'};
  for (const [massUnit, mass] of Object.entries({'ug/mL': 2, 'ng/mL': 2000, 'mg/L': 2, 'mg/mL': 0.002, 'g/L': 0.002})) {
    approximately(lab.massConcentration({mass: 2, massUnit: 'ug', volume: 1, volumeUnit: 'mL', outputUnit: massUnit}).value, mass);
    for (const [outputUnit, expected] of Object.entries({M: 0.000004, mM: 0.004, uM: 4, nM: 4000})) {
      const result = lab.molarConcentration({...reference, mass, massUnit, outputUnit});
      approximately(result.value, expected);
      assert.ok(result.equation.includes(lab.units.massConcentration[massUnit].label));
    }
  }
  approximately(lab.molarConcentration({...reference, mass: '1e306', molarMass: '1e306'}).value, 1000);
  for (const extra of [{volume: 1}, {volumeUnit: 'mL'}, {massUnit: 'constructor'}, {massUnit: 'Mg/mL'}])
    fails(() => lab.molarConcentration({...reference, ...extra}), 'massUnit');
  for (const mass of [0, -1, '2 mg/L', '1e-400', Infinity]) fails(() => lab.molarConcentration({...reference, mass}), 'mass');
});

test('each published molar validation case is reproducible from the CSV input', () => {
  const csv = require('node:fs').readFileSync(require.resolve('../downloads/research/calculator-validation.csv'), 'utf8');
  const cases = csv.trim().split(/\r?\n/).filter(row => row.startsWith('Molar Concentration Calculator,'));
  assert.equal(cases.length, 6);
  for (const row of cases) {
    const fields = row.split(',');
    assert.equal(fields.length, 6);
    const [, , input, expected, outputUnit] = fields;
    const [mass, massUnit, at, molarMass, basis] = input.split(' ');
    assert.deepEqual([at, basis], ['at', 'g/mol']);
    approximately(lab.molarConcentration({mass, massUnit, molarMass, outputUnit}).value, Number(expected));
  }
});
