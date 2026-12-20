(() => {
  'use strict';

  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
  const windows = ['maximum', 4096, 8192, 16384, 32768, 65536, 131072, 262144];
  const draftCache = new Map();
  const bytes = value => new TextEncoder().encode(value).length;
  const node = (tag, cls, value) => { const el = document.createElement(tag); if (cls) el.className = cls; if (value) el.textContent = value; return el; };
  const button = (label, action, cls = 'st-text-button') => { const el = node('button', cls, label); el.type = 'button'; el.onclick = action; return el; };
  function references(value) {
    return (Array.isArray(value) ? value : []).slice(0, 4).flatMap(row => {
      try {
        const url = new URL(row.url);
        if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href.length > 512 ||
            [...url.searchParams.keys()].some(key => /token|secret|password|signature|auth|api.?key|^sig$/i.test(key))) return [];
        return [{ title: String(row.title || url.hostname).slice(0, 130), url: url.href }];
      } catch { return []; }
    });
  }
  function historyFor(thread) {
    const messages = thread?.messages || [], history = [];
    for (let i = 1; i < messages.length; i++) {
      const user = messages[i - 1], answer = messages[i];
      if (user.role === 'user' && answer.role === 'assistant' &&
          (!user.request_id || !answer.request_id || user.request_id === answer.request_id) &&
          (!user.status || user.status === 'completed') && (!answer.status || answer.status === 'completed') &&
          typeof user.content === 'string' && typeof answer.content === 'string' && user.content.trim() && answer.content.trim()) {
        history.push({ role: 'user', content: user.content }, { role: 'assistant', content: answer.content });
      }
    }
    return history;
  }
  // Both Ollama and the encrypted Mac link validate these bounds before
  // fitting context. Keep recent complete turns without mutating saved chats.
  function requestHistory(thread) {
    const history = historyFor(thread);
    let start = history.length, total = 0;
    while (start >= 2 && history.length - start < 400) {
      const user = bytes(history[start-2].content), answer = bytes(history[start-1].content);
      if (user > 65536 || answer > 65536 || total + user + answer > 524288) break;
      total += user + answer;
      start -= 2;
    }
    return {history: history.slice(start), omitted: start / 2};
  }
  function withoutSourceFooter(text, sources) {
    const refs = references(sources);
    if (!refs.length || typeof text !== 'string') return text;
    const lines = text.replace(/\r\n/g, '\n').trimEnd().split('\n'), start = lines.length - refs.length;
    if (start < 1) return text;
    for (let index = 0; index < refs.length; index++) {
      const line = lines[start + index].match(/^\s*(?:\[(\d+)\]\s*:?\s*|(\d+)[.)]\s+)(.+?)\s*$/);
      if (!line || Number(line[1] || line[2]) !== index + 1) return text;
      const content = line[3], markdown = content.match(/^\[[^\]\r\n]*\]\((https:\/\/[^\s)]+)\)$/);
      const url = markdown ? markdown[1] : content.replace(/^<(https:\/\/[^>]+)>$/, '$1');
      try { if (new URL(url).href !== refs[index].url) return text; } catch { return text; }
    }
    const before = lines.slice(0, start);
    if (before.at(-1)?.trim() && !/^(?:#{1,6}\s*)?(?:\*\*)?(?:sources|references)(?:\*\*)?:?$/i.test(before.at(-1).trim())) return text;
    while (before.length && !before.at(-1).trim()) before.pop();
    if (/^(?:#{1,6}\s*)?(?:\*\*)?(?:sources|references)(?:\*\*)?:?$/i.test(before.at(-1)?.trim() || '')) before.pop();
    const answer = before.join('\n').trimEnd();
    return answer ? answer : text;
  }
  function sourceDetails(row, sources) {
    row.querySelector('.st-local-source-details')?.remove();
    const refs = references(sources);
    if (!refs.length) return;
    const details = node('details', 'st-local-source-details'), summary = node('summary', '', refs.length + (refs.length === 1 ? ' source' : ' sources'));
    const list = node('ol', 'st-local-sources');
    for (const ref of refs) { const li = node('li'), a = node('a', '', ref.title); a.href = ref.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.referrerPolicy = 'no-referrer'; li.append(a); list.append(li); }
    details.append(summary, list); row.append(details);
  }
  function checked(thread) {
    if (!thread || !uuid.test(thread.id || '') || !Number.isSafeInteger(thread.version) ||
        !thread.model?.startsWith('local/') || !Array.isArray(thread.messages)) throw Error('This saved conversation is unavailable.');
    return thread;
  }
  // A thread-shaped response can still be an old snapshot. Work saves must
  // acknowledge this exact request, including the answer shown to the owner.
  function confirmsSave(saved, payload) {
    if (saved.id !== payload.thread_id || saved.version <= payload.version) return false;
    const messages = saved.messages;
    const index = messages.findIndex(row => row.role === 'assistant' && row.request_id === payload.request_id);
    const legacy = index < 0 && payload.elapsed_ms === undefined && !messages.at(-1)?.request_id;
    const end = legacy ? messages.length - 1 : index;
    const matches = (row, role, text) => row?.role === role && row.status === 'completed' &&
      (legacy ? !row.request_id : row.request_id === payload.request_id) &&
      row.content === text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
    return matches(messages[end-1], 'user', payload.user) && matches(messages[end], 'assistant', payload.assistant);
  }
  // The same controls are available in Settings before and after choosing a
  // local model. Only preferences and the last saved ID belong in localStorage.
  function preferenceControls({ identity, model, api, onManageMemory, onError, onChange, onClear }) {
    if (!identity) throw Error('Sign in to change memory settings.');
    const external = model?.external === true;
    const storageKey = external ? 'pure-studio-external-preferences-v1:' + JSON.stringify([identity, model.id]) :
      'pure-studio-local-preferences-v1:' + identity;
    let saved;
    try { saved = JSON.parse(localStorage.getItem(storageKey) || '{}'); } catch {}
    const preferences = {
      memory: external ? saved?.memory === true : saved?.memory !== false, context: windows.includes(saved?.context) ? saved.context : 'maximum',
      temporary: saved?.temporary === true, lastThread: uuid.test(saved?.lastThread || '') ? saved.lastThread : null
    };
    const remember = () => { try { localStorage.setItem(storageKey, JSON.stringify(preferences)); } catch {} };
    const settings = node('details', 'st-local-settings'), summary = node('summary', '', 'Memory and context');
    const memoryLabel = node('label', 'st-local-toggle'), memory = node('input');
    memory.type = 'checkbox'; memory.checked = preferences.memory; memory.disabled = preferences.temporary;
    memoryLabel.append(memory, node('span', '', external ? 'Share saved excerpts with ' + (model.name || 'this provider') : 'Recall other chats and saved memory'));
    const temporaryLabel = node('label', 'st-local-toggle'), temporaryInput = node('input');
    temporaryInput.type = 'checkbox'; temporaryInput.checked = preferences.temporary;
    temporaryLabel.append(temporaryInput, node('span', '', 'Temporary chat'));
    const contextLabel = node('label', 'st-local-context-setting', 'Context window'), context = node('select');
    context.setAttribute('aria-label', 'Context window');
    for (const value of windows) {
      const option = node('option', '', value === 'maximum' ? 'Maximum, adaptive' : value / 1024 + 'K tokens' + (value >= 131072 ? ' · High memory' : ''));
      option.value = String(value); context.append(option);
    }
    context.value = String(preferences.context); contextLabel.append(context);
    const memoryHelp = node('p', 'st-local-hint', external ?
      'This provider receives the current conversation and tool results. Turning on recall also shares selected excerpts from other chats and saved notes. Temporary chats skip Studio saving and recall. The provider’s data policy still applies.' :
      'Studio saves chats to your account. Temporary chats skip saving and recall. Public searches send keywords to Tavily.');
    settings.append(summary, memoryLabel, temporaryLabel, contextLabel, memoryHelp);
    memory.onchange = () => { preferences.memory = memory.checked; remember(); onChange?.('memory'); };
    context.onchange = () => { preferences.context = context.value === 'maximum' ? 'maximum' : Number(context.value); remember(); onChange?.('context'); };
    temporaryInput.onchange = () => {
      preferences.temporary = temporaryInput.checked; preferences.lastThread = null;
      memory.disabled = preferences.temporary; remember(); onChange?.('temporary');
    };
    const manage = button('Manage saved memory', () => { onClear?.(); onManageMemory?.(); });
    if (typeof onManageMemory === 'function') settings.append(manage);
    const confirmation = node('div', 'st-local-delete'), result = node('p', 'st-local-hint');
    result.setAttribute('role', 'status');
    const clear = button('Clear saved memory', async () => {
      clear.disabled = true; confirmation.replaceChildren(); result.textContent = '';
      try {
        const data = await api('memories');
        if (!settings.isConnected) return;
        const notes = data.memories.filter(item => item.project_id == null).map(({id, version}) => ({id, version}));
        if (!notes.length) { result.textContent = 'No workspace notes to clear.'; return; }
        const cancel = button('Cancel', () => { confirmation.replaceChildren(); clear.focus(); });
        const confirm = button('Delete notes', async () => {
          clear.disabled = confirm.disabled = cancel.disabled = true;
          let removed = 0;
          try {
            onClear?.();
            for (const note of notes) {
              if (!settings.isConnected) break;
              await api('memory_delete', note); removed++;
            }
            result.textContent = 'Deleted ' + removed + ' of ' + notes.length + ' workspace notes.';
          } catch {
            result.textContent = 'Deleted ' + removed + ' of ' + notes.length + ' notes. Review the remaining notes before trying again.';
          } finally { confirmation.replaceChildren(); clear.disabled = false; clear.focus(); }
        }, 'st-button st-danger');
        confirmation.append(node('p', '', 'Permanently delete ' + notes.length + ' saved workspace ' + (notes.length === 1 ? 'note' : 'notes') + '? Chats and project notes will stay saved.'), cancel, confirm);
        cancel.focus();
      } catch (error) { result.textContent = error.message || 'Unable to read saved notes.'; onError?.(result.textContent); }
      finally { clear.disabled = false; }
    });
    clear.classList.add('st-memory-clear');
    if (typeof api === 'function') settings.append(clear, confirmation, result);
    return { settings, preferences, remember, memory, temporaryInput, context, manage };
  }
  function open({ container, model, auto = false, api, service, phone = false, search, clock, identity, threadId, onSaved, onManageMemory, renderMarkdown, onBusy, onState, surface, workOptions }) {
    if (typeof api !== 'function' || typeof identity !== 'string' || !identity) throw Error('Sign in to save your conversations.');
    const external = model?.external === true;
    const draftKey = external ? JSON.stringify([identity, model.id]) : identity;
    const newTitle = external ? 'New chat' : 'New local chat';
    const acceptsThread = row => !external || row?.model === 'local/' + model.id;
    function checkedThread(row) {
      if (!acceptsThread(row)) throw Error('Open this conversation with its original provider.');
      return checked(row);
    }
    const { settings, preferences, remember, memory, temporaryInput, context, manage } = preferenceControls({
      identity, model, api, onManageMemory, onError: surface?.onError, onClear: clearRecall,
      onChange(key) {
        clearRecall();
        if (key === 'temporary') { temporary = preferences.temporary; void fresh(); }
      }
    });
    const oldDraft = draftCache.get(draftKey);
    let thread = oldDraft?.unsaved && (!threadId || threadId === oldDraft.thread?.id) ? oldDraft.thread : null;
    let unsaved = thread ? oldDraft.unsaved : null, recoveryAllowed = !!(thread && oldDraft.recoveryAllowed), disposed = false, active = null, version = 0, loading = false;
    let temporary = preferences.temporary && !thread, temporaryMessages = [], loadedCount = thread?.messages.length || 0;
    temporaryInput.checked = temporary;
    const root = node('section', 'st-local-chat' + (surface ? ' st-local-main-controls' : '')), toolbar = node('div', 'st-local-line');
    const title = surface?.title || node('strong', 'st-local-chat-title', newTitle);
    const state = surface?.saveState || node('span', 'st-local-save-state', 'Saved in your private Studio account');
    const chats = node('select'); chats.setAttribute('aria-label', external ? 'Saved conversations' : 'Saved local conversations');
    const start = button('New chat', () => void fresh());
    const remove = button('Delete chat', () => { deletion.hidden = false; });
    if (!surface) toolbar.append(title, state, start, remove);
    const deletion = node('div', 'st-local-delete'); deletion.hidden = true;
    deletion.append(node('p', '', 'Delete this saved conversation and exclude it from future recall?'), button('Cancel', () => { deletion.hidden = true; }), button('Delete conversation', () => void deleteCurrent(), 'st-button st-danger'));
    const transcript = surface?.transcript || node('div', 'st-local-transcript');
    if (!surface) transcript.setAttribute('aria-label', 'Local conversation messages');
    const recall = node('details', 'st-local-recall'); recall.hidden = true;
    const recallSummary = node('summary', '', 'Context used from other chats'), recallList = node('div'); recall.append(recallSummary, recallList);
    const contextStatus = node('p', 'st-local-hint'); contextStatus.setAttribute('role', 'status');
    const message = surface?.input || node('textarea');
    if (!surface) { message.rows = 3; message.placeholder = external ? 'Message your model' : 'Message your local model'; message.setAttribute('aria-label', external ? 'Message' : 'Local message'); }
    message.autocomplete = 'off'; message.spellcheck = false;
    const controls = node('div', 'st-local-line'), counter = node('span', 'st-local-hint');
    const send = surface?.send || button(external ? 'Send' : phone ? 'Send to Mac' : 'Send locally', () => void submit(), 'st-button st-primary');
    const stop = surface?.stop || button('Stop', () => stopReply());
    const retry = button('Retry saving reply', () => void retrySave(), 'st-button st-primary');
    const recover = button('Save reply in a new chat', () => void recoverSave(), 'st-button');
    const status = node('p', 'st-local-status'); status.setAttribute('role', 'status');
    const warnings = node('div', 'st-local-status'); warnings.setAttribute('role','alert'); warnings.hidden = true;
    const warning = node('p', 'st-local-hint', external ? 'The provider sets model limits.' : 'Adaptive context estimates what fits on a 16 GB Mac, capped by the model limit. Older messages in saved chats stay in history.');
    if (surface) { controls.append(retry, recover); settings.append(recall, contextStatus); root.append(controls, status); }
    else { controls.append(counter, send, stop, retry, recover); root.append(toolbar, chats, settings, deletion, transcript, recall, contextStatus, message, controls, status, warning); }
    root.append(warnings); container.append(root);
    function warn(text) {
      if (disposed || warnings.textContent.includes(text)) return;
      const note = node('p', '', text + ' ');
      note.append(button('Dismiss', () => { note.remove(); warnings.hidden = !warnings.childElementCount; }));
      warnings.append(note); warnings.hidden = false;
    }
    // Rendering and attachment callbacks are observers, never action, save
    // or close acknowledgements. A broken observer must not trigger a retry.
    function notify(callback, ...args) {
      if (disposed || typeof callback !== 'function') return;
      const failed = () => warn('Some controls could not refresh. Check the activity before repeating any changes.');
      try { Promise.resolve(callback(...args)).catch(failed); } catch { failed(); }
    }
    function showError(text) {
      if (surface?.onError) { status.textContent = ''; notify(surface.onError, text); }
      else status.textContent = text;
    }
    function updateMetadata(updated) {
      if (disposed || active || loading || unsaved || !thread || updated?.id !== thread.id ||
          !Number.isSafeInteger(updated.version) || updated.version < thread.version) return false;
      for (const key of ['title', 'version', 'project_id', 'pinned', 'archived', 'updated_at']) {
        if (Object.hasOwn(updated, key)) thread[key] = updated[key];
      }
      title.textContent = thread.title || newTitle;
      onState?.(snapshot());
      return true;
    }
    function snapshot() { return { thread, busy: loading || !!active, unsaved: !!unsaved, temporary, model }; }
    function stopReply() {
      if (!active || unsaved) return;
      active.abort();
      status.textContent = surface ? '' : 'Stopped. The incomplete reply was not added to conversation history.';
    }
    function setBusy(emit = true) {
      const busy = loading || !!active;
      message.readOnly = busy || !!unsaved; if (surface) message.disabled = false;
      const length = bytes(message.value);
      counter.textContent = length.toLocaleString() + ' / 16,000 bytes';
      if (surface && !busy && !unsaved) {
        const tooLong = 'Shorten your message to 16,000 bytes to send it.';
        if (length > 16000) status.textContent = tooLong;
        else if (status.textContent === tooLong) status.textContent = '';
      }
      send.hidden = !!active || !!unsaved; stop.hidden = !active || !!unsaved; retry.hidden = !unsaved;
      recover.hidden = !unsaved || !recoveryAllowed; recover.disabled = busy;
      if (surface) controls.hidden = !unsaved;
      send.disabled = busy || !!unsaved || !message.value.trim() || length > 16000;
      retry.disabled = busy;
      for (const el of [start, remove, chats, memory, temporaryInput, context, manage]) el.disabled = busy || !!unsaved;
      remove.hidden = temporary || !thread?.id;
      memory.disabled = busy || !!unsaved || temporary;
      if (surface?.empty) surface.empty.hidden = transcript.childElementCount > 0;
      if (emit) { notify(onBusy, busy || !!unsaved); notify(onState, snapshot()); }
    }
    function paintText(el, text) { if (typeof renderMarkdown === 'function') renderMarkdown(el, text); else el.textContent = text; }
    // Only known lifecycle events and tool names appear in the activity row.
    // Planner output, private reasoning, arguments and results never enter it.
    // Keep only prepared, public labels in memory when the saved reply redraws.
    // There are no extra fields in conversation storage or the model context.
    const recentActivity = new Map();
    function activityFor(body, work, cached) {
      const started = performance.now(), labels = window.PureStudioLocalWork?.labels || {};
      const presenter = window.PureStudioModules?.activity;
      const holder = node('div', 'st-local-activity'), note = node('p', 'st-activity-note');
      note.setAttribute('role', 'status');
      const details = node('details', 'st-activity-disclosure');
      const summary = node('summary', 'st-activity-toggle');
      const indicator = node('span', 'st-activity-status'), label = node('span', 'st-activity-label');
      const count = node('span', 'st-activity-count'), list = node('ol', 'st-activity-steps');
      label.setAttribute('role', 'status'); label.setAttribute('aria-atomic', 'true');
      indicator.append(label); holder.append(note, indicator); body.before(holder);
      list.setAttribute('aria-label', 'Previous steps'); details.append(summary, list);
      let pending, rows = cached || [], lastMark;
      const rendered = [];
      const sameStep = (a,b) => a && b && a.label === b.label && a.app === b.app && a.kind === b.kind;
      function display(text, row) {
        const mark = row && row.app + '/' + row.kind;
        if (mark !== lastMark) {
          lastMark = mark;
          const logo = row && presenter?.icon?.(row, document);
          indicator.replaceChildren(...(logo ? [logo, label] : [label]));
        }
        if (label.textContent !== text) label.textContent = text;
      }
      function action(event) {
        if (holder.dataset.state !== 'running' || !Object.hasOwn(labels,event?.name)) return;
        if (event.state === 'completed') {
          if (event.name === 'list_computers') note.textContent = presenter?.deviceUpdate?.(event) || '';
          return;
        }
        pending = event;
        const row = presenter?.line?.(pending,'running');
        if (row) display(row.label, row);
      }
      function update(value) {
        if (holder.dataset.state && holder.dataset.state !== 'running') return;
        holder.dataset.state = indicator.dataset.state = 'running';
        const title = value.match(/^Using (.+)…$/)?.[1];
        const name = title && Object.keys(labels).find(key => labels[key] === title);
        if (name) {
          const row = presenter?.line?.(pending?.name === name ? pending : {name},'running');
          display(row?.label || 'Using ' + labels[name],row);
          return;
        }
        const text = /^Searching the web/.test(value) ? 'Searching the web' :
          /^Checking the live clock/.test(value) ? 'Checking the time' :
          /^Reviewing/.test(value) ? 'Reviewing results' :
          /^Reading saved/.test(value) ? 'Checking memory' :
          /^Choosing an installed/.test(value) ? 'Choosing a local model' :
          /^Trying /.test(value) ? 'Trying another local model' :
          ['Checking RunPod capacity','Waiting for RunPod GPUs','Generating on RunPod'].includes(value) ? value :
          /^Waiting/.test(value) ? 'Waiting for you' :
          /^Writing/.test(value) ? 'Writing' : 'Thinking';
        display(text);
      }
      function steps(tools) {
        const names = tools.filter(name => Object.hasOwn(labels,name)).slice(-256);
        if (!names.length) return;
        if (pending && rows.length === 256) {
          rows.shift();
          if (rendered[0]?.size === 1) rendered.shift().item.remove();
        }
        rows = names.map((name,i) => {
          if (rows[i]?.name === name) return rows[i];
          const step = i === names.length-1 && pending?.name === name ? pending : {name};
          return {name, label:labels[name], ...presenter?.line?.(step,'completed')};
        });
        pending = null;
        if (!details.parentNode) { summary.append(indicator, count); holder.append(details); }
        const groups = [];
        for (const row of rows) {
          const prior = groups.at(-1);
          if (sameStep(prior,row)) prior.size++;
          else groups.push({...row, size:1});
        }
        // Keep mounted icons and labels intact as the activity window advances.
        for (const [i,row] of groups.entries()) {
          let prior = rendered[i];
          if (!sameStep(prior,row)) {
            const item = node('li','st-activity-item'), mark = presenter?.icon?.(row,document);
            if (mark) item.append(mark);
            item.append(node('span','st-step-label',row.label));
            if (prior) prior.item.replaceWith(item);
            else list.append(item);
            prior = rendered[i] = {...row, item, size:1};
          }
          if (prior.size === row.size) continue;
          if (prior.size === 1) prior.item.append(node('small','st-repeat-count'));
          if (row.size === 1) prior.item.lastElementChild.remove();
          else prior.item.lastElementChild.textContent = '×' + row.size;
          prior.size = row.size;
        }
        while (rendered.length > groups.length) rendered.pop().item.remove();
        if (holder.dataset.state === 'running') display('Reviewing results');
      }
      function rememberRows(key) {
        if (!rows.length) return;
        recentActivity.set(key, rows);
        if (recentActivity.size > 32) recentActivity.delete(recentActivity.keys().next().value);
      }
      function finish(tools, state = 'completed', duration) {
        const elapsed = duration ?? Math.max(0, Math.round(performance.now() - started));
        if (!work) { holder.remove(); return; }
        if (!list.childElementCount) steps(tools);
        note.remove();
        holder.dataset.state = indicator.dataset.state = state;
        const seconds = Math.max(1,Math.round(elapsed / 1000));
        const time = seconds < 60 ? seconds + 's' : Math.floor(seconds / 60) + 'm' + (seconds % 60 ? ' ' + seconds % 60 + 's' : '');
        display(state === 'cancelled' ? 'Stopped' : state === 'failed' ? 'Couldn’t finish' :
          Number.isFinite(elapsed) ? 'Worked for ' + time : 'Activity');
        if (rows.length) count.textContent = '· ' + rows.length + (rows.length === 1 ? ' step' : ' steps');
        else if (state === 'completed') indicator.title = external ? 'Answered by your provider' : 'Answered on your Mac';
        return elapsed;
      }
      return { update, steps, finish, action, rememberRows };
    }
    function addMessage(role, text, sources = [], tools = [], elapsed, requestId) {
      const row = node('article', surface ? 'st-message is-' + role : 'st-local-turn st-local-' + role);
      if (!surface) row.append(node('strong', '', role === 'user' ? 'You' : 'Studio'));
      const body = node('div', surface ? 'st-message-content' : role === 'assistant' ? 'st-local-answer' : 'st-local-question');
      if (role === 'user') body.textContent = text; else paintText(body, withoutSourceFooter(text, sources)); row.append(body);
      if (role === 'assistant') {
        sourceDetails(row, sources);
        if (Number.isFinite(elapsed) || tools?.length) activityFor(body, true, recentActivity.get(requestId || tools)).finish(tools, 'completed', elapsed ?? NaN);
      }
      transcript.append(row); if (surface?.empty) surface.empty.hidden = true;
      return body;
    }
    function draw() {
      title.textContent = temporary ? (external ? 'Temporary chat' : 'Temporary local chat') : thread?.title || newTitle;
      transcript.replaceChildren();
      const messages = temporary ? temporaryMessages : thread?.messages || [];
      for (const [index,item] of messages.entries()) if (typeof item.content === 'string' && ['user', 'assistant'].includes(item.role)) {
        const tools = item.tools || item.usage?.local_tools || [];
        const body = addMessage(item.role, item.content, item.sources || item.usage?.local_sources, tools, item.elapsed_ms, item.request_id);
        // Historical text and tool names are evidence of a conversation, not
        // a new check of what happened in the browser or external service.
        if (!temporary && index < loadedCount && item.role === 'assistant' &&
            (tools.some(name => ['browser_action','computer_action','call_connection_tool','schedule_task','cancel_scheduled_task','update_request','inventory_command'].includes(name)) ||
             window.PureStudioLocalWork?.actionRequest?.(messages[index-1]?.content || ''))) {
          const status = body.parentElement?.querySelector?.('.st-activity-label');
          if (status) {
            status.textContent = 'Saved activity · Unverified';
            status.title = 'Reopening a chat does not recheck previous actions.';
          } else body.before(node('p','st-local-hint','Saved reply · Unverified'));
        }
      }
      if (unsaved) { addMessage('user', unsaved.user); addMessage('assistant', unsaved.assistant, unsaved.sources, unsaved.tools, unsaved.elapsed_ms, unsaved.request_id); }
      // Measure the shared timeline only once per draw, not after each turn.
      if (surface?.timeline) surface.timeline.scrollTop = surface.timeline.scrollHeight;
      state.textContent = temporary ? 'Not saved' : unsaved ? 'Reply not saved · Retry below' : thread?.id ? 'Saved' : 'Saved in your private Studio account';
      setBusy();
    }
    function clearRecall() { recallList.replaceChildren(); recall.hidden = true; recall.open = false; contextStatus.textContent = ''; }
    function showRecall(result) {
      const selectedSources = Array.isArray(result?.sources) ? result.sources : [];
      recallList.replaceChildren(); recall.hidden = !selectedSources.length;
      for (const source of selectedSources) { const item = node('div', 'st-local-recalled'); item.append(node('strong', '', source.title || 'Saved context'), node('p', '', source.excerpt || '')); recallList.append(item); }
      if (result?.limited) recallList.append(node('p', 'st-local-hint', 'Only relevant excerpts fit in this reply. Your complete saved conversations remain in history.'));
    }
    function showContext(detail) {
      if (disposed) return;
      const parts = [];
      if (Number.isFinite(detail.contextLength)) parts.push(detail.contextLength.toLocaleString() + ' token window');
      if (Number.isFinite(detail.nativeContextLength)) parts.push(detail.nativeContextLength.toLocaleString() + ' native limit');
      if (Number.isFinite(detail.includedTurns)) parts.push(detail.includedTurns + ' earlier turns included');
      if (detail.shortenedTurns) parts.push(detail.shortenedTurns + ' shown as excerpts');
      if (detail.omittedTurns) parts.push(detail.omittedTurns + ' earlier turns left out of this reply, still saved');
      if (detail.trimmedMemory) parts.push('Some recalled excerpts shortened');
      if (detail.fallbackReason) parts.push(detail.fallbackReason);
      if (detail.nativeLimitVerified === false) parts.push('Model limit could not be verified');
      contextStatus.textContent = parts.join(' · ');
    }
    async function list() {
      if (surface) return; // The main sidebar already owns the list.
      const data = await api('threads'); if (disposed) return;
      const rows = (data.threads || []).filter(row => row.model?.startsWith('local/') && acceptsThread(row));
      chats.replaceChildren(); const placeholder = node('option', '', external ? 'Open a saved chat' : 'Open a saved local chat'); placeholder.value = ''; chats.append(placeholder);
      for (const row of rows) { const option = node('option', '', row.title || 'Local chat'); option.value = row.id; chats.append(option); }
      chats.value = thread?.id || ''; chats.hidden = !rows.length;
    }
    async function load(id) {
      if (active || unsaved || disposed) return;
      const ticket = ++version; loading = true; status.textContent = 'Opening saved conversation…'; setBusy();
      try {
        const data = await api('thread&id=' + encodeURIComponent(id)); if (disposed || ticket !== version) return;
        if (data.thread?.id !== id) throw Error('Could not verify the requested conversation.');
        thread = checkedThread(data.thread); loadedCount = thread.messages.length; preferences.temporary = temporary = false; temporaryInput.checked = false; temporaryMessages = [];
        preferences.lastThread = thread.id; remember(); clearRecall(); draw(); chats.value = thread.id; status.textContent = '';
      } catch (error) {
        if (disposed || ticket !== version) return;
        if (error.status === 404) { preferences.lastThread = null; remember(); thread = null; draw(); }
        showError(error.message || 'Could not open this chat.');
      } finally { if (!disposed && ticket === version) { loading = false; setBusy(); } }
    }
    async function fresh() {
      if (active || unsaved || disposed) return;
      version++; loading = false; loadedCount = 0; thread = null; preferences.lastThread = null; remember(); temporaryMessages = []; message.value = ''; deletion.hidden = true; clearRecall(); status.textContent = ''; chats.value = ''; draw(); if (!settings.closest('dialog[open]')) message.focus();
    }
    async function deleteCurrent() {
      if (!thread?.id || active || unsaved || disposed) return;
      loading = true; setBusy();
      try {
        await api('thread_delete', { thread_id: thread.id, version: thread.version }); if (disposed) return;
        loading = false; await fresh(); await list(); onSaved?.(null);
        status.textContent = 'Conversation deleted. Future recall will exclude it.';
      } catch (error) { if (!disposed) status.textContent = error.message || 'The conversation could not be deleted.'; }
      finally { if (!disposed) { loading = false; setBusy(); } }
    }
    async function saveReply() {
      const payload = unsaved; if (!payload || disposed) return;
      const data = await api('local_save', payload);
      const saved = checkedThread(data.thread);
      if (!confirmsSave(saved, payload)) throw Error('Could not verify this saved reply. Retry saving the reply only.');
      if (disposed || unsaved !== payload) return;
      thread = saved; unsaved = null; recoveryAllowed = false; draftCache.delete(draftKey);
      preferences.lastThread = saved.id; remember(); notify(onSaved, saved);
      if (!disposed) { message.value = ''; draw(); status.textContent = surface ? '' : external ? 'Saved' : 'Saved · Reply from your Mac'; void list().catch(() => {}); }
    }
    function saveFailure(error) {
      recoveryAllowed = error.status === 409 || ['LOCAL_HISTORY_FULL', 'VERSION_CONFLICT', 'LOCAL_HISTORY_EXPIRED'].includes(error.code);
      if (unsaved && !disposed) draftCache.set(draftKey, { thread, unsaved, recoveryAllowed });
      if (!disposed) showError('Reply not saved. ' + (error.message || 'Retry saving to keep it.') + (recoveryAllowed ? ' You can save this reply in a new chat below.' : ''));
    }
    async function recoverSave() {
      if (active || loading || !unsaved || !recoveryAllowed || disposed) return;
      const payload = unsaved, controller = active = new AbortController();
      status.textContent = 'Saving this reply in a new chat…'; setBusy();
      try {
        const created = await api('thread_save', { thread_id: null, version: null, title: (thread.title || 'Local chat').slice(0, 65) + ' · Continued', focus: 'general', context: '', model: 'local/' + payload.model }, { signal: controller.signal });
        if (disposed || controller.signal.aborted || unsaved !== payload) return;
        thread = checkedThread(created.thread); loadedCount = 0;
        unsaved = { ...payload, thread_id: thread.id, version: thread.version, request_id: window.crypto.randomUUID() };
        recoveryAllowed = false; draftCache.set(draftKey, { thread, unsaved });
        preferences.lastThread = thread.id; remember();
        await saveReply();
        if (!disposed) status.textContent = surface ? '' : 'Reply saved in a new chat. Your previous conversation remains saved.';
      } catch (error) { saveFailure(error); }
      finally { if (active === controller) active = null; if (!disposed) { draw(); setBusy(); } }
    }
    async function retrySave() {
      if (active || loading || !unsaved) return;
      loading = true; status.textContent = 'Saving reply…'; setBusy();
      try { await saveReply(); }
      catch (error) { saveFailure(error); }
      finally { if (!disposed) { loading = false; setBusy(); } }
    }
    async function submit() {
      if (disposed || send.disabled || active || loading || unsaved) return;
      const work = workOptions?.(), tools = [];
      if (work?.blocked) { status.textContent = work.blocked; return; }
      let session, closing, result, settled = false, responseSources = [];
      const draft = message.value, text = draft.trim(), controller = active = new AbortController();
      message.value = '';
      const current = () => !disposed && active === controller && !controller.signal.aborted;
      const receiving = () => !settled && current();
      // Stop, detach, failure and normal completion share one close request.
      // It deliberately uses its own API deadline, never the stopped signal.
      function closeSession() {
        if (!session) return;
        if (!closing) closing = (async () => {
          try { return (await api('local_work_close', session))?.closed === true; }
          catch { return false; }
        })();
        return closing;
      }
      let reply, activity, generated = false, selectedModel=model, candidates=[model]; clearRecall(); setBusy();
      status.textContent = '';
      try {
        addMessage('user', text); reply = addMessage('assistant', '');
        activity = activityFor(reply, Boolean(work));
        activity.update('Thinking');
        if (surface?.timeline) surface.timeline.scrollTop = surface.timeline.scrollHeight;
        if(auto && !external){
          activity.update('Choosing an installed local model');
          const rows=await service.installed(controller.signal);
          if (!current()) return;
          candidates=window.PureStudioLocal.rankInstalledLocal(rows,text,Boolean(work),{
            history:temporary?temporaryMessages:thread?.messages,files:work?.files?.length||0
          });
          if(!candidates.length)throw Error('No compatible installed local chat models are available. Reconnect your Mac.');
          selectedModel=candidates[0];
          activity.update('Selected '+selectedModel.name);
          surface?.onRoute?.(selectedModel.name);
        }
        if (!temporary && !thread) {
          const created = await api('thread_save', { thread_id: null, version: null, title: text.slice(0, 80), focus: 'general', context: '', model: 'local/' + selectedModel.id }, { signal: controller.signal });
          if (!current()) return;
          thread = checkedThread(created.thread); loadedCount = 0; preferences.lastThread = thread.id; remember(); notify(onSaved, thread); notify(onState, snapshot());
          if (!current()) return;
        }
        const {history, omitted} = requestHistory(temporary ? { messages: temporaryMessages } : thread);
        let memoryText = '';
        const clockOnly = (service.clockRequest || window.PureStudioOllama?.clockRequest)?.(text);
        const skipRecall = work && !work.files?.length && window.PureStudioLocalWork?.skipsRecall?.(text);
        if (!temporary && memory.checked && !clockOnly && !skipRecall) {
          activity.update('Reading saved context');
          const recalled = await api('local_context', { thread_id: thread.id, query: text, time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }, { signal: controller.signal });
          if (!current()) return;
          memoryText = typeof recalled.memory === 'string' ? recalled.memory : ''; showRecall(recalled);
        }
        activity.update('Thinking');
        const request = { text, history, memory: memoryText, contextLength: preferences.context, signal: controller.signal,
          // Only the final Work result has passed the execution checks.
          onText(part) { if (!work && receiving()) { if (!reply.textContent) activity.update('Writing'); const follow = surface?.timeline && surface.timeline.scrollHeight - surface.timeline.scrollTop - surface.timeline.clientHeight < 160; reply.textContent += part; if (follow) surface.timeline.scrollTop = surface.timeline.scrollHeight; } },
          onStatus(value) { if (receiving()) activity.update(value); },
          onContext(value) { if (receiving()) showContext(omitted ? {...value, omittedTurns: (value.omittedTurns || 0) + omitted} : value); },
          onSources(value) { if (receiving()) responseSources = references(value); }
        };
        let answer;
        if(work) {
          const taskId = window.crypto.randomUUID(), threadId = thread?.id || null;
          answer = await window.PureStudioLocalWork.run(selectedModel, request, {
            ...work, api, service, search, clock, taskId, threadId, temporary,
            fallbackModels:auto && !external ? candidates.slice(1) : [],
            onModelSelected(value) { if (receiving()) {selectedModel = value; surface?.onRoute?.(value.name);} },
            onSession(task_id, thread_id) {
              if (!receiving()) return;
              if (task_id !== taskId || thread_id !== (threadId || null)) throw Error('Could not verify the local session.');
              session = { task_id, thread_id };
              controller.signal.addEventListener('abort', closeSession, { once:true });
            },
            onArtifacts(ids) { if (receiving()) notify(work.onArtifacts, ids); },
            onActivity(event) { if (receiving()) activity.action(event); },
            onTools(steps) { if (receiving()) { tools.splice(0, tools.length, ...steps); activity.steps(tools); } }
          });
        }
        else{
          // A chat-only generation may switch local models before any text
          // arrived. Never replay a Work task or stream after partial results.
          for(let index=0;index<candidates.length;index++){
            selectedModel=candidates[index];
            if(index){surface?.onRoute?.(selectedModel.name);responseSources=[];activity.update('Trying '+selectedModel.name);}
            try{
              answer=!phone&&typeof service.answer==='function'?await service.answer(selectedModel,{...request,search,clock}):await service.chat(selectedModel,request);
              break;
            }catch(error){
              if(!auto||controller.signal.aborted||reply.textContent||index===candidates.length-1)throw error;
            }
          }
        }
        settled = true;
        if (!current()) return;
        if (typeof answer !== 'string' || !answer.trim()) throw Error('No reply was returned.');
        closeSession();
        generated = true; paintText(reply, withoutSourceFooter(answer, responseSources)); sourceDetails(reply.parentElement, responseSources);
        const elapsed = activity.finish(tools); notify(work?.complete);
        if (temporary) {
          activity.rememberRows(tools);
          temporaryMessages.push({ role: 'user', content: text }, { role: 'assistant', content: answer, sources: responseSources, tools, elapsed_ms:elapsed });
          message.value = ''; draw(); status.textContent = surface ? '' : 'Temporary reply · Kept only in this panel';
        } else {
          unsaved = { thread_id: thread.id, version: thread.version, request_id: window.crypto.randomUUID(), model: selectedModel.id, user: text, assistant: answer, sources: responseSources, ...(work ? {elapsed_ms:elapsed} : {}), ...(tools.length ? {tools} : {}) };
          activity.rememberRows(unsaved.request_id);
          draftCache.set(draftKey, { thread, unsaved }); state.textContent = 'Saving reply…'; setBusy();
          await saveReply();
        }
        if (current()) result = withoutSourceFooter(answer, responseSources);
      } catch (error) {
        settled = true;
        if (disposed || active !== controller) return;
        if (controller.signal.aborted && error.code==='RUNPOD_UNCONFIRMED') warn(error.message);
        if (unsaved) { draw(); saveFailure(error); }
        else if (controller.signal.aborted) status.textContent = surface ? '' : 'Stopped. The incomplete reply was not added to conversation history.';
        else {
          showError(error.message || 'The reply could not complete.');
          if (!external && error.memoryUnavailable && !temporary && !tools.length && current()) surface?.onLocalCapacity?.();
        }
        if (reply && !generated) {
          activity?.finish(tools,controller.signal.aborted ? 'cancelled' : 'failed');
          if (!reply.textContent.trim() && !tools.length && !session) { reply.parentElement.previousElementSibling?.remove(); reply.parentElement.remove(); }
          else reply.parentElement.dataset.status = 'incomplete';
        }
      } finally {
        if (session) {
          const closed = await closeSession();
          controller.signal.removeEventListener('abort', closeSession);
          if (closed) notify(work.onSessionClosed);
          else warn('Could not confirm the session closed. Check the browser or paired device.');
        }
        if (active === controller) active = null;
        if (!disposed) {
          if (!generated && !message.value) {
            if (tools.length || session) warn('This task ended after a tool attempt. Check the activity before repeating any changes.');
            else message.value = draft;
          }
          if (controller.signal.aborted && surface && !unsaved) status.textContent = '';
          setBusy(); message.focus({ preventScroll: true });
        }
      }
      if (!disposed && !controller.signal.aborted) return result;
    }
    chats.onchange = () => { if (chats.value) void load(chats.value); };
    if (!surface) {
      message.oninput = () => setBusy();
      message.onkeydown = event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void submit(); } };
    }
    draw();
    const initial = uuid.test(threadId || '') ? threadId : !temporary && !surface && preferences.lastThread;
    if (!unsaved && initial) void load(initial);
    void list().catch(error => { if (!disposed) status.textContent = error.message || 'Saved chats could not load.'; });
    const cleanup = () => { disposed = true; version++; active?.abort(); onBusy?.(false); settings.remove(); root.remove(); if (surface) message.readOnly = false; };
    Object.assign(cleanup, { submit, stop: stopReply, fresh, load, updateMetadata, refresh: () => setBusy(false), settings, snapshot });
    return cleanup;
  }
  window.PureStudioLocalChat = Object.freeze({ open, preferences: options => preferenceControls(options).settings, reset: () => draftCache.clear(), historyFor, withoutSourceFooter });
})();
