(() => {
  'use strict';
  const modules = window.PureStudioModules = window.PureStudioModules || {};
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const running = value => value && ['creating', 'active', 'human', 'uncertain'].includes(value.state);
  const terminal = run => ['completed', 'cancelled', 'failed', 'stopped'].includes(run?.status);
  const create = ctx => {
    let session = null, observed = null, lastRun = null, generation = 0, currentThread = '', viewer = null, ui = null, busy = false, refreshing = false, timer = null, lastStatus = 0, returnFocus = null, destroyed = false, stateRevision = 0, frameRevision = 0, terminalTimer = null, terminalChecks = 0;
    const requests = new Set();
    let statusRead = null;
    const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
    const button = (text, className, handler) => { const node = el('button', className, text); node.type = 'button'; node.onclick = handler; return node; };
    const chip = button('Watch browser', 'st-browser-activity', () => void open()); chip.hidden = true; chip.setAttribute('aria-haspopup', 'dialog');
    const threadId = () => { const thread = ctx.thread?.(); return typeof thread === 'string' ? thread : thread?.id; };
    const alive = ticket => !destroyed && ticket === generation && ctx.allowed() && currentThread === threadId();
    const message = (text, error = false) => { if (ui) { ui.message.textContent = text || ''; ui.message.classList.toggle('is-error', error); } else if (error) (ctx.notice || ctx.onNotice)?.(text, true); };
    const friendly = error => typeof error?.message === 'string' && error.message.length < 500 ? error.message : 'The browser view is temporarily unavailable. Try refreshing it.';
    async function api(action, body, read = false) {
      const controller = new AbortController(), ticket = generation, request = { controller, read }; requests.add(request);
      let timeout; const expiry = new Promise((_, reject) => { timeout = setTimeout(() => { controller.abort(); reject(new Error('The browser took too long to respond. Refresh the view before repeating an input.')); }, 70000); });
      try { const result = await Promise.race([ctx.api(action, body, { signal: controller.signal }), expiry]); return alive(ticket) ? result : null; }
      finally { clearTimeout(timeout); requests.delete(request); }
    }
    function paint() {
      const relevant = running(session) || !terminal(lastRun) && (lastRun?.wait_reason === 'browser_handoff' || ['BROWSER_DISCONNECTED','BROWSER_CONNECT_FAILED','BROWSER_SESSION_GONE'].includes(lastRun?.wait_reason) || lastRun?.steps?.some(step => step.name === 'browser_action' && ['running','unknown','failed'].includes(step.status)));
      chip.hidden = !relevant; chip.dataset.state = session?.state || 'opening';
      chip.textContent = session?.state === 'human' || lastRun?.wait_reason === 'browser_handoff' ? 'Browser needs your input' : session?.state === 'uncertain' ? 'Check browser session' : 'Watch browser';
      if (!ui) return;
      const human = session?.state === 'human', active = running(session);
      ui.state.textContent = human ? 'You are in control' : session?.state === 'uncertain' ? 'Control unconfirmed'
        : session?.state === 'creating' ? 'Starting browser…' : active ? 'Studio is in control' : 'Browser session ended';
      ui.takeover.hidden = human || !active; ui.resume.hidden = !human; ui.input.hidden = !human; ui.end.hidden = !active;
      ui.takeover.disabled = ui.resume.disabled = ui.refresh.disabled = ui.end.disabled = busy;
      ui.refresh.textContent = active ? 'Refresh' : 'Test connection';
      ui.input.querySelectorAll('button,input,select').forEach(node => { node.disabled = busy || !human; });
      ui.image.classList.toggle('is-interactive', human && !busy); ui.image.setAttribute('aria-label', human ? 'Website screenshot. Tap to click the remote browser.' : 'Current website screenshot. Take control to interact.');
      ui.address.disabled = !human || busy; ui.go.hidden = !human; ui.go.disabled = busy;
      if (!active && (session || observed)) { ui.image.hidden = true; ui.image.removeAttribute('src'); ui.text.value = ''; if (observed) message('Browser session ended.'); observed = null; }
    }
    function acceptFrame(result) {
      if (!result || !ui) return;
      // A background status request started before this frame can no longer
      // describe control ownership reliably, even on the same thread.
      stateRevision++;
      session = result.session || session; const previousSnapshot = observed?.snapshot_id; observed = result;
      const image = result.image;
      if (image && ['image/jpeg', 'image/png'].includes(image.mime) && typeof image.base64 === 'string' && image.base64.length <= 2800000 && /^[A-Za-z0-9+/]*={0,2}$/.test(image.base64)) { ui.image.src = 'data:' + image.mime + ';base64,' + image.base64; ui.image.hidden = false; }
      ui.title.textContent = typeof result.title === 'string' && result.title ? result.title.slice(0, 120) : 'Cloud browser';
      if (document.activeElement !== ui.address) ui.address.value = typeof result.url === 'string' ? result.url : '';
      const selectedRef = previousSnapshot === result.snapshot_id ? ui.field.value : '';
      ui.field.replaceChildren(el('option', '', 'Type into the field you tapped')); ui.field.firstChild.value = '';
      (Array.isArray(result.controls) ? result.controls : []).filter(control => control.role === 'textbox' || ['password', 'email', 'search', 'text', 'tel', 'url', 'number', 'textarea'].includes(control.type)).slice(0, 50).forEach(control => {
        if (typeof control.ref !== 'string' || typeof control.label !== 'string') return;
        const option = el('option', '', control.label.slice(0, 100) + (control.sensitive ? ' · private' : '')); option.value = control.ref; option.dataset.label = control.label; if (selectedRef === control.ref) option.selected = true; ui.field.append(option);
      }); paint();
    }
    function schedule() {
      clearTimeout(timer); timer = null; if (!viewer || document.hidden || destroyed || !running(session)) return;
      timer = setTimeout(async () => { if (!busy && !ui?.text.value && !ui?.field.value && document.activeElement !== ui?.address && document.activeElement !== ui?.field) await loadFrame(false); schedule(); }, 4000);
    }
    async function loadFrame(showError = true) {
      if (!viewer || refreshing || busy || !uuid.test(currentThread)) return;
      refreshing = true; const ticket = generation, display = viewer, revision = ++frameRevision;
      try { const result = await api('browser_frame&thread_id=' + encodeURIComponent(currentThread), undefined, true); if (result && alive(ticket) && viewer === display && revision === frameRevision && !busy) { acceptFrame(result); if (showError) message(session?.state === 'human' ? 'Tap the page or choose a field below. Private input stays out of chat.' : 'Watching Studio work. Take control whenever the website needs you.'); } }
      catch (error) { if (alive(ticket) && viewer === display && revision === frameRevision && !busy && (showError || error.code !== 'BROWSER_BUSY')) message(friendly(error), true); }
      finally { if (alive(ticket) && revision === frameRevision) refreshing = false; }
    }
    async function act(action, body, progress) {
      if (!viewer || busy || !ctx.allowed()) return null;
      busy = true; stateRevision++; frameRevision++; refreshing = false; for (const request of requests) if (request.read) request.controller.abort(); message(progress); paint(); const ticket = generation;
      try { const result = await api(action, { thread_id: currentThread, ...body }); if (!result || !alive(ticket) || !viewer) return null; if (result.image) acceptFrame(result); else if (result.session) { session = result.session; paint(); } return result; }
      catch (error) { if (alive(ticket) && viewer) message(friendly(error), true); return null; }
      finally { if (alive(ticket)) { busy = false; paint(); schedule(); } }
    }
    async function testConnection() {
      const result = await act('browser_probe', {}, 'Testing the Cloudflare browser without a model…');
      if (result?.ok && result.closed) message('Cloud browser verified: ' + result.title + '. Test session closed; no Venice credits used.');
    }
    async function input(operation, args) {
      if (session?.state !== 'human') return;
      const result = await act('browser_input', { operation, args, request_id: crypto.randomUUID() }, 'Sending your input…');
      if (result) message(typeof result.notice === 'string' && result.notice ? result.notice.slice(0, 300) : 'You are in control. Return to Studio when you are ready.');
    }
    async function takeover() { const result = await act('browser_takeover', {}, 'Pausing Studio and opening manual control…'); if (result) message('Tap a field in the page, then type below. Private input stays out of chat.'); }
    async function resume() {
      const result = await act('browser_resume', {}, 'Refreshing the page and returning control to Studio…');
      if (result) { if (ui) { ui.text.value = ''; message('Control returned to Studio.'); } try { await ctx.resumeRun?.(); } catch (error) { message(friendly(error), true); } if (viewer) await loadFrame(false); }
    }
    async function end() { const result = await act('browser_close', {}, 'Ending the browser session…'); if (result?.closed) { message('Browser session ended.'); paint(); ctx.controls?.(); } }
    function fit() { if (viewer) viewer.style.setProperty('--st-browser-height', Math.max(240, Math.round(window.visualViewport?.height || window.innerHeight || 720)) + 'px'); }
    function hide() {
      clearTimeout(timer); timer = null; frameRevision++;
      for (const request of requests) if (request.read) request.controller.abort();
      if (ui) { ui.text.value = ''; ui.image.removeAttribute('src'); }
      viewer?.remove(); viewer = null; ui = null; observed = null; refreshing = false;
      chip.setAttribute('aria-expanded', 'false'); if (returnFocus?.isConnected) returnFocus.focus(); returnFocus = null;
    }
    function keydown(event) {
      if (!viewer) return;
      if (event.key === 'Escape') { event.preventDefault(); hide(); return; }
      if (event.key === 'Tab') { const nodes = [...viewer.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]')].filter(node => !node.closest('[hidden]')); const first = nodes[0], last = nodes.at(-1); if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); } }
    }
    async function open() {
      if (destroyed || !ctx.allowed()) return;
      const id = threadId(); if (!uuid.test(id || '')) return;
      if (currentThread !== id) { reset(); currentThread = id; }
      if (viewer) { viewer.querySelector('button')?.focus(); return; }
      returnFocus = document.activeElement; viewer = el('div', 'st-browser-viewer');
      const panel = el('section', 'st-browser-panel'); panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', 'Cloud browser');
      const heading = el('header', 'st-browser-header'), titleBlock = el('div', 'st-browser-heading');
      const title = el('h2', 'st-browser-title', 'Cloud browser'), state = el('p', 'st-browser-state', 'Opening browser view…'); titleBlock.append(title, state);
      const close = button('×', 'st-browser-close', hide); close.setAttribute('aria-label', 'Close browser view'); heading.append(titleBlock, close);
      const location = el('form', 'st-browser-location'), address = el('input', 'st-browser-address'); address.type = 'url'; address.autocomplete = 'off'; address.spellcheck = false; address.setAttribute('aria-label', 'Website address'); address.placeholder = 'https://';
      const go = button('Go', 'st-browser-button', () => void input('navigate', { url: address.value.trim() })); location.append(address, go); location.onsubmit = event => { event.preventDefault(); if (session?.state === 'human') void input('navigate', { url: address.value.trim() }); };
      const actions = el('div', 'st-browser-actions'), take = button('Take control', 'st-browser-button st-browser-primary', () => void takeover()), back = button('Return to Studio', 'st-browser-button st-browser-primary', () => void resume()), refreshButton = button('Refresh', 'st-browser-button', () => void (running(session) ? loadFrame() : testConnection()));
      let zoomed = false;
      const zoom = button('Zoom in', 'st-browser-button', () => { zoomed = !zoomed; canvas.classList.toggle('is-zoomed', zoomed); zoom.textContent = zoomed ? 'Fit page' : 'Zoom in'; zoom.setAttribute('aria-pressed', String(zoomed)); }); zoom.setAttribute('aria-pressed', 'false'); actions.append(take, back, refreshButton, zoom);
      const status = el('p', 'st-browser-message', 'Loading the current page…'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
      const canvas = el('div', 'st-browser-canvas'), image = el('img', 'st-browser-image'); image.alt = 'Current website screenshot'; image.draggable = false; image.hidden = true; canvas.append(image);
      let pointer = null; image.onpointerdown = event => { pointer = { x: event.clientX, y: event.clientY }; };
      image.onclick = event => { if (session?.state !== 'human' || busy || !observed?.image || (pointer && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 10)) return; const rect = image.getBoundingClientRect(); if (!rect.width || !rect.height) return; const x = (event.clientX - rect.left) / rect.width * observed.image.width, y = (event.clientY - rect.top) / rect.height * observed.image.height; void input('click', { x: Math.round(x), y: Math.round(y), snapshot_id: observed.snapshot_id }); };
      const manual = el('section', 'st-browser-input'), field = el('select', 'st-browser-field'); field.setAttribute('aria-label', 'Website field');
      const typing = el('form', 'st-browser-typing'), text = el('input', 'st-browser-text'); text.type = 'password'; text.autocomplete = 'off'; text.spellcheck = false; text.autocapitalize = 'off'; text.setAttribute('autocorrect', 'off'); text.setAttribute('aria-label', 'Private browser input'); text.placeholder = 'Type privately here'; text.maxLength = 4096; text.enterKeyHint = 'send';
      const send = button('Type', 'st-browser-button st-browser-primary', () => { const value = text.value, ref = field.value; text.value = ''; void input('type', { text: value, ...(ref ? { ref } : {}) }); });
      typing.onsubmit = event => { event.preventDefault(); send.click(); }; typing.append(text, send);
      const reveal = button('Show typing', 'st-browser-reveal', () => { const showing = text.type === 'password'; text.type = showing ? 'text' : 'password'; reveal.textContent = showing ? 'Hide typing' : 'Show typing'; reveal.setAttribute('aria-pressed', String(showing)); }); reveal.setAttribute('aria-pressed', 'false');
      manual.append(field, typing, reveal);
      const keys = el('div', 'st-browser-keys');
      for (const key of ['Tab', 'Enter', 'Backspace', 'Escape']) keys.append(button(key === 'Escape' ? 'Esc' : key, 'st-browser-button', () => void input('key', { key })));
      const scrolling = el('div', 'st-browser-scroll');
      for (const [direction, label] of [['up', '↑'], ['down', '↓'], ['left', '←'], ['right', '\u2192']]) { const action = button(label, 'st-browser-button', () => void input('scroll', { direction, pixels: 450 })); action.setAttribute('aria-label', 'Scroll ' + direction); scrolling.append(action); }
      manual.append(keys, scrolling);
      const footer = el('footer', 'st-browser-footer'), endButton = button('End browser', 'st-browser-end', () => void end()); endButton.title = 'End the browser session and stop its current task'; footer.append(endButton);
      panel.append(heading, location, actions, status, canvas, manual, footer); viewer.append(panel); document.body.append(viewer);
      viewer.onkeydown = keydown; viewer.onclick = event => { if (event.target === viewer) hide(); };
      ui = { title, state, message: status, image, field, text, address, go, input: manual, takeover: take, resume: back, refresh: refreshButton, end: endButton };
      fit(); paint(); chip.setAttribute('aria-expanded', 'true'); close.focus(); await loadFrame(); schedule();
    }
    async function refresh() {
      const id = threadId(); if (destroyed || busy || !ctx.allowed() || !uuid.test(id || '')) return;
      if (currentThread !== id) { reset(); currentThread = id; }
      if (statusRead?.generation === generation) return;
      const read = statusRead = { generation, revision:stateRevision, frame:frameRevision };
      lastStatus = Date.now();
      try {
        const result = await api('browser_status&thread_id=' + encodeURIComponent(id), undefined, true);
        if (!result || !alive(read.generation) || read.revision !== stateRevision) return;
        session = result.session || null;
        if (!running(session) && refreshing && read.frame === frameRevision) { frameRevision++; refreshing = false; }
        paint(); reconcileTerminal();
      }
      catch { /* Background status reads must not interrupt the conversation. */ }
      finally { if (statusRead === read) statusRead = null; }
    }
    function reconcileTerminal() {
      clearTimeout(terminalTimer); terminalTimer = null;
      if (!terminal(lastRun) || !running(session) || session.run_id !== lastRun.id || destroyed) return;
      const ticket = generation;
      if (terminalChecks < 15) terminalTimer = setTimeout(() => { if (!alive(ticket)) return; terminalChecks++; void refresh(); }, 2000);
      else { const expires = Date.parse(session.expires_at); if (Number.isFinite(expires)) terminalTimer = setTimeout(() => { if (!alive(ticket)) return; session = { ...session, state: 'expired' }; paint(); }, Math.max(0, Math.min(21600000, expires - Date.now() + 1000))); }
    }
    function render(run) {
      const id = threadId(); if (currentThread !== id) { reset(); currentThread = id || ''; }
      const justFinished = terminal(run) && (!terminal(lastRun) || run?.id !== lastRun?.id); if (run?.id !== lastRun?.id) terminalChecks = 0;
      lastRun = run || null;
      const relevant = running(session) || run?.wait_reason === 'browser_handoff' || run?.steps?.some(step => step.name === 'browser_action');
      if (relevant && (justFinished || Date.now() - lastStatus > 4000)) void refresh();
      if (justFinished) reconcileTerminal();
      paint(); return chip;
    }
    function reset() {
      generation++; hide(); clearTimeout(terminalTimer); terminalTimer = null; terminalChecks = 0; for (const request of requests) request.controller.abort(); requests.clear();
      session = observed = lastRun = null; currentThread = ''; busy = refreshing = false; lastStatus = 0; chip.hidden = true;
    }
    function visibility() { if (document.hidden) { clearTimeout(timer); timer = null; } else if (viewer) { void loadFrame(false); schedule(); } }
    function destroy() { reset(); destroyed = true; chip.remove(); document.removeEventListener('visibilitychange', visibility); window.removeEventListener('resize', fit); window.visualViewport?.removeEventListener('resize', fit); window.removeEventListener('pagehide', hide); }
    document.addEventListener('visibilitychange', visibility); window.addEventListener('resize', fit); window.visualViewport?.addEventListener('resize', fit); window.addEventListener('pagehide', hide);
    return { render, reset, refresh, destroy, open, hide };
  };
  modules.browser = create;
  window.PureStudioBrowser = Object.freeze({ create });
})();
