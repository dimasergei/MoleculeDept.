(() => {
  'use strict';

  // The owner enters a fresh secret on the other device. Only opaque mailbox
  // addresses and AES-GCM packets ever pass through Studio. The Mac alone
  // resolves a digest to an installed Ollama name and talks to loopback.
  const lifetime = 15 * 60 * 1000, poll = 2400, packetLimit = 62000;
  const digestPattern = /^[a-f0-9]{64}$/, idPattern = /^[a-f0-9]{32}$/;
  const encode = text => new TextEncoder().encode(text);
  const hex = bytes => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
  const random = n => window.crypto.getRandomValues(new Uint8Array(n));
  const invalid = () => { throw Error('The encrypted Mac link could not be verified. Pair again.'); };
  const stopped = () => new DOMException('Mac request stopped.', 'AbortError');
  const check = signal => { if (signal?.aborted) throw stopped(); };
  const validText = text => typeof text === 'string' && text.trim() && encode(text).length <= 3072;

  function base64(bytes) {
    let value = '';
    for (let i = 0; i < bytes.length; i += 4096) value += String.fromCharCode(...bytes.subarray(i, i + 4096));
    return btoa(value).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  }
  function decode(value) {
    if (typeof value !== 'string' || value.length > packetLimit || /[^A-Za-z0-9_-]/.test(value)) invalid();
    const bytes = Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
    if (base64(bytes) !== value) invalid();
    return bytes;
  }
  // Pack the intersection as 32-byte digests. Even 1,024 installed builds
  // fit in one packet. No other information about the computer is shared.
  function inventory(known, installed) {
    const bytes = new Uint8Array(known.size * 32);
    let length = 0;
    for (const row of installed) {
      const local = known.get(row.digest);
      if (!local || local.id.toLowerCase() !== row.id.toLowerCase()) continue;
      for (let i = 0; i < 64; i += 2) bytes[length++] = parseInt(row.digest.slice(i, i + 2), 16);
    }
    if (length > bytes.length || length > 32768) invalid();
    return base64(bytes.subarray(0, length));
  }
  function unpack(known, value) {
    const bytes = decode(value), matched = new Map();
    if (bytes.length % 32 || bytes.length > 32768) invalid();
    for (let i = 0; i < bytes.length; i += 32) {
      const digest = hex(bytes.subarray(i, i + 32));
      if (known.has(digest)) matched.set(digest, known.get(digest));
    }
    return matched;
  }
  function pause(signal) {
    check(signal);
    return new Promise((resolve, reject) => {
      const abort = () => { clearTimeout(timer); reject(stopped()); };
      const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, poll);
      signal.addEventListener('abort', abort, { once: true });
    });
  }
  function scope(parent, timeout, extra) {
    const controller = new AbortController(), abort = () => controller.abort();
    const timer = setTimeout(abort, timeout);
    for (const s of [parent, extra]) {
      if (s?.aborted) abort();
      else s?.addEventListener('abort', abort, { once: true });
    }
    return { signal: controller.signal, close() {
      clearTimeout(timer);
      for (const s of [parent, extra]) s?.removeEventListener('abort', abort);
      abort();
    } };
  }
  function channel(code, { api, models, onStatus }) {
    const subtle = window.crypto?.subtle;
    if (!subtle || typeof api !== 'function') throw Error('Open Studio securely to pair your Mac.');
    if (!idPattern.test(code)) throw Error('Enter the 32-character code shown on your Mac.');
    const known = new Map(models.filter(m => typeof m.id === 'string' && digestPattern.test(m.digest)).map(m => [m.digest, m]));
    const master = new AbortController(), signal = master.signal;
    let ends = Date.now() + lifetime, timer;
    const status = message => { if (!signal.aborted) onStatus?.(message, false); };
    function close(reason) {
      if (signal.aborted) return;
      clearTimeout(timer);
      master.abort();
      if (reason) onStatus?.(reason, true);
    }
    function expiry(value) {
      if (!Number.isSafeInteger(value)) invalid();
      ends = Math.min(ends, value);
      clearTimeout(timer);
      timer = setTimeout(() => close('Mac link expired. Pair again.'), Math.max(0, ends - Date.now()));
    }
    function active(s) {
      if (Date.now() >= ends) close('Mac link expired. Pair again.');
      check(signal); check(s);
    }
    expiry(ends);
    const derive = label => subtle.digest('SHA-256', encode('PURE-Mac-v1/' + label + '/' + code));
    const slot = async label => hex(new Uint8Array(await derive('slot/' + label)));
    const inbox = slot('inbox');
    const key = derive('key').then(raw => subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']));
    async function post(name, body, s) {
      check(s);
      const call = scope(s, 12000);
      // Session recovery can outlive a cancelled HTTP request. Do not let
      // that keep the link's poll loop alive or deliver a late response.
      let abort;
      const cancelled = new Promise((_, reject) => {
        abort = () => reject(stopped());
        call.signal.addEventListener('abort', abort, { once: true });
      });
      try {
        const result = await Promise.race([api(name, body, { signal: call.signal }), cancelled]);
        check(call.signal);
        return result;
      } finally {
        call.signal.removeEventListener('abort', abort);
        call.close();
      }
    }
    async function send(address, id, kind, payload, s) {
      const iv = random(12), where = await address;
      const body = encode(JSON.stringify([id, Date.now(), kind, payload]));
      const ciphertext = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encode(where) }, await key, body);
      const bytes = new Uint8Array(iv.length + ciphertext.byteLength);
      bytes.set(iv); bytes.set(new Uint8Array(ciphertext), iv.length);
      const packet = base64(bytes);
      if (packet.length > packetLimit) invalid();
      // A final best-effort stop may outlive closing the phone's dialog.
      if (kind !== 'stop') active(s);
      if ((await post('mac_send', { slot: where, packet }, s))?.ok !== true) invalid();
    }
    async function take(address, s) {
      const where = await address;
      active(s);
      const { packet } = await post('mac_take', { slot: where }, s);
      active(s);
      if (packet === null) return null;
      const bytes = decode(packet);
      if (bytes.length < 30) invalid();
      const raw = await subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: encode(where) }, await key, bytes.slice(12));
      const msg = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
      active(s);
      if (!Array.isArray(msg) || msg.length !== 4 || typeof msg[0] !== 'string' || !idPattern.test(msg[0]) ||
          !Number.isSafeInteger(msg[1]) || msg[1] < Date.now() - 75000 || msg[1] > Date.now() + 15000) invalid();
      return msg;
    }
    return { inbox, slot, send, take, active, close, status, known, signal, expiry, expires: () => ends };
  }

  function host({ service, ...options }) {
    const code = hex(random(16)), link = channel(code, options), seen = new Set();
    const { signal, known, take, slot, send, active } = link;
    const lost = () => link.close('Mac link interrupted. Check Studio and pair again.');
    async function handle([id, , kind, body]) {
      if (seen.has(id)) return;
      seen.add(id);
      const listing = kind === 'list' && body === null;
      if (!listing && (kind !== 'chat' || !body || Object.keys(body).length !== 2 ||
          !known.has(body.digest) || !validText(body.text))) invalid();
      const job = scope(signal, listing ? 24000 : 200000);
      const stopSlot = slot('stop/' + id);
      async function cancelled() {
        const stop = await take(stopSlot, job.signal);
        if (!stop) return false;
        if (stop[0] !== id || stop[2] !== 'stop' || stop[3] !== null) invalid();
        job.close();
        return true;
      }
      async function monitor() {
        while (!job.signal.aborted) {
          await pause(job.signal);
          if (await cancelled()) return;
        }
      }
      try {
        if (!listing) {
          if (await cancelled()) return;
          void monitor().catch(() => { if (!job.signal.aborted) lost(); });
        }
        link.status(listing ? 'Checking installed models…' : 'Running a linked request on this Mac…');
        let result = null;
        try {
          if (listing) result = inventory(known, await service.installed(job.signal));
          else {
            const answer = await service.chat(known.get(body.digest), { text: body.text, signal: job.signal });
            if (typeof answer === 'string' && answer.trim() && encode(JSON.stringify(answer)).length <= 45500) result = answer;
          }
        } catch { /* Never forward local service errors or machine details. */ }
        if (job.signal.aborted) return;
        active(job.signal);
        await send(slot('reply/' + id), id, 'reply', [link.expires(), result], job.signal);
      } finally {
        job.close();
        link.status('Mac link active. Keep this window open and your Mac awake.');
      }
    }
    async function listen() {
      while (!signal.aborted) {
        const msg = await take(link.inbox, signal);
        if (msg) await handle(msg);
        else await pause(signal);
      }
    }
    void listen().catch(lost);
    return Object.freeze({ code, close: () => link.close() });
  }

  function join({ code, ...options }) {
    const link = channel(String(code || '').replace(/[\s-]/g, '').toLowerCase(), options);
    let busy = false, installed = new Map();
    async function exchange(kind, body, signal) {
      link.active(signal);
      if (busy) throw Error('Wait for the current Mac request to finish.');
      busy = true;
      const job = scope(link.signal, kind === 'list' ? 30000 : 205000, signal);
      const id = hex(random(16)), reply = link.slot('reply/' + id);
      let received = false;
      try {
        await link.send(link.inbox, id, kind, body, job.signal);
        for (;;) {
          const msg = await link.take(reply, job.signal);
          if (msg) {
            if (msg[0] !== id || msg[2] !== 'reply' || !Array.isArray(msg[3]) || msg[3].length !== 2) invalid();
            link.expiry(msg[3][0]);
            link.active(job.signal);
            received = true;
            return msg[3][1];
          }
          await pause(job.signal);
        }
      } catch {
        check(signal); check(link.signal);
        const message = job.signal.aborted ? 'Mac link timed out. Check the code and keep your Mac awake.' :
          'Could not verify the Mac link. Check both devices and pair again.';
        link.close(message);
        throw Error(message);
      } finally {
        if (!received && kind === 'chat') {
          const stop = scope(null, 5000);
          void link.send(link.slot('stop/' + id), id, 'stop', null, stop.signal).catch(() => {}).finally(stop.close);
        }
        job.close();
        busy = false;
      }
    }
    return Object.freeze({
      close: () => link.close(),
      async installed(signal) {
        const result = await exchange('list', null, signal);
        link.active(signal);
        if (result === null) throw Error('Check that Ollama is running with cloud access off on your Mac.');
        installed = unpack(link.known, result);
        return [...installed.values()];
      },
      async chat(model, { text, signal, onText } = {}) {
        link.active(signal);
        if (!model || !installed.has(model.digest) || installed.get(model.digest).id !== model.id) throw Error('Choose a verified model installed on the linked Mac.');
        if (!validText(text)) throw Error('Enter a message of up to 3,072 UTF-8 bytes.');
        const answer = await exchange('chat', { digest: model.digest, text }, signal);
        link.active(signal);
        if (typeof answer !== 'string' || !answer.trim()) throw Error('The linked Mac could not finish the reply. Check Ollama and the installed build.');
        onText?.(answer);
        return answer;
      }
    });
  }

  window.PureStudioMacLink = Object.freeze({ host, join });
})();
