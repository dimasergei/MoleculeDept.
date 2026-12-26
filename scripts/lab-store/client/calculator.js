// The peptide calculator. The page arrives with one worked example. This repeats
// the same sums for whatever is typed, with the maths the product pages use.
import {average, chain, ions, monoisotopic, residues} from '../chemistry.cjs';

const form = document.querySelector('[data-calculator]'), fields = form.elements, problem = document.querySelector('[data-calculator-problem]');
const out = name => document.querySelector(`[data-out=${name}]`);
const codes = Object.fromEntries(Object.entries(residues).map(([letter, [short]]) => [short, letter]));
const fixed = (value, digits) => value.toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits});
// Four figures are as many as a balance and a pipette can hold.
const figures = value => Number(value.toPrecision(4)).toLocaleString('en-US', {maximumFractionDigits: 8});
const number = field => {
  const text = field.value.trim().replace(/,/g, '.');
  return text && /^\d*\.?\d*$/.test(text) && Number(text) > 0 && Number(text) < 1e6 ? Number(text) : null;
};

// Takes GEPPP, gly-style names with hyphens, and the Ac- and -NH2 marks written around them.
function read(text) {
  let line = text.trim();
  const ends = {};
  if (/^ac-/i.test(line)) {ends.start = 'acetyl'; line = line.slice(3);}
  if (/-nh2$/i.test(line)) {ends.end = 'amide'; line = line.slice(0, -4);}
  if (/^[A-Z][a-z]{2}(?:[-\s]+[A-Z][a-z]{2})*$/.test(line.replace(/^H-|-OH$/g, ''))) {
    const names = line.replace(/^H-|-OH$/g, '').split(/[-\s]+/), unknown = names.find(name => !codes[name]);
    return {...ends, unknown, letters: unknown ? '' : names.map(name => codes[name]).join('')};
  }
  const letters = line.replace(/[\s\d-]+/g, '').toUpperCase();
  return {...ends, letters, unknown: [...letters].find(letter => !residues[letter])};
}

const marked = {};
function show(name, parts) {
  out(name).replaceChildren(...parts);
}
const written = formula => formula.split(/(\d+)/).filter(Boolean).map(part => /\d/.test(part) ? Object.assign(document.createElement('sub'), {textContent: part}) : part);

function calculate() {
  const sequence = read(fields.sequence.value), names = ['count', 'formula', 'average', 'exact', 'ions', 'strength'];
  const row = document.querySelector('[data-target-row]');
  problem.textContent = sequence.unknown ? `“${sequence.unknown}” is not one of the 20 standard residues.` : '';
  fields.sequence.setAttribute('aria-invalid', String(Boolean(sequence.unknown)));
  // Marks typed around the letters set the two menus, and clear them again when they go.
  for (const end of ['start', 'end']) {
    if (sequence[end]) fields[end].value = sequence[end];
    else if (marked[end]) fields[end].selectedIndex = 0;
    marked[end] = Boolean(sequence[end]);
  }
  const amount = number(fields.amount), volume = number(fields.volume), target = number(fields.target);
  if (sequence.unknown || !sequence.letters) {
    for (const name of names) show(name, ['–']);
    // Milligrams per milliliter needs no sequence. Only the molar figure does.
    if (amount && volume) show('strength', [`${figures(amount / volume)} mg/mL`]);
    row.hidden = true;
    return;
  }
  const formula = chain(sequence.letters, {acetyl: fields.start.value === 'acetyl', amide: fields.end.value === 'amide'}), weight = average(formula), exact = monoisotopic(formula);
  show('count', [String(sequence.letters.length)]);
  show('formula', written(formula));
  show('average', [fixed(weight, 2) + ' g/mol']);
  show('exact', [fixed(exact, 4)]);
  show('ions', ions(exact).flatMap(({charge, mz}, index) => {
    const label = document.createElement('span');
    label.append(`[M+${charge > 1 ? charge : ''}H]`, Object.assign(document.createElement('sup'), {textContent: (charge > 1 ? charge : '') + '+'}), ' ' + mz.toFixed(3));
    return index ? [document.createElement('br'), label] : [label];
  }));
  show('strength', [amount && volume ? `${figures(amount / volume)} mg/mL, ${figures(amount / volume / weight * 1000)} mM` : 'Enter an amount and a volume']);
  row.hidden = !(amount && target);
  if (amount && target) show('needed', [`${figures(amount / weight / target * 1000)} mL for ${figures(target)} mM`]);
}

// A stock can only be made weaker, so a target above it has no answer.
const dilution = document.querySelector('[data-dilution]'), units = document.querySelector('[data-units]');
function dilute() {
  const {stock, goal, final} = dilution.elements, from = number(stock), to = number(goal), volume = number(final);
  const ready = from && to && volume, take = ready && to * volume / from, strong = ready && to > from;
  show('take', [strong ? 'The target is stronger than the stock' : ready ? figures(take) + ' mL' : '–']);
  show('add', [ready && !strong ? figures(volume - take) + ' mL' : '–']);
  show('factor', [ready && !strong ? '1 in ' + figures(from / to) : '–']);
}
function convert() {
  const value = number(units.elements.value), milligrams = value && value * Number(units.elements.unit.value);
  for (const [name, times, unit] of [['mg', 1, 'mg'], ['ug', 1e3, 'µg'], ['ng', 1e6, 'ng']]) show(name, [value ? `${figures(milligrams * times)} ${unit}` : '–']);
}
dilution.addEventListener('input', dilute);
units.addEventListener('input', convert);
for (const extra of [dilution, units]) extra.addEventListener('submit', event => event.preventDefault());

let pause;
form.addEventListener('input', () => {clearTimeout(pause); pause = setTimeout(calculate, 200);});
form.addEventListener('submit', event => event.preventDefault());
// A browser may bring back what was typed before.
window.addEventListener('pageshow', () => {calculate(); dilute(); convert();});
