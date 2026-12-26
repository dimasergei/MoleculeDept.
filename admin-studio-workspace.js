(() => {
  'use strict';
  const modules = window.PureStudioModules = window.PureStudioModules || {};
  modules.workspace = ctx => {
    const { node, button, api } = ctx;
    let refreshPlugins = null, settingsReady = false;
    let projects = [], projectsLoaded = false, connections = [], enabled = new Set(), sequence = 0, currentTab = 'projects', settings = { value: {}, version: 0 }, chosen = false, saving = Promise.resolve(), preferenceError = null, preferenceRevision = 0, loadSequence = 0, desiredPreferences = {}, unconfirmedVersion = null;
    const project = () => projects.find(item => item.id === (ctx.projectId() || ctx.thread().project_id) && !item.archived) || null;
    const canRun = () => !projectsLoaded || !ctx.thread().project_id || Boolean(project());
    function reset() { refreshPlugins = null; settingsReady = false; sequence++; loadSequence++; preferenceRevision++; projects = []; projectsLoaded = false; connections = []; enabled.clear(); settings = { value: {}, version: 0 }; chosen = false; saving = Promise.resolve(); preferenceError = null; desiredPreferences = {}; unconfirmedVersion = null; ctx.projectSelect.replaceChildren(node('option', null, 'All conversations'));  }
    const preferenceValues = () => ({ ...(settings.value || {}), ...desiredPreferences });
    function acceptSettings(value) {
      if (!Number.isSafeInteger(value?.version) || value.version < settings.version) return;
      settings = value; settingsReady = true;
      // Matching an old version cannot prove a newer opposite selection while
      // an earlier write can still commit using that expected version.
      if (unconfirmedVersion !== null && settings.version > unconfirmedVersion) unconfirmedVersion = null;
      if (unconfirmedVersion === null) {
        for (const [key, desired] of Object.entries(desiredPreferences)) {
          if (JSON.stringify(settings.value?.[key]) === JSON.stringify(desired)) delete desiredPreferences[key];
        }
      }
      if (!Object.keys(desiredPreferences).length && unconfirmedVersion === null) preferenceError = null;
    }
    function options() {
      const selected = ctx.projectId(); ctx.projectSelect.replaceChildren();
      const all = node('option', null, 'All conversations'); all.value = ''; ctx.projectSelect.append(all);
      for (const item of projects.filter(item => !item.archived)) { const option = node('option', null, item.name); option.value = item.id; ctx.projectSelect.append(option); }
      ctx.projectSelect.value = selected || '';  syncStripeControls(); ctx.controls(); ctx.onProjects?.(); if (!canRun()) ctx.notice('This project is archived. Start a new chat or choose another project to continue.');
    }
    async function load({ throwOnError = false } = {}) {
      const epoch = ctx.epoch(), ticket = ++loadSequence, revision = preferenceRevision;
      const current = () => ctx.alive(epoch) && ticket === loadSequence && revision === preferenceRevision;
      try { const [result, preferences, linked] = await Promise.all([api('projects'), api('settings'), api('connections')]); if (!current()) return false; projects = result.projects || []; projectsLoaded = true; acceptSettings(preferences.settings || { value: {}, version: 0 }); connections = linked.connections || []; const values = preferenceValues(); enabled = new Set(Array.isArray(values.enabled_connection_ids) ? values.enabled_connection_ids : []); refreshPlugins?.(); if (!chosen && ctx.projectId() !== values.default_project_id && projects.some(item => item.id === values.default_project_id)) ctx.onProject(values.default_project_id); options(); return true; }
      catch (error) { if (current()) { ctx.notice('Workspace settings could not be loaded. ' + error.message, true); if (throwOnError) throw error; } return false; }
    }
    function preferences(changes) {
      const epoch = ctx.epoch();
      preferenceRevision++;
      desiredPreferences = { ...desiredPreferences, ...changes };
      saving = saving.catch(() => {}).then(async () => {
        if (!ctx.alive(epoch)) return;
        const version = settings.version, value = preferenceValues();
        unconfirmedVersion = Math.max(unconfirmedVersion ?? -1, version);
        try {
          const result = await api('settings_save', { version, value });
          if (ctx.alive(epoch)) acceptSettings(result.settings);
        } catch (error) {
          // A lost write response is not proof that the write failed. Read back
          // its value/version before the next queued edit; never repeat it blindly.
          if (error.code === 'REQUEST_TIMEOUT' && ctx.alive(epoch)) {
            try {
              const result = await api('settings');
              if (!ctx.alive(epoch)) return;
              acceptSettings(result.settings);
              if (!Object.keys(desiredPreferences).length && unconfirmedVersion === null) return;
            } catch {}
          }
          throw error;
        }
      }).catch(error => { if (ctx.alive(epoch)) { preferenceError = error; ctx.notice('Workspace preferences could not be saved. ' + error.message, true); } });
    }
    // Keep the selected Stripe grant in the run even when consent expires.
    // The server will suppress the native Stripe fallback for that account.
    const enabledConnections = () => [...enabled].filter(id => connections.some(item =>
      item.id === id && modules.plugins?.matchConnection?.(item) &&
      (officialStripeOAuth(item) || (item.state === 'connected' && item.cost_kind === 'free'))));
    function officialStripeOAuth(item) {
      if (item.auth_type !== 'oauth') return false;
      try { const url = new URL(item.endpoint); return url.origin === 'https://mcp.stripe.com' && url.pathname === '/' && !url.username && !url.password && !url.search && !url.hash; } catch { return false; }
    }
    const stripeOAuthEnabled = () => connections.some(item => enabled.has(item.id) && officialStripeOAuth(item));
    function syncStripeControls() {
      for (const row of document.querySelectorAll('[data-native-service="stripe"]')) row.hidden = stripeOAuthEnabled();
      for (const control of document.querySelectorAll('[data-stripe-work-selection]')) {
        const item = connections.find(value => value.id === control.dataset.stripeWorkSelection);
        if (!item) continue;
        control.checked = enabled.has(item.id);
        control.disabled = !(item.state === 'connected' && item.cost_kind === 'free') && !control.checked;
      }
    }
    // The run API accepts up to 20 IDs. Keep explicit service matches first,
    // and keep enabled Stripe OAuth ahead of any server-key fallback.
    function taskConnections(message) {
      const ids = enabledConnections();
      if (ids.length <= 20) return ids;
      const words = String(message || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      // A task takes 20 accounts. Second and third accounts of one plugin give
      // way first, so every plugin that is on still reaches the task.
      const accounts = new Map();
      const scores = new Map(connections.filter(item => ids.includes(item.id)).map(item => {
        const plugin = modules.plugins.matchConnection(item), extra = accounts.get(plugin) || 0;
        accounts.set(plugin, extra + 1);
        const match = [item.name, item.provider_id].some(value => {
          const term = String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          return term.length >= 2 && words.includes(term);
        });
        return [item.id, officialStripeOAuth(item) ? 2 : match ? 1 : -extra];
      }));
      return ids.sort((a,b) => scores.get(b) - scores.get(a)).slice(0,20);
    }
    async function prepareRun(message) {
      const epoch = ctx.epoch();
      let pendingSave, timer;
      const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('Workspace preferences are still being checked. Try again after they finish.'), { code: 'REQUEST_TIMEOUT' })), 20000); });
      try {
        do { pendingSave = saving; await Promise.race([pendingSave, deadline]); if (!ctx.alive(epoch)) return null; } while (pendingSave !== saving);
      } finally { clearTimeout(timer); }
      if (!await load({ throwOnError: true })) throw new Error('Workspace settings changed while this task was preparing. Try sending again.');
      if (preferenceError || Object.keys(desiredPreferences).length || unconfirmedVersion !== null) throw new Error('Workspace preferences could not be saved. Review your enabled connections and try again.');
      if (!canRun()) throw new Error('This project is archived. Start a new chat or choose another project to continue.');
      return { enabled_connection_ids: taskConnections(message), project: project() };
    }
    function useProject(id, persist = true) { chosen = true; ctx.onProject(id); options(); if (persist) preferences({ default_project_id: id || null }); }
    ctx.projectSelect.onchange = () => useProject(ctx.projectSelect.value || null);
    function field(form, label, name, value = '', kind = 'input') {
      const wrapper = node('label', 'st-field', label), input = node(kind); input.name = name; input.value = value; if (kind === 'textarea') input.rows = 5;
      wrapper.append(input); form.append(wrapper); return input;
    }
    function select(form, label, name, values, value) {
      const input = field(form, label, name, '', 'select');
      for (const [id, text] of values) { const option = node('option', null, text); option.value = id; input.append(option); } input.value = value; return input;
    }
    function toggle(form, label, value) { const wrapper = node('label', 'st-toggle-row'), input = node('input'); input.type = 'checkbox'; input.checked = value; wrapper.append(input, node('span', null, label)); form.append(wrapper); return input; }
    function resource(name, description) {
      const row = node('div', 'st-resource-row'), copy = node('div', 'st-resource-copy'), actions = node('div', 'st-resource-actions');
      row.setAttribute('role', 'group'); row.setAttribute('aria-label', name);
      copy.append(node('strong', null, name));
      if (description) copy.append(node('p', null, description));
      row.append(copy, actions); return { row, copy, actions };
    }
    function connectionIcon(id) {
      const branded = modules.apps?.icon(id); if (branded) return branded;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'st-service-icon st-service-icon--generic'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
      path.setAttribute('d', 'm10 13 4-4M8 15l-2 2a3 3 0 0 1-4-4l5-5a3 3 0 0 1 4 0m2 1 2-2a3 3 0 0 1 4 4l-5 5a3 3 0 0 1-4 0'); svg.append(path); return svg;
    }
    function connectionResource(name, description, appId) {
      const value = resource(name, description), heading = value.copy.querySelector('strong');
      value.row.classList.add('st-connection-card'); heading.classList.add('st-service-identity'); heading.replaceChildren(connectionIcon(appId), node('span', null, name)); return value;
    }
    function external(text, href) { const link = node('a', 'st-button', text), url = new URL(href, location.origin); if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return node('span', null, 'Setup link unavailable'); link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer'; return link; }
    function open(tab = currentTab, trigger, authorizeId = null) {
      const sections = [['projects', 'Projects'], ['tasks', 'Tasks']];
      const inSettings = ['memory','connections','computer'].includes(tab) && typeof ctx.settingsBody==='function';
      if (!ctx.settingsBody) sections.push(['connections','Plugins'],['computer','Computer']);
      // Saved memory is a Settings detail, never a second Workspace tab.
      const managingMemory = tab === 'memory';
      if (!inSettings && !managingMemory && !sections.some(([id]) => id === tab)) tab = 'projects';
      if (!managingMemory && !inSettings) currentTab = tab;
      const content = inSettings ? ctx.settingsBody(tab,trigger,managingMemory ? 'Saved memory' : '') :
        ctx.openDialog(managingMemory ? 'Saved memory' : 'Workspace', trigger);
      const ticket = ++sequence, epoch = ctx.epoch();
      const alive = () => ticket === sequence && ctx.alive(epoch), body = node('section');
      body.id = 'st-workspace-panel';
      if (!managingMemory && !inSettings) {
        const tabs = node('div', 'st-workspace-tabs');
        tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Workspace sections');
        body.setAttribute('role', 'tabpanel'); body.setAttribute('aria-labelledby', 'st-workspace-tab-' + tab);
        const navigate = id => {
          open(id, trigger);
          queueMicrotask(() => document.getElementById('st-workspace-tab-' + id)?.focus());
        };
        for (const [id, label] of sections) {
          const item = button(label, '', () => navigate(id));
          item.id = 'st-workspace-tab-' + id; item.setAttribute('role', 'tab'); item.setAttribute('aria-controls', body.id);
          item.setAttribute('aria-selected', String(id === tab)); item.tabIndex = id === tab ? 0 : -1; tabs.append(item);
        }
        tabs.onkeydown = event => {
          const index = sections.findIndex(([id]) => id === tab);
          const next = { ArrowRight: (index + 1) % sections.length, ArrowLeft: (index + sections.length - 1) % sections.length, Home: 0, End: sections.length - 1 }[event.key];
          if (!Number.isInteger(next)) return;
          event.preventDefault(); navigate(sections[next][0]);
        };
        content.append(tabs);
      }
      const message = node('p', 'st-notice'); message.hidden = true; message.setAttribute('role', 'status'); content.append(message, body);
      const resetScroll = () => { for (const element of [content.closest('dialog'), content, body]) if (element) { element.scrollTop = 0; element.scrollLeft = 0; } };
      resetScroll();
      const say = (text, error = false) => { if (!alive()) return; message.textContent = text; message.hidden = !text; message.classList.toggle('is-error', error); };
      async function request(action, payload) { const result = await api(action, payload); if (!alive()) return null; return result; }
      let pendingAction = false, confirmation = null;
      async function perform(action, payload, success) {
        if (pendingAction || !alive()) return null;
        pendingAction = true; body.setAttribute('aria-busy', 'true');
        const controls = [...body.querySelectorAll('button, input, select, textarea')].map(input => [input, input.disabled]);
        for (const [input] of controls) input.disabled = true;
        say(action === 'openapi_discover' ? 'Checking the specification…' : action.endsWith('_test') ? 'Checking connection…' : action === 'connection_tools' ? 'Looking up tools…' : action.endsWith('_authorize') ? 'Preparing authorization…' : action.endsWith('_delete') ? 'Removing…' : 'Saving…');
        try { const result = await request(action, payload); if (!result) return null; say(success || 'Saved.'); return result; }
        catch (error) { say(error.message, true); return null; }
        finally { pendingAction = false; if (alive()) { body.removeAttribute('aria-busy'); for (const [input, disabled] of controls) if (input.isConnected) input.disabled = disabled; } }
      }
      function confirm(label, action, verb = 'Delete') {
        confirmation?.remove();
        const previous = document.activeElement, box = node('div', 'st-notice st-inline-confirm'), actions = node('div', 'st-dialog-actions'); confirmation = box;
        box.setAttribute('role', 'alert'); box.append(node('p', null, label));
        const keep = button('Keep', 'st-button', () => { box.remove(); if (previous?.isConnected) previous.focus(); });
        actions.append(keep, button(verb, 'st-button st-danger', async () => { if (await action()) { box.remove(); open(tab, trigger); } })); box.append(actions); body.prepend(box); keep.focus();
      }
      function formActions(form, save) { const actions = node('div', 'st-dialog-actions'); actions.append(button('Cancel', 'st-button', () => open(tab, trigger)), save); form.append(actions); resetScroll(); queueMicrotask(() => { if (alive() && form.isConnected) form.querySelector('input, textarea, select')?.focus({ preventScroll: true }); }); }
      function loading(list) { list.setAttribute('aria-busy', 'true'); list.replaceChildren(node('p', 'st-muted', 'Loading…')); }
      function loaded(list) { list.removeAttribute('aria-busy'); list.replaceChildren(); }
      function loadFailed(list, error) { if (!alive()) return; loaded(list); list.append(node('p', 'st-muted', 'This section could not be loaded.'), button('Try again', 'st-button', () => open(tab, trigger))); say(error.message, true); }
      ctx.setDialogCleanup(() => { refreshPlugins = null; sequence++; for (const input of content.querySelectorAll('input[type=password]')) input.value = ''; });
      if (tab === 'projects') {
        body.append(node('p', 'st-dialog-description', 'Choose a project for new chats and files.'));
        const list = node('div', 'st-resource-list'); body.append(list); loading(list);
        function edit(item = null) {
          const form = node('form', 'st-form'); body.replaceChildren(node('h3', null, item ? 'Edit project' : 'New project'), form);
          const name = field(form, 'Project name', 'name', item?.name || ''); name.maxLength = 120; name.required = true;
          const instructions = field(form, 'Project instructions', 'instructions', item?.instructions || '', 'textarea'); instructions.maxLength = 12000;
          const save = button('Save project', 'st-button st-primary'); save.type = 'submit'; formActions(form, save);
          form.onsubmit = async event => { event.preventDefault(); if (!form.reportValidity()) return; save.disabled = true; const result = await perform('project_save', { id: item?.id || null, version: item?.version || null, name: name.value.trim(), instructions: instructions.value, archived: item?.archived || false }); if (!alive()) return; save.disabled = false; if (result) { await load(); if (!alive()) return; if (result.project?.id) useProject(result.project.id); open('projects', trigger); } };
        }
        body.prepend(ctx.projectSelect); ctx.projectSelect.setAttribute('aria-label','Current project');ctx.projectSelect.id='st-project-select';
        body.append(button('New project', 'st-button st-primary', () => edit()), button('Files', 'st-button', () => ctx.openFiles(trigger)));
        void request('projects').then(result => { if (!result) return; loaded(list); projects = result.projects || []; projectsLoaded = true; options(); if (!projects.length) list.append(node('p', 'st-muted', 'No projects yet.')); for (const item of projects) { const row = resource(item.name, item.instructions || 'No project instructions.'); row.actions.append(button('Use', 'st-button', () => { useProject(item.id); ctx.closeDialog(); }), button('Edit', 'st-text-button', () => edit(item)), button('Archive', 'st-text-button', () => confirm('Archive “' + item.name + '”? Its conversations and files stay saved.', async () => { const result = await perform('project_delete', { id: item.id, version: item.version }, 'Project archived.'); if (result && ctx.projectId() === item.id) useProject(null); return result; }, 'Archive'))); list.append(row.row); } }).catch(error => loadFailed(list, error));
      } else if (tab === 'memory') {
        body.append(node('p', 'st-dialog-description', 'Save notes for this workspace or a specific project.'));
        const list = node('div', 'st-resource-list'); body.append(list); loading(list);
        function edit(item = null) {
          const form = node('form', 'st-form'); body.replaceChildren(node('h3', null, item ? 'Edit memory' : 'New memory'), form);
          const title = field(form, 'Title', 'title', item?.title || ''); title.maxLength = 120; title.required = true;
          const scope = select(form, 'Scope', 'project_id', [['', 'Workspace'], ...projects.map(value => [value.id, value.name])], item?.project_id || ctx.projectId() || '');
          const text = field(form, 'Memory', 'content', item?.content || '', 'textarea'); text.maxLength = 4000; text.required = true;
          const save = button('Save memory', 'st-button st-primary'); save.type = 'submit'; formActions(form, save);
          form.onsubmit = async event => { event.preventDefault(); if (!form.reportValidity()) return; save.disabled = true; const result = await perform('memory_save', { id: item?.id || null, version: item?.version || null, project_id: scope.value || null, title: title.value.trim(), content: text.value }); if (alive()) { save.disabled = false; if (result) open('memory', trigger); } };
        }
        body.append(button('New memory', 'st-button st-primary', () => edit()));
        modules.knowledge?.(ctx,body,{projects,request,confirm,perform});
        void request('memories' + (ctx.projectId() ? '&project_id=' + encodeURIComponent(ctx.projectId()) : '')).then(result => { if (!result) return; loaded(list); const entries = result.memories || []; if (!entries.length) list.append(node('p', 'st-muted', 'No saved memory in this scope.')); for (const item of entries) { const row = resource(item.title, item.content); row.actions.append(button('Edit', 'st-text-button', () => edit(item)), button('Delete', 'st-text-button', () => confirm('Delete this saved memory?', () => perform('memory_delete', { id: item.id, version: item.version }, 'Memory deleted.')))); list.append(row.row); } }).catch(error => loadFailed(list, error));
      } else if (tab === 'tasks') {
        body.append(node('p', 'st-dialog-description', 'Schedule one-time or recurring Work tasks. Each run saves a chat and its files.'));
        const readiness = node('p', 'st-notice', 'Checking background execution…'), list = node('div', 'st-resource-list'); body.append(readiness, list); loading(list);
        function localTime(value) { const date = new Date(value || Date.now() + 3600000); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
        const workerChoice = route => ['studio-compute/local','studio-compute/auto'].includes(route?.model_id);
        function routeLabel(route) {
          if(workerChoice(route))return (route.model_id==='studio-compute/local'?'Local workers':'Auto workers')+' · No provider charge · Review each job';
          const paid = ['fixed_paid', 'auto_paid'].includes(route.mode);
          const name = route.mode?.startsWith('fixed_') ? (ctx.models?.() || []).find(model => model.id === route.model_id)?.name || route.model_id : 'Auto';
          return name + ' · ' + (paid ? 'Venice credits' + (route.budget_usd != null ? ' · $' + route.budget_usd + ' per run' : '') : 'Free');
        }
        function edit(item = null) {
          const form = node('form', 'st-form'); body.replaceChildren(node('h3', null, item ? 'Edit task' : 'New task'), readiness, form);
          const name = field(form, 'Task name', 'name', item?.name || ''); name.maxLength = 120; name.required = true;
          const prompt = field(form, 'Task instructions', 'prompt', item?.prompt || '', 'textarea'); prompt.maxLength = 12000; prompt.required = true;
          const next = field(form, 'Next run · local time', 'next_run_at', localTime(item?.next_run_at)); next.type = 'datetime-local'; next.required = true; next.min = localTime(Date.now() + 60000); next.max = localTime(Date.now() + 2 * 365 * 86400000);
          form.append(node('p', 'st-form-help', 'Time zone: ' + (Intl.DateTimeFormat().resolvedOptions().timeZone || 'your browser’s local time') + '. Repeating tasks use elapsed hours, so the local time may shift when daylight saving time changes.'));
          const repeat = select(form, 'Repeat', 'repeat', [['once', 'One time'], ['interval', 'Repeat every X hours']], item?.interval_minutes ? 'interval' : 'once');
          const hours = field(form, 'Every how many hours?', 'interval_hours', String(item?.interval_minutes ? item.interval_minutes / 60 : 24)); hours.type = 'number'; hours.min = '.25'; hours.max = '168'; hours.step = '.25'; hours.required = true;
          const repeatChanged = () => { hours.parentElement.hidden = repeat.value !== 'interval'; hours.disabled = repeat.value !== 'interval'; }; repeat.onchange = repeatChanged; repeatChanged();
          const scope = select(form, 'Project', 'project_id', [['', 'Workspace'], ...projects.filter(value => !value.archived).map(value => [value.id, value.name])], item ? item.project_id || '' : ctx.projectId() || '');
          const currentRoute = ctx.routing?.() || { mode: 'auto_free' }, inheritedRoute = item ? item.routing : currentRoute;
          // A task whose saved model left Studio comes back without a route.
          const interactiveOnly = route => !route || route.model_id?.startsWith('free/');
          const routes = new Map(), choices = [];
          const addRoute = (key, route, label = routeLabel(route)) => { routes.set(key, route); choices.push([key, label]); };
          if (interactiveOnly(inheritedRoute)) choices.push(['', 'Choose a model for scheduled runs']);
          else addRoute('selected', { ...inheritedRoute }, (item ? 'Saved: ' : 'Current: ') + routeLabel(inheritedRoute));
          if (item && !interactiveOnly(currentRoute) && JSON.stringify(currentRoute) !== JSON.stringify(inheritedRoute)) addRoute('current', { ...currentRoute }, 'Current: ' + routeLabel(currentRoute));
          addRoute('auto_free', { mode: 'auto_free' });
          const providerStatus = ctx.status()?.providers, connectedProviders = Array.isArray(providerStatus) ? providerStatus.filter(provider => provider.connected).map(provider => provider.id) : ctx.status()?.connected ? ['venice'] : [];
          if (connectedProviders.includes('venice')) addRoute('auto_paid:venice', { mode: 'auto_paid', provider_scope: 'venice', allow_paid: true });
          for (const model of ctx.models?.() || []) {
            if (model.free_catalog || model.id.startsWith('free/') || model.id.startsWith('studio-compute/')) continue;
            const free = model.free_eligible === true || model.cost_kind === 'free';
            if (!free && model.cost_kind !== 'paid') continue;
            addRoute('model:' + model.id, { mode: free ? 'fixed_free' : 'fixed_paid', model_id: model.id, ...(free ? {} : { allow_paid: true }) });
          }
          const routing = select(form, 'Model routing', 'routing', choices, choices[0][0]);
          if (interactiveOnly(inheritedRoute)) {
            routing.required = true; routing.options[0].disabled = true;
            form.append(node('p', 'st-form-help', inheritedRoute ? 'Free catalogue models are for interactive conversations only. Choose a different model for this task.' : 'The model this task was saved with is no longer in Studio. Choose another one.'));
          }
          form.append(node('p', 'st-form-help', 'Each occurrence uses this saved routing choice. Credit routes use your provider balance. Each run has its own spending limit.'));
          const selected = new Set(item?.enabled_connection_ids || [...enabled]);
          const connectionFields = node('fieldset', 'st-task-connections'); connectionFields.append(node('legend', null, 'Plugins'));
          const available = connections.filter(value => value.state === 'connected' && value.cost_kind === 'free');
          if (!available.length) connectionFields.append(node('p', 'st-form-help', 'No free plugins are enabled. Built-in free tools remain available.'));
          for (const item of available) { const use = toggle(connectionFields, item.name, selected.has(item.id)); use.onchange = () => { if (use.checked) selected.add(item.id); else selected.delete(item.id); }; }
          const jobHelp=node('p','st-form-help'),route=()=>routes.get(routing.value);
          const pricing=Boolean(ctx.status()?.capabilities?.hosted_review);
          let billing=null;
          const updateRoute=()=>{
            billing?.reset();
            const worker=workerChoice(routes.get(routing.value));
            connectionFields.hidden=connectionFields.disabled=worker;
            jobHelp.textContent=worker?
              'Use text or source code only. Each occurrence prepares a Work request without plugins. The worker waits for your approval.':
              'Plugins with paid or unknown charges are excluded. Actions that need approval pause for your review.';
          };
          routing.onchange=updateRoute;updateRoute();
          form.append(connectionFields,jobHelp);
          const enabledTask = toggle(form, 'Enable this task', item ? item.enabled === true : true), save = button('Save task', 'st-button st-primary'); save.type = 'submit';
          if(pricing)billing=modules.schedulePrice?.({form,prompt,enabled:enabledTask,route,request,node,button,field,toggle});
          formActions(form, save);
          const requestId = crypto.randomUUID();
          form.onsubmit = async event => {
            event.preventDefault(); if (!form.reportValidity() || !routes.has(routing.value)) return;
            const when = new Date(next.value), interval = repeat.value === 'interval' ? Number(hours.value) * 60 : null;
            if (!Number.isFinite(when.valueOf()) || when.valueOf() <= Date.now()) { say('Choose a future run time.', true); return; }
            if (interval !== null && (!Number.isInteger(interval) || interval < 15 || interval > 10080)) { say('Choose an interval from 15 minutes to 168 hours.', true); return; }
            const needsPrice=pricing&&enabledTask.checked&&['fixed_paid','auto_paid'].includes(route().mode);
            const reviewed=needsPrice?billing?.reviewed():route();
            if(!reviewed){
              say(billing?'Check the price and approve the limit for each run.':'Refresh Studio to review the price before saving.',true);
              form.querySelector('.st-schedule-review button')?.focus();return;
            }
            save.disabled = true;
            const result = await perform('schedule_save', { id: item?.id || null, version: item?.version || null, request_id: requestId, name: name.value.trim(), prompt: prompt.value.trim(), next_run_at: when.toISOString(), interval_minutes: interval, enabled: enabledTask.checked, project_id: scope.value || null, enabled_connection_ids: workerChoice(routes.get(routing.value))?[]:available.filter(value => selected.has(value.id)).map(value => value.id), routing: { ...reviewed } });
            if (alive()) { save.disabled = false; if (result) open('tasks', trigger); }
          };
        }
        body.append(button('New task', 'st-button st-primary', () => edit()), button('Refresh tasks', 'st-text-button', () => open('tasks', trigger)));
        void request('schedules').then(result => {
          if (!result) return;
          loaded(list);
          readiness.textContent = result.background_ready ? 'Enabled tasks can run while Studio is closed.' : 'Background execution needs setup. You can save tasks now; they can run after the server worker connects.';
          const entries = result.schedules || [];
          if (!entries.length) list.append(node('p', 'st-muted', 'No scheduled tasks yet.'));
          for (const item of entries) {
            const when = item.next_run_at ? new Date(item.next_run_at).toLocaleString() : 'No next run', repeat = item.interval_minutes ? 'Every ' + item.interval_minutes / 60 + ' hours' : 'One time';
            const row = resource(item.name, (item.enabled ? 'Enabled' : 'Paused') + ' · ' + repeat + ' · ' + when); row.copy.append(node('p', null, item.routing ? routeLabel(item.routing) : 'No model. Choose Edit to pick one.'), node('p', null, item.prompt));
            if (item.last_error) row.copy.append(node('p', 'st-task-error', item.last_error));
            if (item.last_run_id) row.actions.append(button('Open latest run', 'st-button', async () => { try { await ctx.openRun(item.last_run_id); } catch (error) { say(error.message, true); } }));
            row.actions.append(button('Edit', 'st-text-button', () => edit(item)), button('Delete', 'st-text-button', () => confirm('Delete the scheduled task “' + item.name + '”?', () => perform('schedule_delete', { id: item.id, version: item.version }, 'Task deleted.')))); list.append(row.row);
          }
        }).catch(error => { if (alive()) { readiness.textContent = 'Background execution status is unavailable.'; loadFailed(list, error); } });
      } else if (tab === 'connections') {
        const list = node('div', 'st-resource-list'); list.hidden = true; body.append(list);
        const pending = new Set();
        let accountsLoaded = false, unavailable = false, authorization = null;
        function editNative(item, plugin) {
          const form = node('form','st-form'), heading = node('h3','st-service-identity');
          heading.append(connectionIcon(plugin.id), node('span',null,`${item.id ? 'Manage' : 'Connect'} ${plugin.name}`));
          body.replaceChildren(heading, form);
          form.append(node('p','st-form-help',plugin.setup_note || 'Create an API token in the provider account you want Studio to use.'), external('Provider guide',plugin.guide));
          const name = field(form,'Connection name','name',item.name || plugin.name); name.maxLength = 100; name.required = true;
          const existingClientId = item.endpoint?.match(/^https:\/\/chitchats\.com\/api\/v1\/clients\/(\d{6})\/$/)?.[1];
          const clientId = plugin.id === 'chit-chats' ? field(form,'Chit Chats client ID','client_id',existingClientId || '') : null;
          if (clientId) { clientId.inputMode = 'numeric'; clientId.pattern = '[0-9]{6}'; clientId.maxLength = 6; clientId.required = true; clientId.readOnly = !!item.id; }
          const authType = plugin.auth_type || 'bearer';
          const token = authType === 'bearer' ? field(form,plugin.id === 'figma' ? 'Personal access token' : 'API token','bearer_token','') : null;
          if (token) {
            token.type = 'password'; token.maxLength = 16000;
            token.autocomplete = 'new-password'; token.required = !item.id; token.placeholder = item.id ? 'Leave blank to keep the existing token' : 'Stored securely on the server';
          }
          form.append(node('p','st-form-help','This integration uses read-only actions.'));
          const permissions = permissionFields(form, item);
          const save = button('Save and test connection','st-button st-primary'); save.type = 'submit'; formActions(form, save);
          form.onsubmit = async event => {
            event.preventDefault(); if (!form.reportValidity()) return;
            const policy = permissions(); if (!policy) return;
            const endpoint = clientId ? `https://chitchats.com/api/v1/clients/${clientId.value}/` : plugin.endpoint;
            const payload = { id:item.id || null, version:item.version || null, name:name.value.trim(), endpoint, auth_type:authType, cost_kind:'free', allow_writes:false, ...policy };
            if (token?.value) payload.bearer_token = token.value;
            if (token) token.value = '';
            const result = await perform('connection_save',payload);
            if (result?.connection) open('connections',trigger);
          };
        }
        function permissionFields(form, item, writes, options = {}) {
          const permissions = node('details','st-connection-oauth');
          permissions.append(node('summary',null,'Action permissions')); form.append(permissions);
          const restrict = toggle(permissions,'Allow only specific tool IDs',Array.isArray(item?.allowed_tools));
          const toolIds = field(permissions,'Allowed tool IDs, one per line','allowed_tools',(item?.allowed_tools || []).join('\n'),'textarea');
          toolIds.maxLength = 60000; toolIds.rows = 3;
          permissions.append(node('p','st-form-help','Use tool IDs from the provider. An empty restricted list blocks every tool.'));
          if (item?.id && item.state === 'connected') {
            const tools = node('ul','st-plugin-tool-ids'); tools.hidden = true;
            const lookup = button('Look up tool IDs','st-text-button',async () => {
              const result = await perform('connection_tools',{ id:item.id },'Tool lookup complete.');
              if (!result || !tools.isConnected) return;
              const entries = Array.isArray(result.tools) ? result.tools.filter(tool => typeof tool?.name === 'string') : [];
              tools.replaceChildren(...entries.map(tool => node('li',null,`${tool.name} · ${tool.read_only ? 'Read only' : 'Can change data'}`)));
              if (!entries.length) tools.append(node('li',null,'The provider returned no tools for this account.'));
              tools.hidden = false;
            });
            permissions.append(lookup,tools);
          }
          const ask = writes ? toggle(permissions,'Require approval before changes',item?.confirm_writes !== false) : null;
          const approvalHelp = ask ? node('p','st-form-help','Protected actions require your approval in hosted Work. Local Work can use eligible reads but cannot run protected writes.') : null;
          if (approvalHelp) permissions.append(approvalHelp);
          function sync() {
            toolIds.disabled = !restrict.checked; toolIds.parentElement.hidden = !restrict.checked; toolIds.setCustomValidity('');
            if (ask) {
              const required = options.requireApproval?.() === true;
              if (required) ask.checked = true;
              ask.disabled = !writes.checked || required; ask.parentElement.hidden = !writes.checked; approvalHelp.hidden = !writes.checked;
            }
          }
          restrict.addEventListener('change',sync); writes?.addEventListener('change',sync);
          toolIds.addEventListener('input',() => toolIds.setCustomValidity(''));
          sync();
          return () => {
            const ids = restrict.checked ? [...new Set(toolIds.value.trim().split(/\s+/).filter(Boolean))] : null;
            if (ids?.some(id => !/^[A-Za-z0-9_.:/-]{1,160}$/.test(id)) || ids?.length > 500) {
              permissions.open = true; toolIds.setCustomValidity('Enter up to 500 valid tool IDs.'); toolIds.reportValidity(); return null;
            }
            return { allowed_tools:ids, ...(ask ? { confirm_writes:ask.checked } : {}) };
          };
        }
        // Semrush API keys: save several, pick the one in use, remove old ones.
        const semrushEndpoint = value => /^https:\/\/mcp\.semrush\.com\/v2\/mcp\/?$/.test(value || '');
        function semrushKeys(item = null) {
          let connection = item?.id ? item : connections.find(row => row.auth_type === 'bearer' && semrushEndpoint(row.endpoint)) || null, keys = [], checks = new Map();
          const heading = node('h3', 'st-service-identity'); heading.append(connectionIcon('semrush'), node('span', null, 'Semrush API keys'));
          const status = node('p', 'st-form-help'), list = node('div', 'st-resource-list st-key-list'), form = node('form', 'st-form');
          list.setAttribute('aria-label', 'Saved Semrush keys');
          const token = field(form, 'New API key', 'token', ''); token.type = 'password'; token.maxLength = 4096; token.required = true; token.autocomplete = 'new-password'; token.placeholder = 'Paste the key from your Semrush profile';
          const name = field(form, 'Name (optional)', 'label', ''); name.maxLength = 60; name.placeholder = 'For example: Main account';
          const activate = toggle(form, 'Use this key now', true);
          const save = button('Add key', 'st-button st-primary'); save.type = 'submit';
          const actions = node('div', 'st-dialog-actions'); actions.append(button('Back', 'st-button', () => open(tab, trigger)), save); form.append(actions);
          const help = node('p', 'st-form-help', 'Create a key in Semrush under Profile, API Keys. Semrush shows it once. Keys are encrypted here and never shown again. Each account uses its own API units.');
          const links = node('div', 'st-device-actions'); links.append(external('Semrush setup guide', 'https://developer.semrush.com/api/v4/semrush-mcp/server-setup/'));
          if (!connection) links.append(button('Sign in with Semrush instead', 'st-text-button', () => edit({ ...(item || {}), full_form: true, auth_type: 'oauth' })));
          body.replaceChildren(heading, status, list, node('h4', null, 'Add a key'), form, help, links); resetScroll();
          function apply(result) {
            connection = result.connection; keys = result.keys || [];
            const known = connections.findIndex(row => row.id === connection.id);
            if (known < 0) connections.push(connection); else connections[known] = connection;
            draw();
          }
          async function change(operation, values, success) {
            const result = await perform('connection_keys', { operation, id: connection?.id || null, ...(connection && operation !== 'check' ? { version: connection.version } : {}), ...values }, success);
            if (result?.connection && alive()) {
              if (values.key_id) checks.delete(values.key_id);
              if (result.check) checks.set(result.check.key_id, result.check);
              apply(result);
              if (result.connection.state === 'error' || result.check?.ok === false) say(result.check?.message || result.connection.error || 'Semrush did not accept this key.', true);
            }
            return result;
          }
          function draw() {
            const used = keys.find(row => row.active);
            status.textContent = !keys.length ? 'No key saved yet.' : !used ? 'No key in use. Choose one below.' : connection.state === 'connected' ? 'Connected with ' + used.label + '.' : (connection.error || 'The key in use needs attention.');
            list.replaceChildren(...keys.map(key => {
              const row = resource(key.label, key.hint + (key.added_at ? ' · added ' + new Date(key.added_at).toLocaleDateString() : '')), check = checks.get(key.id);
              row.row.dataset.keyId = key.id;
              if (key.active) row.copy.append(node('span', 'st-state-tag', 'In use'));
              if (check) row.copy.append(node('span', 'st-state-tag', check.ok ? 'Accepted' : 'Not accepted'));
              if (!key.active) row.actions.append(button('Use', 'st-button', () => change('activate', { key_id: key.id }, 'Now using ' + key.label + '.')));
              row.actions.append(button('Check', 'st-text-button', () => change('check', { key_id: key.id }, 'Key checked.')),
                button('Remove', 'st-text-button', () => {
                  // Ask in place. The first press never deletes anything.
                  const sure = button('Remove key', 'st-button st-danger', () => change('remove', { key_id: key.id }, 'Key removed.')), keep = button('Keep', 'st-button', draw);
                  row.actions.replaceChildren(keep, sure); keep.focus();
                }));
              for (const control of row.actions.querySelectorAll('button')) control.setAttribute('aria-label', control.textContent + ' ' + key.label);
              return row.row;
            }));
          }
          form.onsubmit = async event => {
            event.preventDefault(); if (!form.reportValidity()) return;
            const first = !connection, result = await change('add', { token: token.value, label: name.value, activate: activate.checked }, 'Key saved.');
            if (!result?.connection) return;
            token.value = ''; name.value = '';
            // A newly connected account is ready for the next task at once.
            if (first && result.connection.state === 'connected' && !enabled.has(result.connection.id)) { enabled.add(result.connection.id); preferences({ enabled_connection_ids: [...enabled] }); }
          };
          if (connection) void request('connection_keys', { operation: 'list', id: connection.id }).then(result => { if (result && alive() && list.isConnected) apply(result); }).catch(error => { if (alive()) say(error.message, true); });
          else { draw(); token.focus(); }
        }
        function edit(item = null) {
          if (semrushEndpoint(item?.endpoint) && !item.full_form && (!item.id || item.auth_type === 'bearer')) return semrushKeys(item);
          const plugin = modules.plugins.catalog.find(plugin => plugin.native_provider && plugin.native_provider === (item?.provider_id || item?.native_provider));
          if (plugin && plugin.auth_type !== 'oauth') return editNative(item,plugin);
          const form = node('form', 'st-form'), heading = node('h3', 'st-service-identity'), title = node('span', null, item?.id ? 'Edit connection' : 'Connect an MCP server'); body.replaceChildren(heading, form);
          if (item?.guide) {
            const intro = node('p','st-form-help',item.endpoint
              ? 'Review the server address, region, permissions and costs before connecting.'
              : 'This plugin needs your own HTTPS MCP server or compatible adapter. Use the provider’s setup instructions. An ordinary website or API URL will not work.');
            form.append(intro, external('Provider guide', item.guide));
            if (item.setup_note) form.append(node('p','st-form-help',item.setup_note));
          }
          const name = field(form, 'Name', 'name', item?.name || ''); name.required = true; name.maxLength = 100;
          const endpoint = field(form, 'HTTPS MCP endpoint', 'endpoint', item?.requested_endpoint || item?.endpoint || ''); endpoint.type = 'url'; endpoint.required = true; endpoint.placeholder = 'https://service.example/mcp';
          const auth = select(form, 'Authentication', 'auth_type', [['oauth', 'Sign in with OAuth'], ['bearer', 'Bearer token'], ['none', 'No authentication']], item?.auth_type || 'oauth');
          const secret = field(form, 'Bearer token', 'bearer_token', ''); secret.type = 'password'; secret.maxLength = 16000; secret.autocomplete = 'new-password'; secret.placeholder = item?.id ? 'Leave blank to keep the existing token' : 'Stored securely on the server';
          const oauth = node('details', 'st-connection-oauth'), oauthSummary = node('summary', null, 'OAuth client settings'); oauth.append(oauthSummary); form.append(oauth);
          const clientId = field(oauth, 'OAuth client ID', 'oauth_client_id', ''), clientSecret = field(oauth, 'OAuth client secret', 'oauth_client_secret', ''); clientId.autocomplete = 'off'; clientId.maxLength = 2048; clientSecret.type = 'password'; clientSecret.autocomplete = 'new-password'; clientSecret.maxLength = 16000;
          clientId.placeholder = item?.oauth_client_configured ? 'Saved · leave blank to keep' : 'Provided by your service'; clientSecret.placeholder = item?.oauth_client_configured ? 'Saved · leave blank to keep' : 'Stored securely on the server';
          const guidance = node('p', 'st-form-help'), callback = node('code', 'st-oauth-callback', location.origin + '/api/customer-config?studio=oauth_callback'), google = node('div', 'st-connection-setup');
          google.append(node('p', 'st-form-help', 'Gmail needs a Google OAuth web client configured for AI-powered agents. Add this redirect URL in Google Cloud:'), callback, external('Gmail setup guide', 'https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server'));
          oauth.append(guidance, google);
          const isGmail = () => { try { return new URL(endpoint.value).hostname === 'gmailmcp.googleapis.com'; } catch { return false; } };
          const reportingEndpoint = () => ['https://analyticsdata.googleapis.com/mcp/v1','https://searchconsole.googleapis.com/mcp'].includes(endpoint.value.trim().replace(/\/$/,''));
          const workspaceService = () => {
            if (endpoint.value.trim() === 'https://drivemcp.googleapis.com/mcp/v1') return 'Drive';
            if (endpoint.value.trim() === 'https://calendarmcp.googleapis.com/mcp/v1') return 'Calendar';
            return '';
          };
          const usesGoogleClient = () => auth.value === 'oauth' && (reportingEndpoint() || Boolean(workspaceService()));
          // Another Gmail account may use the Google app that is already saved.
          const secondGmail = () => auth.value === 'oauth' && !item?.oauth_client_configured &&
            endpoint.value.trim() === 'https://gmailmcp.googleapis.com/mcp/v1' &&
            connections.some(row => row.id !== item?.id && row.auth_type === 'oauth' && row.oauth_client_configured &&
              modules.plugins.matchConnection(row) === 'gmail');
          const canReuse = () => usesGoogleClient() || secondGmail();
          const reportingGuide=node('div','st-connection-setup');
          const serviceGuide=node('p','st-form-help');
          reportingGuide.append(serviceGuide);
          const reuseGoogle=toggle(reportingGuide,'Use the Google app already saved with Gmail. Google still asks you to sign in.',false);
          reportingGuide.append(node('p','st-form-help','Only the client ID and secret are used again. Each account keeps its own sign-in and permissions.'),external('Google Cloud APIs and services','https://console.cloud.google.com/apis/library'));
          oauth.append(reportingGuide);
          const showSecret = () => { const custom = auth.value === 'oauth', gmail = custom && isGmail(); secret.parentElement.hidden = auth.value !== 'bearer'; secret.disabled = auth.value !== 'bearer'; secret.required = auth.value === 'bearer' && !item?.id; oauth.hidden = !custom; clientId.disabled = clientSecret.disabled = !custom; clientId.required = clientSecret.required = gmail && !item?.oauth_client_configured; google.hidden = !gmail; guidance.textContent = gmail ? 'Enter the client ID and secret from your Google Cloud OAuth client, then authorize Gmail. Studio shows the tools your account actually allows.' : 'Most services handle OAuth automatically. Only add credentials when the service requires your own OAuth client.'; if (gmail) oauth.open = true; };
          const syncReporting = () => {
            const service=workspaceService(), enabled=canReuse();
            reportingGuide.hidden=reuseGoogle.disabled=!enabled;
            if(reuseGoogle.disabled)reuseGoogle.checked=false;
            if(enabled){
              oauth.open=true;
              serviceGuide.textContent=secondGmail()
                ? 'Sign in with the other Gmail account when Google asks. If your Google app is still in testing, first add that address as a test user in Google Cloud.'
                : service
                ? 'Enable Google '+service+' API and '+service+' MCP API in the same Google Cloud project. Select “Use this client for an AI-powered agent” on your OAuth web client.'
                : 'Enable the Search Console API, or both Google Analytics Data API and Google Analytics Admin API, in the same Google Cloud project that owns your OAuth web client. Google will request the corresponding permission for the selected read or read/write access. Studio limits write actions to supported PURE resources.';
              guidance.textContent='Choose whether to reuse the saved Gmail application, or enter a Google OAuth web client ID and secret.';
              const savedHere=item?.oauth_client_configured && item.endpoint===endpoint.value.trim();
              clientId.required=clientSecret.required=!reuseGoogle.checked&&!savedHere;
              clientId.disabled=clientSecret.disabled=reuseGoogle.checked;
              if(reuseGoogle.checked)google.hidden=true;
            }
          };
          reuseGoogle.addEventListener('change',()=>{showSecret();syncReporting();});
          const showService = () => heading.replaceChildren(connectionIcon(modules.apps?.identify(endpoint.value.trim())), title);
          auth.onchange = () => {showSecret();syncReporting();}; endpoint.addEventListener('input', () => { reuseGoogle.checked=false;showSecret();syncReporting();showService(); }); showSecret();syncReporting();showService();
          const cost = select(form, 'Service charges', 'cost_kind', [['unknown', 'Unknown — excluded from free runs'], ['free', 'This server’s tools are free'], ['paid', 'This server may charge']], item?.cost_kind || 'unknown');
          const writes = toggle(form, 'Allow this connection to change external data', item?.requested_allow_writes ?? item?.allow_writes ?? true);
          let writePreference = writes.checked;
          const accessHelp = node('p', 'st-form-help'); form.append(accessHelp);
          const isSemrushReporting = () => endpoint.value.trim().replace(/\/$/,'') === 'https://mcp.semrush.com/v2/mcp';
          const nativePreset = () => modules.plugins.catalog.find(entry => entry.native_provider && entry.endpoint && entry.endpoint.replace(/\/$/,'') === endpoint.value.trim().replace(/\/$/,''));
          const immutableReadOnly = () => isSemrushReporting() || Boolean(nativePreset() && nativePreset().write_capable !== true);
          const explainAccess = () => { const app = modules.apps?.identify(endpoint.value.trim()); accessHelp.textContent = reportingEndpoint() ? 'Read and write requests access to supported PURE actions. Search Console can manage PURE sitemaps; GA4 can update the PURE property name and industry category. Google controls account permissions and each Studio change requires approval.' : isSemrushReporting() ? 'For a Semrush API key, select Bearer token, enter the key without a prefix, and turn off external data changes. Studio sends the required Apikey header. Use only included MCP units from your current plan.' : app === 'stripe' ? 'Choose Read and write for the intended Stripe account when you authorize. Existing access stays available until the new authorization succeeds.' : app === 'gmail' ? 'Authorize Gmail to use its available mailbox and messaging tools. Google may ask you to confirm an action before it runs.' : immutableReadOnly() ? 'This adapter only provides read actions.' : 'The connected account’s own permissions and supported tools determine which actions Studio can perform. Changes require approval by default.'; };
          endpoint.addEventListener('input', explainAccess); explainAccess();
          const syncReportingPolicy=()=>{
            const reporting=reportingEndpoint(), readOnly=immutableReadOnly();
            if(reporting)cost.value='free'; cost.disabled=reporting;
            writes.disabled=readOnly; writes.checked=readOnly ? false : writePreference;
            writes.dispatchEvent(new Event('change'));
          };
          writes.addEventListener('change',()=>{ if (!writes.disabled) writePreference=writes.checked; });
          endpoint.addEventListener('input',syncReportingPolicy); syncReportingPolicy();
          const permissions = permissionFields(form,item,writes,{requireApproval:()=>usesGoogleClient() &&
            !(item?.automatic_status==='active' && item.endpoint===endpoint.value.trim() && workspaceService())});
          auth.addEventListener('change', syncReportingPolicy);
          const save = button('Save and test connection', 'st-button st-primary'); save.type = 'submit'; formActions(form, save);
          form.onsubmit = async event => {
            event.preventDefault(); if (!form.reportValidity()) return;
            const policy = permissions(); if (!policy) return;
            const payload = { id:item?.id || null, version:item?.version || null, name:name.value.trim(), endpoint:endpoint.value.trim(), auth_type:auth.value, allow_writes:writes.checked, cost_kind:cost.value, ...policy };
            if (secret.value && auth.value === 'bearer') payload.bearer_token = secret.value;
            if (auth.value === 'oauth') {
              if (canReuse() && reuseGoogle.checked) payload.reuse_google_oauth_client=true;
              else {
                if (clientId.value.trim()) payload.oauth_client_id = clientId.value.trim();
                if (clientSecret.value) payload.oauth_client_secret = clientSecret.value;
              }
            }
            secret.value = ''; clientSecret.value = '';
            const result = await perform('connection_save',payload);
            if (result?.connection) {
              const saved = result.connection;
              const authorize = saved.auth_type === 'oauth' && (saved.authorization_pending || saved.state === 'needs_authorization');
              open('connections',trigger,authorize ? saved.id : null);
            }
          };
        }
        const imported=modules.openapi?.({node,button,body,field,select,toggle,formActions,perform,say,resetScroll,
          back:()=>open('connections',trigger),confirm});
        const renderPlugins = modules.plugins.mount({
          root: body, node, button, edit,
          runPod: modules.runPodSetting && (icon=>modules.runPodSetting({
            api,node,button,icon,locked:ctx.locked,models:ctx.externalModels
          })),
          connectedAccounts: () => accountsLoaded ? connections : null,
          workState() {
            const saved = new Set(settings.value?.enabled_connection_ids || []);
            const failed = new Set(connections.filter(item => !pending.has(item.id) &&
              enabled.has(item.id) !== saved.has(item.id)).map(item => item.id));
            return { enabled:saved, failed, pending, unavailable };
          },
          openComputer: () => open('computer',trigger),
          renderAccount(item) {
            const row = connectionCard(item);
            if (authorizeId === item.id && item.auth_type === 'oauth') authorization = {item, row};
            return row.row;
          }
        });
        const automation = node('div');
        automation.hidden = true;
        body.prepend(automation);
        refreshPlugins = statusOnly => {
          renderPlugins(statusOnly);
          automation.replaceChildren();
          automation.hidden = true;
          if (!accountsLoaded || unavailable || pending.size || preferenceError || !automation.isConnected) return;
          const saved = new Set(settings.value?.enabled_connection_ids || []);
          const eligible = connections.filter(item=>saved.has(item.id) && enabled.has(item.id) &&
            modules.plugins.matchConnection(item) && item.state==='connected' && item.cost_kind==='free' &&
            ['active','available','allowed'].includes(item.automatic_status));
          if (!eligible.length) return;
          const add = eligible.filter(item=>item.automatic_status==='available');
          const restore = eligible.filter(item=>item.automatic_status==='active');
          const details = node('details','st-connection-oauth');
          const summary = node('summary',null,'Automatic changes');
          summary.append(node('span','st-plugin-state', (eligible.length-add.length)+' of '+eligible.length+' accounts'));
          const actions = node('div','st-dialog-actions'), version = settings.version;
          async function apply(enable, items) {
            if (!alive() || pendingAction || pending.size || !details.isConnected || !details.open || ctx.locked?.()) return;
            const accounts = items.map(({id,version})=>({id,version}));
            const result = await perform('connection_automation', {enable,accounts,settings_version:version});
            if (!alive() || !details.isConnected) return;
            if (result?.failed) say('Some permissions changed during the save. Review the refreshed accounts.',true);
            else if (result?.updated === accounts.length) say(enable ? 'Automatic changes enabled.' : 'Previous permissions restored.');
            await readAccounts();
          }
          details.append(summary);
          if (add.length) {
            details.append(node('p','st-form-help','Allow all tools on these accounts to change data without asking in Studio. Provider permissions, confirmations and charges still apply.'),
              node('p','st-form-help',add.map(item=>item.name).join(', ')));
            actions.append(button('Allow changes','st-button st-primary',()=>apply(true,add)));
          } else {
            details.append(node('p','st-form-help','All eligible accounts can use their authorized tools without asking in Studio. Provider rules still apply.'));
          }
          if (restore.length) {
            details.append(node('p','st-form-help','Restore the previous permissions for '+restore.map(item=>item.name).join(', ')+'.'));
            actions.append(button('Restore permissions','st-text-button',()=>apply(false,restore)));
          }
          if (restore.length || add.length) details.append(actions);
          automation.append(details);
          automation.hidden = false;
        };
        function syncNativeServices() { syncStripeControls(); }
        function nativeServices(services) {
          for (const service of services || []) {
            if (service.id !== 'stripe' || !service.configured) continue;
            const row = connectionResource('Stripe fallback', 'Read-only when no Stripe account is selected for Work.', 'stripe'), state = node('span', 'st-state-tag', 'Server key configured'); row.row.dataset.nativeService = 'stripe'; row.copy.append(state);
            row.actions.append(button('Test access', 'st-text-button', async () => {
              const result = await perform('native_service_test', { service: 'stripe' }, 'Stripe access checked.'); if (!result?.service) return;
              state.textContent = result.service.connected ? 'Connected · read only · ' + (result.service.mode === 'test' ? 'test account' : 'live account') : 'Needs attention';
              if (!result.service.connected) say(result.service.error || 'Stripe access could not be verified.', true);
            })); list.append(row.row);
          }
          syncNativeServices();
        }
        // A Gmail account named after its address lets Google offer the right one.
        const mailboxHint = item => modules.plugins.matchConnection(item) === 'gmail' &&
          /^(?=[^@]{1,64}@)[a-z0-9]+(?:[._+-][a-z0-9]+)*@(?:[a-z0-9]+(?:-[a-z0-9]+)*\.)+[a-z]{2,63}$/i.test(item.name) ? { login_hint:item.name } : {};
        async function authorizeConnection(item, row) {
          const result = await perform('connection_authorize', { id:item.id, version:item.version, ...mailboxHint(item) }, item.authorization_pending ? 'Finish authorization with the service to enable changes. Your existing access remains available.' : 'Continue authorization in the connected service.');
          if (result?.authorization_url) {
            row.actions.querySelector('[data-authorization-link]')?.remove();
            const link = external('Continue authorization',result.authorization_url);
            link.setAttribute('data-authorization-link',''); row.actions.append(link); link.focus();
          }
        }
        function connectionCard(item) {
          const figmaRest = item.provider_id === 'figma-rest';
          const row = connectionResource(item.name,item.error || (figmaRest ? 'Personal access token · Account check only' : item.endpoint),item.openapi ? null : figmaRest ? 'figma' : item.provider_id || modules.apps?.identify(item.endpoint));
          row.row.dataset.connectionId = item.id;
          const count = Number.isSafeInteger(item.tool_count) ? ` · ${item.tool_count} ${item.tool_count === 1 ? 'tool' : 'tools'}` : '';
          const status = item.openapi ? 'OpenAPI · '+(item.openapi.enabled?'Tested and enabled':item.openapi.tested?'Tested · disabled':
            item.state==='error'?'Needs review':item.last_successful_check_at?'Test expired':'Authorized · untested') :
            item.state === 'connected' ? `Connected${count}` : item.state === 'needs_authorization' ? 'Needs authorization' : 'Connection error';
          const access = item.authorization_pending ? 'Read/write awaiting authorization' :
            item.state !== 'connected' ? (item.requested_allow_writes || item.allow_writes ? 'Read/write requested' : 'Read access requested') :
            item.allow_writes ? item.confirm_writes ? 'Read/write · approval required' : 'Read/write enabled' : 'Read access';
          row.copy.append(node('span','st-state-tag',status),node('span','st-state-tag',access));
          const checked = item.last_successful_check_at || item.checked_at;
          if (checked && Number.isFinite(Date.parse(checked))) row.copy.append(node('p','st-form-help',`${item.last_successful_check_at ? 'Last verified' : 'Last checked'} ${new Date(checked).toLocaleString()}`));
          if (item.authorization_pending) row.copy.append(node('p','st-form-help','Your existing access stays available while you finish authorization.'));
          const eligible = item.state === 'connected' && item.cost_kind === 'free', selectedStripe = officialStripeOAuth(item) && enabled.has(item.id);
          if (item.state === 'connected' || officialStripeOAuth(item)) {
            if (item.cost_kind !== 'free') row.copy.append(node('p',null,'Tool execution is paused until service fees are verified.'));
            const use = toggle(row.copy,'Enable for Work', selectedStripe || eligible && enabled.has(item.id));
            use.disabled = !eligible && !selectedStripe;
            if (officialStripeOAuth(item)) use.dataset.stripeWorkSelection = item.id;
            use.onchange = async () => {
              const requested = use.checked;
              if (requested) enabled.add(item.id); else enabled.delete(item.id);
              pending.add(item.id);
              syncNativeServices();
              use.disabled = true;
              preferences({ enabled_connection_ids:[...enabled] });
              refreshPlugins(true);
              await saving;
              if (!alive()) return;
              pending.delete(item.id);
              use.disabled = !eligible && !use.checked;
              if (preferenceError || (settings.value?.enabled_connection_ids || []).includes(item.id) !== requested)
                say('Could not save the Work setting for ' + item.name + '. Check your connection and try again.',true);
              else say('');
              refreshPlugins(true);
            };
          }
          if (item.openapi) return imported?.controls(item,row)||row;
          const nativePlugin = modules.plugins.catalog.find(plugin => plugin.native_provider && plugin.native_provider === item.provider_id);
          const rest = item.transport === 'rest' || Boolean(nativePlugin);
          const googleWritable = ['google-search-console','google-analytics-4'].includes(item.provider_id);
          const semrushReporting = /^https:\/\/mcp\.semrush\.com\/v2\/mcp\/?$/.test(item.endpoint || '');
          const canRequestWrites = googleWritable || (!rest && !semrushReporting);
          const gmailUpgrade = /^https:\/\/gmailmcp\.googleapis\.com\/mcp\/v1self\/?$/.test(item.endpoint || '');
          if (canRequestWrites && (!item.allow_writes || gmailUpgrade) && !item.authorization_pending) {
            row.actions.append(button(gmailUpgrade && item.allow_writes ? 'Upgrade Gmail tools' : googleWritable ? 'Enable read/write' : 'Enable changes','st-button',async () => {
              const result = await perform('connection_save', {
                id:item.id, version:item.version, name:item.name, endpoint:gmailUpgrade ? 'https://gmailmcp.googleapis.com/mcp/v1' : item.endpoint,
                auth_type:item.auth_type, allow_writes:true, cost_kind:item.cost_kind, confirm_writes:googleWritable || !item.allow_writes || item.confirm_writes !== false
              });
              if (result?.connection) open('connections',trigger,result.connection.authorization_pending || result.connection.state === 'needs_authorization' ? item.id : null);
            }));
          }
          if (item.auth_type === 'oauth') row.actions.append(button(item.authorization_pending ? 'Finish authorization' : item.state === 'needs_authorization' ? 'Authorize' : 'Reconnect','st-button',() => authorizeConnection(item,row)));
          if (item.auth_type === 'bearer') row.actions.append(button(semrushReporting ? 'API keys' : 'Reconnect',semrushReporting ? 'st-button' : 'st-text-button',() => edit(item)));
          row.actions.append(
            button('Test','st-text-button',async () => {
              const entry = row.row.closest('details');
              await perform('connection_test',{ id:item.id },'Connection checked.');
              if (alive()) {
                await readAccounts();
                entry?.querySelector('summary')?.focus({preventScroll:true});
              }
            }),
            button('Edit','st-text-button',() => edit(semrushReporting ? {...item,full_form:true} : item)),
            button('Disconnect','st-text-button',() => confirm(`Disconnect “${item.name}”?`,() => perform('connection_delete',{ id:item.id, version:item.version },'Disconnected.'),'Disconnect'))
          );
          row.actions.querySelector('button:last-of-type')?.setAttribute('aria-label',`Disconnect ${item.name}`);
          row.actions.querySelectorAll('button').forEach(control => {
            if (control.textContent === 'Edit') control.setAttribute('aria-label',`Manage permissions for ${item.name}`);
            if (control.textContent === 'Test') control.setAttribute('aria-label',`Test ${item.name} connection`);
          });
          return row;
        }
        async function readAccounts() {
          try {
            const [result, preferences] = await Promise.all([request('connections'), request('settings')]);
            if (!alive()) return;
            if (!Array.isArray(result?.connections) || !Number.isSafeInteger(preferences?.settings?.version))
              throw Error('Could not verify the saved Work settings.');
            acceptSettings(preferences.settings);
            const ids = preferenceValues().enabled_connection_ids;
            enabled = new Set(Array.isArray(ids) ? ids : []);
            connections = result.connections;
            accountsLoaded = true;
            refreshPlugins();
            if (authorizeId && authorization) {
              authorizeId = null;
              const {item, row} = authorization;
              row.row.closest('details').open = true;
              void authorizeConnection(item,row);
            }
          } catch (error) {
            if (!alive()) return;
            accountsLoaded = false;
            unavailable = true;
            refreshPlugins();
            list.hidden = false;
            loadFailed(list,error);
          }
        }
        void readAccounts();
      } else {
        body.classList.add('st-computer');
        const header = node('div', 'st-device-heading'), list = node('div', 'st-device-group');
        const setup = node('div', 'st-device-group'), links = node('div', 'st-device-actions');
        header.append(node('h3', null, 'Paired devices'), button('Refresh', 'st-text-button', refreshDevices));
        list.setAttribute('aria-live', 'polite');
        body.append(header, list, node('h3', null, 'Add a device'), setup);

        function disclosure(parent, title, subtitle, state) {
          const item = node('details', 'st-device'), summary = node('summary'), copy = node('span');
          copy.append(node('strong', null, title));
          if (subtitle) copy.append(node('small', null, subtitle));
          summary.append(copy);
          if (state) {
            const status = node('span', 'st-device-state', state);
            status.dataset.state = state;
            summary.append(status);
          }
          const pane = node('div', 'st-device-pane');
          item.append(summary, pane); parent.append(item);
          return pane;
        }
        // Refresh just the device list. Reopening the workspace discards the
        // pairing code and resets any permissions being edited in the form.
        async function refreshDevices() {
          if (pendingAction || list.hasAttribute('aria-busy')) return;
          loading(list);
          try {
            const result = await request('devices');
            if (!result) return;
            loaded(list);
            links.replaceChildren(external('Download Companion', result.download_url), external('Setup instructions', result.setup_url));
            if (!result.devices?.length) list.append(node('p', null, 'No paired devices'));
            for (const item of result.devices || []) {
              const pane = disclosure(list, item.name, '', item.state || 'Unknown');
              const platform = item.platform === 'Chrome MV3' && item.extension_version
                ? 'Chrome extension ' + item.extension_version : item.platform || 'Computer';
              pane.append(node('p', null, [platform, ...(item.capabilities || [])].join(' · ')));
              if (Number.isFinite(Date.parse(item.last_seen_at))) pane.append(node('p', null,
                'Last seen ' + new Date(item.last_seen_at).toLocaleString()));
              if (item.roots?.length) pane.append(node('p', null, 'Folders · ' + item.roots.join(', ')));
              if (item.state === 'offline') pane.append(node('p', null, item.platform === 'Chrome MV3'
                ? 'Open Chrome and check the Studio extension.'
                : 'Wake this computer and check that Companion is running.'));
              if(/^darwin /.test(item.platform||'')){
                const granted=item.capabilities?.includes('suite');
                pane.append(node('p',null, granted?(item.suite_ready?'PureStudio Suite connected':'Suite approved · update Companion, run node companion.cjs suite-enable, restart'):'PureStudio Suite not enabled'));
                pane.append(button(granted?'Revoke Suite access':'Allow Suite access','st-text-button',()=>confirm(
                  granted?'Revoke Suite access for this Mac?':'Allow this existing Mac to access PureStudio reports and consent-gated audits without changing its pairing?',
                  ()=>perform('device_suite_grant',{id:item.id,granted:!granted},granted?'Suite access revoked.':'Suite approved. Update Companion and run suite-enable.'),granted?'Revoke':'Allow')));
              }
              pane.append(button('Unpair', 'st-text-button', () => confirm('Unpair “' + item.name + '”?',
                () => perform('device_delete', { id: item.id, version: item.version }, 'Device unpaired.'), 'Unpair')));
            }
          } catch (error) {
            if (!alive()) return;
            loaded(list);
            list.append(node('p', null, error.message || 'Could not load devices. Refresh to try again.'));
          }
        }
        function showCode(target, result, hint) {
          say('');
          const code = node('div', 'st-device-code');
          code.setAttribute('role', 'status');
          code.append(node('strong', null, result.pairing_code), node('p', null, hint),
            node('p', null, 'Single use · Expires ' + new Date(result.expires_at).toLocaleTimeString()));
          target.replaceChildren(code);
        }
        const chrome = disclosure(setup, 'Chrome', 'Control tabs in your regular browser');
        const chromeActions = node('div', 'st-device-actions'), chromeCode = node('div');
        chromeActions.append(external('Install extension', '/studio-chrome-setup.html'),
          button('Pair Chrome', 'st-button st-primary', async () => {
            const result = await perform('device_pair_start', { name: 'PURE Studio · Chrome', allow_browser: true, allow_files: true });
            if (result && alive()) showCode(chromeCode, result, 'Enter this code in the Chrome extension.');
          }));
        chrome.append(node('p', null, 'Transfers require a locally selected file or download link.'), chromeActions, chromeCode);

        const companion = disclosure(setup, 'Companion', 'Files, shell commands and a separate browser');
        const form = node('form', 'st-form'), name = field(form, 'Computer name', 'name', 'My computer');
        name.required = true; name.maxLength = 100;
        const shell = toggle(form, 'Allow shell commands as your signed-in user', false);
        const browser = toggle(form, 'Allow a separate browser profile', false);
        const suite = toggle(form, 'Allow PureStudio Suite reports and audit operations', false);
        const pair = button('Create pairing code', 'st-button st-primary'), companionCode = node('div');
        pair.type = 'submit'; form.append(pair);
        companion.append(links, form, companionCode);
        form.oninput = () => companionCode.replaceChildren();
        form.onsubmit = async event => {
          event.preventDefault();
          if (!form.reportValidity()) return;
          const result = await perform('device_pair_start', {
            name: name.value.trim(), allow_files: true, allow_shell: shell.checked, allow_browser: browser.checked, allow_suite: suite.checked
          });
          if (!result || !alive()) return;
          showCode(companionCode, result, 'Set your work folder in the command, then run it on your computer.');
          companionCode.append(node('pre', 'st-setup-code', result.command), button('Copy command', 'st-button', async () => {
            try { await navigator.clipboard.writeText(result.command); say('Command copied.'); }
            catch { say('Select and copy the command above.'); }
          }));
        };
        void refreshDevices();
      }
    }
    return { load, open, reset, project, canRun, useProject, enabledConnections, prepareRun };
  };
})();
