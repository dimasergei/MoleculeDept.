'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const engineSource = fs.readFileSync(path.join(__dirname, '../laboratory-calculations.js'), 'utf8');
const clientSource = fs.readFileSync(path.join(__dirname, '../research-tools.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const input = (name, label, value = '') => `<label>${label}<input name="${name}" type="text" inputmode="decimal" value="${value}"></label>`;
const select = (name, label, options, selected) => `<label>${label}<select name="${name}">${options.map(value => `<option value="${value}"${value === selected ? ' selected' : ''}>${value}</option>`).join('')}</select></label>`;
const mass = () => input('mass', 'Mass') + select('massUnit', 'Mass unit', ['g', 'mg', 'ug', 'ng'], 'mg');
const volume = () => input('volume', 'Final solution volume') + select('volumeUnit', 'Volume unit', ['L', 'mL', 'uL'], 'mL');
const form = (kind, controls) => `<form data-lab-tool="${kind}">${controls}<button type="submit" disabled>Calculate</button><button type="reset">Clear</button><div data-lab-error role="alert" hidden></div><div data-lab-result role="status" aria-live="polite" aria-atomic="true" hidden></div></form>`;
const forms = {
  'peptide-molecular-weight': form('peptide-molecular-weight', '<label>One-letter sequence<input name="sequence"></label>'),
  'unit-converter': form('unit-converter', select('dimension', 'Dimension', ['mass', 'volume'], 'mass') + input('value', 'Value') + select('fromUnit', 'From unit', ['g', 'mg', 'ug', 'ng'], 'mg') + select('toUnit', 'To unit', ['g', 'mg', 'ug', 'ng'], 'ug')),
  'mass-concentration': form('mass-concentration', mass() + volume() + select('outputUnit', 'Output unit', ['g/L', 'mg/mL', 'ug/mL', 'mg/L'], 'mg/mL')),
  'molar-concentration': form('molar-concentration', mass() + volume() + input('molarMass', 'Molar mass in g/mol') + select('outputUnit', 'Output unit', ['M', 'mM', 'uM', 'nM'], 'mM')),
  dilution: form('dilution', input('stockConcentration', 'Stock concentration') + input('targetConcentration', 'Target concentration') + select('concentrationUnit', 'Shared concentration unit', ['mg/mL', 'mM'], 'mg/mL') + input('finalVolume', 'Final solution volume') + select('volumeUnit', 'Volume unit', ['L', 'mL', 'uL'], 'mL'))
};

async function fixture(t, kind, { engine = true, markup, guardPrivacy = false, url = 'https://getpurelabs.com/research-tools/unit-converter' } = {}) {
  const dom = new JSDOM(markup || forms[kind], { url, runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const w = dom.window;
  const calls = [];
  if (guardPrivacy) {
    for (const property of ['localStorage', 'sessionStorage']) Object.defineProperty(w, property, { get() { calls.push(property); throw new Error('Storage must not be used'); } });
    w.fetch = () => { calls.push('fetch'); throw new Error('Network must not be used'); };
    w.XMLHttpRequest = function() { calls.push('xhr'); throw new Error('Network must not be used'); };
    w.gtag = () => { calls.push('analytics'); };
    Object.defineProperty(w.document, 'cookie', { get() { calls.push('cookie-read'); return ''; }, set() { calls.push('cookie-write'); } });
  }
  if (engine) w.eval(engineSource);
  w.eval(clientSource);
  await tick();
  const active = w.document.querySelector(`form[data-lab-tool="${kind}"]`) || w.document.querySelector('form');
  const fields = active.elements;
  const set = values => { for (const [name, value] of Object.entries(values)) fields.namedItem(name).value = String(value); };
  const fire = (node, type) => node.dispatchEvent(new w.Event(type, { bubbles: true, cancelable: true }));
  const submit = () => fire(active, 'submit');
  return { w, form: active, fields, set, fire, submit, calls, result: active.querySelector('[data-lab-result]'), error: active.querySelector('[data-lab-error]') };
}

test('a valid unit conversion uses an accessible result and prevents navigation', async t => {
  const { form, set, submit, result, error } = await fixture(t, 'unit-converter');
  assert.equal(form.querySelector('button[type="submit"]').disabled, false);
  assert.equal(form.noValidate, true);
  set({ value: 0.125, fromUnit: 'mg', toUnit: 'ug' });
  assert.equal(submit(), false, 'submit default is prevented');
  assert.equal(result.hidden, false);
  assert.equal(error.hidden, true);
  assert.match(result.textContent, /125 µg/);
  assert.match(result.textContent, /12 significant digits/);
  assert.equal(result.getAttribute('role'), 'status');
  assert.equal(result.getAttribute('aria-live'), 'polite');
  assert.equal(result.getAttribute('aria-atomic'), 'true');
});

test('native button submission follows the same local handler', async t => {
  const { form, set, result } = await fixture(t, 'mass-concentration');
  set({ mass: 4, volume: 20 });
  form.querySelector('button[type="submit"]').click();
  assert.equal(result.hidden, false);
  assert.match(result.textContent, /0\.2 mg\/mL/);
});

test('molar and dilution pages show the correct quantities and their assumptions', async t => {
  const molar = await fixture(t, 'molar-concentration');
  molar.set({ mass: 9, volume: 2, molarMass: 900 });
  molar.submit();
  assert.match(molar.result.textContent, /5 mmol\/L \(mM\)/);
  assert.match(molar.result.textContent, /exact chemical form/);
  const diluted = await fixture(t, 'dilution');
  diluted.set({ stockConcentration: 20, targetConcentration: 2, finalVolume: 50 });
  diluted.submit();
  assert.match(diluted.result.textContent, /Stock solution: 5 mL/);
  assert.match(diluted.result.textContent, /Diluent: 45 mL/);
  assert.match(diluted.result.textContent, /Final solution volume: 50 mL/);
  assert.match(diluted.result.textContent, /same analyte/);
});

test('invalid input shows an alert, marks and focuses the responsible field', async t => {
  const { w, fields, set, submit, result, error } = await fixture(t, 'mass-concentration');
  set({ mass: 4, volume: 0 });
  submit();
  assert.equal(result.hidden, true);
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /final solution volume.*greater than zero/);
  assert.equal(error.getAttribute('role'), 'alert');
  assert.equal(fields.namedItem('volume').getAttribute('aria-invalid'), 'true');
  assert.equal(w.document.activeElement, fields.namedItem('volume'));
});

test('edited inputs immediately remove stale results and previous invalid states', async t => {
  const { fields, set, fire, submit, result, error } = await fixture(t, 'mass-concentration');
  set({ mass: 4, volume: 20 }); submit();
  assert.equal(result.hidden, false);
  fields.namedItem('mass').value = '10'; fire(fields.namedItem('mass'), 'input');
  assert.equal(result.hidden, true);
  assert.equal(result.textContent, '');
  set({ volume: 0 }); submit();
  assert.equal(error.hidden, false);
  set({ volume: 5 }); fire(fields.namedItem('volume'), 'input');
  assert.equal(error.hidden, true);
  assert.equal(error.textContent, '');
  assert.equal(fields.namedItem('volume').hasAttribute('aria-invalid'), false);
  submit();
  assert.match(result.textContent, /2 mg\/mL/);
});

test('changing dimension offers only compatible units and reset restores the original choices', async t => {
  const { form, fields, set, fire, submit, result } = await fixture(t, 'unit-converter');
  set({ dimension: 'volume' }); fire(fields.namedItem('dimension'), 'change');
  assert.deepEqual(Array.from(fields.namedItem('fromUnit').options, option => option.value), ['L', 'mL', 'uL']);
  assert.equal(fields.namedItem('fromUnit').value, 'L');
  assert.equal(fields.namedItem('toUnit').value, 'mL');
  set({ value: 2, fromUnit: 'mL', toUnit: 'uL' }); submit();
  assert.match(result.textContent, /2000 µL/);
  form.reset();
  await tick();
  assert.equal(result.hidden, true);
  assert.equal(fields.namedItem('dimension').value, 'mass');
  assert.equal(fields.namedItem('fromUnit').value, 'mg');
  assert.equal(fields.namedItem('toUnit').value, 'ug');
  assert.equal(fields.namedItem('value').value, '');
});

test('calculator interaction does not use networking, storage, cookies or analytics', async t => {
  const { calls, set, submit, result, fields, fire } = await fixture(t, 'mass-concentration', { guardPrivacy: true });
  set({ mass: 4, volume: 20 }); submit();
  assert.equal(result.hidden, false);
  fire(fields.namedItem('volume'), 'input');
  set({ volume: 0 }); submit();
  assert.deepEqual(calls, []);
});

test('molecular weight calculations and validation keep the input local', async t => {
  const {calls, set, submit, result, fields, fire, error} = await fixture(t, 'peptide-molecular-weight', {guardPrivacy: true});
  set({sequence: 'GA'}); submit();
  assert.match(result.textContent, /146\.1445 g\/mol/);
  fire(fields.namedItem('sequence'), 'input');
  set({sequence: 'B'}); submit();
  assert.equal(result.hidden, true);
  assert.match(error.textContent, /Ambiguous residues/);
  assert.deepEqual(calls, []);
});

test('missing engine or unusable markup leaves submit controls disabled', async t => {
  const missing = await fixture(t, 'unit-converter', { engine: false });
  assert.equal(missing.form.querySelector('button[type="submit"]').disabled, true);
  const broken = await fixture(t, 'unit-converter', { markup: forms['unit-converter'].replace('data-lab-result', 'data-unused') });
  assert.equal(broken.form.querySelector('button[type="submit"]').disabled, true);
  const unknown = await fixture(t, 'unknown', { markup: form('unknown', input('value', 'Value')) });
  assert.equal(unknown.form.querySelector('button[type="submit"]').disabled, true);
});

test('initialization is idempotent and errors are rendered as text', async t => {
  const { w, fields, set, submit, error } = await fixture(t, 'mass-concentration');
  let focusCalls = 0;
  fields.namedItem('mass').focus = () => { focusCalls += 1; };
  w.eval(clientSource); await tick();
  set({ mass: '<img src=x onerror=alert(1)>', volume: 20 }); submit();
  assert.equal(focusCalls, 1);
  assert.equal(error.querySelector('img'), null);
  assert.match(error.textContent, /number without commas or unit text/);
});

test('multiple calculator forms keep errors and outputs isolated', async t => {
  const { w, form: massForm, set, submit, result } = await fixture(t, 'mass-concentration', { markup: forms['mass-concentration'] + forms.dilution });
  set({ mass: 4, volume: 20 }); submit();
  assert.equal(result.hidden, false);
  const other = w.document.querySelector('form[data-lab-tool="dilution"]');
  other.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(other.querySelector('[data-lab-error]').hidden, false);
  assert.equal(result.hidden, false);
  assert.equal(massForm.querySelector('[data-lab-error]').hidden, true);
});

test('serial mode shares the original route, renders an accessible volume ledger and returns to the single-step form', async t => {
  const {tools} = require('../lib/research-tools.cjs');
  const markup = tools.find(tool => tool.kind === 'dilution').body;
  const {w, fields, form, set, fire, submit, error, result, calls} = await fixture(t, 'dilution', {markup, guardPrivacy:true});
  const mode = fields.namedItem('dilutionMode');
  assert.equal(mode.value, 'single');
  assert.equal(fields.namedItem('stages').disabled, true);
  mode.value = 'serial'; fire(mode, 'change');
  assert.equal(fields.namedItem('targetConcentration').disabled, true);
  set({stockConcentration:16, concentrationUnit:'mg/L', stockVolume:5, finalVolume:8, transferVolume:2, stages:3, volumeUnit:'mL'});
  submit();
  assert.equal(result.hidden, false);
  assert.match(result.textContent, /Starting stock remaining: 3 mL/);
  const table = result.querySelector('table');
  assert.ok(table.caption);
  assert.equal(table.querySelectorAll('thead th[scope=col]').length, 6);
  assert.equal(table.querySelectorAll('tbody th[scope=row]').length, 3);
  assert.deepEqual([...table.rows[3].cells].map(c => c.textContent), ['3','2','6','8','64','0.25']);
  assert.equal(table.closest('[role=region]').tabIndex, 0);
  set({stages:25}); submit();
  assert.equal(error.hidden, false);
  assert.equal(w.document.activeElement.name, 'stages');
  assert.equal(result.hidden, true);
  form.reset(); await tick();
  assert.equal(mode.value, 'single');
  assert.equal(fields.namedItem('targetConcentration').disabled, false);
  set({stockConcentration:16, targetConcentration:4, concentrationUnit:'mg/L', finalVolume:8, volumeUnit:'mL'});
  submit(); assert.match(result.textContent, /Stock solution: 2 mL/);
  assert.equal(result.querySelector('table'), null);
  assert.deepEqual(calls, []);
});

test('mass result provides a keyboard-accessible local text download and revokes stale exports', async t => {
  const {w, fields, form, set, submit, fire, calls, result} = await fixture(t, 'peptide-molecular-weight', {guardPrivacy:true});
  const downloads=[], revoked=[];
  w.URL.createObjectURL = blob => { downloads.push(blob); return 'blob:test-' + downloads.length; };
  w.URL.revokeObjectURL = url => revoked.push(url);
  set({sequence:'GA'}); submit();
  const link = result.querySelector('a[download]');
  assert.equal(link.getAttribute('href'), 'blob:test-1');
  assert.match(link.textContent, /Download result and method/);
  assert.equal(link.download, 'pure-average-peptide-mass.txt');
  const contents = await new Promise(resolve => {
    const reader = new w.FileReader(); reader.onload = () => resolve(reader.result); reader.readAsText(downloads[0]);
  });
  assert.match(contents, /146\.1445/);
  assert.match(contents, /18\.01528/);
  assert.match(contents, /free termini/);
  assert.match(contents, /matrixscience\.com\/help\/aa_help/);
  assert.doesNotMatch(contents, /\bGA\b/);
  fire(fields.namedItem('sequence'), 'input'); assert.deepEqual(revoked, ['blob:test-1']);
  assert.equal(result.querySelector('a'), null);
  set({sequence:'g a'}); submit(); form.reset(); await tick();
  assert.deepEqual(revoked, ['blob:test-1','blob:test-2']);
  assert.deepEqual(calls, []);
});

test('every scientific tool reconstructs its result locally from explicitly copied inputs', async t => {
  const {tools} = require('../lib/research-tools.cjs');
  const quantities = {mass:12,massUnit:'mg',volume:4,volumeUnit:'mL'};
  const stock = {stockConcentration:16,concentrationUnit:'mg/L',finalVolume:8,volumeUnit:'mL'};
  for (const [kind,values] of [
    ['unit-converter',{dimension:'volume',fromUnit:'mL',toUnit:'uL',value:0}],
    ['mass-concentration',{...quantities,outputUnit:'mg/mL'}],
    ['molar-concentration',{...quantities,molarMass:800,outputUnit:'mM'}],
    ['dilution',{...stock,dilutionMode:'single',targetConcentration:4}],
    ['dilution',{...stock,dilutionMode:'serial',stockVolume:5,transferVolume:2,stages:3}],
    ['peptide-molecular-weight',{sequence:'g a'}]
  ]) {
    const tool = tools.find(item => item.kind === kind);
    const url = 'https://getpurelabs.com' + tool.route;
    const options = {markup:tool.body,guardPrivacy:true,url:url+'?private=never-copy#formula'};
    const original = await fixture(t,kind,options);
    let copy;
    original.w.navigator.clipboard = {writeText:async link=>{ copy = link; }};
    if (kind === 'unit-converter') {
      original.set({dimension:'volume'});
      original.fire(original.fields.namedItem('dimension'),'change');
    }
    if (kind === 'dilution') {
      original.set({dilutionMode:values.dilutionMode});
      original.fire(original.fields.namedItem('dilutionMode'),'change');
      if (values.dilutionMode === 'serial') original.set({targetConcentration:123});
    }
    original.set(values);
    original.submit();
    assert.equal(original.result.hidden,false,kind);
    assert.equal(copy,undefined);
    assert.match(original.result.textContent,/Anyone with the link/);
    original.result.querySelector('[data-lab-share]').click();
    await tick();
    assert.ok(copy.startsWith(url+'#lab=1&tool='));
    assert.doesNotMatch(copy,/private|formula|answer|never-copy/);
    if (values.dilutionMode === 'serial') assert.doesNotMatch(copy,/targetConcentration/);
    assert.equal(original.w.location.href,options.url);
    const restored=await fixture(t,kind,{...options,url:copy});
    assert.equal(restored.w.location.href,url);
    assert.equal(restored.result.hidden,false,kind);
    for (const selector of ['.lab-result-value','.lab-result-formula','tbody']) {
      assert.equal(restored.result.querySelector(selector)?.textContent,original.result.querySelector(selector)?.textContent);
    }
    assert.deepEqual([...original.calls,...restored.calls],[]);
  }
});

test('an invalid, ambiguous or oversize shared calculation cannot change fields or supply an answer',async t=>{
  const kind='peptide-molecular-weight';
  const url='https://getpurelabs.com/research-tools/'+kind;
  for (const fragment of [
    'lab=2&tool='+kind+'&sequence=AG',
    'lab=1&tool='+kind+'&sequence=GA&sequence=AG',
    'lab=1&tool='+kind+'&sequence=GA&answer=42',
    'lab=1&tool='+kind+'&__proto__=GA',
    'lab=1&tool=dilution&sequence=GA',
    'lab=1&tool='+kind+'&sequence=%3Cscript%3E',
    'lab=1&tool='+kind+'&sequence='+'A'.repeat(1025)
  ]) {
    const f=await fixture(t,kind,{url:url+'#'+fragment,guardPrivacy:true});
    assert.equal(f.result.hidden,true);
    assert.match(f.error.textContent,/invalid or incomplete/);
    assert.equal(f.fields.sequence.value,'');
    assert.equal(f.w.location.href,url);
    assert.deepEqual(f.calls,[]);
  }
});

test('manual link fallback stays selectable and disappears on input or reset',async t=>{
  const f=await fixture(t,'peptide-molecular-weight',{guardPrivacy:true});
  f.set({sequence:'GA'});f.submit();
  f.result.querySelector('[data-lab-share]').click();
  await tick();
  const manual=f.result.querySelector('input[readonly]');
  assert.equal(f.w.document.activeElement,manual);
  assert.match(manual.value,/sequence=GA$/);
  f.fire(f.fields.sequence,'input');
  assert.equal(f.result.querySelector('input'),null);
  f.form.reset();
  await tick();
  assert.equal(f.result.hidden,true);
  assert.deepEqual(f.calls,[]);
});

test('known mass concentration uses two inputs, shares only those inputs and restores the mass option', async t => {
  const kind = 'molar-concentration';
  const tool = require('../lib/research-tools.cjs').tools.find(x => x.kind === kind);
  const options = {url: 'https://getpurelabs.com' + tool.route, markup: tool.body, guardPrivacy: true};
  const f = await fixture(t, kind, options);
  const answer = page => page.result.querySelector('.lab-result-value').textContent;
  const field = name => f.fields.namedItem(name);
  assert.equal(field('massUnit').value, 'ug/mL');
  assert.equal(field('volume').disabled, true);
  assert.equal(field('volumeUnit').closest('label').hidden, true);
  f.set({mass: 2, molarMass: 500});
  f.submit();
  assert.equal(answer(f), '4 µmol/L (µM)');
  f.set({massUnit: 'ng/mL'});
  f.fire(field('massUnit'), 'change');
  assert.equal(f.result.hidden, true);
  f.submit();
  assert.equal(answer(f), '0.004 µmol/L (µM)');
  let copy;
  f.w.navigator.clipboard = {writeText: async link => { copy = link; }};
  f.result.querySelector('[data-lab-share]').click();
  await tick();
  assert.doesNotMatch(copy, /volume/);
  const restored = await fixture(t, kind, {...options, url: copy});
  assert.equal(answer(restored), answer(f));
  const invalid = await fixture(t, kind, {...options, url: copy + '&volume=2'});
  assert.equal(invalid.error.hidden, false);
  assert.equal(invalid.result.hidden, true);
  f.set({massUnit: 'mg', volume: 2, volumeUnit: 'mL'});
  f.fire(field('massUnit'), 'change');
  assert.equal(field('volume').disabled, false);
  assert.equal(field('volumeUnit').closest('label').hidden, false);
  f.submit();
  assert.equal(answer(f), '2000 µmol/L (µM)');
  f.form.reset();
  await tick();
  assert.equal(field('volume').disabled, true);
  f.set({mass: 2, molarMass: 0});
  f.submit();
  assert.equal(f.error.hidden, false);
  assert.equal(f.w.document.activeElement, field('molarMass'));
  assert.deepEqual([...f.calls, ...restored.calls, ...invalid.calls], []);
});

test('molarity modes separate quantities without reinterpreting input or changing the engine',async t=>{
 const kind='molar-concentration';
 const {tools,toolSources}=require('../lib/research-tools.cjs');
 const tool=tools.find(item=>item.kind===kind);
 assert.equal(tool.route,'/research-tools/molar-concentration');
 assert.equal(tool.title,'Molar Concentration Calculator (Molarity)');
 const staticPage=new JSDOM(tool.body);t.after(()=>staticPage.window.close());
 const source=staticPage.window.document;
 assert.match(source.querySelector('.guide-lead').textContent,/final solution volume|final volume/);
 assert.match(source.querySelector('#example + div').textContent,/0\.58443 g sodium chloride.*100\.0 mL final solution volume/);
 assert.match(source.querySelector('#example + div').textContent,/0\.1000 mol\/L = 100\.0 mM/);
 assert.equal(source.querySelector('#example + div button'),null,'example stays read-only');
 assert.equal(toolSources.toolSodiumChloride.url,'https://webbook.nist.gov/cgi/cbook.cgi?ID=7647-14-5');
 assert.ok(tool.sources.includes('toolAmount'));
 const f=await fixture(t,kind,{url:'https://getpurelabs.com'+tool.route,markup:tool.body,guardPrivacy:true});
 const field=name=>f.fields.namedItem(name);
 const mass=f.form.querySelector('[data-lab-molar-mode="mass"]'),known=f.form.querySelector('[data-lab-molar-mode="known"]');
 assert.equal(mass.disabled,false);
 assert.equal(known.getAttribute('aria-pressed'),'true');
 f.set({mass:2,molarMass:58.443});
 mass.click();
 assert.equal(mass.getAttribute('aria-pressed'),'true');
 assert.equal(field('massUnit').value,'g');
 assert.equal(field('mass').value,'');
 assert.equal(field('volume').disabled,false);
 f.set({mass:0.58443,volume:100,volumeUnit:'mL',outputUnit:'mM'});
 f.submit();
 assert.equal(f.result.querySelector('.lab-result-value').textContent,'100 mmol/L (mM)');
 known.click();
 assert.equal(field('mass').value,'');
 assert.equal(field('volume').disabled,true);
 assert.equal(field('molarMass').value,'58.443');
 assert.equal(f.result.hidden,true);
 f.form.reset();await tick();
 assert.equal(known.getAttribute('aria-pressed'),'true');
 assert.deepEqual(f.calls,[]);
});
