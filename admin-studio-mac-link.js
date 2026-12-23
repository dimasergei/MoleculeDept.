(() => {
  'use strict';

  // The owner enters a fresh secret on the other device. Only opaque mailbox
  // addresses and AES-GCM packets ever pass through Studio. The Mac alone
  // resolves a digest to an installed Ollama name and talks to loopback.
  const poll = 2400, idleHostPoll = 10000, packetLimit = 62000, plainLimit = 45000;
  const digestPattern = /^[a-f0-9]{64}$/, idPattern = /^[a-f0-9]{32}$/;
  const encode = text => new TextEncoder().encode(text);
  const hex = bytes => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
  const random = n => window.crypto.getRandomValues(new Uint8Array(n));
  const invalid = () => { throw Object.assign(Error('The encrypted Mac link could not be verified. Pair again.'), {code:'INVALID_MAC_PACKET'}); };
  const stopped = () => new DOMException('Mac request stopped.', 'AbortError');
  const check = signal => { if (signal?.aborted) throw stopped(); };
  const validText = text => typeof text === 'string' && text.trim() && encode(text).length <= 16384;
  const planner = 'work-plan-v1', synthesis = 'work-answer-v1';
  const validSystem = system => typeof system === 'string' && encode(system).length <= 16384;
  const workSchema = () => {
    const format = window.PureStudioLocalWork?.format;
    return format?.type === 'object' && format.properties && typeof format.properties === 'object' &&
      !Array.isArray(format.properties) ? format : null;
  };
  const workFingerprint = async format => format && new Uint8Array(await window.crypto.subtle.digest('SHA-256',
    encode('PURE-Mac-Work-v1/' + JSON.stringify(format))));
  const contextLengths = new Set(['maximum', 4096, 8192, 16384, 32768, 65536, 131072, 262144]);
  const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
  const fits = (kind, payload) => encode(JSON.stringify(['0'.repeat(32), Date.now(), kind, payload])).length <= plainLimit;

  function validHistory(history) {
    if (!Array.isArray(history) || history.length > 400 || history.length % 2) return false;
    let bytes = 0;
    for (let i = 0; i < history.length; i++) {
      const message = history[i];
      if (!exact(message, ['role', 'content']) || message.role !== (i % 2 ? 'assistant' : 'user') ||
          typeof message.content !== 'string' || !message.content.trim()) return false;
      const length = encode(message.content).length;
      if (length > 65536 || (bytes += length) > 524288) return false;
    }
    return true;
  }
  function extendedRequest(body) {
    const keys = ['digest', 'text', 'history', 'memory', 'contextLength'];
    if (body && Object.hasOwn(body, 'format')) {
      if (![planner, synthesis].includes(body.format) || !validSystem(body.system)) return false;
      keys.push('format', 'system');
    }
    return exact(body, keys) && validHistory(body.history) &&
      typeof body.memory === 'string' && encode(body.memory).length <= 8192 && contextLengths.has(body.contextLength);
  }
  // Keep recent complete exchanges. Storage is unaffected by the smaller
  // encrypted transport envelope, and the phone reports every omitted turn.
  function requestBody(digest, text, history = [], memory = '', contextLength = 'maximum', work = null) {
    const kind = work ? 'work' : 'chat';
    const body = { digest, text, history, memory, contextLength, ...work };
    if (!extendedRequest(body)) throw Error('The saved conversation or context setting is invalid.');
    body.history = history.map(({ role, content }) => ({ role, content }));
    let omittedTurns = 0, trimmedMemory = false;
    while (body.history.length && !fits(kind, body)) { body.history.splice(0, 2); omittedTurns++; }
    while (body.memory && !fits(kind, body)) {
      const characters = Array.from(body.memory);
      body.memory = characters.slice(0, Math.floor(characters.length * 0.8)).join('');
      trimmedMemory = true;
    }
    if (!fits(kind, body)) throw Error('This message is too large for the encrypted Mac link. Shorten it and try again.');
    return { body, omittedTurns, trimmedMemory };
  }
  function contextInfo(value, request) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        !Number.isSafeInteger(value.contextLength) || value.contextLength < 1024 || value.contextLength > 262144 ||
        value.requestedContextLength !== request.contextLength ||
        (request.contextLength !== 'maximum' && value.contextLength > request.contextLength) ||
        !Number.isSafeInteger(value.includedTurns) || value.includedTurns < 0 ||
        !Number.isSafeInteger(value.omittedTurns) || value.omittedTurns < 0 ||
        value.includedTurns + value.omittedTurns !== request.history.length / 2 ||
        typeof value.trimmedMemory !== 'boolean' || typeof value.nativeLimitVerified !== 'boolean') return null;
    const out = { requestedContextLength: value.requestedContextLength, contextLength: value.contextLength,
      includedTurns: value.includedTurns, omittedTurns: value.omittedTurns, trimmedMemory: value.trimmedMemory,
      nativeLimitVerified: value.nativeLimitVerified };
    if (value.budgetMethod === 'utf8-upper-bound') out.budgetMethod = value.budgetMethod;
    for (const key of ['inputUpperBound', 'inputBudget']) {
      if (Number.isSafeInteger(value[key]) && value[key] >= 0 && value[key] <= 1048576) out[key] = value[key];
    }
    if (typeof value.memoryEstimated === 'boolean') out.memoryEstimated = value.memoryEstimated;
    if (value.nativeContextLength === null || (Number.isSafeInteger(value.nativeContextLength) &&
        value.nativeContextLength >= 1024 && value.nativeContextLength <= 1048576)) out.nativeContextLength = value.nativeContextLength;
    // Only known diagnostic categories cross the link. Never relay an error,
    // local path, hostname or arbitrary text supplied by the service.
    if (['memory', 'native-limit', 'metadata-unavailable', 'Reduced after Ollama reported insufficient memory.']
      .includes(value.fallbackReason)) out.fallbackReason = value.fallbackReason;
    return out;
  }
  function sourceInfo(value) {
    return (Array.isArray(value) ? value : []).slice(0, 4).flatMap(row => {
      try {
        const url = new URL(row.url);
        if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href.length > 512 ||
            [...url.searchParams.keys()].some(key => /token|secret|password|signature|auth|api.?key|^sig$/i.test(key))) return [];
        return [{ title: typeof row.title === 'string' ? row.title.slice(0, 130) : url.hostname, url: url.href }];
      } catch { return []; }
    });
  }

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
  // fit in one packet. A trailing Work schema fingerprint, when there is
  // room, is ignored by older clients as an unknown digest. A missing or
  // mismatched fingerprint disables Work without changing ordinary Chat.
  function addInstalled(known, rows) {
    const extra = [];
    for (const {id,digest,bytes} of rows) {
      if (known.has(digest)) continue;
      if (typeof id !== 'string' || id.length > 200 || !/^[a-z0-9][a-z0-9_./-]*:[a-z0-9][a-z0-9_.-]*$/i.test(id) ||
          /\.\.|\/\/|:(cloud|remote)$/i.test(id) || typeof digest !== 'string' || !digestPattern.test(digest) ||
          !Number.isSafeInteger(bytes) || bytes <= 0) invalid();
      known.set(digest,{id,digest,bytes,name:id,installedOnly:true});
      extra.push({id,digest,bytes});
    }
    return extra;
  }
  function inventory(known, installed, fingerprint) {
    const bytes = new Uint8Array((known.size + 1) * 32);
    let length = 0;
    for (const row of installed) {
      const local = known.get(row.digest);
      if (!local || local.id.toLowerCase() !== row.id.toLowerCase()) continue;
      for (let i = 0; i < 64; i += 2) bytes[length++] = parseInt(row.digest.slice(i, i + 2), 16);
    }
    if (length > known.size * 32 || length > 32768) invalid();
    if (fingerprint && length < 32768 && !known.has(hex(fingerprint))) {
      bytes.set(fingerprint, length); length += 32;
    }
    return base64(bytes.subarray(0, length));
  }
  function unpack(known, value, fingerprint) {
    const bytes = decode(value), matched = new Map();
    if (bytes.length % 32 || bytes.length > 32768) invalid();
    for (let i = 0; i < bytes.length; i += 32) {
      const digest = hex(bytes.subarray(i, i + 32));
      if (known.has(digest)) matched.set(digest, known.get(digest));
    }
    const work = Boolean(fingerprint && bytes.length && !known.has(hex(fingerprint)) &&
      hex(bytes.subarray(-32)) === hex(fingerprint));
    return { matched, work };
  }
  function pause(signal, interval = poll) {
    check(signal);
    return new Promise((resolve, reject) => {
      const abort = () => { clearTimeout(timer); reject(stopped()); };
      const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, interval);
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
    // Retain compatibility with older peers that still advertise a deadline.
    let ends = Number.MAX_SAFE_INTEGER, timer;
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
      if (ends - Date.now() <= 2147483647) timer = setTimeout(() => close('Mac link expired. Pair again.'), Math.max(0, ends - Date.now()));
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
      if (body.length > plainLimit) invalid();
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
      let packet;
      for (;;) {
        try {
          ({ packet } = await post('mac_take', { slot: where }, s));
          break;
        } catch (err) {
          active(s);
          if ([401,403].includes(Number(err?.status)) || /UNAUTHORIZED|FORBIDDEN|SESSION_EXPIRED/.test(err?.code || '')) throw err;
          status('Waiting for the Mac link to reconnect…');
          await pause(s);
        }
      }
      active(s);
      if (packet === null) return null;
      try {
        return await authenticate(packet, where, s);
      } catch {
        active(s);
        invalid();
      }
    }
    async function authenticate(packet, where, s) {
      const bytes = decode(packet);
      if (bytes.length < 30) invalid();
      const raw = await subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: encode(where) }, await key, bytes.slice(12));
      if (raw.byteLength > plainLimit) invalid();
      const msg = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
      active(s);
      if (!Array.isArray(msg) || msg.length !== 4 || typeof msg[0] !== 'string' || !idPattern.test(msg[0]) ||
          !Number.isSafeInteger(msg[1]) || msg[1] < Date.now() - 75000 || msg[1] > Date.now() + 15000) invalid();
      return msg;
    }
    return { inbox, slot, send, take, active, close, status, known, signal, expiry, expires: () => ends };
  }

  function host({ service, ...options }) {
    const code = options.resumeCode || hex(random(16)), link = channel(code, options), seen = new Map();
    // Ordinary Chat may be wrapped with a web search helper. Work must call
    // the local generator directly for both decisions and final summaries.
    const ollama = window.PureStudioOllama;
    const format = typeof ollama?.chat === 'function' ? workSchema() : null;
    const { signal, known, take, slot, send, active } = link;
    const lost = () => link.close('Mac link interrupted. Check Studio and pair again.');
    async function handle([id, , kind, body]) {
      if (seen.has(id)) return;
      const now = Date.now();
      for (const [key, at] of seen) {
        if (now - at <= 90000) break;
        seen.delete(key);
      }
      seen.set(id, now);
      const listing = kind === 'list' && body === null;
      const extended = !listing && extendedRequest(body);
      const work = extended && Object.hasOwn(body, 'format');
      const accepted = work ? kind === 'work' && format :
        kind === 'chat' && (extended || exact(body, ['digest', 'text']));
      if (!listing && (!accepted || !known.has(body.digest) || !validText(body.text))) invalid();
      const job = scope(signal, listing ? 24000 : extended ? 600000 : 200000);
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
          if (listing) {
            const rows = await service.installed(job.signal);
            if (options.background) {
              for (const [key,m] of known) if (m.installedOnly) known.delete(key);
              const unique = [...new Map(rows.map(row=>[row.digest,row])).values()];
              const extra = addInstalled(known,unique);
              const catalog = inventory(known,unique,await workFingerprint(format));
              const candidate = {catalog,extra};
              result = extra.length && fits('reply',[link.expires(),candidate]) ? candidate : catalog;
            } else result = inventory(known,rows,await workFingerprint(format));
          }
          else {
            let context = null, sources = [];
            const options = { text: body.text, signal: job.signal };
            if (extended) Object.assign(options, { history: body.history, memory: body.memory, contextLength: body.contextLength,
              onContext: value => { context = contextInfo(value, body); } });
            if (work) {
              options.system = body.system;
              if (body.format === planner) options.format = format;
            } else if (extended) options.onSources = value => { sources = sourceInfo(value); };
            const answer = await (work ? ollama : service).chat(known.get(body.digest), options);
            const candidate = work ? { content: answer, context, format: body.format } : extended ? { content: answer, context, sources } : answer;
            if (typeof answer === 'string' && answer.trim() && fits('reply', [link.expires(), candidate])) result = candidate;
          }
        } catch (error) {
          // Let Work reduce the evidence and retry a pre-generation rejection.
          // Never forward service error text, paths or machine details.
          if (work && /does not fit the selected context window/i.test(error?.message)) {
            result = { format: body.format, error: 'context-fit' };
          }
        }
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
        let msg;
        try { msg = await take(link.inbox, signal); }
        catch (err) {
          if (signal.aborted || err?.code === 'INVALID_MAC_PACKET' || [401,403].includes(Number(err?.status)) || /UNAUTHORIZED|FORBIDDEN|SESSION_EXPIRED/.test(err?.code || '')) throw err;
          await pause(signal);
          continue;
        }
        if (msg) {
          try { await handle(msg); }
          catch (err) { if (err?.code === 'INVALID_MAC_PACKET') throw err; if (!signal.aborted) link.status('Request interrupted. Ready for the next request.'); }
        }
        else await pause(signal, options.background ? idleHostPoll : poll);
      }
    }
    void listen().catch(lost);
    return Object.freeze({ code, close: () => link.close() });
  }

  function join({ code, ...options }) {
    const link = channel(String(code || '').replace(/[\s-]/g, '').toLowerCase(), options);
    const schema = workSchema();
    let busy = false, installed = new Map(), supportsWork = false;
    async function exchange(kind, body, signal) {
      link.active(signal);
      if (busy) throw Error('Wait for the current Mac request to finish.');
      busy = true;
      const job = scope(link.signal, kind === 'list' ? 30000 : extendedRequest(body) ? 605000 : 205000, signal);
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
      } catch (err) {
        check(signal); check(link.signal);
        if (err?.code === 'INVALID_MAC_PACKET' || [401,403].includes(Number(err?.status))) {
          const message = 'Could not verify the Mac link. Check both devices and pair again.';
          link.close(message);
          throw Error(message);
        }
        const message = job.signal.aborted ? 'Mac link timed out. Check the code and keep your Mac awake.' :
          'Could not verify the Mac link. Check both devices and pair again.';
        // A failed request must never replay a job or invalidate the paired channel.
        if (!job.signal.aborted && !received) link.status(message);
        throw Error(message);
      } finally {
        if (!received && (kind === 'chat' || kind === 'work')) {
          const stop = scope(null, 5000);
          void link.send(link.slot('stop/' + id), id, 'stop', null, stop.signal).catch(() => {}).finally(stop.close);
        }
        job.close();
        busy = false;
      }
    }
    return Object.freeze({
      close: () => link.close(),
      get supportsWork() { return supportsWork && !link.signal.aborted; },
      async installed(signal) {
        const result = await exchange('list', null, signal);
        link.active(signal);
        if (result === null) throw Error('Check that Ollama is running with cloud access off on your Mac.');
        const known = new Map(link.known);
        const extended = Array.isArray(result?.extra);
        if (extended) addInstalled(known,result.extra);
        const inventory = unpack(known, extended ? result.catalog : result, await workFingerprint(schema));
        link.active(signal);
        installed = inventory.matched; supportsWork = inventory.work;
        return [...installed.values()];
      },
      async chat(model, { text, signal, onText, history, memory, contextLength, onContext, onSources, system, format } = {}) {
        link.active(signal);
        if (!model || !installed.has(model.digest) || installed.get(model.digest).id !== model.id) throw Error('Choose a verified model installed on the linked Mac.');
        if (!validText(text)) throw Error('Enter a message of up to 16,384 UTF-8 bytes.');
        let work = null;
        if (format !== undefined || system !== undefined) {
          if (format !== undefined && (!schema || format !== schema)) throw Error('Choose the built-in local Work response schema.');
          if (system !== undefined && !validSystem(system)) throw Error('Work instructions must fit within 16,384 UTF-8 bytes.');
          if (!supportsWork) throw Error('Refresh Studio on both devices and pair again to use local Work.');
          work = { format: format === undefined ? synthesis : planner, system: system ?? '' };
        }
        const kind = work ? 'work' : 'chat';
        const extended = Boolean(work) || history !== undefined || memory !== undefined || contextLength !== undefined || typeof onContext === 'function' || typeof onSources === 'function';
        const request = extended ? requestBody(model.digest, text, history, memory, contextLength, work) :
          { body: { digest: model.digest, text }, omittedTurns: 0, trimmedMemory: false };
        if (!fits(kind, request.body)) throw Error('This message is too large for the encrypted Mac link. Shorten it and try again.');
        const result = await exchange(kind, request.body, signal);
        link.active(signal);
        let answer = result;
        if (extended && result !== null) {
          if (work) {
            if (exact(result, ['format', 'error']) && result.format === work.format && result.error === 'context-fit') {
              throw Error('This message does not fit the selected context window. Choose a larger context or shorten it.');
            }
            if (!exact(result, ['content', 'context', 'format']) || result.format !== work.format) invalid();
          } else {
            if (!exact(result, ['content', 'context', 'sources']) && !exact(result, ['content', 'context'])) invalid();
            const sources = sourceInfo(result.sources);
            if (Object.hasOwn(result, 'sources') && JSON.stringify(sources) !== JSON.stringify(result.sources)) invalid();
            onSources?.(sources);
          }
          answer = result.content;
          const context = contextInfo(result.context, request.body);
          if (result.context !== null && !context) invalid();
          if (context) onContext?.({ ...context, omittedTurns: context.omittedTurns + request.omittedTurns,
            relayOmittedTurns: request.omittedTurns, trimmedMemory: context.trimmedMemory || request.trimmedMemory });
          else if (request.omittedTurns || request.trimmedMemory) onContext?.({ omittedTurns: request.omittedTurns,
            relayOmittedTurns: request.omittedTurns, trimmedMemory: request.trimmedMemory,
            nativeLimitVerified: false, budgetMethod: 'relay-byte-limit' });
        }
        if (typeof answer !== 'string' || !answer.trim()) throw Error('The linked Mac could not finish the reply. Check Ollama and the installed build.');
        if (work?.format !== planner) onText?.(answer);
        return answer;
      }
    });
  }

  window.PureStudioMacLink = Object.freeze({ host, join });
})();
