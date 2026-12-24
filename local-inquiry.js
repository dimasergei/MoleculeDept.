(() => {
  'use strict';

  const services = { pickup: 'Local pickup', delivery: 'Local delivery', question: 'Local service question' };
  const postalPattern = /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ -]?\d[ABCEGHJ-NPRSTV-Z]\d$/i;

  function connect(form) {
    if (form.dataset.localInquiryReady === 'true') return;
    const fields = form.elements;
    const button = form.querySelector('button[type="submit"]');
    const output = form.querySelector('[data-local-inquiry-status]');
    if (!button || !output || !['name', 'email', 'service', 'postal_code', 'message', 'consent'].every(name => fields.namedItem(name))) return;
    form.dataset.localInquiryReady = 'true';
    const label = button.querySelector('[data-local-submit-label]') || button;
    const idleLabel = label.textContent;
    let busy = false;
    let requestId = '';
    output.setAttribute('role', 'status');
    output.setAttribute('aria-live', 'polite');
    output.setAttribute('aria-atomic', 'true');

    function announce(message, state) {
      output.textContent = message;
      output.dataset.state = state;
    }

    function updatePostal() {
      const postal = fields.namedItem('postal_code');
      postal.required = fields.namedItem('service').value === 'delivery';
      postal.setAttribute('aria-required', String(postal.required));
      const value = postal.value.trim();
      postal.setCustomValidity(value && !postalPattern.test(value) ? 'Enter a valid Canadian postal code, such as N2L 3G1.' : '');
      const hint = form.querySelector('[data-local-postal-hint]');
      if (hint) hint.textContent = postal.required ? 'Required to check local delivery availability.' : 'Optional. This helps us check your area.';
    }

    fields.namedItem('service').addEventListener('change', updatePostal);
    fields.namedItem('postal_code').addEventListener('input', updatePostal);
    form.addEventListener('reset', () => window.setTimeout(updatePostal, 0));
    updatePostal();

    document.querySelectorAll('[data-local-service]').forEach(trigger => {
      trigger.addEventListener('click', event => {
        const service = trigger.dataset.localService;
        if (!Object.hasOwn(services, service)) return;
        event.preventDefault();
        if (busy) return;
        fields.namedItem('service').value = service;
        updatePostal();
        form.scrollIntoView?.({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
        const target = fields.namedItem('name').value.trim() ? fields.namedItem('service') : fields.namedItem('name');
        target.focus({ preventScroll: true });
      });
    });

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy) return;
      updatePostal();
      const service = fields.namedItem('service').value;
      const message = fields.namedItem('message').value.trim();
      fields.namedItem('message').setCustomValidity(message.length < 10 ? 'Please add a few details so we can help (at least 10 characters).' : message.length > 3600 ? 'Keep your message within 3,600 characters.' : '');
      if (!Object.hasOwn(services, service) || !form.reportValidity()) return;
      const value = name => String(fields.namedItem(name)?.value || '').trim();
      if (!fields.namedItem('consent').checked) return;
      if (!window.crypto?.randomUUID) {
        announce('This browser could not create a secure request. Please contact support@moleculedept.com.', 'error');
        return;
      }
      if (!requestId) requestId = window.crypto.randomUUID();
      const reference = 'REQ-' + requestId.toUpperCase();
      const postal = value('postal_code').replace(/[ -]/g, '').toUpperCase().replace(/^(.{3})(.{3})$/, '$1 $2');
      const body = {
        type: 'contact', request_id: requestId,
        name: value('name'), email: value('email'), organization: value('organization'),
        country: 'Canada', topic: services[service], website: value('website'), consent: true,
        message: [services[service] + ' inquiry', ...(postal ? ['Postal code: ' + postal] : []), '', message].join('\n')
      };
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 25000);
      busy = true;
      button.disabled = true;
      form.setAttribute('aria-busy', 'true');
      label.textContent = 'Sending…';
      announce('Sending your local request…', 'pending');
      try {
        const response = await fetch('/api/customer-config', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body), signal: controller.signal
        });
        let result;
        try { result = await response.json(); } catch { throw new Error('We could not confirm your request. Retry with the same details, or contact support@moleculedept.com.'); }
        if (!response.ok) {
          if (response.status === 409) throw new Error('Your earlier request may already be saved. Contact support@moleculedept.com with the reference below before submitting different details.');
          if (response.status === 429) throw new Error('Please wait a moment before retrying. Your details are still here.');
          throw new Error(typeof result.error === 'string' && result.error.length < 500 ? result.error : 'We could not confirm your request. Please retry or contact support@moleculedept.com.');
        }
        if (result.received !== true || result.saved !== true || result.reference !== reference) {
          throw new Error('We could not confirm your request. Retry with the same details, or contact support@moleculedept.com.');
        }
        announce('Request received. Reference: ' + result.reference + '. PURE will reply to confirm availability and arrangements. No order has been placed.', 'success');
        // Only the public service choice is exposed to optional analytics. No
        // request reference, customer details or message leaves this handler.
        window.dispatchEvent(new CustomEvent('pure:local-inquiry-success', { detail: { service } }));
        requestId = '';
        form.reset();
        updatePostal();
      } catch (error) {
        const message = error?.name === 'AbortError' || error instanceof TypeError
          ? 'We could not confirm your request. Retry with the same details, or contact support@moleculedept.com.'
          : error.message || 'We could not confirm your request. Please try again.';
        announce(message + ' Reference: ' + reference + '.', 'error');
      } finally {
        window.clearTimeout(timer);
        busy = false;
        button.disabled = false;
        label.textContent = idleLabel;
        form.removeAttribute('aria-busy');
      }
    });
    fields.namedItem('message').addEventListener('input', () => fields.namedItem('message').setCustomValidity(''));
    // Enable only after the private JSON submit handler is ready.
    button.disabled = false;
  }

  const initialize = () => document.querySelectorAll('form[data-local-inquiry]').forEach(connect);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
})();
