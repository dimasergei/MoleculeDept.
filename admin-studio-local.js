(() => {
  'use strict';

  // A separate scratch conversation. No Studio history, credentials, files,
  // tools, storage or server-side routes enter this dialog.
  const host = 'OLLAMA_HOST=127.0.0.1:11435';
  const serve = 'OLLAMA_NO_CLOUD=1 OLLAMA_ORIGINS=https://getpurelabs.com ' + host + ' ollama serve';
  const size = bytes => bytes < 1e9 ? Math.ceil(bytes / 1e6) + ' MB' : (bytes / 1e9).toFixed(2) + ' GB';
  const suggested = m => /qwen3\.5-abliterated:4b$/i.test(m.id) || m.id === 'qwen3:4b-instruct';
  function valid(m) {
    // A model ID is also copied into a Terminal command. Allow only literal,
    // explicitly tagged local names and the corresponding registry page.
    return typeof m?.id === 'string' && m.id.length <= 200 &&
      /^(?:(?:[a-z0-9][a-z0-9_-]*\/)?[a-z0-9][a-z0-9_.-]*:[a-z0-9][a-z0-9_.-]*|hf\.co\/[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9_.-]*:Q4_K_M)$/i.test(m.id) &&
      !/\.\.|cloud|remote/i.test(m.id) && typeof m.name === 'string' && m.name.trim() &&
      m.source === (m.id.startsWith('hf.co/') ? 'https://huggingface.co/' + m.id.slice(6).split(':')[0]
        : 'https://ollama.com/' + (m.id.includes('/') ? '' : 'library/') + m.id) &&
      typeof m.digest === 'string' && /^[a-f0-9]{64}$/.test(m.digest) && Number.isSafeInteger(m.bytes) && m.bytes > 0;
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

  function open({ content, models, back }) {
    const service = window.PureStudioOllama;
    const rows = models.filter(valid).map(m => ({ ...m }));
    const root = node('section', 'st-local');
    const top = node('div', 'st-local-line'), page = node('div', 'st-local-page');
    const notice = node('p', 'st-local-status');
    notice.setAttribute('role', 'status');
    let disposed = false, selected = null, installed = null, pending = null, query = '', order = 'suggested';
    const ready = m => installed?.get(m.id.toLowerCase()) === m.digest;
    const cancel = () => { const current = pending; pending = null; current?.abort(); };
    const close = () => { disposed = true; cancel(); root.remove(); };
    const returnButton = button('‹ Free', () => {
      if (selected) { cancel(); selected = null; notice.textContent = ''; display(); }
      else { close(); back(); }
    }, 'st-text-button');
    const connect = button('Connect Ollama', async () => {
      if (disposed || pending) return;
      const controller = pending = new AbortController();
      connect.disabled = true; notice.textContent = 'Checking Ollama on this Mac…';
      try {
        const local = await service.installed(controller.signal);
        if (controller !== pending) return;
        installed = new Map(local.map(m => [m.id.toLowerCase(), m.digest]));
        const count = rows.filter(ready).length;
        notice.textContent = count ? count + ' installed and verified' : 'Ollama connected. Choose a model to download.';
      } catch (err) {
        if (controller !== pending) return;
        installed = null;
        notice.textContent = err.message || 'Could not reach Ollama. Follow the setup steps for your model.';
      } finally {
        if (controller === pending) { pending = null; display(); }
      }
    });
    top.append(returnButton, connect);
    root.append(top, notice, page);
    content.append(root);

    function display() {
      page.replaceChildren();
      returnButton.textContent = selected ? '‹ Models' : '‹ Free';
      connect.textContent = installed ? 'Check again' : 'Connect Ollama';
      connect.disabled = false;
      connect.hidden = Boolean(selected && ready(selected));
      if (selected) {
        const info = node('div', 'st-local-title');
        info.append(node('strong', '', selected.name), node('code', '', selected.id));
        const meta = node('div', 'st-local-line');
        meta.append(node('span', '', size(selected.bytes) + (ready(selected) ? ' · Verified' : ' download')), link('Model page ↗', selected.source));
        page.append(info, meta);
        if (ready(selected)) chat(selected); else setup(selected);
      } else catalog();
      const dialog = content.closest('dialog');
      if (dialog) dialog.scrollTop = 0;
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
      page.append(node('p', 'st-local-hint', 'After setup, chat runs offline while Ollama is running. Pick a build to see the steps or connect to check installed versions.'), tools, count, list);
      const results = () => {
        query = search.value; order = sort.value;
        const terms = query.trim().toLowerCase().split(/\s+/);
        const matches = rows.filter(m => terms.every(t => (m.name + ' ' + m.id).toLowerCase().includes(t)));
        const score = m => ready(m) ? 3 : suggested(m) ? (m.standard ? 1 : 2) : 0;
        matches.sort((a,b) => (order === 'suggested' ? score(b) - score(a) : 0) ||
          (order === 'name' ? 0 : a.bytes - b.bytes) || a.name.localeCompare(b.name));
        count.textContent = matches.length ? matches.length + (matches.length === 1 ? ' build' : ' builds') + ' · Download sizes' : 'No matching local models.';
        list.replaceChildren(); list.scrollTop = 0;
        function modelRow(m) {
          const option = button('', () => {
            if (disposed || pending) return;
            selected = m; notice.textContent = ''; display();
            if (!ready(m)) returnButton.focus();
          }, 'st-model-option');
          const heading = node('span', 'st-local-line');
          heading.append(node('strong', '', m.name), node('span', 'st-local-size', size(m.bytes)));
          const label = [m.standard ? 'Standard' : '', ready(m) ? 'Ready' : installed?.has(m.id.toLowerCase()) ? 'Version differs' : suggested(m) ? 'Suggested' : ''].filter(Boolean).join(' · ');
          option.append(heading, node('code', 'st-model-id', m.id));
          if (label) option.append(node('span', 'st-provider-chip', label));
          return option;
        }
        // Search the whole inventory but only create visible batches of controls.
        let index = 0;
        const more = button('Show more builds', renderNext, 'st-button st-local-more');
        function renderNext() {
          const restore = document.activeElement === more;
          more.remove();
          const batch = matches.slice(index, index + 48).map(modelRow);
          list.append(...batch);
          index += batch.length;
          if (index < matches.length) list.append(more);
          if (restore) batch[0]?.focus({ preventScroll: true });
        }
        renderNext();
      };
      search.oninput = sort.onchange = results; results();
    }
    function setup(m) {
      const intro = node('p', 'st-local-hint');
      intro.append(link('Install Ollama for Mac', 'https://ollama.com/download/mac'), ' if needed. Run the first command in Terminal and leave it open with cloud access off.');
      if (installed?.has(m.id.toLowerCase())) {
        page.append(node('p', 'st-local-hint', 'The installed version differs from the verified download. Updating this tag can replace your existing version. A changed registry version will stay disabled.'));
      }
      page.append(intro, command('1. Start Ollama', serve),
        command('2. Download in a new tab', host + ' ollama pull ' + m.id),
        node('p', 'st-local-hint', 'When the download finishes, use the button above to check the installed version. Allow local network access if your browser asks. Press Control+C in the first tab to stop Ollama.'));
    }
    function chat(m) {
      const message = node('textarea'), reply = node('div', 'st-local-answer'), controls = node('div', 'st-local-line');
      const bytes = node('span', 'st-local-hint'), result = node('p', 'st-local-status');
      const send = button('Send locally', submit, 'st-button st-primary');
      const stop = button('Stop', () => { cancel(); result.textContent = 'Stopped'; refresh(); message.focus(); });
      message.placeholder = 'Message this model'; message.rows = 3; message.autocomplete = 'off'; message.spellcheck = false;
      message.setAttribute('aria-label', 'Local message');
      reply.setAttribute('aria-label', 'Local reply'); reply.setAttribute('role', 'region');
      result.setAttribute('role', 'status');
      controls.append(bytes, send, stop);
      page.append(node('p', 'st-local-hint', 'Only this message goes to Ollama. Studio clears the reply when you leave. Each request starts fresh.'), message, controls, result, reply);
      function refresh() {
        const n = new TextEncoder().encode(message.value).length;
        bytes.textContent = n + ' / 3072 bytes';
        message.readOnly = !!pending;
        send.hidden = !!pending; stop.hidden = !pending;
        send.disabled = !!pending || !message.value.trim() || n > 3072;
      }
      async function submit() {
        if (disposed || pending || selected !== m || send.disabled) return;
        const controller = pending = new AbortController();
        reply.textContent = ''; result.textContent = 'Running locally…'; refresh(); stop.focus();
        try {
          const answer = await service.chat(m, { text: message.value, signal: controller.signal,
            onText(delta) { if (controller === pending) reply.append(delta); }
          });
          if (controller === pending) { reply.textContent = answer; result.textContent = 'Local reply'; }
        } catch (err) {
          if (controller === pending) result.textContent = err.message || 'Local request failed.';
        } finally {
          if (controller === pending) { pending = null; refresh(); message.focus({ preventScroll: true }); }
        }
      }
      message.oninput = refresh;
      message.onkeydown = event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void submit(); }
      };
      refresh(); message.focus();
    }
    display(); returnButton.focus();
    return close;
  }

  window.PureStudioLocal = Object.freeze({ open });
})();
