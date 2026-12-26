(() => {
  'use strict';
  const modules = window.PureStudioModules = window.PureStudioModules || {};
  const terminal = status => ['completed', 'failed', 'cancelled', 'stopped'].includes(status);
  const activities = new Set(['read_files', 'edit_file', 'run_commands', 'inspect_page', 'browser_action', 'search', 'connections', 'tools', 'create_file', 'generate_image', 'inspect_image', 'analyze', 'read_records', 'update_records', 'query_database', 'inspect_deployment', 'update_deployment', 'schedule', 'memory', 'computer', 'tool']);
  const apps = new Set(['github', 'vercel', 'supabase', 'gmail', 'stripe', 'tavily', 'chrome', 'chromium', 'venice', 'openai',
    'google-drive','google-calendar','figma','framer','shopify']);
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
  // Pauses that continue without the owner, or need a specific answer first.
  const unattended = new Set(['awaiting_tool', 'execution_window', 'SLICE_LIMIT', 'trying_another_free_model']);
  const answered = new Set(['browser_handoff', 'chrome_input', 'approval_required']);
  // A paused task that only needs the owner to say "go on".
  modules.runPaused = run => Boolean(run?.id && run.status === 'waiting' && !run.approval && !run.cancelling && !run.cancel_requested &&
    !unattended.has(run.wait_reason) && !answered.has(run.wait_reason) && !(run.wait_reason === 'PROVIDER_RATE_LIMITED' && run.retry_at));
  // Work the server put back in its queue can start at once while its owner is
  // here. Provider outages keep the queue's own delay.
  const continuable = new Set([undefined, null, '', 'execution_window', 'SLICE_LIMIT', 'REQUEST_TIMEOUT', 'STORAGE_UNAVAILABLE']);
  // The moment the server refuses an unanswered computer step by itself. The
  // card and the request sent at that moment read the same value here. The
  // time may come straight from the database, with microseconds and an offset.
  const expiryTime = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:(\.\d{1,3})\d*)?(Z|[+-]\d{2}:\d{2})$/;
  modules.approvalExpiry = approval => {
    const time = approval?.kind === 'computer' && typeof approval.expires_at === 'string' && expiryTime.exec(approval.expires_at);
    return time ? Date.parse(time[1] + (time[2] || '') + time[3]) : NaN;
  };
  modules.runs = ctx => {
    let current = null, generation = 0, controller = null, timer = null, expiryTimer = null, expiryKey = '', expiryAsked = '', pending = false, hydrating = false, observing = null, pollFailures = 0, notificationKey = '', finishedId = null, pendingInputResume = null;
    const snapshot = () => current;
    const active = () => Boolean(pending || (current && !terminal(current.status)));
    const live = ticket => ticket === generation && ctx.allowed();
    function detach(clear = true) {
      generation++; if (controller) controller.abort(); controller = null; if (timer) clearTimeout(timer); timer = null; if (expiryTimer) clearTimeout(expiryTimer); expiryTimer = null; expiryKey = ''; expiryAsked = ''; pending = false; hydrating = false; observing = null; pollFailures = 0; notificationKey = ''; finishedId = null; pendingInputResume = null;
      if (clear) current = null;
    }
    // The server refuses an unanswered computer step only when something asks
    // it to. Ask once when the time to answer is over; the waiting poll shows
    // what came of it. A card that comes back unchanged is not asked about again.
    function watchExpiry(due = false) {
      const limit = modules.approvalExpiry(current?.approval);
      const key = current?.id && Number.isFinite(limit) && !terminal(current.status) ? current.id + ' ' + current.approval.step_key + ' ' + limit : '';
      if (key !== expiryKey) { if (expiryTimer) clearTimeout(expiryTimer); expiryTimer = null; expiryKey = key; }
      if (!key || key === expiryAsked) return;
      // A second and a half covers a small difference between the two clocks.
      const left = limit + 1500 - Date.now(), busy = pending || current.approving || current.cancelling || current.cancel_requested;
      if (due && left <= 0 && !busy) { expiryAsked = key; void resume(); return; }
      // An answer or a request already on its way reaches the server first.
      // Whatever ends it comes through notify(), which looks here again.
      if (expiryTimer || left <= 0 && busy) return;
      // Looking again every half minute keeps the time right after the
      // computer slept. Only the look after the limit sends anything, and it
      // sends from its own turn, never from inside the change being reported.
      const ticket = generation;
      expiryTimer = setTimeout(() => { expiryTimer = null; if (live(ticket)) watchExpiry(true); }, Math.max(0, Math.min(left, 30000)));
    }
    function notify() {
      if (hydrating) return;
      watchExpiry();
      // Saved-run polling may return the same snapshot many times. Event sequence
      // numbers cover progress/tool changes; these scalar fields cover snapshots
      // and local controls without serializing the reply or receipt history.
      const key = JSON.stringify([pending, current && [current.id, current.thread_id, current.mode, current.status, current.seq, current.advertised_seq, current.activity_revision, current.connection_state, current.cancelling, current.cancel_requested, current.approving, current.steering, current.unavailable, current.finished_at, current.selected_model, current.wait_reason, current.reason, current.worker_activity, current.retry_at, current.error]]);
      if (key === notificationKey) return;
      notificationKey = key; ctx.onChange?.(current, pending);
    }
    function finished(thread = null, options) {
      if (hydrating || !current?.id || !terminal(current.status) || finishedId === current.id) return;
      // A terminal receipt can arrive through SSE, polling and the Stop response.
      // Reconcile its saved conversation and files once for this attachment.
      finishedId = current.id; ctx.onFinished?.(current, thread, options);
    }
    const cleanProgress = value => typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, 500).trim() : '';
    function progress(value) {
      current.progress_updates ||= [];
      const previous = current.progress_updates.at(-1);
      // Quiet-operation heartbeats update one entry rather than filling the
      // conversation with repeated claims that another step has happened.
      if (previous?.key === value.key) current.progress_updates[current.progress_updates.length - 1] = value;
      else current.progress_updates.push(value);
      if (current.progress_updates.length > 120) current.progress_updates.splice(0, current.progress_updates.length - 120);
    }
    function routeReason(reason) { return current?.routing?.mode === 'auto_free' && reason === 'Selected by you.' ? 'Selected automatically from verified free models for the task.' : reason; }
    function accept(run, replaceText = false) {
      if (!run || !uuid.test(run.id || run.run_id || '')) return;
      const text = replaceText && typeof run.output_text === 'string' ? run.output_text : current?.text || '';
      current = { ...(current || { seq: 0, steps: [], artifacts: [] }), ...run, worker_activity: run.worker_activity || null, text, id: run.id || run.run_id };
      if (current.route) current.route.reason = routeReason(current.route.reason);
      const seq = run.last_seq ?? run.last_event_seq; if (Number.isSafeInteger(seq)) current.advertised_seq = seq;
    }
    function acceptSnapshot(run) {
      const seq = run?.last_seq ?? run?.last_event_seq;
      // A foreground read may finish after newer SSE events. Keep the newer
      // event state, particularly a completed/cancelled run, in that race.
      if (current?.id === (run?.id || run?.run_id) && (Number.isSafeInteger(seq) && seq < (current.seq || 0) || terminal(current.status) && run?.status && !terminal(run.status))) return;
      accept(run);
    }
    function waitingMessage(data) {
      const value = data.retry_at, time = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) ? Date.parse(value) : NaN;
      current.retry_at = Number.isFinite(time) ? new Date(time).toISOString() : null;
      const message = data.message || data.reason || 'This run is waiting for the next step.';
      if (!current.retry_at) return message;
      const local = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(time));
      return message + ' Retry after ' + local + '.';
    }
    function event(value, ticket) {
      if (live(ticket) && value?.type === 'resume_unavailable' && value.run_id === current?.id) { current.unavailable = true; return; }
      if (!live(ticket) || !value || !uuid.test(value.run_id || '') || !Number.isSafeInteger(value.seq) || value.seq < 1) return;
      if (current?.id && value.run_id !== current.id) throw new Error('The work update did not match this run.');
      if (!current) current = { id: value.run_id, status: 'running', seq: 0, text: '', steps: [], artifacts: [] };
      if (value.seq <= current.seq) return;
      current.id = value.run_id; current.seq = value.seq;
      const data = value.payload || {}, type = value.type;
      current.last_update_at = value.created_at || new Date().toISOString(); current.connection_state = 'connected';
      if (type === 'run_started') { accept(data.run); current.status = 'running'; current.thread_id = data.thread_id || current.thread_id; current.wait_reason = null; current.reason = ''; current.retry_at = null; current.device_wait = null; current.approval = null; }
      else if (type === 'route_selected') { current.status = 'running'; current.wait_reason = null; current.reason = ''; current.retry_at = null; current.device_wait = null; current.approval = null; current.text = ''; current.response_started = false; current.route = { model: data.model_id || data.model, reason: routeReason(data.reason || ''), cost_kind: data.cost_kind || '' }; if (!hydrating) { ctx.onResponseStart?.(current); ctx.onText?.('', current); } }
      else if (type === 'progress' && ['preparing', 'routing', 'model', 'tool', 'waiting', 'resuming'].includes(data.phase)) {
        // Phase heartbeats describe runtime health, not assistant commentary.
        // Suppress old stage prose too, when replaying an earlier saved run.
        const message = data.phase === 'waiting' ? cleanProgress(data.message) : '';
        const update = { key: [data.phase, data.step_id || '', message].join(':'), kind: 'progress', seq: value.seq, phase: data.phase, message, retry: Number.isSafeInteger(data.retry) && data.retry > 0 ? data.retry : 0, elapsed_ms: Number.isFinite(data.elapsed_ms) && data.elapsed_ms >= 0 ? data.elapsed_ms : null, step_id: typeof data.step_id === 'string' ? data.step_id : null, app: apps.has(data.app) ? data.app : null };
        current.progress = update; if (message) progress(update);
      }
      else if (type === 'assistant_commentary' && typeof data.key === 'string' && /^model:\d{1,10}$/.test(data.key) && typeof data.text === 'string') {
        const text = [...data.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')].slice(0, 64000).join('').trim();
        current.commentary_updates ||= [];
        if (text && !current.commentary_updates.some(update => update.key === data.key)) {
          const update = { key: data.key, text, seq: value.seq }; current.commentary_updates.push(update);
          current.text = ''; current.response_started = false;
          if (!hydrating) ctx.onCommentary?.(update, current);
        }
      }
      else if (type === 'text_delta' && typeof data.text === 'string') {
        if (current.text.length + data.text.length > 262144) throw new Error('This run reached the display limit. Reload the saved response.');
        const first = !current.response_started; current.text += data.text; current.response_started = true; if (!hydrating) ctx.onText?.(current.text, current);
        // Composer measurements and activity reconciliation need to run on the
        // first token, not on every token in a long response.
        if (!first) return;
      } else if (type === 'tool_started' || type === 'tool_result') {
        const id = String(data.step_id || data.name || value.seq), index = current.steps.findIndex(step => step.id === id);
        const previous = index >= 0 ? current.steps[index] : {};
        const step = { ...previous, id, name: data.name || previous.name || 'Tool', activity: activities.has(data.activity) ? data.activity : activities.has(previous.activity) ? previous.activity : 'tool', summary: typeof data.summary === 'string' ? data.summary : previous.summary || '', status: type === 'tool_started' ? 'running' : data.error ? 'failed' : 'completed', content: typeof data.content === 'string' ? data.content : previous.content || '', truncated: data.truncated === true };
        if (type === 'tool_result' && typeof data.error?.code === 'string') step.error = { code: data.error.code };
        else delete step.error;
        if (apps.has(data.app)) step.app = data.app;
        else if (data.app !== undefined && !apps.has(data.app)) delete step.app;
        if(!step.app && previous.app)step.app=previous.app;
        if (index < 0) current.steps.push(step); else current.steps[index] = step;
        if (type === 'tool_result') current.device_wait = null;
        progress({ key: 'tool:' + id, kind: 'tool', seq: value.seq, step_id: id });
      } else if(type==='steer_received'||type==='steer_applied'){current.steering=type==='steer_applied'?'Instruction applied':'Instruction received';} else if (type === 'artifact') {
        const artifact = data.artifact || data;
        if (artifact.id && !current.artifacts.some(item => item.id === artifact.id)) current.artifacts.push(artifact);
        ctx.onArtifact?.(artifact);
      } else if (type === 'waiting' && data.reason === 'trying_another_free_model' &&
          /^free\/auto\/(all|standard|modified)$/.test(current.routing?.model_id)) {
        // The server is still working. This is not a resumable pause.
        current.status = 'running'; current.wait_reason = data.reason; current.reason = ''; current.retry_at = null;
      } else if (type === 'waiting') {
        current.status = 'waiting'; current.wait_reason = data.reason; current.reason = waitingMessage(data); current.retryable = data.retryable === true; current.approval = data.approval || null;
        const waitingStep = typeof data.step_id === 'string' ? data.step_id : current.steps.findLast(step => step.status === 'running')?.id || null;
        current.device_wait = data.reason === 'awaiting_tool' ? { step_id: waitingStep,
          ...(['compute_run','compute_run_paid','delegate_work'].includes(data.name)?{compute:true}:{}), connection_state: ['online', 'offline'].includes(data.connection_state) ? data.connection_state : null, name: cleanProgress(data.device_name).slice(0, 120), status: ['queued', 'claimed', 'running'].includes(data.status) ? data.status : null, app: apps.has(data.app) ? data.app : null } : null;
        if (data.reason === 'awaiting_tool' && cleanProgress(data.message)) progress({ key: 'waiting:' + (data.job_id || '') + ':' + (data.connection_state || ''), kind: 'progress', seq: value.seq, phase: 'waiting', step_id: waitingStep, message: cleanProgress(data.message), app: apps.has(data.app) ? data.app : null });
      }
      else if (type === 'task_plan' && Array.isArray(data.steps)) current.plan = data.steps.slice(0, 60).filter(row => typeof row?.step === 'string').map(row => ({ step: row.step.slice(0, 240), state: ['pending', 'in_progress', 'done', 'blocked'].includes(row.state) ? row.state : 'pending' }));
      else if (type === 'tool_approval' && current.approval?.step_key === data.step_key) { current.approval = null; current.status = 'queued'; current.reason = ''; current.wait_reason = null; }
      else if (['run_completed', 'run_failed', 'run_cancelled'].includes(type)) {
        accept(data.run, true); if (typeof data.output_text === 'string') current.text = data.output_text; current.status = type === 'run_completed' ? 'completed' : type === 'run_failed' ? 'failed' : 'cancelled';
        current.reason = ''; current.retry_at = null; current.approval = null; current.error = data.message || data.code || ''; finished(data.thread || null);
      }
      if (type !== 'text_delta') current.activity_revision = (current.activity_revision || 0) + 1;
      notify();
    }
    async function stream(response, ticket) {
      if (!response.body?.getReader) throw new Error('Live updates are unavailable in this browser.');
      const reader = response.body.getReader(), decoder = new TextDecoder(), streamController = controller;
      let buffer = '', finished = false, watchdog, readAhead = null;
      // Keep one pull armed while callbacks parse/apply the previous chunk.
      // WebKit's fetch byte stream can strand incoming bytes when a busy
      // consumer leaves no pull pending (WebKit bug 322545). This also keeps
      // network receipt independent of synchronous UI work without buffering
      // an unbounded queue or adding synthetic bytes to the wire.
      const read = () => reader.read().then(value => ({ value }), error => ({ error }));
      try {
        readAhead = read();
        while (live(ticket)) {
          const received = await Promise.race([readAhead, new Promise((_, reject) => { watchdog = setTimeout(() => reject(new Error('The live connection stopped sending updates.')), 45000); })]);
          clearTimeout(watchdog); watchdog = null;
          if (Object.hasOwn(received, 'error')) throw received.error;
          const next = received.value;
          readAhead = next.done ? null : read();
          buffer += decoder.decode(next.value || new Uint8Array(), { stream: !next.done });
          if (buffer.length > 1048576) throw new Error('The work update exceeded its size limit.');
          let boundary;
          while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
            const block = buffer.slice(0, boundary.index); buffer = buffer.slice(boundary.index + boundary[0].length);
            const lines = block.split(/\r?\n/), data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
            if (!data) continue;
            const parsed = JSON.parse(data);
            if (!parsed.type) parsed.type = lines.find(line => line.startsWith('event:'))?.slice(6).trim();
            event(parsed, ticket);
          }
          if (next.done) { finished = true; break; }
        }
      } finally {
        clearTimeout(watchdog);
        if (!finished) { streamController?.abort(); await reader.cancel().catch(() => {}); }
        // read() captures rejection immediately; consume the outstanding pull
        // before releasing this reader, including malformed frames and Stop.
        if (readAhead) await readAhead;
        reader.releaseLock();
      }
    }
    async function updates(ticket) {
      if (!live(ticket) || !current?.id || (terminal(current.status) && current.seq >= (current.advertised_seq || 0))) return;
      if (observing?.ticket === ticket) return observing.promise;
      const observation = { ticket }; observing = observation;
      observation.promise = observe(ticket);
      try { await observation.promise; } finally { if (observing === observation) observing = null; }
    }
    async function observe(ticket) {
      try {
        const result = await ctx.api('run_events&id=' + encodeURIComponent(current.id) + '&after_seq=' + (current.seq || 0));
        if (!live(ticket)) return;
        const wasTerminal = terminal(current.status), beforeSeq = current.seq;
        for (const item of result.events || []) event(item, ticket);
        if (result.run) acceptSnapshot(result.run); pollFailures = 0; current.connection_state = 'connected'; notify();
        if (!wasTerminal && terminal(current.status) && !(result.events || []).some(item => item.seq > beforeSeq && ['run_completed', 'run_failed', 'run_cancelled'].includes(item.type))) finished();
      } catch (error) { if (live(ticket) && current) { pollFailures++; current.connection_state = 'reconnecting'; notify(); } }
      if (live(ticket) && current && !pending && (current.seq < (current.advertised_seq || 0) || !terminal(current.status))) {
        if (timer) clearTimeout(timer);
        // The broker wakes the run on a durable receipt. An attached owner
        // can consume it immediately between background scheduler invocations.
        // The server lease fences concurrent tabs, workers and replay.
        if (!pollFailures && current.status==='queued' && (current.device_wait?.compute || continuable.has(current.wait_reason)) && !current.approval && document.visibilityState !== 'hidden' &&
            !current.cancel_requested && !current.cancelling && current.seq>=(current.advertised_seq||0) &&
            current.resumed_receipt!==current.seq) {
          current.resumed_receipt=current.seq;
          timer=setTimeout(()=>{
            timer=null;
            if(live(ticket)&&!pending&&current?.status==='queued'&&
                !current.cancelling&&!current.cancel_requested&&!current.approval)
              void execute('run_continue',{run_id:current.id,request_id:crypto.randomUUID(),after_seq:current.seq});
            else if(live(ticket)&&!pending&&current&&!terminal(current.status))void updates(ticket);
          },current.wait_reason==='STORAGE_UNAVAILABLE'?3000:30);
          return;
        }
        const delay = pollFailures ? Math.min(15000, 1800 * 2 ** Math.min(pollFailures, 4)) : document.visibilityState === 'hidden' ? 10000 : current.status === 'waiting' && !['awaiting_tool','execution_window','SLICE_LIMIT'].includes(current.wait_reason) ? 5000 : 1800;
        timer = setTimeout(() => { timer = null; void updates(ticket); }, delay);
      }
    }
    async function execute(action, body) {
      if (pending || !ctx.allowed()) return;
      if (action === 'run_start') { detach(); current = { id: null, thread_id: body.thread_id, request_id: body.request_id, mode: body.mode, routing:body.routing, status: 'starting', seq: 0, text: '', steps: [], artifacts: [], progress_updates: [] }; }
      const ticket = generation; pending = true; controller = new AbortController(); if (current && action !== 'run_start') current.status = 'running'; notify();
      try {
        const response = await ctx.api(action, body, { stream: true, signal: controller.signal });
        if (!live(ticket)) return;
        if ((response.headers?.get('content-type') || '').includes('text/event-stream')) await stream(response, ticket);
        else { const result = await response.json(); if (live(ticket)) { for (const item of result.events || []) event(item, ticket); acceptSnapshot(result.run); finished(result.thread || null); } }
      } catch (error) {
        if (!live(ticket)) return;
        if (current?.id) {
          if (!terminal(current.status)) { current.connection_state = 'reconnecting'; notify(); }
          // The server answered and refused. Say why instead of "Reconnecting".
          if (error?.status >= 400 && error.status < 500 && ![408, 425, 429].includes(error.status)) ctx.onRefused?.(error);
        }
        else { current = null; ctx.onError?.(error); }
      } finally {
        if (live(ticket)) {
          pending = false; controller = null; notify();
          const resumeId = pendingInputResume; pendingInputResume = null;
          if (resumeId && current?.id === resumeId && current.status === 'waiting' && current.wait_reason === 'chrome_input' && !current.cancel_requested) void resume();
          else if (current?.id && !terminal(current.status)) void updates(ticket);
        }
      }
      return live(ticket) && Boolean(current?.unavailable);
    }
    async function load(id) {
      detach(); if (!uuid.test(id || '') || !ctx.allowed()) return;
      const ticket = generation, wasActive = ctx.thread?.()?.active_run_id === id; pending = true; notify();
      try {
        const result = await ctx.api('run&id=' + encodeURIComponent(id)); if (!live(ticket)) return;
        hydrating = true;
        try {
          for (const item of result.events || []) event(item, ticket); acceptSnapshot(result.run);
          for (let page = 0; live(ticket) && current && current.seq < (current.advertised_seq || 0) && page < 200; page++) {
            const before = current.seq, next = await ctx.api('run_events&id=' + encodeURIComponent(id) + '&after_seq=' + before);
            if (!live(ticket)) return;
            for (const item of next.events || []) event(item, ticket); acceptSnapshot(next.run);
            if (current.seq <= before) throw new Error('Saved work is still being synchronized. Reload it in a moment.');
          }
          const savedSeq = result.run?.last_seq ?? result.run?.last_event_seq;
          if (current && current.seq === savedSeq && typeof result.run.output_text === 'string') current.text = result.run.output_text;
        } finally { if (live(ticket)) hydrating = false; }
        if (live(ticket) && current) {
          for (const update of current.commentary_updates || []) ctx.onCommentary?.(update, current);
          if (!terminal(current.status) && current.text) ctx.onText?.(current.text, current);
          else if (wasActive && terminal(current.status)) finished(null, { replay: true });
        }
        notify();
      } catch (error) { if (live(ticket)) ctx.onError?.(error); }
      finally { if (live(ticket)) { pending = false; notify(); if (current && (!terminal(current.status) || current.seq < (current.advertised_seq || 0))) void updates(ticket); } }
    }
    async function cancel() {
      if (!current?.id || terminal(current.status) || !ctx.allowed()) return;
      const ticket = generation; current.cancelling = true; notify();
      try {
        const result = await ctx.api('run_cancel', { run_id: current.id, request_id: crypto.randomUUID() });
        if (!live(ticket)) return;
        for (const item of result.events || []) event(item, ticket); if (result.run) acceptSnapshot(result.run);
        if (terminal(current.status)) { controller?.abort(); finished(result.thread || null); }
        else if (!pending && ['queued', 'waiting'].includes(current.status)) { if (timer) clearTimeout(timer); timer = null; await execute('run_continue', { run_id: current.id, request_id: crypto.randomUUID(), after_seq: current.seq || 0 }); }
        else await updates(ticket);
      } catch (error) { if (live(ticket)) ctx.onError?.(error); }
      finally { if (live(ticket) && current) { current.cancelling = false; notify(); } }
    }
    // The second value carries what goes with the answer: the choices of an
    // account form, the compute consents, or { grant: 'run' } to approve a
    // computer step for the rest of the task.
    async function approve(decision, inputResponses) {
      if (!current?.approval?.step_key || current.approving || !['approve', 'deny', 'respond'].includes(decision)) return;
      if (current.approval.kind === 'provider' ? decision !== 'respond' : decision === 'respond') return;
      if (decision === 'respond' && (!inputResponses || typeof inputResponses !== 'object' || Array.isArray(inputResponses))) return;
      const ticket = generation; current.approving = true; notify();
      try {
        const result = await ctx.api('run_approve', { run_id: current.id, request_id: crypto.randomUUID(), step_key: current.approval.step_key, decision, ...(decision === 'respond' ? { input_responses: inputResponses } : {}),
          ...(decision==='approve' && current.approval.kind==='compute' && current.approval.route?.requires_voice_consent && inputResponses?.voice_consent===true ? {voice_consent:true} : {}),
          ...(decision==='approve' && current.approval.kind==='compute' && current.approval.route?.requires_training_rights && inputResponses?.training_rights===true ? {training_rights:true} : {}),
          ...(decision==='approve' && current.approval.kind==='computer' && inputResponses?.grant==='run' ? {grant:'run'} : {}) });
        if (!live(ticket)) return;
        // Past its time limit the server has refused the step. The card goes
        // and the task continues, as after any answer; a late yes is told so.
        current.approval = null; acceptSnapshot(result.run);
        if (result.expired === true && decision === 'approve') ctx.onExpired?.(current);
        if (terminal(current.status)) finished(result.thread || null);
        else await execute('run_continue', { run_id: current.id, request_id: crypto.randomUUID(), after_seq: current.seq || 0 });
      }
      catch (error) { if (live(ticket)) ctx.onError?.(error); }
      finally { if (live(ticket) && current) { current.approving = false; notify(); } }
    }
    function steered(runId, result = {}) {
      if (current?.id !== runId || !ctx.allowed()) return;
      if (result.run?.id === runId) acceptSnapshot(result.run);
      current.steering = result.applied ? 'Instruction applied' : 'Instruction received';
      if (['queued', 'running'].includes(current.status)) { current.reason = ''; current.wait_reason = null; current.retry_at = null; }
      notify();
      // Objective pauses stop polling. Observe a newly woken backend run
      // without submitting another frontend execution request.
      if (!pending) { if (timer) clearTimeout(timer); timer = null; void updates(generation); }
    }
    // Foreground/online events reconcile only the missing events. Replaying the
    // entire history on every app resume used to rebuild all activity rows.
    const refresh = () => current?.id && ctx.allowed() ? updates(generation) : Promise.resolve();
    // A submitted input may arrive before the paused request's event stream
    // closes. Keep the requested continuation attached to the original run.
    function resume() {
      if (!current?.id || current.cancel_requested || terminal(current.status)) return;
      if (pending && current.status === 'waiting' && current.wait_reason === 'chrome_input') { pendingInputResume=current.id; return; }
      current.unavailable = false;
      return execute('run_continue', { run_id: current.id, request_id: crypto.randomUUID(), after_seq: current.seq || 0 });
    }
    return { snapshot, active, busy: () => pending, detach, reset: detach, load, refresh, cancel, approve, steered, start: body => execute('run_start', body), resume };
  };
})();
