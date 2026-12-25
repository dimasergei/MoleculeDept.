(() => {
  'use strict';

  // Desktop calls Ollama directly. Saved conversations stay in the owner account. An opted-in
  // phone can exchange encrypted messages with the owner's open desktop tab.
  const isPhone = () => document.documentElement.dataset.pureNative === 'ios' ||
    !!window.PureNativeLifecycle || /PURE-iOS|iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const size = bytes => bytes < 1e9 ? Math.ceil(bytes / 1e6) + ' MB' : (bytes / 1e9).toFixed(2) + ' GB';
  const preferred = 'fredrezones55/Qwen3.5-Uncensored-HauhauCS-Aggressive:9b';
  const mIsPick = m => m?.id === preferred;
  const picks = [preferred, 'qwen3:0.6b', 'qwen2.5-coder:7b', 'deepseek-r1:8b', 'gemma3:4b', 'qwen3:8b'];
  function purpose(m) {
    if (mIsPick(m)) return 'Main model';
    if (/coder|code|coding/i.test(m.name)) return 'Coding';
    if (/reason|deepseek r1|think/i.test(m.name)) return 'Reasoning';
    return m.bytes < 2200000000 ? 'Lightweight' : 'General';
  }
  function suitability(m) {
    if (m.bytes < 2500000000) return 'Light memory use';
    return m.bytes < 5700000000 ? 'Likely a good fit' : 'Tighter fit · close other large apps';
  }
  function valid(m) {
    if (['huihui_ai/qwen3.5-abliterated:35b-a3b-q4_k','huihui_ai/gpt-oss-abliterated:20b'].includes(String(m?.id || '').toLowerCase())) return false;
    if (m?.installedOnly === true) {
      return typeof m.id === 'string' && m.id.length <= 200 &&
        /^[a-z0-9][a-z0-9_.\/-]*:[a-z0-9][a-z0-9_.-]*$/i.test(m.id) &&
        !/\s|\.\.|\/\//.test(m.id) && !/:(?:cloud|remote)$/i.test(m.id) && typeof m.name === 'string' && !!m.name.trim() &&
        typeof m.digest === 'string' && /^[a-f0-9]{64}$/.test(m.digest) &&
        Number.isSafeInteger(m.bytes) && m.bytes > 0;
    }
    // Catalog rows retain their pinned registry source. Installed Ollama models
    // are selectable independently of this catalog and of published digests.
    return typeof m?.id === 'string' && m.id.length <= 200 &&
      /^(?:(?:[a-z0-9][a-z0-9_-]*\/)?[a-z0-9][a-z0-9_.-]*:[a-z0-9][a-z0-9_.-]*|hf\.co\/[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9_.-]*:Q4_K_M)$/i.test(m.id) &&
      !/\.\.|cloud|remote/i.test(m.id) && typeof m.name === 'string' && m.name.trim() &&
      m.source === (m.id.startsWith('hf.co/') ? 'https://huggingface.co/' + m.id.slice(6).split(':')[0]
        : 'https://ollama.com/' + (m.id.includes('/') ? '' : 'library/') + m.id) &&
      typeof m.digest === 'string' && /^[a-f0-9]{64}$/.test(m.digest) && Number.isSafeInteger(m.bytes) && m.bytes > 0;
  }
  function asInstalledModel(model, catalog = window.PureStudioLocalModels || []) {
    if (!model || typeof model.id !== 'string') return null;
    const known = catalog.find(row =>
      row.id.toLowerCase() === model.id.toLowerCase() &&
      row.digest === model.digest && row.bytes === model.bytes);
    if (known && valid(known)) return { ...known };
    const local = { id: model.id, name: model.id, bytes: model.bytes,
      digest: model.digest, standard: false, installedOnly: true };
    return valid(local) ? local : null;
  }
  function node(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  }
  function button(text, action, cls = 'st-button') {
    const b = node('button', cls, text);
    b.type = 'button'; b.onclick = action;
    return b;
  }
  function link(label, url) {
    const a = node('a', '', label);
    a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    return a;
  }
  function command(label, text) {
    const block = node('section', 'st-local-command'), heading = node('div', 'st-local-line');
    const copy = button('Copy', async () => {
      try { await navigator.clipboard.writeText(text); copy.textContent = 'Copied'; }
      catch { copy.textContent = 'Select text below'; }
    }, 'st-text-button');
    copy.setAttribute('aria-label', 'Copy ' + label.toLowerCase());
    heading.append(node('strong', '', label), copy);
    block.append(heading, node('pre', 'st-setup-code', text));
    return block;
  }

  // One owner session, independent of the dialog. Closing Settings lets a
  // requested queue finish. Signing out stops discovery and all pending work.
  const reserve = 20e9;
  const total = rows => rows.reduce((n, row) => n + row.bytes, 0);
  const probe = async signal => {
    try { return await window.PureStudioMacStatus?.probe(signal) || { status: 'unavailable' }; }
    catch { return { status: 'unavailable' }; }
  };
  const capacity = info => Number.isSafeInteger(info.freeBytes) && info.freeBytes >= 0 ? info.freeBytes : null;
  let manager;
  function createManager(service) {
    const state = { status: '', models: null, free: null, queue: [], message: '' };
    const listeners = new Set();
    let current, active, timer, attempts = 0, waitUntil = 0, closed = false;
    const emit = kind => { if (!closed) for (const notify of listeners) notify(kind); };
    const reserved = () => total(state.queue.filter(job => !job.remove).map(job => job.model));
    const clearError = () => { state.message = ''; emit('message'); };
    function schedule() {
      clearTimeout(timer);
      if (closed || state.status === 'ready' || state.status === 'permission') return;
      if (Date.now() < waitUntil) timer = setTimeout(refresh, 4000);
      else if (attempts < 3) timer = setTimeout(refresh, [1200, 3600, 8000][attempts++]);
    }
    function refresh({ inventoryOnly = false } = {}) {
      if (closed) return;
      if (current) return inventoryOnly ? current.inventory : current.promise;
      clearTimeout(timer);
      const controller = new AbortController(), { signal } = controller;
      const task = current = { controller };
      if (!state.status) { state.status = 'starting'; emit(); }
      // Ollama already verifies local-only mode before listing models. The
      // optional startup agent supplies disk space and setup diagnostics, so
      // the picker needn't wait on that independent loopback request.
      const inventory = Promise.resolve(service.installed(signal));
      task.inventory = inventory.then(rows => signal.aborted ? null : rows, () => null);
      task.promise = Promise.allSettled([probe(signal), inventory]).then(([proof, local]) => {
        if (signal.aborted || current !== task) return;
        const info = proof.value || {};
        const previous = { status:state.status, free:state.free, models:state.models };
        state.models = local.value || null;
        state.free = capacity(info);
        state.status = info.status || 'unavailable';
        if (state.status !== 'permission' && /cloud disabled|local-only status|invalid or incomplete/i.test(local.reason?.message))
          state.status = 'incorrect';
        else if (state.status === 'ready' && !state.models) state.status = 'failed';
        else if (state.status === 'starting' && attempts >= 3 && Date.now() >= waitUntil) state.status = 'failed';
        if (state.status === 'ready') { attempts = 0; waitUntil = 0; }
        current = null;
        // Avoid replacing a focused search field while waiting for installation.
        if (previous.status !== state.status || previous.free !== state.free ||
            JSON.stringify(previous.models) !== JSON.stringify(state.models)) emit();
        schedule();
        return state.models;
      });
      return inventoryOnly ? task.inventory : task.promise;
    }
    function wake() {
      if (document.visibilityState !== 'hidden' && state.status !== 'ready') { attempts = 0; void refresh(); }
    }
    function waitForSetup() {
      waitUntil = Date.now() + 30 * 60 * 1000;
      // Keep the download link and instructions in place for the browser's
      // default click action. Recheck when the user returns from setup.
      schedule();
    }
    function retry() { attempts = 0; state.status = 'starting'; emit(); return refresh(); }
    function add(model, previousDigest, remove = false) {
      if (closed || !valid(model) || !state.models || state.queue.some(j => j.model.id === model.id)) return;
      if (!remove && (state.free === null || state.free - reserved() - model.bytes < reserve)) {
        state.message = state.free === null ? 'Finish Mac setup so Studio can check disk space.' :
          'This download would leave less than 20 GB free. Clear space or cancel another download.';
        emit('message'); return;
      }
      state.queue.push({ model, previousDigest, remove, controller: new AbortController() });
      emit(); void drain();
    }
    function cancel(job) {
      if (closed || !state.queue.includes(job) || job.remove) return;
      job.controller.abort();
      if (active !== job) state.queue.splice(state.queue.indexOf(job), 1);
      emit();
    }
    async function run(job) {
      const { model, previousDigest, remove, controller: { signal } } = job;
      if (signal.aborted) return;
      if (remove) return service.remove(model, { previousDigest, signal });
      const info = await probe(signal);
      if (signal.aborted) return;
      state.free = capacity(info);
      if (info.status !== 'ready' || state.free === null) throw Error('Check Mac setup and available disk space, then try again.');
      if (state.free - model.bytes < reserve) throw Error('Download stopped to keep 20 GB free on your Mac.');
      return service.download(model, { previousDigest, signal, onProgress(bytes) {
        if (active !== job || signal.aborted || bytes - (job.progress || 0) < 1000000) return;
        job.progress = bytes; emit('progress');
      } });
    }
    async function drain() {
      if (active || closed || !state.queue.length) return;
      const job = active = state.queue[0], { signal } = job.controller;
      try {
        // Cross-tab coordination where Web Locks is available. Check space
        // after obtaining the lock, as an earlier tab may have consumed it.
        const rows = await (navigator.locks?.request
          ? navigator.locks.request('pure-studio-mac-model', { signal }, () => run(job)) : run(job));
        if (!closed && !signal.aborted && rows) {
          current?.controller.abort(); current = null;
          state.models = rows;
        }
      } catch (error) {
        if (!signal.aborted) state.message = job.model.name + ' · ' + (error.message || 'Check the connection and try again.');
      } finally {
        if (!closed) {
          // A cancelled stream can leave partial files. Re-read actual disk
          // space and only accept a fresh, independently verified inventory.
          const info = await probe();
          if (!closed) {
            state.free = capacity(info);
            if (info.status !== 'ready') { state.status = info.status; schedule(); }
            state.queue.shift(); active = null;
            emit();
            void drain();
          }
        }
      }
    }
    window.addEventListener('focus', wake);
    document.addEventListener('visibilitychange', wake);
    return { state, listeners, retry, refresh, waitForSetup, add, cancel, reserved, clearError,
      dispose() {
        closed = true; clearTimeout(timer); listeners.clear();
        current?.controller.abort();
        for (const job of state.queue) job.controller.abort();
        window.removeEventListener('focus', wake);
        document.removeEventListener('visibilitychange', wake);
      }
    };
  }
  function desktop() {
    if (!isPhone() && window.PureStudioOllama) return manager ||= createManager(window.PureStudioOllama);
  }
  function start() { return desktop()?.refresh(); }
  async function installed() {
    const models = await desktop()?.refresh({ inventoryOnly: true });
    if (!models) throw Error('Check Local models in Settings.');
    return models;
  }
  let sharedHost = null, pairingGeneration = 0;
  function stop() {
    pairingGeneration++;
    sharedHost?.link.close(); sharedHost = null;
    manager?.dispose(); manager = null;
  }
  async function savedPair(identity, role) {
    const key = 'pure.mac.session.v2:' + identity + ':' + role;
    if (window.indexedDB) {
      try {
        const saved = await pairingRecord(key,'read');
        if (saved) return saved;
      } catch {}
    }
    try {
      const value = sessionStorage.getItem(key);
      return /^[a-f0-9]{32}$/.test(value || '') ? value : '';
    } catch { return ''; }
  }
  function startHost(identity, api, models, code, report) {
    if (sharedHost && sharedHost.identity === identity) {
      sharedHost.report = report;
      return sharedHost.link;
    }
    sharedHost?.link.close();
    const service = window.PureStudioOllama;
    const owner = {identity, report};
    const adapter = typeof service.answer !== 'function' ? service : {
      installed: service.installed,
      async chat(model, request) {
        let references = [];
        try {
          const text = await service.answer(model, { ...request,
            search: async (query,signal) => (await api('local_search',{query},{signal})).sources,
            clock: (timeZone,signal) => api('local_clock',{time_zone:timeZone},{signal}),
            onSources: list => { references = list; request.onSources?.(list); }
          });
          return text + (references.length && typeof request.onSources !== 'function' ? '\n\n' + references.map((r,i)=>'['+(i+1)+'] '+r.url).join('\n') : '');
        } catch (error) {
          if (error.webUnavailable) return 'Web search is unavailable. Check Tavily in Studio Plugins on your Mac.';
          throw error;
        }
      }
    };
    owner.link = window.PureStudioMacLink.host({api,models,resumeCode:code,service:adapter,
      onStatus(message,ended) {
        if (sharedHost !== owner) return;
        if (ended) {
          sharedHost = null;
          pairingGeneration++;
          const key='pure.mac.session.v2:'+identity+':host';
          try { sessionStorage.removeItem(key); } catch {}
          if(window.indexedDB) void pairingRecord(key,'forget').catch(()=>{});
        }
        owner.report?.(message,ended);
      }
    });
    sharedHost = owner;
    return owner.link;
  }
  async function reconnectHost(identity,api) {
    if (!identity || isPhone() || !window.PureStudioMacLink || !desktop()) return;
    const generation = pairingGeneration;
    const code = await savedPair(identity,'host');
    if (!code || generation !== pairingGeneration || sharedHost) return;
    const mac = manager;
    const resume = () => {
      if (generation !== pairingGeneration || sharedHost) { mac.listeners.delete(resume); return; }
      const models = (mac.state.models || []).map(m=>asInstalledModel(m)).filter(Boolean);
      if (!models.length) return;
      mac.listeners.delete(resume);
      startHost(identity,api,models,code,null);
    };
    mac.listeners.add(resume); resume();
  }
  async function reconnectPhone(identity,api,models) {
    const generation = pairingGeneration;
    if (!identity || !isPhone() || !window.PureStudioMacLink) return;
    const code = await savedPair(identity,'phone');
    if (!code || generation !== pairingGeneration) return;
    const link=window.PureStudioMacLink.join({api,models,code});
    try {
      const rows=await link.installed();
      if (generation !== pairingGeneration) { link.close(); return; }
      return {rows, service:link, close:()=>link.close()};
    } catch (err) { link.close(); throw err; }
  }

  // Serialize reconnect writes so a later Disconnect always wins.
  let pairingQueue = Promise.resolve();
  function pairingRecord(owner, action, secret) {
    const run = async () => {
      const db = await new Promise((resolve,reject) => {
        const req = window.indexedDB.open('pure-studio-pairings',1);
        req.onupgradeneeded = () => req.result.createObjectStore('devices');
        req.onerror = req.onblocked = () => reject(Error('Storage unavailable'));
        req.onsuccess = () => resolve(req.result);
      });
      try {
        const crypto = window.crypto;
        const data = new TextEncoder().encode(owner);
        let record;
        if (action === 'save') {
          const key = await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
          const iv = crypto.getRandomValues(new Uint8Array(12));
          const bytes = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:data}, key, new TextEncoder().encode(secret));
          record = { key, iv, bytes };
        }
        const saved = await new Promise((resolve,reject) => {
          const tx = db.transaction('devices',action === 'read' ? 'readonly' : 'readwrite');
          const table = tx.objectStore('devices');
          const req = record ? table.put(record,owner) : action === 'read' ? table.get(owner) : table.delete(owner);
          tx.oncomplete = () => resolve(req.result);
          tx.onabort = () => reject(tx.error);
        });
        if (action !== 'read' || !saved) return '';
        const raw = await crypto.subtle.decrypt({name:'AES-GCM',iv:saved.iv,additionalData:data},saved.key,saved.bytes);
        const code = new TextDecoder().decode(raw);
        return /^[a-f0-9]{32}$/.test(code) ? code : '';
      } finally { db.close(); }
    };
    const result = pairingQueue.then(run);
    pairingQueue = result.catch(() => {});
    return result;
  }

  function open({ content, models, back, api, identity, autoConnect = false, initialModelId, onSelect }) {
    const phone = isPhone(), bridge = window.PureStudioMacLink;
    const key = identity && 'pure.mac.session.v2:' + identity + (phone ? ':phone' : ':host');
    let pairRevision = 0;
    function remember(value) {
      pairRevision++;
      if (!key) return;
      if (window.indexedDB) {
        void pairingRecord(key,value ? 'save' : 'forget',value).catch(() => {
          if (!disposed) notice.textContent = value ? 'Could not save this pairing for next time.' : 'Could not remove saved pairing. Clear Studio site data on this device.';
        });
      }
      try { if (value) sessionStorage.setItem(key,value); else sessionStorage.removeItem(key); } catch {}
    }
    let resumeCode = '';
    try { if (key) resumeCode = sessionStorage.getItem(key) || ''; } catch {}
    if (!/^[a-f0-9]{32}$/.test(resumeCode)) resumeCode = '';
    const service = phone ? null : window.PureStudioOllama;
    const canPair = Boolean(bridge && api && window.crypto?.subtle);
    const catalogRows = models.filter(valid).map(m => ({ ...m }));
    let rows = catalogRows.slice();

    const root = node('section', 'st-local');
    const top = node('div', 'st-local-line'), page = node('div', 'st-local-page');
    const notice = node('p', 'st-local-status');
    notice.setAttribute('role', 'status');
    const mac = desktop(), state = mac?.state;
    const statusLabel = node('span', 'st-local-hint'), setup = node('div', 'st-local-setup-area');
    statusLabel.setAttribute('role','status');
    const queue = node('div', 'st-local-queue'), storage = node('p', 'st-local-hint');
    const warning = node('div', 'st-local-warning'), warningText = node('span');
    warningText.setAttribute('role', 'alert');
    const dismiss = button('×', () => { mac.clearError(); returnButton.focus(); }, 'st-text-button');
    dismiss.setAttribute('aria-label', 'Dismiss model warning');
    warning.append(warningText, dismiss); warning.hidden = true;
    let disposed = false, selected = rows.find(m => m.id === initialModelId), installed = null, pending = null;
    let query = '', order = 'suggested', pairing = false, linkSession = null, metadata = null, limit = 48;
    const entry = m => installed?.get(m.id.toLowerCase());
    const ready = m => entry(m)?.digest === m.digest;
    function refreshRows() {
      const present = installed ? [...installed.values()].map(model => asInstalledModel(model, catalogRows)).filter(Boolean) : [];
      const presentVersions = new Set(present.map(m => m.id.toLowerCase() + ':' + m.digest));
      rows = [...present, ...catalogRows.filter(m => !presentVersions.has(m.id.toLowerCase() + ':' + m.digest))];
      const activeId = selected?.id || initialModelId;
      if (activeId) selected = rows.find(m => m.id.toLowerCase() === activeId.toLowerCase() && m.digest === selected?.digest) ||
        rows.find(m => m.id.toLowerCase() === activeId.toLowerCase() && ready(m)) ||
        rows.find(m => m.id.toLowerCase() === activeId.toLowerCase()) || null;
    }
    const cancel = () => { const current = pending; pending = null; current?.abort(); };
    function disconnect() {
      cancel();
      const previous = linkSession;
      linkSession = null; pairing = false;
      if (phone) installed = null;
      if (sharedHost?.link === previous) sharedHost = null;
      previous?.close();
    }
    function endLink(message) {
      pairingGeneration++;
      if (sharedHost?.link === linkSession) sharedHost = null;
      remember(null); resumeCode = '';
      disconnect();
      if (disposed) return;
      notice.textContent = message;
      selected = null; if (mac) update(); else display();
    }
    const hide = event => { if (event.type === 'pagehide' && !event.persisted) disconnect(); };
    const close = () => {
      if (identity && !phone && sharedHost?.link === linkSession) {
        sharedHost.report = null; linkSession = null;
      }
      disposed = true; mac?.listeners.delete(update); metadata?.abort(); disconnect(); root.remove();
      window.removeEventListener('pagehide', hide);

    };
    window.addEventListener('pagehide', hide);

    const returnButton = button('‹ Back', () => {
      if (pairing) { disconnect(); notice.textContent = ''; display(); }
      else if (selected && !phone && linkSession && !identity) endLink('Sharing stopped.');
      else if (selected) {
        const id = selected.id;
        selected = null; notice.textContent = ''; display();
        Array.from(page.querySelectorAll('[data-build]')).find(el => el.dataset.build === id)?.focus();
      } else { close(); back(); }
    }, 'st-text-button');
    const connect = button('', () => {
      if (disposed || pending) return;
      if (phone && !linkSession) {
        if (!canPair) { notice.textContent = 'Open the latest Studio in the iPhone app to pair your Mac.'; return; }
        if (resumeCode && !pairing) {
          linkSession = bridge.join({api,code:resumeCode,models:rows,onStatus:status});
          void check(); return;
        }
        pairing = true; notice.textContent = ''; display();
      } else if (phone) void check();
      else void mac.retry();
    }, 'st-text-button');
    const unlink = button('Disconnect', () => endLink('Mac disconnected.'), 'st-text-button');
    function status(message, ended) {
      if (disposed) return;
      if (ended) endLink(message);
      else notice.textContent = message;
    }
    async function check() {
      if (disposed || pending || !phone || !linkSession) return;
      const controller = pending = new AbortController();
      connect.disabled = true; notice.textContent = 'Checking your Mac…';
      try {
        const local = await linkSession.installed(controller.signal);
        if (controller !== pending) return;
        installed = new Map(local.map(m => [m.id.toLowerCase(), m]));
        refreshRows();
        remember(resumeCode); pairing = false; notice.textContent = 'Paired with your Mac.';
      } catch (err) {
        if (controller !== pending) return;
        installed = null; linkSession?.close(); linkSession = null;
        notice.textContent = err.message || 'Could not reach your Mac.';
      } finally {
        if (controller === pending) {
          pending = null; display();
          if (!pairing && selected && ready(selected)) select(selected);
        }
      }
    }
    const share = button('Share with iPhone', () => {
      if (!canPair || disposed || phone || pending || linkSession || !installed) return;
      try {
        // Share installed models, rather than only pinned catalog builds.
        const catalog = rows.filter(m => valid(m) && ready(m));
        if (!catalog.length) { notice.textContent = 'Install a model and check again first.'; return; }
        notice.textContent = '';
        linkSession = startHost(identity,api,catalog,resumeCode,status);
        remember(linkSession.code);
        display();
      } catch { endLink('Unable to start sharing. Reopen Studio and try again.'); }
    }, 'st-text-button');
    top.append(returnButton, statusLabel, connect, share, unlink);
    root.append(top, notice, warning, setup, storage, queue, page);
    content.append(root);

    function update(kind) {
      if (disposed || !mac) return;
      if (identity && sharedHost?.identity === identity) {
        linkSession = sharedHost.link; sharedHost.report = status;
        resumeCode = linkSession.code;
      }
      warning.hidden = !state.message; warningText.textContent = state.message;
      if (kind === 'message') return;
      if (kind === 'progress') {
        const label = queue.querySelector('[data-progress]');
        if (label) label.textContent = progressText(state.queue[0]);
        return;
      }
      installed = state.models && new Map(state.models.map(m => [m.id.toLowerCase(), m]));
      refreshRows();
      display();
      if (resumeCode && installed?.size && canPair && !linkSession && !pending && !share.hidden) share.click();
    }
    function progressText(job) {
      if (job.remove) return 'Removing model';
      if (job.controller.signal.aborted) return 'Cancelling…';
      return 'Model downloading' + (job.progress ? ' · ' + size(job.progress) : '');
    }
    function setupInfo() {
      setup.replaceChildren(); storage.textContent = ''; queue.replaceChildren();
      if (phone || linkSession) { statusLabel.textContent = ''; return; }
      const labels = { ready: 'Connected', unavailable: 'Setup required', starting: 'Starting',
        stopped: 'Ollama installed but stopped', incorrect: 'Incorrect port/configuration',
        permission: 'Local network permission required', failed: 'Connection failed' };
      statusLabel.textContent = labels[state.status] || 'On this Mac';
      if (state.status === 'permission') {
        setup.append(node('p', 'st-local-hint', 'Allow local network access for www.moleculedept.com in your browser’s site settings, then retry.'));
      } else if (state.status !== 'ready' && state.status !== 'starting') {
        const action = node('a', 'st-button st-primary st-local-setup', 'Set up Ollama on this Mac');
        action.href = '/downloads/pure-studio-mac.zip'; action.download = 'pure-studio-mac.zip';
        action.onclick = () => { if (!disposed) mac.waitForSetup(); };
        const instructions = installed && state.status === 'unavailable'
          ? 'Ollama is running. If you started Studio’s temporary server in Terminal, stop that session once before setup.'
          : 'Ollama will run on this Mac at login and keep your downloaded models.';
        setup.append(node('p', 'st-local-hint', instructions), action,
          node('p', 'st-local-hint', 'Open the ZIP, then PURE-Studio-Setup.command. Approve setup and allow local network access if asked. If macOS blocks the unsigned setup file, leave its protections on.'));
      }
      if (state.status === 'ready' || state.status === 'stopped' || state.status === 'incorrect') {
        const details = node('details', 'st-local-startup');
        const remove = node('a', '', 'Download removal tool');
        remove.href = '/downloads/pure-studio-mac-remove.zip'; remove.download = 'pure-studio-mac-remove.zip';
        details.append(node('summary', '', 'Manage automatic startup'),
          node('p', 'st-local-hint', 'Run PURE-Studio-Remove.command to stop automatic startup. Your downloaded models stay on this Mac.'), remove);
        setup.append(details);
      }
      if (installed) {
        const unique = [...new Map(state.models.map(m => [m.digest, m])).values()];
        const available = state.free;
        storage.textContent = size(total(unique)) + ' installed · ' +
          (available === null ? 'Free space unavailable' : size(available) + ' free · ' +
           size(Math.max(0, available - mac.reserved())) + ' estimated after queue') + ' · 20 GB reserve';
        storage.title = 'Ollama model sizes are estimates. Shared files may use less space.';
      }
      state.queue.forEach((job, index) => {
        const item = node('div', 'st-local-line');
        const label = node('span', 'st-local-hint', index ? 'Queued' : progressText(job));
        if (!index) label.dataset.progress = '';
        item.append(node('strong', '', job.model.name), label);
        if (!job.remove) {
          const cancel = button('Cancel download', () => mac.cancel(job), 'st-text-button');
          cancel.setAttribute('aria-label', 'Cancel download of ' + job.model.name);
          cancel.disabled = job.controller.signal.aborted;
          item.append(cancel);
        }
        queue.append(item);
      });
    }
    function display() {
      const focused = document.activeElement, inPanel = root.contains(focused);
      const cursor = focused?.selectionStart, offset = page.querySelector('.st-model-list')?.scrollTop;
      metadata?.abort(); metadata = null;
      page.replaceChildren();
      returnButton.textContent = selected && !pairing ? '‹ Models' : '‹ Back';
      connect.textContent = phone ? (installed ? 'Check again' : resumeCode && !pairing ? 'Reconnect Mac' : 'Pair Mac') : state.status ? 'Retry' : 'Connect Ollama';
      connect.disabled = false;
      const hosting = !phone && !!linkSession;
      connect.hidden = pairing || hosting || (!phone && (state.status === 'starting' || (state.status === 'ready' && state.free !== null)));
      share.hidden = phone || !canPair || !installed || hosting || !rows.some(ready);
      share.disabled = false;
      unlink.hidden = !phone || (!linkSession && !resumeCode);
      setupInfo();
      if (hosting) {
        page.append(node('strong', '', 'Share with iPhone'),
          node('p', 'st-local-hint', 'In the iPhone app, choose Free → Mac models → Pair Mac. Paste this private code there. Keep this tab open and your Mac awake.'),
          command('Pairing code', linkSession.code),
          node('p', 'st-local-hint', 'A signed-in device with this code can use installed models while sharing is active. Messages are encrypted. Public search terms can go to Tavily. You can close this panel. Keep Studio open on the Mac. Stop sharing removes this Mac’s saved pairing.'),
          button('Stop sharing', () => endLink('Sharing stopped.')));
      }
      if (hosting && !identity) return;
      if (pairing) pairForm();
      else if (selected) detail(selected);
      else catalog();
      if (offset) { const list = page.querySelector('.st-model-list'); if (list) list.scrollTop = offset; }
      if (inPanel && (!focused.isConnected || focused.hidden)) {
        const target = [...root.querySelectorAll('input,select,button,a')].find(el => el.tagName === focused.tagName &&
          !el.hidden && !el.disabled && (focused.getAttribute('aria-label') ? el.getAttribute('aria-label') === focused.getAttribute('aria-label') :
          el.textContent === focused.textContent));
        (target || returnButton).focus({ preventScroll:true });
        if (cursor != null && target?.setSelectionRange) target.setSelectionRange(cursor, cursor);
      }
    }
    function pairForm() {
      const input = node('input'), form = node('form', 'st-local-pair');
      input.type = 'password'; input.autocomplete = 'off'; input.spellcheck = false;
      input.autocapitalize = 'none'; input.maxLength = 80;
      input.placeholder = 'Paste the code from your Mac';
      input.setAttribute('aria-label', 'Mac pairing code');
      const submit = node('button', 'st-button st-primary', 'Connect to Mac');
      submit.type = 'submit';
      form.append(node('strong', '', 'Pair your Mac'),
        node('p', 'st-local-hint', 'For background access, run node companion.cjs enable-phone once in the paired Mac companion folder. Enter its private code here.'),
        input, submit,
        node('p', 'st-local-hint', 'Messages are encrypted between your devices. Your Mac runs the model. Both devices need internet and the same PURE owner account.'));
      form.onsubmit = event => {
        event.preventDefault();
        if (disposed || !pairing || pending || linkSession) return;
        const code = input.value.replace(/[\s-]/g, '').toLowerCase();
        if (!/^[a-f0-9]{32}$/.test(code)) { notice.textContent = 'Paste the full 32-character pairing code.'; return; }
        input.value = ''; submit.disabled = true; input.disabled = true;
        try {
          linkSession = bridge.join({ api, code, models: rows, onStatus: status });
          resumeCode = code; void check();
        } catch { endLink('Could not connect. Check the code and try again.'); }
      };
      page.append(form);
    }
    function catalog() {
      const search = node('input'), sort = node('select'), tools = node('div', 'st-local-filters');
      search.type = 'search'; search.placeholder = 'Search local models'; search.value = query;
      search.setAttribute('aria-label', 'Search local models');
      sort.setAttribute('aria-label', 'Sort local models');
      for (const [value, label] of [['suggested', 'Ready first'], ['small', 'Smallest'], ['name', 'Name A–Z']]) {
        const option = node('option', '', label); option.value = value; sort.append(option);
      }
      sort.value = order; tools.append(search, sort);
      const count = node('p', 'st-local-hint'), list = node('div', 'st-model-list');
      count.setAttribute('role', 'status');
      if (phone && !installed) page.append(node('p', 'st-local-hint', 'Pair this phone with your Mac to use its installed models.'));
      page.append(tools, count, list);
      const results = () => {
        if (query !== search.value || order !== sort.value) limit = 48;
        query = search.value; order = sort.value;
        const terms = query.trim().toLowerCase().split(/\s+/);
        const matches = rows.filter(m => terms.every(t => (m.name + ' ' + m.id + ' ' + purpose(m) + ' ' +
          (m.standard ? 'standard' : 'modified')).toLowerCase().includes(t)));
        const score = m => {
          const rank = picks.indexOf(m.id);
          return (ready(m) ? 40 : entry(m) ? 20 : 0) +
            (rank >= 0 ? 10 - rank : /qwen3\.5-abliterated:4b$/i.test(m.id) ? 1 : 0);
        };
        matches.sort((a,b) => (order === 'suggested' ? score(b) - score(a) : 0) ||
          (order === 'name' ? 0 : a.bytes - b.bytes) || a.name.localeCompare(b.name));
        count.textContent = matches.length ? matches.filter(ready).length + ' installed · ' + matches.length + ' models' : 'No matching local models.';
        list.replaceChildren(); list.scrollTop = 0;
        function modelRow(m) {
          const option = button('', () => {
            if (disposed || pending) return;
            if (phone && ready(m)) { select(m); return; }
            selected = m; notice.textContent = ''; display(); returnButton.focus();
          }, 'st-model-option');
          option.dataset.build = m.id;
          option.dataset.digest = m.digest;
          const heading = node('span', 'st-local-line');
          heading.append(node('strong', '', m.name), node('span', 'st-local-size', size(entry(m)?.bytes || m.bytes)));
          const label = [purpose(m), m.installedOnly ? 'Your installed model' : m.standard ? 'Standard' : 'Modified', ready(m) ? 'Model ready' :
            entry(m) ? 'Another installed version is available' : picks.includes(m.id) ? 'Suggested' : ''].filter(Boolean).join(' · ');
          option.append(heading, node('span', 'st-model-id', m.id), node('small', 'st-local-hint', label));
          return option;
        }
        let index = 0, lastGroup;
        const more = button('Show more builds', () => { limit += 48; renderNext(); }, 'st-button st-local-more');
        function renderNext() {
          const restore = document.activeElement === more;
          more.remove();
          let first;
          for (; index < Math.min(limit, matches.length); index++) {
            const m = matches[index];
            const group = order === 'suggested' && ready(m) ? 'Installed models' : 'Available catalog models';
            if (group !== lastGroup && order === 'suggested') list.append(node('h3', '', group));
            lastGroup = group;
            const next = modelRow(m);
            first ||= next;
            list.append(next);
          }
          if (index < matches.length) list.append(more);
          if (restore) first?.focus({ preventScroll: true });
        }
        renderNext();
      };
      search.oninput = sort.onchange = results; results();
    }
    function detail(m) {
      const info = node('div', 'st-local-title');
      info.append(node('strong', '', m.name), node('span', 'st-model-id', m.id));
      const publisher = m.id.startsWith('hf.co/') ? m.id.split('/')[1] + ' · Hugging Face' :
        (m.id.includes('/') ? m.id.split('/')[0] + ' · ' : '') + 'Ollama';
      const meta = node('div', 'st-local-line');
      meta.append(node('span', '', [purpose(m), m.installedOnly ? 'Installed on this Mac' : m.standard ? 'Standard' : 'Modified',
        size(m.bytes) + (m.installedOnly ? ' installed' : ' download'),
        !m.installedOnly && entry(m) ? size(entry(m).bytes) + ' installed' : ''].filter(Boolean).join(' · ')));
      if (m.source) meta.append(link(publisher + ' \u2197', m.source));
      const context = node('p', 'st-local-hint', 'Native context checked after installation · Start at 4K until verified.');
      page.append(info, meta, node('p', 'st-local-hint', '16 GB Mac estimate · ' + suitability(m)), context);
      if (phone) {
        page.append(node('p', 'st-local-hint', 'On your Mac, open Local models and choose Share with iPhone. Pair here with the code.'));
        return;
      }
      const local = entry(m);
      const actions = node('div', 'st-local-actions');
      if (ready(m)) {
        context.textContent = 'Checking native context…';
        const controller = metadata = new AbortController();
        Promise.resolve(service.describe?.(m, controller.signal)).catch(() => null).then(result => {
          if (controller.signal.aborted) return;
          context.textContent = 'Native maximum · ' + (result?.native ? result.native.toLocaleString() + ' tokens' : 'Unverified') +
            ' · Recommended adaptive limit · ' + (result?.practical || 4096).toLocaleString() + ' tokens';
        });
        page.append(node('p', 'st-local-status', 'Model ready'));
      } else if (local) page.append(node('p', 'st-local-hint', 'This catalog version differs from the installed model. Select your installed version from the model list.'));
      if (!installed || state.queue.some(job => job.model.id === m.id)) return;
      if (ready(m)) actions.append(button('Select model', () => select(m), 'st-button st-primary'));
      else if (state.status === 'ready' && typeof service.download === 'function') {
        if (state.free === null) page.append(node('p', 'st-local-hint', 'Cannot check free disk space. Choose Retry.'));
        else if (state.free - mac.reserved() - m.bytes < reserve)
          page.append(node('p', 'st-local-hint', 'This download would leave less than 20 GB free. Clear space or cancel another download.'));
        else actions.append(button(local ? 'Update' : 'Download ' + size(m.bytes), () => {
          if (disposed || selected !== m) return;
          if (local && !window.confirm('Replace the installed version of ' + m.id + '? A changed registry build stays disabled.')) return;
          mac.add(m, local?.digest);
        }, 'st-button st-primary'));
      }
      if (local && typeof service.remove === 'function') actions.append(button('Remove model', () => {
        if (disposed || selected !== m || !window.confirm('Remove ' + m.id + ' from this Mac? Saved chats will remain.')) return;
        mac.add(m, local.digest, true);
      }));
      if (actions.childElementCount) page.append(actions);
    }
    function select(m) {
      if (disposed || !ready(m) || typeof onSelect !== 'function' || (phone && !linkSession)) return;
      const shared = phone ? linkSession : null;
      if (phone) linkSession = null;
      pairing = false;
      onSelect(m, { service: phone ? shared : service, phone, close: () => shared?.close() });
    }
    if (mac) {
      mac.listeners.add(update); update();
      if (autoConnect) void mac.refresh();
    } else {
      display();
      if (resumeCode && phone && canPair) {
        linkSession = bridge.join({api,code:resumeCode,models:rows,onStatus:status});
        void check();
      }
    }
    if (key && canPair && !resumeCode && window.indexedDB && !pairRevision) {
      void pairingRecord(key,'read').then(code => {
        if (!code || disposed || pairRevision || pairing || linkSession || pending || resumeCode) return;
        resumeCode = code;
        if (phone) {
          linkSession = bridge.join({api,code,models:rows,onStatus:status});
          void check();
        } else update();
      }).catch(() => {});
    }
    returnButton.focus();
    return close;
  }
  // Inspect the original inventory before projecting it to a catalog entry.
  // A matching catalog digest must never turn a remote or stale row into a
  // local candidate. Some versions of /tags return only a name and size.
  function autoCandidate(row) {
    if (!row || row.installed === false || row.available === false || row.stale || row.error ||
        row.external || row.remote_host || row.remote_model || row.cloud || row.remote || row.signin_url ||
        typeof row.id !== 'string' || /(?:^|[:._-])(?:cloud|remote)(?:$|[._-])/i.test(row.id)) return null;
    if (Array.isArray(row.capabilities) && row.capabilities.length &&
        !row.capabilities.some(c => ['completion','chat','text','text-generation'].includes(c))) return null;
    const family = row.id.split('/').pop();
    if (/embed|rerank|whisper|(?:^|[-_.:])(?:tts|stt|flux|bge|minilm|clip)(?:[-_.:\d]|$)|stable.diffusion|sentence-transformer/i.test(family)) return null;
    return asInstalledModel(row);
  }
  // A transformation of the last reply needs conversation history. The Work
  // planner never receives that history and must not guess the missing value.
  function replyTransform(text) {
    const prompt = text.trim().replace(/^(?:(?:please|and|now)[,\s]+)+/i,'');
    const refersBack = /\b(?:it|that|this|the (?:last|previous|prior) (?:answer|response|reply|result|number|value|total))\b/i.test(prompt);
    if (!refersBack) return false;
    return /^(?:subtract|multiply|divide|double|triple|halve|round|square|shorten|expand|rephrase|rewrite|summari[sz]e|simplify|translate|reformat)\b/i.test(prompt) ||
      /^(?:add\s+[-+.\d]|(?:it|that|this)\s+(?:plus|minus|times|divided by)\b|make (?:it|this|that) (?:shorter|longer|clearer|simpler|more|less)\b)/i.test(prompt);
  }
  // Rank live installed text models only; labels suggest a specialty and
  // weight size approximates memory pressure, not measured latency or quality.
  function rankInstalledLocal(rows,text='',work=false,context={}){
    // Only carry over the last user task for short continuation prompts.
    // Assistant output, recalled notes and plugin data cannot steer selection.
    const follow=msg=>msg.length<220 && /^(?:go (?:ahead|on)|continue|keep going|do (?:it|that)|next|finish(?: it)?|and (?:then|if|what|how|why)|now (?:fix|finish|test|implement)|try again|(?:what|how) about|what if|(?:what|how|why) (?:does|would|did|is) (?:it|this|that)|make (?:it|that)|same (?:for|thing)|expand (?:it|that)|explain (?:it|that))\b/i.test(msg.trim());
    let task=String(text).toLowerCase().slice(0,16000);
    const transform=replyTransform(task);
    if((follow(task)||transform) && Array.isArray(context.history)){
      for(const row of context.history.slice(-6).reverse()){
        if(row?.role!=='user'||typeof row.content!=='string')continue;
        task+='\n'+row.content.toLowerCase().slice(0,2000);
        if(!follow(row.content)&&!replyTransform(row.content))break;
      }
    }
    const code=/\b(?:code|coding|programming|debug(?:ging)?|typescript|javascript|python|sql|compile|refactor|unit tests?|stack trace)\b|\b(?:build|fix|implement|patch|write)\b[^.!?\n]{0,60}\b(?:api|repo(?:sitory)?|function|script|component|bug|tests?|endpoint|css|html)\b/.test(task);
    const reason=/\b(?:reason(?:ing)?|analy[sz]e|audit|math|calculate|compare|research|proof|prove|complex|strategy|plan|investigate)\b/.test(task);
    const browser=work && /\b(?:open|navigate|visit|click|read|look up|check)\b/.test(task) &&
      /\b(?:chrome|browser|tab|page title|https?)\b/.test(task);
    // A literal tab open needs no model plan. Service and computer workflows
    // that do need a plan benefit from a stronger instruction-following model.
    const tools=work && !browser && !/\b(?:no tools?|without (?:using )?(?:any )?tools?)\b/.test(task) &&
      /\b(?:use|check|list|read|fetch|find|search|verify|send|run|execute|update|create|deploy|schedule|look up)\b/.test(task) &&
      (/\b(?:plugin|paired mac(?:book)?|terminal|command|files?|inventory|orders?|github|gmail|google drive|google calendar|vercel|supabase|stripe|semrush|ahrefs)\b/.test(task) ||
        window.PureStudioModules?.plugins?.catalog?.some(p=>!p.built_in && task.includes(p.name.toLowerCase())));
    const complex=code||reason||tools||transform||context.files>0||(!browser && (task.length>400 ||
      /\b(?:explain|summari[sz]e|evaluate|outline|design|proposal|detailed|translate|synthesi[sz]e|recommend|draft)\b|\d+\s*(?:times|multiplied by|divided by|[+÷×*/])\s*\d+/.test(task)));
    const records=(Array.isArray(rows)?rows:[]).map(autoCandidate).filter(Boolean);
    const sortKey=row=>{
      const id=row.id.toLowerCase(),gb=row.bytes/1e9;
      const coder=/coder|codellama|codegemma|starcoder|devstral|deepseek[-_.]?code/.test(id);
      const thinker=/reason|deepseek[-_.]?r1|qwq|magistral|gpt[-_.]?oss/.test(id);
      const general=/qwen|llama|gemma|mistral|gpt[-_.]?oss|hermes|phi|command/.test(id);
      const fit=code?(coder?4:general?2:1):reason?(thinker?4:general?2:1):general?2:1;
      const footprint=Math.log2(1+gb);
      const quality=Math.min(3,footprint)-Math.max(0,footprint-3);
      // For routine turns, avoid specialized reasoning models' extra generation
      // and keep the footprint signal dominant. Work mode alone adds no weight.
      return complex ? fit+quality : -footprint + (general ? .25 : 0) - (thinker?1:0);
    };
    const compare=(a,b)=>a<b?-1:a>b?1:0;
    const ranked=records.map(row=>({row,score:sortKey(row)})).sort((a,b)=>b.score-a.score ||
      a.row.bytes-b.row.bytes || compare(a.row.id.toLowerCase(),b.row.id.toLowerCase()) ||
      compare(a.row.digest,b.row.digest) || compare(a.row.id,b.row.id));
    const seen=new Set(), builds=new Set();
    return ranked.flatMap(({row})=>{
      const key=row.id.toLowerCase();
      const build=row.digest+':'+row.bytes;
      if(seen.has(key)||builds.has(build))return [];
      seen.add(key);builds.add(build);return [row];
    });
  }
  window.PureStudioLocal = Object.freeze({ open, isPhone, start, installed, stop, reconnectHost, reconnectPhone, asInstalledModel, autoCandidate, rankInstalledLocal, replyTransform });
})();
