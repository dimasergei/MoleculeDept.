(() => {
  'use strict';

  // Desktop calls Ollama directly. Saved conversations stay in the owner account. An opted-in
  // phone can exchange encrypted messages with the owner's open desktop tab.
  const isPhone = () => document.documentElement.dataset.pureNative === 'ios' ||
    !!window.PureNativeLifecycle || /PURE-iOS|iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const host = 'OLLAMA_HOST=127.0.0.1:11435';
  const serve = 'OLLAMA_NO_CLOUD=1 OLLAMA_ORIGINS=https://getpurelabs.com ' + host + ' ollama serve';
  const startupCommand = `/bin/zsh -f <<'PURE_SETUP'
set -eu -o pipefail
umask 077
pure_setup_dir=$(/usr/bin/mktemp -d "\${TMPDIR:-/tmp}/pure-studio-setup.XXXXXXXX")
trap '/bin/rm -rf -- "$pure_setup_dir"' EXIT
/usr/bin/curl -q --fail --location --proto '=https' --proto-redir '=https' --connect-timeout 20 --max-time 120 --output "$pure_setup_dir/setup.zip" https://getpurelabs.com/downloads/pure-studio-mac.zip
/usr/bin/unzip -p "$pure_setup_dir/setup.zip" PURE-Studio-Setup.command > "$pure_setup_dir/setup.command"
pure_setup_sha=$(/usr/bin/shasum -a 256 "$pure_setup_dir/setup.command" | /usr/bin/awk '{print $1}')
[[ "$pure_setup_sha" == cf69fc5707cb5f43bf5ea3f2de692985a745b9f61147584b2d1733df48949674 ]] || { print -u2 'Setup verification failed. Nothing was installed.'; exit 1; }
/bin/zsh -f "$pure_setup_dir/setup.command"
PURE_SETUP`;
  const size = bytes => bytes < 1e9 ? Math.ceil(bytes / 1e6) + ' MB' : (bytes / 1e9).toFixed(2) + ' GB';
  const preferred = 'fredrezones55/Qwen3.5-Uncensored-HauhauCS-Aggressive:9b';
  const mIsPick = m => m?.id === preferred;
  const suggested = m => m.id === preferred || /qwen3\.5-abliterated:4b$/i.test(m.id) || m.id === 'qwen3:4b-instruct';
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
  function startupSettings() {
    const details = node('details', 'st-local-startup');
    details.append(node('summary', '', 'Start Ollama automatically'),
      node('p', 'st-local-hint', 'Run this once on your Mac. If the temporary Ollama command is still running, press Control+C in that Terminal tab first. Paste the setup below, then choose Set up. After it confirms Connected, you can close Terminal. Ollama will start when you log into your Mac, and Studio will reconnect automatically.'),
      command('Automatic startup', startupCommand));
    return details;
  }

  function open({ content, models, back, api, autoConnect = false, identity, initialThreadId, initialModelId, onSaved, onManageMemory, renderMarkdown, onSelect }) {
    const phone = isPhone(), bridge = window.PureStudioMacLink;
    const service = phone ? null : window.PureStudioOllama;
    const canPair = Boolean(bridge && api && window.crypto?.subtle);
    const rows = models.filter(valid).map(m => ({ ...m }));
    const pick = rows.find(m => m.id === preferred);
    const webEnabled = !phone && typeof api === 'function' && typeof service?.answer === 'function';
    const root = node('section', 'st-local');
    const top = node('div', 'st-local-line'), page = node('div', 'st-local-page');
    const notice = node('p', 'st-local-status');
    notice.setAttribute('role', 'status');
    let disposed = false, selected = null, installed = null, pending = null, query = '', order = 'suggested';
    let pairing = false, linkSession = null;
    let setupTimer, waitingUntil = 0, chatCleanup = null, chatBusy = false;
    function clearChat() { const cleanup = chatCleanup; chatCleanup = null; cleanup?.(); chatBusy = false; }
    function stopWaiting() { clearTimeout(setupTimer); waitingUntil = 0; }
    function resumeSetup() {
      if (disposed || installed || Date.now() >= waitingUntil) return;
      clearTimeout(setupTimer);
      if (!pending && document.visibilityState !== 'hidden') void check();
      else setupTimer = setTimeout(resumeSetup, 4000);
    }
    const ready = m => installed?.get(m.id.toLowerCase()) === m.digest;
    const cancel = () => { const current = pending; pending = null; current?.abort(); };
    function disconnect() {
      cancel();
      const previous = linkSession;
      linkSession = null; pairing = false;
      if (phone) installed = null;
      previous?.close();
    }
    function endLink(message) {
      disconnect();
      if (disposed) return;
      notice.textContent = message;
      selected = null; display();
    }
    const hide = () => { if (pairing || linkSession) endLink('Mac connection closed.'); };
    const close = () => {
      disposed = true; stopWaiting(); clearChat(); disconnect(); root.remove();
      window.removeEventListener('focus', resumeSetup);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pure-studio-background', hide);
    };
    window.addEventListener('pagehide', hide);
    window.addEventListener('focus', resumeSetup);
    window.addEventListener('pure-studio-background', hide);
    const returnButton = button('‹ Free', () => {
      if (chatBusy) return;
      if (pairing) { disconnect(); notice.textContent = ''; display(); }
      else if (selected && !phone && linkSession) endLink('Sharing stopped.');
      else if (selected) { stopWaiting(); cancel(); selected = null; notice.textContent = ''; display(); }
      else { close(); back(); }
    }, 'st-text-button');
    const connect = button('', () => {
      if (disposed || pending) return;
      if (phone && !linkSession) {
        if (!canPair) { notice.textContent = 'Open the latest Studio in the PURE app to pair your Mac.'; return; }
        pairing = true; notice.textContent = ''; display();
      } else void check();
    }, 'st-text-button');
    const stop = button('Disconnect', () => endLink('Mac disconnected.'), 'st-text-button');
    function status(message, ended) {
      if (disposed) return;
      if (ended) endLink(message);
      else notice.textContent = message;
    }
    async function check() {
      if (disposed || pending || (phone && !linkSession)) return;
      const controller = pending = new AbortController();
      connect.disabled = true; share.disabled = true;
      notice.textContent = phone ? 'Checking your Mac…' : waitingUntil ? 'Waiting for Mac setup…' : 'Checking Ollama on this Mac…';
      try {
        const local = await (phone ? linkSession : service).installed(controller.signal);
        if (controller !== pending) return;
        installed = new Map(local.map(m => [m.id.toLowerCase(), m.digest]));
        stopWaiting();
        const count = rows.filter(ready).length;
        pairing = false;
        notice.textContent = selected && ready(selected) ? 'Connected to your Mac' : count ? count + ' installed and verified' : 'Connected. Choose a model to download.';
      } catch (err) {
        if (controller !== pending) return;
        installed = null;
        if (phone) { linkSession?.close(); linkSession = null; }
        notice.textContent = err.message || 'Could not reach Ollama. Follow the setup steps for your model.';
        if (waitingUntil > Date.now()) {
          notice.textContent = 'Waiting for Mac setup…';
          setupTimer = setTimeout(resumeSetup, 4000);
        } else stopWaiting();
      } finally {
        if (controller === pending) {
          pending = null;
          if (waitingUntil) connect.disabled = false;
          else display();
        }
      }
    }
    const share = button('Share with iPhone', () => {
      if (!canPair || disposed || phone || pending || chatBusy || linkSession || !installed) return;
      try {
        // Share only verified catalog builds, irrespective of the picker's filter.
        const catalog = (window.PureStudioLocalModels || rows).filter(m => valid(m) && ready(m));
        if (!catalog.length) { notice.textContent = 'Download a matching build and check again first.'; return; }
        notice.textContent = '';
        // The phone sends an encrypted request. The local Mac extracts the
        // same short public search terms as it does for a desktop request.
        const sharedService = webEnabled ? { installed: service.installed, async chat(model, request) {
          let references = [];
          try {
            const text = await service.answer(model, { ...request, search: searchWeb, clock: liveClock, onSources: list => { references = list; request.onSources?.(list); } });
            return text + (references.length && typeof request.onSources !== 'function' ? '\n\n' + references.map((r, i) => '[' + (i + 1) + '] ' + r.url).join('\n') : '');
          } catch (error) {
            if (error.webUnavailable) return 'Web search is unavailable. Check Tavily in Studio’s connected accounts on your Mac.';
            throw error;
          }
        } } : service;
        linkSession = bridge.host({ api, service: sharedService, models: catalog, onStatus: status });
        display();
      } catch { endLink('Unable to start sharing. Reopen Studio and try again.'); }
    }, 'st-text-button');
    top.append(returnButton, connect, share, stop);
    root.append(top, notice, page);
    content.append(root);

    function display() {
      clearChat();
      page.replaceChildren();
      returnButton.textContent = pairing ? '‹ Back' : selected ? '‹ Models' : '‹ Free';
      connect.textContent = installed ? 'Check again' : phone ? 'Pair Mac' : 'Connect Ollama';
      connect.disabled = false;
      const hosting = !phone && !!linkSession;
      connect.hidden = Boolean(pairing || hosting || (selected && ready(selected)));
      share.hidden = phone || !canPair || !installed || hosting || !(window.PureStudioLocalModels || rows).some(ready);
      share.disabled = false;
      stop.hidden = !phone || !linkSession;
      if (hosting) {
        page.append(node('strong', '', 'Share with iPhone'),
          node('p', 'st-local-hint', 'In the PURE app, choose Free → Mac models → Pair Mac. Paste this private code there. Keep this tab open and your Mac awake.'),
          command('Pairing code', linkSession.code),
          node('p', 'st-local-hint', 'A signed-in device with this code can use verified models for 15 minutes. Messages are encrypted. Public search terms can go to Tavily. Closing this panel ends sharing.'),
          button('Stop sharing', () => endLink('Sharing stopped.')));
      } else if (pairing) pairForm();
      else if (selected) {
        const info = node('div', 'st-local-title');
        info.append(node('strong', '', selected.name), node('code', '', selected.id));
        const meta = node('div', 'st-local-line');
        meta.append(node('span', '', size(selected.bytes) + (ready(selected) ? ' · Verified' : ' download')), link('Model page ↗', selected.source));
        page.append(info, meta);
        if (mIsPick(selected)) page.append(node('p', 'st-local-hint', 'Selected for your 16 GB Mac · Modified Q4_K_M · Adjustable context'));
        if (ready(selected)) chat(selected); else setup(selected);
      } else catalog();
      const dialog = content.closest('dialog');
      if (dialog) dialog.scrollTop = 0;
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
        node('p', 'st-local-hint', 'On your Mac, open the model menu in Studio and select On this Mac, then Share with iPhone. Leave that tab open.'),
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
          void check();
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
      const hint = phone ? (installed ? 'Paired with your Mac. Keep its Studio tab open and select a ready build.' :
        'These models run on your Mac. Pair it to chat from this phone, or pick a build for setup instructions.') :
        (installed ? 'Pick a build to download or chat. Share verified builds with your iPhone while this tab stays open.' :
          'Choose a model to set up this Mac or reconnect to Ollama.');
      page.append(node('p', 'st-local-hint', hint), tools, count, list);
      const results = () => {
        query = search.value; order = sort.value;
        const terms = query.trim().toLowerCase().split(/\s+/);
        const matches = rows.filter(m => terms.every(t => (m.name + ' ' + m.id).toLowerCase().includes(t)));
        const score = m => mIsPick(m) && !phone ? 4 : ready(m) ? 3 : suggested(m) ? (m.standard ? 1 : 2) : 0;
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
          const label = [mIsPick(m) ? '16 GB Mac pick' : m.standard ? 'Standard' : '', ready(m) ? 'Ready' : installed?.has(m.id.toLowerCase()) ? 'Version differs' : suggested(m) && !mIsPick(m) ? 'Suggested' : ''].filter(Boolean).join(' · ');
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
      const differs = installed?.has(m.id.toLowerCase());
      if (!phone && installed && !differs && typeof service?.download === 'function') {
        const start = button('Download ' + size(m.bytes), async () => {
          if (disposed || pending || selected !== m || linkSession || !installed) return;
          const controller = pending = new AbortController();
          start.hidden = true; stop.hidden = false; connect.disabled = share.disabled = true;
          notice.textContent = 'Starting download…';
          stop.focus();
          try {
            const local = await service.download(m, {
              signal: controller.signal,
              onProgress(bytes) {
                if (pending === controller) notice.textContent = 'Downloading · ' + size(bytes);
              }
            });
            if (pending !== controller) return;
            installed = new Map(local.map(entry => [entry.id.toLowerCase(), entry.digest]));
            notice.textContent = ready(m) ? 'Installed and verified. Chat here or share with your iPhone.' :
              'Check the installed version before using this build.';
          } catch (err) {
            if (pending !== controller) return;
            notice.textContent = err.message || 'Download failed. Check Ollama and try again.';
          } finally {
            if (pending === controller) { pending = null; display(); }
          }
        }, 'st-button st-primary');
        const stop = button('Stop download', () => {
          if (!pending || disposed || selected !== m) return;
          cancel(); notice.textContent = 'Download stopped. Ollama may keep partial files.'; display();
        });
        stop.hidden = true;
        const registry = m.id.startsWith('hf.co/') ? 'Hugging Face' : 'the Ollama registry';
        page.append(node('p', 'st-local-hint', 'Ollama will download this build from ' + registry +
          ' to your Mac. Keep this panel open. Studio checks the version before enabling chat.'), start, stop);
        return;
      }
      if (differs) {
        page.append(node('p', 'st-local-hint', 'The installed version differs from the verified download. Updating this tag can replace your existing version. A changed registry version will stay disabled.'));
      }
      if (phone) {
        page.append(node('p', 'st-local-hint', 'In Studio on your Mac, open On this Mac, download this build and choose Share with iPhone. Pair here with the code.'));
      } else if (!installed) {
        const download = node('a', 'st-button st-primary st-local-setup', 'Download Mac setup');
        download.href = '/downloads/pure-studio-mac.zip';
        download.download = 'pure-studio-mac.zip';
        download.onclick = () => {
          if (disposed || selected !== m) return;
          stopWaiting(); waitingUntil = Date.now() + 30 * 60 * 1000;
          notice.textContent = 'Waiting for Mac setup…';
          setupTimer = setTimeout(resumeSetup, 4000);
        };
        page.append(node('strong', '', 'One-time Mac setup'), node('p', 'st-local-hint',
          'Open the ZIP, run PURE-Studio-Setup.command once and approve the Mac prompt. It installs Ollama if needed and starts it at login. Allow local network access when prompted. Studio reconnects here automatically.'),
          download, node('p', 'st-local-hint', 'Requires macOS 14 or newer. The included Remove script stops automatic startup and keeps your models.'));
      }
      const manual = node('details', 'st-local-hint');
      manual.append(node('summary', '', 'Manual Mac setup and troubleshooting'),
        startupSettings(),
        node('p', '', 'For a temporary connection with the official Ollama app, run the first command on your Mac. Use a second Terminal tab for the model download.'),
        link('Ollama for Mac', 'https://ollama.com/download/mac'),
        command('Start Ollama', serve),
        command('Download', host + ' ollama pull ' + m.id));
      page.append(manual);
    }
    async function searchWeb(query, signal) {
      if (disposed || signal.aborted) throw new DOMException('Stopped', 'AbortError');
      return (await api('local_search', { query }, { signal })).sources;
    }
    async function liveClock(timeZone, signal) {
      if (disposed || signal?.aborted) throw new DOMException('Stopped', 'AbortError');
      return api('local_clock', { time_zone: timeZone }, { signal });
    }
    function chat(m) {
      if (typeof onSelect === 'function') {
        queueMicrotask(() => {
          if (disposed || selected !== m || !ready(m)) return;
          const shared = linkSession;
          linkSession = null; pairing = false;
          onSelect(m, { service: phone ? shared : service, phone, close: () => shared?.close() });
        });
        return;
      }
      if (window.PureStudioLocalChat && typeof api === 'function' && identity) {
        chatCleanup = window.PureStudioLocalChat.open({ container: page, model: m, api,
          service: phone ? linkSession : service, phone, search: searchWeb, clock: liveClock, identity,
          threadId: initialThreadId, onSaved, onManageMemory, renderMarkdown,
          onBusy(value) { chatBusy = value; returnButton.disabled = value; share.disabled = value; connect.disabled = value; }
        });
        return;
      }
      const message = node('textarea'), reply = node('div', 'st-local-answer'), controls = node('div', 'st-local-line');
      const bytes = node('span', 'st-local-hint'), result = node('p', 'st-local-status');
      const send = button(phone ? 'Send to Mac' : 'Send locally', submit, 'st-button st-primary');
      const stop = button('Stop', () => { cancel(); result.textContent = 'Stopped'; refresh(); message.focus(); });
      message.placeholder = 'Message this model'; message.rows = 3; message.autocomplete = 'off'; message.spellcheck = false;
      message.setAttribute('aria-label', 'Local message');
      reply.setAttribute('aria-label', 'Local reply'); reply.setAttribute('role', 'region');
      result.setAttribute('role', 'status');
      controls.append(bytes, send, stop);
      const sources = node('ol', 'st-local-sources');
      sources.setAttribute('aria-label', 'Web sources');
      const sourcePanel = node('details', 'st-local-source-details'), sourceSummary = node('summary', '', 'Sources');
      sourcePanel.hidden = true; sourcePanel.append(sourceSummary, sources);
      let responseSources = [];
      function showSources(rows) {
        responseSources = []; sources.replaceChildren();
        for (const row of (Array.isArray(rows) ? rows : []).slice(0, 4)) {
          try {
            const url = new URL(row.url);
            if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 512) continue;
            const ref = { title: String(row.title || url.hostname).slice(0, 130), url: url.href };
            responseSources.push(ref);
            const item = node('li'); item.append(link(ref.title, ref.url)); sources.append(item);
          } catch {}
        }
        sourcePanel.hidden = !responseSources.length;
        sourceSummary.textContent = responseSources.length + (responseSources.length === 1 ? ' source' : ' sources');
      }
      page.append(node('p', 'st-local-hint', phone ? 'Your paired Mac runs the model. It can send search terms to Tavily. Each request starts fresh.' :
        webEnabled ? 'Web search · Automatic. Ollama runs on your Mac. Studio sends search terms to Tavily when needed. Each request starts fresh.' :
          'Only this message goes to Ollama. Studio clears the reply when you leave. Each request starts fresh.'), message, controls, result, reply, sourcePanel);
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
        reply.textContent = ''; showSources([]); sourcePanel.open = false;
        result.textContent = phone ? 'Running on your Mac…' : 'Running locally…'; refresh(); stop.focus();
        try {
          const request = { text: message.value, signal: controller.signal,
            onText(delta) { if (controller === pending) reply.append(delta); }
          };
          if (phone) request.onSources = rows => { if (controller === pending) showSources(rows); };
          const answer = webEnabled ? await service.answer(m, { ...request, search: searchWeb, clock: liveClock,
            onStatus(text) { if (controller === pending) result.textContent = text; },
            onSources(rows) {
              if (controller !== pending) return;
              showSources(rows);
            }
          }) : await (phone ? linkSession : service).chat(m, request);
          if (controller === pending) {
            reply.textContent = window.PureStudioLocalChat?.withoutSourceFooter?.(answer, responseSources) ?? answer;
            result.textContent = phone ? 'Reply from Mac' : sources.childElementCount ? 'Local reply · Sources available' : 'Local reply · No web search';
          }
        } catch (err) {
          if (controller === pending) {
            result.textContent = err.message || 'Local request failed.';
            if (!phone && !err.webUnavailable) {
              connect.hidden = false;
              connect.textContent = 'Connect Ollama';
            }
          }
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
    if (!initialModelId && identity && autoConnect) {
      try { initialModelId = JSON.parse(localStorage.getItem('pure-studio-local-preferences-v1:' + identity) || '{}').lastModel; } catch {}
    }
    if (initialModelId) selected = rows.find(row => row.id === initialModelId) || pick || null;
    else if (autoConnect && !phone) selected = pick || null;
    display(); returnButton.focus();
    if (autoConnect && !phone) void check();
    return close;
  }

  window.PureStudioLocal = Object.freeze({ open, isPhone, startupSettings, startupCommand });
})();
