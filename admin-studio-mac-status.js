(() => {
  'use strict';

  // An Ollama API response alone could come from a temporary Terminal process.
  // This independent, read-only LaunchAgent reports no prompts, paths or models.
  const endpoint = 'http://127.0.0.1:11436/v1/status';
  const unavailable = status => ({ status, freeBytes: null });
  async function denied() {
    for (const name of ['loopback-network', 'local-network-access']) {
      try {
        if ((await navigator.permissions?.query({ name }))?.state === 'denied') return true;
      } catch { /* Permission names vary by browser. */ }
    }
    return false;
  }
  async function probe(signal) {
    if (window.location.origin !== 'https://www.moleculedept.com') return unavailable('unavailable');
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 4500);
    try {
      const response = await window.fetch(endpoint, {
        method: 'GET', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer',
        cache: 'no-store', redirect: 'error', signal: controller.signal
      });
      const length = Number(response.headers.get('Content-Length'));
      if (!response.ok || response.redirected || !Number.isSafeInteger(length) || length < 1 || length > 512 ||
          response.headers.get('Content-Type')?.split(';')[0] !== 'application/json') return unavailable('incorrect');
      const report = await response.json();
      if (report?.version !== 1 || !['ready', 'starting', 'stopped', 'incorrect'].includes(report.status) ||
          (report.freeBytes !== null && (!Number.isSafeInteger(report.freeBytes) || report.freeBytes < 0)))
        return unavailable('incorrect');
      return { status: report.status, freeBytes: report.freeBytes };
    } catch {
      if (signal?.aborted) throw new DOMException('Mac status cancelled.', 'AbortError');
      return unavailable(await denied() ? 'permission' : 'unavailable');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }
  window.PureStudioMacStatus = Object.freeze({ probe });
})();
