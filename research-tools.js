/* Laboratory calculator. Sharing requires an explicit copy action. */
(function() {
  'use strict';
  const api = window.PureLabCalculations;
  if (!api) return;
  const perMillilitre = unit => unit === 'ug/mL' || unit === 'ng/mL';
  function molarity(values) {
    if (!perMillilitre(values.massUnit)) return api.molarConcentration(values);
    // The input unit supplies the denominator. Keep the same validated
    // arithmetic and dimensional steps as the mass and volume calculator.
    return api.molarConcentration({...values, massUnit: values.massUnit.split('/')[0], volume: 1, volumeUnit: 'mL'});
  }
  const calculators = Object.freeze({
    'unit-converter': api.convertUnits,
    'mass-concentration': api.massConcentration,
    'molar-concentration': molarity,
    'peptide-molecular-weight': api.peptideMolecularWeight,
    dilution: api.dilution
  });

  // Only these scientific inputs may enter an explicitly copied URL. The
  // calculator never serializes the surrounding page, query string or result.
  const shareFields = {
    'peptide-molecular-weight': ['sequence'],
    'unit-converter': ['dimension','value','fromUnit','toUnit'],
    'mass-concentration': ['mass','massUnit','volume','volumeUnit','outputUnit'],
    'molar-concentration': ['mass','massUnit','volume','volumeUnit','molarMass','outputUnit'],
    dilution: ['dilutionMode','stockConcentration','targetConcentration','concentrationUnit','finalVolume','volumeUnit'],
    serial: ['dilutionMode','stockConcentration','concentrationUnit','finalVolume','volumeUnit','stockVolume','transferVolume','stages']
  };
  function namesFor(kind,values) {
    if (kind === 'molar-concentration' && perMillilitre(values.massUnit)) return ['mass','massUnit','molarMass','outputUnit'];
    return shareFields[kind === 'dilution' && values.dilutionMode === 'serial' ? 'serial' : kind];
  }
  const pathFor = kind => '/research-tools/' + (kind === 'unit-converter' ? 'unit-conversion' : kind);
  const maxFragment = 1024;
  function takeFragment() {
    if (!location.hash.startsWith('#lab=')) return null;
    const hash = location.hash;
    try { history.replaceState(history.state, '', location.pathname + location.search); } catch { /* URL editing is optional. */ }
    return hash.length <= maxFragment ? hash.slice(1) : '';
  }
  const incoming = takeFragment();

  function resultLink(kind, values) {
    const params = new URLSearchParams({lab:'1', tool:kind});
    for (const name of namesFor(kind,values)) {
      const raw = values[name];
      if (!raw) return null;
      const value = name === 'sequence' ? raw.replace(/\s/g,'').toUpperCase() : raw.trim();
      if (name !== 'sequence' && value.length > 48) return null;
      params.set(name,value);
    }
    const fragment = '#' + params;
    return fragment.length <= maxFragment ? location.origin + pathFor(kind) + fragment : null;
  }

  function attachShare(kind, values, result) {
    const actions = document.createElement('div');
    actions.className = 'lab-actions';
    const note = document.createElement('p');
    note.className = 'lab-result-note';
    note.textContent = kind === 'peptide-molecular-weight'
      ? 'Anyone with the link can read your sequence. Only share public sequences.'
      : 'Anyone with the link can read your inputs. Only share public data.';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copy result link';
    copy.dataset.labShare = '';
    const message = document.createElement('span');
    message.setAttribute('role','status');
    copy.addEventListener('click', async () => {
      const link = resultLink(kind,values);
      if (!link) {
        message.textContent = 'These values are too long to share in a link.';
        return;
      }
      try {
        await navigator.clipboard.writeText(link);
        message.textContent = 'Result link copied.';
      } catch {
        let manual = actions.querySelector('input');
        if (!manual) {
          const label = document.createElement('label');
          label.className = 'lab-field';
          label.textContent = 'Copy this result link manually';
          manual = document.createElement('input');
          manual.readOnly = true;
          manual.autocomplete = 'off';
          manual.value = link;
          label.append(manual);
          actions.append(label);
        }
        manual.focus();
        manual.select();
      }
    });
    actions.append(copy,message);
    result.append(note,actions);
  }

  function showDilutionRows(result, answer) {
    const container = document.createElement('div');
    container.className = 'guide-table';
    container.tabIndex = 0;
    container.setAttribute('role', 'region');
    container.setAttribute('aria-label', 'Serial dilution results');
    const table = document.createElement('table');
    table.createCaption().textContent = 'Calculated concentrations and volumes after onward transfer';
    const header = table.createTHead().insertRow();
    for (const label of ['Stage', 'Transfer (' + answer.unit + ')', 'Diluent (' + answer.unit + ')',
      'Remaining (' + answer.unit + ')', 'Cumulative factor', 'Concentration (' + answer.concentrationUnit + ')']) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = label;
      header.append(cell);
    }
    const body = table.createTBody();
    for (const values of answer.rows) {
      const row = body.insertRow();
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = String(values.stage);
      row.append(heading);
      for (const key of ['transfer', 'diluent', 'remaining', 'factor', 'concentration']) row.insertCell().textContent = api.formatNumber(values[key]);
    }
    container.append(table);
    result.append(container);
  }

  function connect() {
    for (const form of document.querySelectorAll('form[data-lab-tool]')) {
      const kind = form.dataset.labTool;
      const result = form.querySelector('[data-lab-result]');
      const error = form.querySelector('[data-lab-error]');
      if (form.dataset.labBound === 'true' || !Object.prototype.hasOwnProperty.call(calculators, kind) || !result || !error) continue;
      form.dataset.labBound = 'true';
      form.noValidate = true;

      function field(name) { return form.elements.namedItem(name); }
      const initialConversionUnits = kind === 'unit-converter' ? {
        fromUnit: field('fromUnit') && field('fromUnit').value,
        toUnit: field('toUnit') && field('toUnit').value
      } : null;
      let exportUrl;
      const initialMassUnit = field('massUnit')?.value;
      const molarModes = kind === 'molar-concentration' ? Array.from(form.querySelectorAll('button[data-lab-molar-mode]')) : [];
      function setMolarInput(unit = field('massUnit')?.value) {
        if (kind !== 'molar-concentration') return;
        const known = perMillilitre(unit);
        for (const mode of molarModes) mode.setAttribute('aria-pressed', String(mode.dataset.labMolarMode === (known ? 'known' : 'mass')));
        const label = field('mass')?.closest('label')?.querySelector('span');
        if (label) label.textContent = known ? 'Mass concentration' : 'Component mass';
        for (const name of ['volume','volumeUnit']) {
          const control = field(name);
          if (!control) continue;
          control.disabled = known;
          const row = control.closest('label');
          if (row) row.hidden = known;
        }
      }
      function setDilutionMode() {
        const mode = field('dilutionMode');
        if (kind !== 'dilution' || !mode) return;
        for (const panel of form.querySelectorAll('[data-dilution-single],[data-dilution-serial]')) {
          const serial = panel.hasAttribute('data-dilution-serial');
          panel.hidden = serial !== (mode.value === 'serial');
          for (const input of panel.querySelectorAll('input,select')) input.disabled = panel.hidden;
        }
      }
      function addMassExport(answer) {
        if (typeof URL.createObjectURL !== 'function') return;
        const content = [
          'PURE Labs Peptide Molecular Weight Calculator',
          'Average molar mass (g/mol): ' + answer.value.toFixed(4),
          answer.equation, answer.note,
          'Constants: https://www.matrixscience.com/help/aa_help.html',
          'Elemental masses: https://www.unimod.org/masses.html',
          'Method: https://getpurelabs.com/research-tools/peptide-molecular-weight'
        ].join('\n') + '\n';
        exportUrl = URL.createObjectURL(new Blob([content], {type: 'text/plain;charset=utf-8'}));
        const link = document.createElement('a');
        link.href = exportUrl;
        link.download = 'pure-average-peptide-mass.txt';
        link.textContent = 'Download result and method as a text file';
        result.append(link);
      }
      function clear() {
        if (exportUrl) { URL.revokeObjectURL(exportUrl); exportUrl = null; }
        result.hidden = true;
        error.hidden = true;
        result.textContent = '';
        error.textContent = '';
        for (const node of form.querySelectorAll('[aria-invalid="true"]')) node.removeAttribute('aria-invalid');
      }
      function conversionUnits(preferred) {
        if (kind !== 'unit-converter') return;
        const dimension = field('dimension');
        const group = dimension && api.units[dimension.value];
        if (!group || !['mass', 'volume'].includes(dimension.value)) return;
        for (const name of ['fromUnit', 'toUnit']) {
          const select = field(name);
          if (!select) continue;
          const previous = preferred ? preferred[name] : select.value;
          const currentOptions = Array.from(select.options, option => option.value);
          const keys = Object.keys(group);
          if (currentOptions.join('|') !== keys.join('|')) {
            select.textContent = '';
            for (const key of keys) {
              const option = document.createElement('option');
              option.value = key;
              option.textContent = group[key].label;
              select.appendChild(option);
            }
          }
          select.value = Object.prototype.hasOwnProperty.call(group, previous) ? previous : keys[name === 'toUnit' ? 1 : 0];
        }
      }
      function paragraph(text, className) {
        const node = document.createElement('p');
        node.className = className;
        node.textContent = text;
        result.appendChild(node);
      }
      function calculate(event) {
        event?.preventDefault();
        setMolarInput();
        clear();
        const values = {};
        for (const node of form.elements) {
          if (!node.disabled && node.name && ['INPUT', 'SELECT'].includes(node.tagName)) values[node.name] = node.value;
        }
        try {
          const serial = kind === 'dilution' && values.dilutionMode === 'serial';
          const answer = serial ? api.serialDilution(values) : calculators[kind](values);
          if (serial) {
            paragraph('Starting stock remaining: ' + api.formatNumber(answer.stockRemaining) + ' ' + answer.unit, 'lab-result-value');
            showDilutionRows(result, answer);
          } else if (kind === 'dilution') {
            paragraph('Stock solution: ' + api.formatNumber(answer.stockVolume) + ' ' + answer.unit, 'lab-result-value');
            paragraph('Diluent: ' + api.formatNumber(answer.diluentVolume) + ' ' + answer.unit + '. Final solution volume: ' + api.formatNumber(answer.finalVolume) + ' ' + answer.unit + '.', 'lab-result-value');
          } else {
            paragraph(api.formatNumber(answer.value) + ' ' + answer.unit, 'lab-result-value');
          }
          paragraph(answer.equation, 'lab-result-formula');
          paragraph(answer.note, 'lab-result-note');
          paragraph(kind === 'peptide-molecular-weight'
            ? 'The estimate uses tabulated average residue masses and is rounded to four decimal places.'
            : 'Displayed results use up to 12 significant digits. They do not express the accuracy or uncertainty of your measurements.', 'lab-result-note');
          if (kind === 'peptide-molecular-weight') addMassExport(answer);
          attachShare(kind, values, result);
          result.hidden = false;
        } catch (problem) {
          error.textContent = problem instanceof api.CalculationError ? problem.message : 'The calculation could not be completed. Check the quantities and selected units.';
          error.hidden = false;
          const invalid = problem && problem.field ? field(problem.field) : null;
          if (invalid) {
            invalid.setAttribute('aria-invalid', 'true');
            invalid.focus();
          }
        }
      }

      for (const mode of molarModes) {
        mode.disabled = false;
        mode.addEventListener('click', () => {
          const inputUnit = field('massUnit');
          const known = mode.dataset.labMolarMode === 'known';
          if (!inputUnit || known === perMillilitre(inputUnit.value)) return;
          // Crossing quantity types would reinterpret the old number. Keep
          // the independent molar mass, but ask for a new mass/concentration.
          inputUnit.value = known ? 'ug/mL' : 'g';
          field('mass').value = '';
          clear();
          setMolarInput();
          field('mass').focus();
        });
      }
      form.addEventListener('submit', calculate);
      form.addEventListener('input', clear);
      form.addEventListener('change', () => { clear(); conversionUnits(); setDilutionMode(); setMolarInput(); });
      form.addEventListener('reset', () => {
        clear();
        // Native reset applies default values after its event has run.
        setMolarInput(initialMassUnit);
        queueMicrotask(() => { conversionUnits(initialConversionUnits); setDilutionMode(); });
      });
      conversionUnits();
      setMolarInput();
      setDilutionMode();
      clear();
      function restore(fragment) {
        if (fragment === null || location.pathname !== pathFor(kind)) return;
        try {
          const params = new URLSearchParams(fragment);
          const values = Object.create(null);
          if (params.get('lab') !== '1' || params.get('tool') !== kind) throw Error();
          if (kind === 'dilution') {
            values.dilutionMode = params.get('dilutionMode');
            if (!['single','serial'].includes(values.dilutionMode)) throw Error();
          }
          if (kind === 'molar-concentration') values.massUnit = params.get('massUnit');
          const names = namesFor(kind,values);
          if ([...params].length !== names.length + 2) throw Error();
          for (const name of names) {
            const value = params.get(name);
            const node = field(name);
            if (!node || !value || value.length > (name === 'sequence' ? 500 : 48)) throw Error();
            // Conversion units depend on the shared dimension. The engine
            // validates these before the dependent menus are populated.
            if (node.tagName === 'SELECT' && !['fromUnit','toUnit'].includes(name)) {
              if (![...node.options].some(option => option.value === value)) throw Error();
            } else if (node.tagName === 'INPUT') {
              const probe = node.cloneNode(false);
              probe.value = value;
              if (probe.value !== value) throw Error();
            }
            values[name] = value;
          }
          // Recompute before mutating the form. Never trust an encoded answer.
          if (values.dilutionMode === 'serial') api.serialDilution(values);
          else calculators[kind](values);
          if (kind === 'unit-converter') field('dimension').value = values.dimension;
          conversionUnits(values);
          for (const name of names) field(name).value = values[name];
          setDilutionMode();
          calculate();
        } catch {
          clear();
          error.textContent = 'This shared calculation is invalid or incomplete. Enter the values again.';
          error.hidden = false;
        }
      }
      restore(incoming);
      window.addEventListener('hashchange', () => restore(takeFragment()));
      for (const button of form.querySelectorAll('button[type="submit"],input[type="submit"]')) button.disabled = false;
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', connect, { once: true });
  else connect();
})();
