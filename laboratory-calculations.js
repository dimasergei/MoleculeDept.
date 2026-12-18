/* Laboratory measurement arithmetic. No clinical amounts, product presets or data collection. */
(function(root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PureLabCalculations = api;
})(typeof globalThis === 'object' ? globalThis : this, function() {
  'use strict';

  const freezeUnits = entries => Object.freeze(Object.fromEntries(entries.map(([key, label, exponent]) => [key, Object.freeze({ label, exponent })])));
  const units = Object.freeze({
    mass: freezeUnits([['g', 'g', 0], ['mg', 'mg', -3], ['ug', 'µg', -6], ['ng', 'ng', -9]]),
    volume: freezeUnits([['L', 'L', 0], ['mL', 'mL', -3], ['uL', 'µL', -6]]),
    massConcentration: freezeUnits([['g/L', 'g/L', 0], ['mg/mL', 'mg/mL', 0], ['ug/mL', 'µg/mL', -3], ['mg/L', 'mg/L', -3], ['ng/mL', 'ng/mL', -6]]),
    molarConcentration: freezeUnits([['M', 'mol/L (M)', 0], ['mM', 'mmol/L (mM)', -3], ['uM', 'µmol/L (µM)', -6], ['nM', 'nmol/L (nM)', -9]])
  });

  class CalculationError extends Error {
    constructor(message, field, code) {
      super(message);
      this.name = 'CalculationError';
      this.field = field || null;
      this.code = code || 'invalid-input';
    }
  }

  function number(value, label, field, allowZero) {
    if (typeof value !== 'number' && typeof value !== 'string') {
      throw new CalculationError('Enter ' + label + ' as a number.', field);
    }
    const raw = typeof value === 'string' ? value.trim() : null;
    if (raw !== null && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) {
      throw new CalculationError('Enter ' + label + ' as a number without commas or unit text.', field);
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      throw new CalculationError('Enter a finite number for ' + label + '.', field, 'number-range');
    }
    if (parsed === 0 && raw !== null && /[1-9]/.test(raw.split(/e/i)[0])) {
      throw new CalculationError('The value for ' + label + ' is too small for this calculator.', field, 'number-range');
    }
    if (parsed < 0 || (!allowZero && parsed === 0)) {
      throw new CalculationError('Enter ' + label + (allowZero ? ' as zero or a positive number.' : ' as a positive number greater than zero.'), field);
    }
    return parsed === 0 ? 0 : parsed;
  }

  function unit(group, key, field) {
    if (typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(group, key)) {
      throw new CalculationError('Choose a supported unit for ' + field.replace(/([A-Z])/g, ' $1').toLowerCase() + '.', field, 'invalid-unit');
    }
    return group[key];
  }

  // Separate decimal exponents to avoid overflow/underflow in intermediate products.
  // The final value must fit the IEEE-754 exponent range; no hidden value clamping.
  function ratio(numerators, denominators, exponent) {
    let coefficient = 1;
    let power = exponent || 0;
    for (const [values, sign] of [[numerators, 1], [denominators, -1]]) {
      for (const value of values) {
        const [mantissa, exp] = value.toExponential().split('e');
        coefficient = sign === 1 ? coefficient * Number(mantissa) : coefficient / Number(mantissa);
        power += sign * Number(exp);
      }
    }
    const result = Number(String(coefficient) + 'e' + power);
    if (!Number.isFinite(result) || result <= 0) {
      throw new CalculationError('The result is outside the supported numeric range. Use quantities that can be represented without overflow or underflow.', null, 'result-range');
    }
    return result;
  }

  function formatNumber(value) {
    if (!Number.isFinite(value)) throw new CalculationError('The result is outside the supported numeric range.', null, 'result-range');
    return Number(value.toPrecision(12)).toString();
  }

  function convertUnits(input) {
    input = input || {};
    if (input.dimension !== 'mass' && input.dimension !== 'volume') {
      throw new CalculationError('Choose mass or volume. These dimensions cannot be converted into one another.', 'dimension', 'invalid-dimension');
    }
    const group = units[input.dimension];
    const from = unit(group, input.fromUnit, 'fromUnit');
    const to = unit(group, input.toUnit, 'toUnit');
    const value = number(input.value, 'the value', 'value', true);
    const exponent = from.exponent - to.exponent;
    const converted = value === 0 ? 0 : ratio([value], [], exponent);
    return Object.freeze({
      value: converted,
      unit: to.label,
      equation: formatNumber(value) + ' ' + from.label + ' × 10^' + exponent + ' = ' + formatNumber(converted) + ' ' + to.label,
      note: 'This converts measurement units within one dimension. It does not convert mass into volume.'
    });
  }

  function massConcentration(input) {
    input = input || {};
    const mass = number(input.mass, 'the mass', 'mass');
    const volume = number(input.volume, 'the final solution volume', 'volume');
    const massUnit = unit(units.mass, input.massUnit, 'massUnit');
    const volumeUnit = unit(units.volume, input.volumeUnit, 'volumeUnit');
    const outputUnit = unit(units.massConcentration, input.outputUnit, 'outputUnit');
    const concentration = ratio([mass], [volume], massUnit.exponent - volumeUnit.exponent - outputUnit.exponent);
    return Object.freeze({
      value: concentration,
      unit: outputUnit.label,
      equation: 'c = m / V = ' + formatNumber(mass) + ' ' + massUnit.label + ' ÷ ' + formatNumber(volume) + ' ' + volumeUnit.label + ' = ' + formatNumber(concentration) + ' ' + outputUnit.label,
      note: 'V is the final solution volume. The result assumes the stated mass is present in that volume; it does not establish dissolution, purity or stability.'
    });
  }

  // Average masses of residues (not free amino acids), from the Mascot reference table.
  // Add the terminal H and OH once for an unmodified, linear neutral molecule.
  const residueMass = Object.freeze({
    A: 71.0779, C: 103.1429, D: 115.0874, E: 129.1140, F: 147.1739,
    G: 57.0513, H: 137.1393, I: 113.1576, K: 128.1723, L: 113.1576,
    M: 131.1961, N: 114.1026, P: 97.1152, Q: 128.1292, R: 156.1857,
    S: 87.0773, T: 101.1039, V: 99.1311, W: 186.2099, Y: 163.1733
  });

  function peptideMolecularWeight(input) {
    const raw = input?.sequence;
    if (typeof raw !== 'string' || raw.length > 2000) {
      throw new CalculationError('Enter a sequence of 1 to 500 one-letter residue codes.', 'sequence');
    }
    const sequence = raw.replace(/[ \t\r\n]/g, '');
    if (!sequence || sequence.length > 500) {
      throw new CalculationError('Use 1 to 500 residues. Spaces and line breaks are ignored.', 'sequence');
    }
    if (!/^(?:[ACDEFGHIKLMNPQRSTVWY]+|[acdefghiklmnpqrstvwy]+)$/.test(sequence)) {
      throw new CalculationError('Use standard one-letter codes in all capitals or all lowercase. Ambiguous residues, three-letter names, punctuation and modifications are unsupported.', 'sequence');
    }
    let residues = 0;
    for (const code of sequence.toUpperCase()) residues += residueMass[code];
    const water = 18.01528;
    const value = Number((residues + water).toFixed(4));
    return Object.freeze({
      value, unit: 'g/mol',
      equation: sequence.length + (sequence.length === 1 ? ' residue' : ' residues') + ': ' + Number(residues.toFixed(4)) + ' + 18.01528 = ' + value + ' g/mol (rounded)',
      note: 'Average molar mass of one neutral chain with free termini, excluding counterions, solvent and modifications. This calculation cannot establish sample identity.'
    });
  }

  function molarConcentration(input) {
    input = input || {};
    const known = typeof input.massUnit === 'string' && Object.prototype.hasOwnProperty.call(units.massConcentration, input.massUnit);
    const mass = number(input.mass, known ? 'the mass concentration' : 'the mass', 'mass');
    const massUnit = unit(known ? units.massConcentration : units.mass, input.massUnit, 'massUnit');
    const molarMass = number(input.molarMass, 'the molar mass in g/mol', 'molarMass');
    const outputUnit = unit(units.molarConcentration, input.outputUnit, 'outputUnit');
    const quotient = '(' + formatNumber(mass) + ' ' + massUnit.label + ' ÷ ' + formatNumber(molarMass) + ' g/mol)';
    let concentration, equation;
    if (known) {
      if (input.volume !== undefined || input.volumeUnit !== undefined)
        throw new CalculationError('A mass concentration already includes volume.', 'massUnit');
      // Scale the input to g/L and the result from mol/L in a single step.
      concentration = ratio([mass], [molarMass], massUnit.exponent - outputUnit.exponent);
      equation = 'c = ' + quotient;
    } else {
      const volume = number(input.volume, 'the final solution volume', 'volume');
      const volumeUnit = unit(units.volume, input.volumeUnit, 'volumeUnit');
      concentration = ratio([mass], [volume, molarMass], massUnit.exponent - volumeUnit.exponent - outputUnit.exponent);
      equation = 'c = (m / M) / V = ' + quotient + ' ÷ ' + formatNumber(volume) + ' ' + volumeUnit.label;
    }
    return Object.freeze({
      value: concentration,
      unit: outputUnit.label,
      equation: equation + ' = ' + formatNumber(concentration) + ' ' + outputUnit.label,
      note: 'Use the molar mass of the exact chemical form. This ideal calculation makes no correction for purity, counterions, water content or measurement uncertainty.'
    });
  }

  function dilution(input) {
    input = input || {};
    const stock = number(input.stockConcentration, 'the stock concentration', 'stockConcentration');
    const target = number(input.targetConcentration, 'the target concentration', 'targetConcentration');
    const finalVolume = number(input.finalVolume, 'the final solution volume', 'finalVolume');
    const concentrationUnit = unit(Object.assign({}, units.massConcentration, units.molarConcentration), input.concentrationUnit, 'concentrationUnit');
    const volumeUnit = unit(units.volume, input.volumeUnit, 'volumeUnit');
    if (target > stock) {
      throw new CalculationError('The target concentration cannot exceed the stock concentration in a dilution calculation.', 'targetConcentration', 'impossible-dilution');
    }
    const stockVolume = target === stock ? finalVolume : ratio([target, finalVolume], [stock], 0);
    const diluentVolume = target === stock ? 0 : ratio([stock - target, finalVolume], [stock], 0);
    if (target < stock && stockVolume >= finalVolume) {
      throw new CalculationError('The concentrations are too close for a reliable result at this numeric precision. Use clearly distinguishable concentrations.', 'targetConcentration', 'result-range');
    }
    return Object.freeze({
      stockVolume,
      diluentVolume,
      finalVolume,
      unit: volumeUnit.label,
      equation: 'C₁V₁ = C₂V₂; V₁ = ' + formatNumber(target) + ' ' + concentrationUnit.label + ' × ' + formatNumber(finalVolume) + ' ' + volumeUnit.label + ' ÷ ' + formatNumber(stock) + ' ' + concentrationUnit.label + ' = ' + formatNumber(stockVolume) + ' ' + volumeUnit.label,
      note: 'Both concentrations must describe the same analyte and use the same concentration basis. Diluent volume assumes additive volumes and no loss or reaction; use the final volume specified by the laboratory method.'
    });
  }

  function serialDilution(input = {}) {
    const stock = number(input.stockConcentration, 'the starting concentration', 'stockConcentration');
    const stockVolume = number(input.stockVolume, 'the available starting volume', 'stockVolume');
    const prepared = number(input.finalVolume, 'the final volume per stage', 'finalVolume');
    const transfer = number(input.transferVolume, 'the transfer volume', 'transferVolume');
    const count = number(input.stages, 'the number of stages', 'stages');
    const concentration = unit({...units.massConcentration, ...units.molarConcentration}, input.concentrationUnit, 'concentrationUnit');
    const volume = unit(units.volume, input.volumeUnit, 'volumeUnit');
    if (!Number.isInteger(count) || count > 24) throw new CalculationError('Enter a whole number from 1 through 24.', 'stages');
    if (transfer >= prepared) throw new CalculationError('Transfer volume must be smaller than the final volume per stage.', 'transferVolume');
    if (transfer > stockVolume) throw new CalculationError('The starting stock must contain at least one transfer volume.', 'stockVolume');
    const stepFactor = ratio([prepared], [transfer]);
    const diluent = prepared - transfer;
    const rows = [];
    let cumulative = 1;
    for (let stage = 1; stage <= count; stage++) {
      cumulative = ratio([cumulative, stepFactor], []);
      rows.push({stage, transfer, diluent, remaining: stage === count ? prepared : diluent,
        factor: cumulative, concentration: ratio([stock], [cumulative])});
    }
    return {rows, unit: volume.label, concentrationUnit: concentration.label, stockRemaining: stockVolume - transfer,
      equation: 'Stage factor = final volume / transfer volume = ' + formatNumber(stepFactor) + '. Stage n concentration = starting concentration / (stage factor raised to n).',
      note: 'All stages use the same solute and concentration unit, additive volumes, complete mixing and no losses. Each intermediate stage supplies the next transfer. The final stage retains its full prepared volume.'};
  }

  return Object.freeze({ units, CalculationError, formatNumber, convertUnits, massConcentration, molarConcentration, peptideMolecularWeight, dilution, serialDilution });
});
