'use strict';

// Both the storefront builder and the React size selector use the same Inter
// contours (scripts/label-outlines.py). No webfont, textPath or textLength at
// paint time. The final letter is included in the measured run before bending.
const fonts = require('./ink.json');
const tracking = -.01;
function run(value, weight) {
  const {em, glyphs} = fonts[weight];
  const glyphRun = Array.from(value, c => glyphs[c] || glyphs['?']);
  const advance = glyphRun.reduce((n, glyph) => n + glyph[0] / em + tracking, 0);
  return {em, glyphRun, advance: Math.max(0, advance - tracking)};
}
function measure(value, weight = 600) {
  return run(value, weight).advance;
}

function project(value, weight, {left, width, drop, start, end, baseline, size, flat = false}) {
  const {em, glyphRun, advance} = run(value, weight);
  const radius = width / 2, center = left + radius;
  const angle = x => Math.asin(Math.max(-1, Math.min(1, (x - center) / radius)));
  const origin = flat ? 0 : angle(start);
  // On flat stock the printable length is the direct span between margins.
  const available = flat ? end - start : radius * (angle(end) - origin);
  size = Math.min(size, available / (advance || 1));
  const scale = size / em, round = n => Math.round(n * 100) / 100;
  let cursor = 0, path = '';
  function point(x, y) {
    if (flat) return [start + cursor + x * scale, baseline - y * scale];
    const theta = origin + (cursor + x * scale) / radius;
    return [center + radius * Math.sin(theta), baseline - y * scale - drop * (1 - Math.cos(theta))];
  }
  const xy = p => round(p[0]) + ' ' + round(p[1]);
  for (const glyph of glyphRun) {
    let first, last;
    for (let i = 1; i < glyph.length;) {
      const op = glyph[i++];
      if (op === 'M') {
        first = last = [glyph[i++], glyph[i++]];
        path += 'M' + xy(point(...first));
        continue;
      }
      const ctrl = op === 'Q' ? [glyph[i++], glyph[i++]] : null;
      const next = op === 'Z' ? first : [glyph[i++], glyph[i++]];
      const endPoint = point(...next);
      if (flat && ctrl) {
        path += 'Q' + xy(point(...ctrl)) + ' ' + xy(endPoint);
      } else if (!flat && (ctrl || Math.abs(last[0] - next[0]) * scale > radius * .08)) {
        // Fit the projected midpoint, including long, originally straight bars.
        const startPoint = point(...last);
        const mid = point(...last.map((v, j) => ctrl ? (v + 2 * ctrl[j] + next[j]) / 4 : (v + next[j]) / 2));
        path += 'Q' + xy(mid.map((v, j) => 2 * v - (startPoint[j] + endPoint[j]) / 2)) + ' ' + xy(endPoint);
      } else if (op !== 'Z') {
        path += 'L' + xy(endPoint);
      }
      if (op === 'Z') path += 'Z';
      last = next;
    }
    cursor += glyph[0] * scale + tracking * size;
  }
  return {path, size};
}
// Label bounds in the studio photographs, then the projected depth of the
// cylinder and the largest brand, name and strength sizes in those units.
const panels = {
  vial:   [538, 580, 23, 69, 81, 52],
  water:  [466, 490, 20, 60, 70, 45],
  spray:  [288, 320, 20, 43, 29, 22],
  bottle: [440, 384, 31, 60, 40, 31],
  jar:    [608, 242, 43, 50, 68, 25]
};

// A label describes one container. Its outer pack count, per-spray amount
// and catalog suffix still belong to the picker and order confirmation.
function packPrint(shape, name, selection) {
  const spray = shape === 'spray';
  if (!spray && !(shape === 'bottle' && /\s+capsules?$/i.test(name))) return null;
  const unit = selection.split(' / ')[0];
  const amount = (spray ? unit.split('(')[0] : unit
    .replace(/^(\d+)\s+caps(?:ules)?\s*\(?/i,'$1 Caps ')
    .replace(/\s*(?:each|\/capsule)\)?$/i,''))
    .replace(/(\d)\s*(mc?g)\b/gi, (_,n,u) => n + u.toLowerCase())
    .replace(/\s*\+\s*/g, '+').trim();
  return {
    title: spray ? 'Mist' : 'Caps',
    compound: name.replace(/\s+(?:nasal spray|capsules?)$/i,''),
    amount
  };
}

// Use the same faces in generated front/back photos, selectable packshots
// and stacks. Each line starts at the same longitude on the printed label.
function catalogInk(shape, name, strength, code) {
  const [width, height, drop, brand, nameSize, strengthSize] = panels[shape];
  const vial = shape === 'vial' || shape === 'water';
  const jar = shape === 'jar';
  const snap = jar && /(?:snap|veil)[\s-]*[8⁸]/i.test(name);
  const r = width / 2, start = width * (vial ? .097 : .13), end = width - start;
  const angle = Math.asin((r - start) / r), arc = width * angle;
  const rise = drop * (1 - Math.cos(angle));
  const line = (value, weight, size, baseline, x = start) =>
    project(value, weight, {left: 0, width, drop, start: x, end, baseline, size}).path;

  // The three bars use the same 30 by 27 coordinates as the storefront mark.
  const brandY = vial ? height * .70 : height * .085 + rise + brand * .75;
  const scale = vial ? width * .00475 : Math.min(width * .005, brand * .75 / 27);
  const origin = vial ? Math.asin(.586) : -angle;
  function point(x, y) {
    const t = origin + x * scale / r;
    return (r + r * Math.sin(t)).toFixed(2) + ' ' +
      (brandY + (y - 27) * scale - drop * (1 - Math.cos(t))).toFixed(2);
  }
  const mark = [[5,6,11,6,6,21,0,21],[16,0,22,0,13,27,7,27],[24,3,30,3,23,24,17,24]]
    .map(([a,b,c,d,e,f,g,h]) => 'M' + point(a,b) + 'L' + point(c,d) +
      'L' + point(e,f) + 'L' + point(g,h) + 'Z').join('');
  const logo = mark;
  const rear = code ? line('Catalog code', 400, width * .053, height * .375) +
    line(code, 600, width * .082, height * .465) : '';
  const divider = code ? 'M' + start + ' ' + (height * .30 - rise) +
    'A' + r + ' ' + drop + ' 0 0 0 ' + end + ' ' + (height * .30 - rise) : '';
  const edge = Math.round(height * .035), bottomEdge = height - edge;
  const paper = 'M0 0A' + r + ' ' + edge + ' 0 0 0 ' + width + ' 0V' + bottomEdge +
    'A' + r + ' ' + edge + ' 0 0 1 0 ' + bottomEdge + 'Z';

  // Fit both secondary lines to the longer one, keeping their type identical
  // and the family name stationary when another count is selected.
  const print = packPrint(shape,name,strength);
  if (print) {
    const size = Math.min(strengthSize, arc / Math.max(measure(print.compound,400), measure(print.amount,400)));
    // Short family names have a larger display cut. Keep the original
    // baseline and leave room below the descender in Caps.
    const title = line(print.title,600,width*.195,height*.566);
    const spec = line(print.compound,400,size,height*.728) +
      line(print.amount,400,size,height*.85);
    return {width,height,logo,rear,divider,paper,title,spec};
  }

  // Keep quantities together with their units. When a line is too wide,
  // move whole words before reducing the size of a long indivisible word.
  function wrap(value, weight, size, available = arc) {
    if (!value) return {rows: [], size: 0}; // Pack comparisons list multiple strengths.
    const words = value.split(/ (?!Spray\b|mc?g\b|mL\b|IU\b|DAC\b)/i);
    size = Math.min(size, available / Math.max(...words.map(word => measure(word, weight))));
    const rows = [];
    for (const word of words) {
      const i = rows.length - 1;
      if (i >= 0 && measure(rows[i] + ' ' + word, weight) * size <= available + .001) rows[i] += ' ' + word;
      else rows.push(word);
    }
    return {rows, size};
  }
  // Leave the right shoulder of a matte vial clear for the mark. Fit long
  // compound names along the cylinder before wrapping at a word boundary.
  const titleEnd = vial ? width * .76 : end;
  const titleArc = r * (angle + Math.asin((titleEnd - r) / r));
  const preferred = vial ? Math.max(width * .104, titleArc / measure(name)) : nameSize;
  const title = wrap(jar ? 'Veil' : name, 600, Math.min(nameSize, preferred), titleArc);
  const amount = wrap(strength, 400, vial ? Math.min(strengthSize, title.size * .72) : strengthSize);
  const top = (code ? height * .465 : vial ? height * .10 : brandY) + height * .04 + rise;
  const bottom = height * .915, gap = height * .032;
  const factor = Math.min(1, (bottom - top - gap) /
    ((title.size * title.rows.length + amount.size * amount.rows.length) * 1.12));
  // Keep the quantity below the name at every size, even in the reverse
  // view with its two additional catalog-code lines.
  let cursor = vial ? Math.min(bottom, brandY + title.size * factor * .28 +
    gap + amount.rows.length * amount.size * factor * 1.12) : bottom;
  function block({rows, size}, weight) {
    size *= factor;
    cursor -= rows.length * size * 1.12;
    return rows.map((row, i) => {
      const baseline = cursor + size * (.84 + i * 1.12);
      const path = line(row, weight, size, baseline);
      if (!snap || row !== 'Veil') return path;
      // Inter's exported subset omits ⁸. Place a raised 8 along the same arc.
      const x = r + r * Math.sin(-angle + (measure(row) + .04) * size / r);
      return path + line('8', weight, size * .56, baseline - size * .39, x);
    }).join('');
  }
  const spec = block(amount, 400);
  cursor -= gap;
  return {width, height, paper, logo, rear, divider, spec, title: block(title, 600)};
}

// Rear print is independent of the product and selected strength.
function catalogBackInk(shape) {
  if (shape !== 'vial' && shape !== 'water') throw Error('Expected a vial label shape');
  const [width, height, drop] = panels[shape];
  const r = width / 2;
  const edge = Math.round(height * .035), bottomEdge = height - edge;
  const paper = 'M0 0A' + r + ' ' + edge + ' 0 0 0 ' + width + ' 0V' + bottomEdge +
    'A' + r + ' ' + edge + ' 0 0 1 0 ' + bottomEdge + 'Z';
  const scale = width * .005;
  function point(x, y) {
    const t = (x - 15) * scale / r;
    return (r + r * Math.sin(t)).toFixed(2) + ' ' +
      (height * .50 + (y - 13.5) * scale - drop * (1 - Math.cos(t))).toFixed(2);
  }
  const logo = [[5,6,11,6,6,21,0,21],[16,0,22,0,13,27,7,27],[24,3,30,3,23,24,17,24]]
    .map(([a,b,c,d,e,f,g,h]) => 'M' + point(a,b) + 'L' + point(c,d) +
      'L' + point(e,f) + 'L' + point(g,h) + 'Z').join('');
  const text = 'research use only';
  const size = width * .036, half = measure(text, 400) * size / (2 * r);
  const span = r * Math.sin(half);
  const notice = project(text, 400, {left: 0, width, drop, start: r - span,
    end: r + span, baseline: height * .885, size}).path;
  return {width, height, paper, logo, notice};
}

module.exports = {measure, project, packPrint, catalogInk, catalogBackInk};
