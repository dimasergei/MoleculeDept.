'use strict';
const assert = require('node:assert/strict');
const clone = value => JSON.parse(JSON.stringify(value));
const id = n => '11111111-1111-4111-8111-' + String(n).padStart(12, '0');
const models = [{ id: 'test/free', name: 'Free model', free_eligible: true, cost_kind: 'free', pricing: { prompt: '0', completion: '0' }, context_length: 128000, supported_parameters: ['tools'] }, { id: 'test/paid', name: 'Paid model', free_eligible: false, cost_kind: 'paid', pricing: { prompt: '0.000001', completion: '0.000002' }, context_length: 128000, supported_parameters: ['tools'] }];
const defaultModels = [
  { ...models[1], id: 'deepseek-v4-1-flash-uncensored', name: 'DeepSeek V4.1 Flash Uncensored', provider: 'venice' }
];
function fixture() {
  const api = { session: { authenticated: true, csrf_token: 'fixture', username: 'ownerfixture', role: 'ADMIN', workspaces: ['orders', 'marketing', 'inventory', 'studio'], can_manage_team: true }, calls: [], threads: [], runs: [], files: [], projects: [], memories: [], connections: [], devices: [], schedules: [], backgroundReady: false, mode: 'complete', counter: 10, uploads: [], configured: true, models: clone([...models, ...defaultModels]) };
  const json = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
  const publicRun = run => { const { emit, controller, events, ...value } = run; return clone(value); };
  const event = (run, type, payload) => { const value = { run_id: run.id, seq: ++run.last_seq, type, payload: clone(payload) }; run.events.push(value); run.emit?.(value); return value; };
  api.delta = (run, text) => { run.output_text += text; event(run, 'text_delta', { text }); };
  api.artifact = (run, file) => { api.files.push(file); event(run, 'artifact', { id: file.id, artifact_id: file.id }); };
  api.wait = (run, approval) => { run.status = 'waiting'; event(run, 'waiting', { reason: 'approval_required', retryable: false, approval }); run.controller.close(); run.emit = null; run.controller = null; };
  api.finish = (run, status = 'completed') => { const thread = api.threads.find(item => item.id === run.thread_id); run.status = status; thread.active_run_id = null; thread.version++; thread.messages.push({ role: 'assistant', content: run.output_text, status: status === 'cancelled' ? 'stopped' : status, request_id: run.request_id, model: run.selected_model || 'test/free' }); event(run, status === 'completed' ? 'run_completed' : 'run_cancelled', { run: publicRun(run), thread }); run.controller?.close(); run.emit = null; return thread; };
  api.fetch = async (input, options = {}) => {
    const url = new URL(input, 'https://www.moleculedept.com');
    if (url.hostname === 'storage.example.test') { if (url.pathname === '/download') { api.downloads ||= []; api.downloads.push({ input, ...options }); return new Response(api.downloadBody || new Uint8Array([137, 80, 78, 71]), { headers: { 'Content-Type': api.downloadMime || 'image/png' } }); } api.uploads.push({ input, ...options }); if (api.holdUpload) return new Promise(resolve => { api.releaseUpload = () => resolve(new Response('ok')); }); return new Response('ok'); }
    const action = url.searchParams.get('studio'), body = options.body ? JSON.parse(options.body) : null; api.calls.push({ action, body, signal: options.signal });
    if (!action) { if (body?.action === 'logout') api.session = { authenticated: false }; return json(api.session); }
    if (!api.session.authenticated || api.session.role !== 'ADMIN' || api.session.impersonating) return new Response('{"error":"ADMIN required"}', { status: 403 });
    if (body) assert.equal(new Headers(options.headers).get('x-pure-admin-csrf'), 'fixture');
    if (action === 'status') return json({ configured: api.configured, connected: api.configured, provider: { id: 'venice', name: 'Venice AI' }, providers: api.providers, capabilities: { ...(api.hostedQuote ? {hosted_review:{state:'ready',actions:['hosted_quote']}} : {}), voice: api.voice, agent: { state: api.configured ? 'ready' : 'needs_connection' } } });
    if (action === 'voice_speech') {
      if (api.voice?.pricing) {
        assert.equal(body.allow_paid, true);
        assert.equal(body.model, api.voice.pricing.model);
        assert.equal(body.maximum_usd, api.voice.pricing.maximum_usd);
        assert.ok(body.session_usd >= body.maximum_usd && body.session_usd <= 100);
        assert.match(body.request_id, /^[a-f0-9-]{36}$/);
        assert.match(body.session_id, /^[a-f0-9-]{36}$/);
      }
      const wav = Buffer.alloc(48); wav.write('RIFF'); wav.writeUInt32LE(40, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(24000, 24); wav.writeUInt32LE(48000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(4, 40);
      return new Response(wav, { headers: { 'Content-Type': 'audio/wav' } });
    }
    if (action === 'settings') return json({ settings: api.settings || { value: {}, version: 0 } });
    if (action === 'settings_save') { assert.ok(Number.isSafeInteger(body.version) && body.version >= 0); api.settings = { value: body.value, version: body.version + 1 }; return json({ settings: api.settings }); }
    if(action==='hosted_quote'&&typeof api.hostedQuote==='function')return json(await api.hostedQuote(body));
    if (action === 'models') return json({ models: api.models, updated_at: '2026-11-29T00:00:00Z' });
    if (action === 'threads') return json({ threads: api.threads });
    if (action === 'thread') return json({ thread: api.threads.find(item => item.id === url.searchParams.get('id')) });
    if (action === 'thread_organize') {
      const thread = api.threads.find(row => row.id === body.thread_id);
      if (!thread || thread.version !== body.version) return Response.json({ error: 'Refresh the changed conversation.' }, { status: 409 });
      const changes = { pin: { pinned: true }, unpin: { pinned: false }, archive: { archived: true }, unarchive: { archived: false },
        move: { project_id: body.project_id }, unassign: { project_id: null } };
      assert.ok(Object.hasOwn(changes, body.operation));
      Object.assign(thread, changes[body.operation]); thread.version++; return json({ thread });
    }
    if (action === 'thread_save') { let saved = api.threads.find(item => item.id === body.thread_id); if (!saved) { saved = { id: id(++api.counter), version: 0, messages: [], active_run_id: null }; api.threads.push(saved); } Object.assign(saved, body, { id: saved.id, version: saved.version + 1 }); return json({ thread: saved }); }
    if (action === 'local_context') return json({ memory: '', sources: [], limited: false });
    if (action === 'local_work_close') return json({closed:true});
    if (action === 'local_work') {
      if (body?.tool === 'create_artifact' && body.args?.format === 'txt' &&
          body.args.name === 'product.txt' && typeof body.args.content === 'string') {
        const thread = api.threads.find(item => item.id === body.thread_id);
        assert.ok(thread?.model?.startsWith('local/'));
        const file = { id:id(++api.counter), thread_id:thread.id, run_id:null, version:1,
          name:body.args.name, kind:'artifact', mime:'text/plain', size:Buffer.byteLength(body.args.content),
          status:'ready', extraction:{status:'ready',characters:body.args.content.length} };
        api.files.push(file);
        return json({content:{file,created:true},artifact_ids:[file.id]});
      }
      if (body?.tool !== 'calculate' || body.args?.operation !== 'product' ||
          !Array.isArray(body.args.values) || !body.args.values.length ||
          !body.args.values.every(Number.isFinite))
        return Response.json({ error: 'Unsupported local Work fixture action.' }, { status: 400 });
      return json({content:{result:body.args.values.reduce((a,b)=>a*b,1)}});
    }
    if (action === 'local_save') {
      const thread = api.threads.find(item => item.id === body.thread_id); assert.ok(thread); assert.equal(body.version, thread.version);
      thread.messages.push({ role:'user',content:body.user,status:'completed',request_id:body.request_id }, {
        role:'assistant',content:body.assistant,status:'completed',request_id:body.request_id,sources:body.sources,
        ...(body.tools ? {tools:body.tools} : {}), ...(body.elapsed_ms !== undefined ? {elapsed_ms:body.elapsed_ms} : {})
      });
      thread.model = 'local/' + body.model; thread.version += 2;
      return json({ thread });
    }
    if (action === 'local_clock') return json({ now:'2026-12-14T01:00:00.000Z',time_zone:body.time_zone,formatted:'Sunday, December 13, 2026 at 8:00:00 p.m. EST',date:'Sunday, December 13, 2026',time:'8:00:00 p.m. EST' });
    if (action === 'thread_delete') { api.threads = api.threads.filter(item => item.id !== body.thread_id); return json({ deleted:true }); }
    for (const [key, plural] of [['project', 'projects'], ['memory', 'memories'], ['connection', 'connections']]) {
      if (action === plural) return json({ [plural]: api[plural], configured: true });
      if (action === key + '_save') { const previous = api[plural].find(value => value.id === body.id), item = { ...body, id: body.id || id(++api.counter), version: (body.version || 0) + 1 }; if (key === 'connection') { item.state = body.auth_type === 'oauth' ? 'needs_authorization' : 'connected'; item.tool_count = 2; if (previous?.state === 'connected' && body.auth_type === 'oauth' && /(?:gmailmcp\.googleapis\.com|mcp\.stripe\.com)/.test(body.endpoint) && previous.allow_writes !== body.allow_writes) Object.assign(item, { state: previous.state, allow_writes: previous.allow_writes === true && body.allow_writes, requested_allow_writes: body.allow_writes, authorization_pending: true, tool_count: previous.tool_count }); if (body.oauth_client_id || previous?.oauth_client_configured) item.oauth_client_configured = true; delete item.bearer_token; delete item.oauth_client_id; delete item.oauth_client_secret; } api[plural] = api[plural].filter(value => value.id !== item.id).concat(item); return json({ [key]: item }); }
      if (action === key + '_delete') { api[plural] = api[plural].filter(value => value.id !== body.id); return json({ deleted: true }); }
    }
    if (action === 'connection_authorize') return json({ authorization_url: 'https://accounts.example.test/authorize' });
    if (action === 'run_auto') {
      api.auto ||= {};
      if (!body) return json({ auto: api.auto[url.searchParams.get('thread_id')] || { on: false, limit_usd: null } });
      api.auto[body.thread_id] = { on: body.on, limit_usd: body.on ? body.limit_usd : null };
      return json({ thread_id: body.thread_id, auto: api.auto[body.thread_id] });
    }
    if (action === 'connection_keys') {
      // The real key store on a fixture record: only its public view is returned.
      const keys = require('../../lib/studio-connection-keys'); api.keySecrets ||= {};
      let connection = api.connections.find(item => item.id === body.id);
      if (!connection) { connection = { id: id(++api.counter), name: 'Semrush', endpoint: 'https://mcp.semrush.com/v2/mcp', auth_type: 'bearer', state: 'connected', cost_kind: 'free', allow_writes: false, version: 0 }; api.connections.push(connection); }
      const secret = api.keySecrets[connection.id] || {};
      if (body.operation === 'check') { const key = keys.read(secret).find(row => row.id === body.key_id), ok = !key.token.includes('expired'); return json({ connection, keys: keys.visible(secret), check: { key_id: key.id, ok, message: ok ? null : 'Semrush did not accept this key.' } }); }
      if (body.operation !== 'list') { api.keySecrets[connection.id] = keys.apply(secret, body).secret; connection.version++; connection.state = api.keySecrets[connection.id].access_token ? 'connected' : 'needs_authorization'; }
      return json({ connection, keys: keys.visible(api.keySecrets[connection.id] || {}) });
    }
    if (action === 'connection_test') return json({ connection: api.connections.find(item => item.id === body.id) });
    if (action === 'files') return json({ files: api.files.filter(file => !url.searchParams.get('thread_id') || file.thread_id === url.searchParams.get('thread_id')) });
    if (action === 'upload_init') { const file = { ...body, id: id(++api.counter), version: 1, status: 'pending', kind: 'upload', extraction: { status: 'pending' } }; api.files.push(file); return json({ file, upload: { url: 'https://storage.example.test/upload?token=fixture' } }); }
    if (action === 'upload_complete') { const file = api.files.find(item => item.id === body.id); file.status = 'ready'; file.extraction = { status: file.mime === 'application/unknown' ? 'unsupported' : 'ready', characters: 30 }; return json({ file }); }
    if (action === 'file_download') return json({ url: 'https://storage.example.test/download?token=fixture&file_id=' + body.id });
    if (action === 'file_delete') { api.files = api.files.filter(item => item.id !== body.id); return json({ deleted: true }); }
    if (action === 'devices') return json({ devices: api.devices, download_url: '/downloads/pure-studio-companion.zip', setup_url: '/studio-companion-setup.html' });
    if (action === 'device_pair_start') return json({ pairing_code: 'FIXTURE-CODE', expires_at: '2099-01-01T01:00:00Z', command: 'node companion.cjs --pair FIXTURE-CODE --root /chosen/folder' });
    if (action === 'schedules') return json({ schedules: api.schedules, background_ready: api.backgroundReady });
    if (action === 'schedule_save') { const schedule = { ...body, id: body.id || body.request_id, version: (body.version || 0) + 1 }; api.schedules = api.schedules.filter(item => item.id !== schedule.id).concat(schedule); return json({ schedule }); }
    if (action === 'schedule_delete') { api.schedules = api.schedules.filter(item => item.id !== body.id); return json({ deleted: true }); }
    if (action === 'runs') { const response = json({ runs: api.runs.filter(run => run.thread_id === url.searchParams.get('thread_id')).map(publicRun) }); if (api.holdRunsList) return new Promise(resolve => { api.releaseRunsList = () => resolve(response); }); return response; }
    if (action === 'run' || action === 'run_events') { const run = api.runs.find(item => item.id === url.searchParams.get('id')), events = run.events.filter(value => value.seq > Number(url.searchParams.get('after_seq') || 0)).slice(0, api.pageSize || Infinity), response = json({ run: publicRun(run), events, next_seq: events.at(-1)?.seq || 0 }); if (action === 'run' && api.holdRunRead) return new Promise(resolve => { api.releaseRunRead = () => resolve(response); }); return response; }
    if (action === 'run_cancel') { const run = api.runs.find(item => item.id === body.run_id); if (api.deferCancel) { run.cancel_requested = true; return json({ run: publicRun(run) }); } const thread = api.finish(run, 'cancelled'); return json({ run: publicRun(run), thread }); }
    // api.approvalExpired answers as the server does once the time to answer a computer step is over: the step is refused whatever was pressed.
    if (action === 'run_approve') { const run = api.runs.find(item => item.id === body.run_id); run.status = 'queued'; return json({ run: publicRun(run), approved: !api.approvalExpired && body.decision === 'approve', ...(api.approvalExpired ? { expired: true } : {}) }); }
    if (action === 'run_continue') { const run = api.runs.find(item => item.id === body.run_id); if (!run.cancel_requested) run.output_text = 'The reviewed work is complete.'; const thread = api.finish(run, run.cancel_requested ? 'cancelled' : 'completed'); return json({ run: publicRun(run), thread, events: run.events.slice(-1) }); }
    if (action === 'run_start') {
      const thread = api.threads.find(item => item.id === body.thread_id); assert.equal(body.thread_version, thread.version); thread.project_id = body.project_id || thread.project_id || null;
      if (body.auto) (api.auto ||= {})[thread.id] = { on: body.auto.on, limit_usd: body.auto.on ? body.auto.limit_usd : null };
      const paid = ['fixed_paid', 'auto_paid'].includes(body.routing.mode), selected = body.routing.model_id || api.models.find(model => model.cost_kind === (paid ? 'paid' : 'free'))?.id || 'test/free';
      const run = { id: id(++api.counter), request_id: body.request_id, thread_id: thread.id, status: 'running', mode: api.legacyRun ? 'chat' : body.mode, routing: clone(body.routing), selected_model: selected, last_seq: 0, events: [], output_text: '' }; api.runs.push(run); thread.active_run_id = run.id; thread.messages.push({ role: 'user', content: body.message.text, status: 'completed', request_id: body.request_id }); thread.version++;
      const encoder = new TextEncoder(), stream = new ReadableStream({ start(controller) { run.controller = controller; run.emit = value => controller.enqueue(encoder.encode('id: ' + value.seq + '\nevent: ' + value.type + '\ndata: ' + JSON.stringify(value) + '\n\n')); event(run, 'run_started', { run: publicRun(run), thread_id: thread.id }); event(run, 'route_selected', { model_id: selected, reason: 'Eligible for this task', cost_kind: paid ? 'paid' : 'free' }); if (run.mode === 'work' && !api.withoutTools) { event(run, 'tool_started', { step_id: id(90), name: 'read_file', activity: 'read_files', summary: 'Reading your uploaded file' }); event(run, 'tool_result', { step_id: id(90), name: 'read_file', activity: 'read_files', content: 'File content is available.' }); } if (api.mode === 'complete') { api.delta(run, api.answer || 'A useful **result**.'); api.finish(run); } options.signal?.addEventListener('abort', () => { run.emit = null; controller.error(new DOMException('Aborted', 'AbortError')); }); } });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    }
    return new Response(JSON.stringify({ error: 'Unexpected action: ' + action }), { status: 400 });
  }; return api;
}
const voiceCapability = { state: 'ready', provider: 'Venice AI', pricing: { model: 'tts-kokoro', maximum_usd: 0.01, minutes: 30 } };
function approveConversation(doc, api) {
  const before = api.calls.filter(item => item.action === 'voice_speech').length;
  doc.querySelector('#st-voice-conversation').click();
  const dialog = doc.querySelector('#st-dialog');
  assert.ok(dialog.open);
  assert.match(dialog.textContent, /Venice receives the text/);
  assert.equal(api.calls.filter(item => item.action === 'voice_speech').length, before);
  const approval = [...dialog.querySelectorAll('button')].find(button => button.textContent === 'Approve voice');
  assert.ok(approval);
  approval.click();
  assert.equal(dialog.open, false);
}
module.exports = { fixture, id, models, defaultModels, voiceCapability, approveConversation };
