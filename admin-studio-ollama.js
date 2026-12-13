(() => {
  'use strict';

  // This is a separate, local-only listener. Never use an address from a model,
  // follow redirects, or retry through the Studio API or Ollama's cloud service.
  const origin = 'http://127.0.0.1:11435';
  const digestOK = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  const idOK = id => typeof id === 'string' && id.length <= 200 &&
    /^(?:(?:[a-z0-9][a-z0-9_-]*\/)?[a-z0-9][a-z0-9_.-]*:[a-z0-9][a-z0-9_.-]*|hf\.co\/[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9_.-]*:Q4_K_M)$/i.test(id) &&
    !/\.\.|cloud|remote/i.test(id);
  const remote = row => Boolean(row?.remote_host || row?.remote_model || row?.cloud || row?.remote || row?.signin_url);
  const fail = message => { throw new Error(message); };
  const stopped = () => new DOMException('Local request stopped.', 'AbortError');
  const invalid = () => fail('Ollama returned an invalid or incomplete response.');
  const parse = value => { try { return JSON.parse(value); } catch { invalid(); } };

  // Bound discovery, generation and download progress, even without a
  // Content-Length header. Decoder state survives split multibyte characters.
  async function read(path, signal, body, consume) {
    if (signal?.aborted) throw stopped();
    const controller = new AbortController();
    let reader, size = 0;
    const abort = () => {
      controller.abort();
      if (reader) void reader.cancel().catch(() => {});
    };
    const download = path === '/api/pull';
    const timer = setTimeout(abort, download ? 3600000 : body ? 180000 : 10000);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const response = await window.fetch(origin + path, {
        mode: 'cors', redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        signal: controller.signal, method: body ? 'POST' : 'GET',
        ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
      });
      if (response.status === 404 && path === '/api/status') fail('Update Ollama to a version with local-only status checks.');
      if (!response.ok || response.redirected) fail('Local Ollama request failed (HTTP ' + response.status + ').');
      const format = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
      if (!response.body || (format !== 'application/json' && !(body && format === 'application/x-ndjson'))) invalid();
      reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8', { fatal: true });
      while (!controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (controller.signal.aborted) break;
        if (done) { consume(decoder.decode(), true); return; }
        size += value.byteLength;
        if (size > (download ? 16 : 2) * 1024 * 1024) fail('Ollama response exceeded the size limit.');
        consume(decoder.decode(value, { stream: true }), false);
      }
      throw stopped();
    } catch (error) {
      if (signal?.aborted) throw stopped();
      if (controller.signal.aborted) fail('Local Ollama request timed out.');
      if (error instanceof TypeError) fail('Check that Ollama is running on port 11435 and allow local network access in this browser.');
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      abort();
    }
  }

  async function json(path, signal) {
    let value = '';
    await read(path, signal, null, part => { value += part; });
    return parse(value);
  }

  async function inventory(signal) {
    // /api/status exposes the effective cloud setting, independent of how
    // the user started Ollama. Fail closed on unsupported or missing status.
    const status = await json('/api/status', signal);
    if (status?.cloud?.disabled !== true || status.error) fail('Restart local Ollama with OLLAMA_NO_CLOUD=1 before connecting.');
    const data = await json('/api/tags', signal);
    if (!Array.isArray(data?.models) || data.error || data.models.length > 5000) invalid();
    const entries = new Map();
    for (const row of data.models) {
      const id = row?.name ?? row?.model;
      if (!idOK(id)) continue;
      const key = id.toLowerCase();
      const usable = !entries.has(key) && !remote(row) && (!row.model || row.model === id) &&
        digestOK(row.digest) && Number.isSafeInteger(row.size) && row.size > 0;
      entries.set(key, usable ? { id, digest: row.digest, bytes: row.size } : null);
    }
    return entries;
  }

  async function installed(signal) {
    return [...(await inventory(signal)).values()].filter(Boolean);
  }

  // Only the Mac UI can request a download. Never accept a URL, override an
  // existing tag, pass registry credentials or install through the phone relay.
  async function download(record, { signal, onProgress } = {}) {
    const { id, digest } = record || {};
    const catalog = window.PureStudioLocalModels;
    if (!idOK(id) || !digestOK(digest) || remote(record) || !Array.isArray(catalog) ||
        !catalog.some(m => m.id === id && m.digest === digest && m.bytes === record.bytes))
      fail('Select a build from the local catalog.');
    const before = await inventory(signal), key = id.toLowerCase();
    if (before.has(key)) {
      if (before.get(key)?.digest !== digest) fail('An existing version uses this name. No download started.');
      return [...before.values()].filter(Boolean);
    }
    let pending = '', success = false, largest = 0;
    await read('/api/pull', signal, { model: id, stream: true }, (part, end) => {
      const lines = (pending + part).split('\n');
      pending = end ? '' : lines.pop();
      if (pending.length > 65536) invalid();
      for (const line of lines) {
        if (!line.trim()) continue;
        if (success || line.length > 65536) invalid();
        const row = parse(line);
        if (row?.error) fail('Ollama could not download this build. Check your connection and free space.');
        if (!row || typeof row.status !== 'string' || remote(row)) invalid();
        success = row.status === 'success';
        if (Number.isSafeInteger(row.completed) && row.completed > largest && row.completed <= row.total &&
            Number.isSafeInteger(row.total)) {
          largest = row.completed;
          onProgress?.(largest);
        }
      }
    });
    if (!success) fail('Download incomplete. Check Ollama and try again.');
    const after = await installed(signal);
    if (!after.some(m => m.id.toLowerCase() === key && m.digest === digest))
      fail('The download differs from the verified build. Studio will keep it disabled.');
    return after;
  }

  async function chat(record, { text, signal, onText } = {}) {
    const { id, digest } = record || {};
    if (!idOK(id) || !digestOK(digest) || remote(record)) fail('Choose a verified local model.');
    if (typeof text !== 'string' || !text.trim() || new TextEncoder().encode(text).length > 3072)
      fail('Enter a message of up to 3,072 UTF-8 bytes.');
    // Recheck the exact manifest at send time. A registry tag is mutable.
    const models = await installed(signal);
    const installedModel = models.find(m => m.id.toLowerCase() === id.toLowerCase() && m.digest === digest);
    if (!installedModel) fail('Install the matching model version, then refresh local models.');
    const request = { model: installedModel.id, messages: [{ role: 'user', content: text }], stream: true, think: false,
      options: { num_ctx: 4096, num_predict: 768 } };
    let pending = '', answer = '', done = false;
    await read('/api/chat', signal, request, (part, end) => {
      const lines = (pending + part).split('\n');
      pending = end ? '' : lines.pop();
      if (pending.length > 65536) invalid();
      for (const line of lines) {
        if (signal?.aborted) throw stopped();
        if (!line.trim()) continue;
        if (done || line.length > 65536) invalid();
        const row = parse(line);
        if (row?.error) fail('Local generation failed. Check available memory and the installed model.');
        if (row?.model !== installedModel.id || remote(row) || typeof row.done !== 'boolean') invalid();
        const msg = row.message;
        if (!msg || msg.role !== 'assistant' || typeof msg.content !== 'string' || msg.tool_calls?.length || msg.images?.length) invalid();
        done = row.done;
        if (msg.content) {
          answer += msg.content;
          if (answer.length > 65536) invalid();
          onText?.(msg.content);
        }
        if (done && row.done_reason === 'length') fail('Local reply reached the output limit. Try a shorter request.');
        if (done && row.done_reason && row.done_reason !== 'stop') invalid();
      }
    });
    if (signal?.aborted) throw stopped();
    if (!done || !answer.trim() || pending) invalid();
    return answer;
  }

  window.PureStudioOllama = Object.freeze({ installed, download, chat });
})();
