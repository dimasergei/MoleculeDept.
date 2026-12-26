(function (create) {
  'use strict';
  const confirmation = create();
  if (typeof module === 'object' && module.exports) module.exports = confirmation;
  if (typeof window === 'object') (window.PureStudioModules = window.PureStudioModules || {}).confirmation = confirmation;
})(function () {
  'use strict';
  const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
  const providers = new Set(['Gmail', 'Google Drive', 'Google Calendar', 'Stripe', 'GitHub', 'Vercel', 'Supabase', 'Tavily']);
  const own = (value, name) => value && typeof value === 'object' ? Object.getOwnPropertyDescriptor(value, name)?.value : undefined;
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  const boundedText = (value, length) => typeof value === 'string' && value.length <= length;
  const primitive = value => typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value);
  const permitted = (value, keys) => Object.keys(value).every(key => keys.includes(key));
  let current = null, revision = 0;

  function clear() { current = null; revision++; }
  function plain(value) {
    return value.replace(/^```[^\n]*\n([\s\S]*?)^```\s*$/gm, '$1').replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1 ($2)')
      .replace(/^\s*#{1,6}\s+/gm, '').replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1').replace(/`+/g, '')
      .replace(/^\s*>\s?/gm, '').trim();
  }
  function fieldLabel(key, schema) {
    if (boundedText(schema.title, 240) && schema.title.trim()) return plain(schema.title);
    const words = key.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  function fieldDefinition(key, schema, required) {
    if (!record(schema) || !['string', 'number', 'integer', 'boolean'].includes(schema.type) ||
      !permitted(schema, ['type', 'title', 'description', 'default', 'enum', 'enumNames', 'oneOf', 'minLength', 'maxLength', 'format', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum']) ||
      schema.title !== undefined && !boundedText(schema.title, 240) || schema.description !== undefined && !boundedText(schema.description, 1600)) return null;
    const field = { key, type: schema.type, required, label: fieldLabel(key, schema), description: plain(schema.description || '') };
    if (schema.enum !== undefined || schema.oneOf !== undefined) {
      if (schema.enum !== undefined && schema.oneOf !== undefined) return null;
      let values, labels;
      if (schema.enum !== undefined) {
        values = schema.enum; labels = schema.enumNames;
        if (labels !== undefined && (!Array.isArray(labels) || !Array.isArray(values) || labels.length !== values.length || !labels.every(value => boundedText(value, 320)))) return null;
      } else {
        if (!Array.isArray(schema.oneOf) || !schema.oneOf.every(row => record(row) && permitted(row, ['const', 'title']) && primitive(row.const) && (row.title === undefined || boundedText(row.title, 320)))) return null;
        values = schema.oneOf.map(row => row.const); labels = schema.oneOf.map(row => row.title ?? String(row.const));
      }
      if (!Array.isArray(values) || !values.length || values.length > 60 || !values.every(value => primitive(value) && (typeof value !== 'string' || value.length <= 4000) && (schema.type === 'integer' ? Number.isInteger(value) : typeof value === schema.type)) || new Set(values).size !== values.length) return null;
      field.options = values.map((value, index) => {
        const raw = String(value), words = /^[A-Z][A-Z0-9_]+$/.test(raw) ? raw.toLowerCase().replace(/_+/g, ' ') : raw;
        return { value, label: plain(labels?.[index] ?? (words.charAt(0).toUpperCase() + words.slice(1))) };
      });
    }
    if (schema.type === 'string') {
      if (schema.minLength !== undefined && (!Number.isInteger(schema.minLength) || schema.minLength < 0 || schema.minLength > 6000) || schema.maxLength !== undefined && (!Number.isInteger(schema.maxLength) || schema.maxLength < 0 || schema.maxLength > 6000) ||
        schema.format !== undefined && !['email', 'uri', 'date', 'date-time'].includes(schema.format)) return null;
      field.minLength = schema.minLength || 0; field.maxLength = schema.maxLength ?? 6000; field.format = schema.format;
      if (field.maxLength < field.minLength) return null;
    }
    if (['number', 'integer'].includes(schema.type)) {
      for (const key of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum']) {
        if (schema[key] !== undefined && (typeof schema[key] !== 'number' || !Number.isFinite(schema[key]))) return null;
        if (schema[key] !== undefined) field[key] = schema[key];
      }
      if (field.minimum !== undefined && field.maximum !== undefined && field.minimum > field.maximum) return null;
    }
    return field;
  }
  function definitions(approval) {
    if (!record(approval) || approval.kind !== 'provider' || !boundedText(approval.step_key, 300) || !approval.step_key || !Array.isArray(approval.forms) || !approval.forms.length || approval.forms.length > 8) return null;
    const forms = [], ids = new Set();
    for (const form of approval.forms) {
      const schema = own(form, 'schema'), id = own(form, 'id');
      if (!boundedText(id, 160) || !id || forbidden.has(id) || ids.has(id) || !boundedText(form.message ?? '', 16000) || !record(schema) || schema.type !== 'object' ||
        !permitted(schema, ['type', 'title', 'description', 'properties', 'required', 'additionalProperties', '$schema']) || schema.additionalProperties !== undefined && schema.additionalProperties !== false || !record(schema.properties)) return null;
      const keys = Object.keys(schema.properties), required = schema.required || [];
      if (!keys.length || keys.length > 20 || !Array.isArray(required) || required.some(key => typeof key !== 'string' || !keys.includes(key)) || keys.some(key => !key || key.length > 160 || forbidden.has(key))) return null;
      const fields = keys.map(key => fieldDefinition(key, own(schema.properties, key), required.includes(key)));
      if (fields.some(field => !field)) return null;
      ids.add(id); forms.push({ id, message: plain(form.message || 'The connected app needs your confirmation.'), fields });
    }
    return forms;
  }

  function render({ document, approval, busy = false, onDecision } = {}) {
    if (!document?.createElement || typeof onDecision !== 'function') throw new TypeError('A document and decision handler are required.');
    const forms = definitions(approval), expiry = Date.parse(own(approval, 'expires_at') || ''), validExpiry = Number.isFinite(expiry);
    const signature = forms ? JSON.stringify([approval.step_key, approval.expires_at, forms]) : null;
    if (!signature || current?.signature !== signature) current = signature ? { signature, values: Object.create(null) } : null;
    revision++;
    const ticket = revision, cache = current, provider = providers.has(own(approval, 'provider')) ? approval.provider : 'The connected app';
    const node = (tag, className, text) => { const element = document.createElement(tag); if (className) element.className = className; if (text !== undefined) element.textContent = text; return element; };
    const root = node('form', 'st-provider-confirmation st-form'); root.noValidate = true; root.setAttribute('aria-label', 'Review the requested action');
    const heading = node('h3', 'st-confirmation-title', provider === 'The connected app' ? 'Confirmation requested' : provider + ' needs your confirmation');
    const message = node('p', 'st-confirmation-status'); message.setAttribute('role', 'status'); message.setAttribute('aria-live', 'polite'); message.hidden = true;
    root.append(heading);
    // The name the owner gave this connection. With two mailboxes it says which one is meant.
    const account = own(approval, 'account');
    if (boundedText(account, 100) && account.trim()) root.append(node('p', 'st-form-help', 'Connection: ' + plain(account)));
    let unsupported = !forms || !validExpiry, expired = validExpiry && expiry <= Date.now(), sending = busy;
    const controls = [], entries = [];
    const state = () => ticket === revision && current === cache;
    const say = text => { message.textContent = text; message.hidden = !text; };
    if (unsupported) say('This app requested a confirmation form Studio cannot display. Decline or cancel this request, then complete the action in the app.');
    else if (expired) say('This confirmation expired. Ask Studio to try the action again.');
    else for (const [formIndex, form] of forms.entries()) {
      const section = node('fieldset', 'st-confirmation-fields'), legend = node('legend', 'st-sr', forms.length > 1 ? 'Request ' + (formIndex + 1) : 'Requested information');
      section.append(legend, node('p', 'st-confirmation-preview', form.message));
      for (const [fieldIndex, field] of form.fields.entries()) {
        const wrapper = node('label', 'st-field'), label = node('span', 'st-confirmation-label', field.label + (field.required ? '' : ' (optional)'));
        const input = node(field.options || field.type === 'boolean' ? 'select' : field.type === 'string' && !field.format && field.maxLength > 300 ? 'textarea' : 'input');
        input.id = 'st-confirmation-' + ticket + '-' + formIndex + '-' + fieldIndex; wrapper.htmlFor = input.id;
        input.dataset.runAction = 'confirmation-field-' + formIndex + '-' + fieldIndex;
        input.required = field.required; input.autocomplete = 'off'; input.spellcheck = false;
        if (field.options || field.type === 'boolean') {
          const placeholder = node('option', null, field.type === 'boolean' && !field.options ? 'Choose Yes or No' : 'Choose an option'); placeholder.value = ''; input.append(placeholder);
          const options = field.options || [{ label: 'Yes', value: true }, { label: 'No', value: false }];
          options.forEach((option, index) => { const row = node('option', null, option.label); row.value = String(index); input.append(row); });
        } else if (field.type === 'string') {
          if (input.tagName === 'TEXTAREA') input.rows = 3;
          else input.type = ({ email: 'email', uri: 'url', date: 'date', 'date-time': 'datetime-local' })[field.format] || 'text';
          input.maxLength = field.maxLength; if (field.minLength) input.minLength = field.minLength;
        } else {
          input.type = 'number'; input.step = field.type === 'integer' ? '1' : 'any';
          if (field.minimum !== undefined) input.min = String(field.minimum); if (field.maximum !== undefined) input.max = String(field.maximum);
        }
        const valueKey = form.id + '\u0000' + field.key;
        if (cache && Object.hasOwn(cache.values, valueKey)) input.value = cache.values[valueKey];
        const save = () => { if (state() && cache) cache.values[valueKey] = input.value; input.setCustomValidity(''); };
        input.addEventListener('input', save); input.addEventListener('change', save);
        wrapper.append(label, input);
        if (field.description) { const help = node('span', 'st-form-help', field.description); help.id = input.id + '-help'; input.setAttribute('aria-describedby', help.id); wrapper.append(help); }
        if (field.format === 'date-time') wrapper.append(node('span', 'st-form-help', 'Times use your device’s time zone.'));
        section.append(wrapper); controls.push(input); entries.push({ formId: form.id, field, input });
      }
      root.append(section);
    }
    const actions = node('div', 'st-dialog-actions'), submit = node('button', 'st-button st-primary', 'Submit choice'), decline = node('button', 'st-button', 'Decline'), cancel = node('button', 'st-button', 'Cancel');
    submit.type = 'submit'; decline.type = cancel.type = 'button'; actions.append(cancel, decline, submit); root.append(message, actions);
    submit.dataset.runAction = 'confirmation-accept'; decline.dataset.runAction = 'confirmation-decline'; cancel.dataset.runAction = 'confirmation-cancel';
    const disabled = () => { for (const input of controls) input.disabled = sending || unsupported || expired; submit.disabled = sending || unsupported || expired; decline.disabled = cancel.disabled = sending || expired || !Array.isArray(approval?.forms); root.setAttribute('aria-busy', String(sending)); };
    disabled();
    function collect() {
      const responses = Object.create(null);
      for (const form of forms) responses[form.id] = { action: 'accept', content: Object.create(null) };
      for (const { formId, field, input } of entries) {
        let value; input.setCustomValidity('');
        if (input.value === '') {
          if (field.required) { input.setCustomValidity('Choose or enter a value to continue.'); input.reportValidity(); input.focus(); return null; }
          continue;
        }
        if (field.options || field.type === 'boolean') {
          const options = field.options || [{ value: true }, { value: false }], selected = Number(input.value);
          if (!Number.isInteger(selected) || !options[selected]) return null;
          value = options[selected].value;
        } else if (field.type === 'string') {
          value = input.value;
          if (field.format === 'date-time') { const time = Date.parse(value); if (Number.isFinite(time)) value = new Date(time).toISOString(); }
          const length = [...value].length;
          if (length < field.minLength || length > field.maxLength) input.setCustomValidity('Use between ' + field.minLength + ' and ' + field.maxLength + ' characters.');
        } else {
          value = Number(input.value);
          if (!Number.isFinite(value) || field.type === 'integer' && !Number.isSafeInteger(value) || field.minimum !== undefined && value < field.minimum || field.maximum !== undefined && value > field.maximum || field.exclusiveMinimum !== undefined && value <= field.exclusiveMinimum || field.exclusiveMaximum !== undefined && value >= field.exclusiveMaximum) input.setCustomValidity('Enter a number within the requested range.');
        }
        if (!input.checkValidity()) { input.reportValidity(); input.focus(); return null; }
        responses[formId].content[field.key] = value;
      }
      return responses;
    }
    async function respond(action) {
      if (!state() || sending) return;
      if (validExpiry && expiry <= Date.now()) { expired = true; disabled(); say('This confirmation expired. Ask Studio to try the action again.'); return; }
      if (action === 'accept' && unsupported) return;
      const responses = action === 'accept' ? collect() : Object.create(null);
      if (!responses) return;
      if (action !== 'accept') {
        for (const form of approval.forms) {
          const id = own(form, 'id'); if (!boundedText(id, 160) || !id || forbidden.has(id)) return;
          responses[id] = { action };
        }
      }
      sending = true; disabled(); say('Submitting your choice…');
      try { await onDecision(responses); }
      catch { if (state()) say('Your choice could not be submitted. Please try again.'); }
      finally { if (state()) { sending = false; disabled(); } }
    }
    root.addEventListener('submit', event => { event.preventDefault(); void respond('accept'); });
    decline.addEventListener('click', () => { void respond('decline'); }); cancel.addEventListener('click', () => { void respond('cancel'); });
    return root;
  }
  return Object.freeze({ render, clear });
});
