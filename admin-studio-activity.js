(function (create) {
  'use strict';
  const activity = create();
  if (typeof module === 'object' && module.exports) module.exports = activity;
  if (typeof window === 'object') (window.PureStudioModules = window.PureStudioModules || {}).activity = activity;
})(function () {
  'use strict';

  // Activity copy is deliberately composed from a fixed vocabulary and verified
  // result counts. Provider prose, commands, IDs, paths and credentials are never
  // copied into it, including when replaying activity saved by older releases.
  const copy = Object.freeze({
    read_files: ['Reading files', 'Read files', 'read the selected files', 'Reading the selected files.', 'Read the selected files.'],
    edit_file: ['Editing a file', 'Finished editing', 'finish the file edit', 'Applying the requested file changes.', 'Finished the file edit.'],
    run_commands: ['Running commands', 'Ran commands', 'finish the commands', 'Running the commands for this task.', 'Finished running the commands.'],
    inspect_page: ['Checking a page', 'Checked a page', 'check the page', 'Checking the page for this task.', 'Checked the page.'],
    browser_action: ['Using the browser', 'Finished browser action', 'finish the browser action', 'Carrying out the requested browser step.', 'Finished the browser step.'],
    search: ['Searching', 'Searched', 'finish the search', 'Searching for the requested information.', 'Finished searching.'],
    connections: ['Checking connections', 'Checked connections', 'check connections', 'Checking which connected apps are available.', 'Checked the connected apps.'],
    tools: ['Checking available actions', 'Checked available actions', 'check available actions', 'Checking what the connected app can do.', 'Checked the available actions.'],
    create_file: ['Creating a file', 'Finished file creation', 'create the file', 'Preparing the requested file.', 'Finished the file creation request.'],
    generate_image: ['Creating an image', 'Finished image request', 'create the image', 'Creating the requested image.', 'Finished the image request.'],
    inspect_image: ['Reviewing an image', 'Reviewed an image', 'review the image', 'Reviewing the selected image.', 'Reviewed the selected image.'],
    analyze: ['Analyzing', 'Finished analysis', 'finish the analysis', 'Working through the information.', 'Finished this analysis step.'],
    read_records: ['Checking records', 'Checked records', 'check the records', 'Checking the requested records.', 'Checked the requested records.'],
    update_records: ['Updating records', 'Finished update request', 'finish the update', 'Applying the requested update.', 'Finished the update request.'],
    query_database: ['Running a database query', 'Finished database query', 'finish the database query', 'Running the requested database query.', 'The database query returned a response.'],
    inspect_deployment: ['Checking deployment', 'Checked deployment', 'check the deployment', 'Reading the deployment status and details.', 'The deployment check returned a response.'],
    update_deployment: ['Updating deployment', 'Finished deployment request', 'finish the deployment request', 'Submitting the requested deployment change.', 'The deployment request returned a response.'],
    schedule: ['Updating a scheduled task', 'Finished schedule update', 'update the scheduled task', 'Updating the requested scheduled task.', 'Finished the schedule update.'],
    memory: ['Saving a note', 'Saved a note', 'save the note', 'Saving the workspace note.', 'Saved the workspace note.'],
    computer: ['Checking computers', 'Checked computers', 'check available computers', 'Checking the available computers.', 'Checked the available computers.'],
    tool: ['Working on a step', 'Finished a step', 'finish this step', 'Carrying out this step.', 'Finished this step.']
  });
  const apps = Object.freeze({
    github:'GitHub', vercel:'Vercel', supabase:'Supabase', gmail:'Gmail', stripe:'Stripe', tavily:'Tavily',
    chrome:'Chrome', chromium:'the browser', venice:'Venice', openai:'OpenAI', terminal:'Terminal',
    'google-drive':'Google Drive', 'google-calendar':'Google Calendar', figma:'Figma', framer:'Framer',
    shopify:'Shopify', semrush:'Semrush', ahrefs:'Ahrefs', supermetrics:'Supermetrics',
    tinyfish:'TinyFish', higgsfield:'Higgsfield', 'pure-studio-admin':'PURE Studio Admin'
  });
  const activityPaths = {
    read_files: ['M14 2H6v20h14V8zM14 2v6h6M8 12h8M8 16h6'],
    edit_file: ['M12 3H3v18h18v-9M16 3a2 2 0 0 1 3 3l-9 9-4 1 1-4zM14 5l3 3'],
    run_commands: ['M3 4h18v16H3z', 'm7 8 4 4-4 4m7 0h3'],
    inspect_page: ['M3 4h18v16H3zM3 8h18M7 6h.01M10 6h.01M7 12h10v5H7zM10 12v5'],
    browser_action: ['M10 20H3V4h18v7M3 8h18M7 6h.01', 'm13 12 8 5-4 1-2 4z'],
    search: ['M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0M14.5 14.5 21 21'],
    connections: ['M9 3v5m6-5v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4'],
    tools: ['M14 6a5 5 0 0 0-6 6L3 17a3 3 0 0 0 4 4l5-5a5 5 0 0 0 6-6l-3 3-4-4z'],
    create_file: ['M14 2H6v20h14V8zM14 2v6h6M12 11v7m-3-3.5h6'],
    generate_image: ['M19 12v8H3V4h9M3 17l5-5 4 4 3-3 4 4', 'm18 2 1.5 3.5L23 7l-3.5 1.5L18 12l-1.5-3.5L13 7l3.5-1.5z'],
    inspect_image: ['M10 21H3V3h18v7M3 16l5-5 4 4M8 7h.01', 'M20 16a4 4 0 1 1-8 0 4 4 0 0 1 8 0m-1 3 3 3'],
    analyze: ['M4 3v17h17M8 14l4-5 4 3 5-7'],
    read_records: ['M20 6c0 2-3.6 3-8 3S4 8 4 6s3.6-3 8-3 8 1 8 3zM4 6v12c0 2 3.6 3 8 3s8-1 8-3V6M4 12c0 2 3.6 3 8 3s8-1 8-3'],
    update_records: ['M14 5H3v15h11M6 9h5M6 13h4M6 17h3', 'm18 3 3 3-9 9-4 1 1-4z'],
    query_database: ['M3 6c0-4 18-4 18 0s-18 4-18 0ZM3 6v12c0 4 18 4 18 0V6M3 12c0 4 18 4 18 0'],
    schedule: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2'],
    memory: ['M5 3h14v19l-7-4-7 4zM9 7h6M9 11h6'],
    computer: ['M3 3h18v13H3zM12 16v5M7 21h10'],
    tool: ['m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z'],
    completed: ['m5 12 4 4L19 6'], failed: ['m12 3 10 18H2zM12 9v5m0 3h.01'], waiting: ['M9 5v14M15 5v14'], cancelled: ['M5 5h14v14H5z']
  };
  function activityIcon(activity, className, document) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [name, value] of Object.entries({ class: className, viewBox: '0 0 24 24', width: '18', height: '18', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(name, value);
    for (const value of activityPaths[activity] || activityPaths.tool) { const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', value); svg.append(path); }
    return svg;
  }
  const nativeCopy = Object.freeze({
    capability_search: ['Searching a registry','Checked registry search','search the registry','Searching a public registry for a capability.'],
    capability_inspect: ['Checking compatibility','Reviewed a public listing','check compatibility','Reading public metadata and checking compatibility.'],
    capability_draft: ['Preparing a draft','Prepared an adapter draft','prepare the adapter','Checking a proposed offline adapter and its example.'],
    compute_catalog: ['Checking workers','Checked workers','check workers','Checking current worker availability.'],
    compute_run: ['Running a worker','Received worker result','run the worker','Waiting for the approved worker.'],
    compute_run_paid: ['Running on a GPU','Received GPU result','run the GPU task','Waiting for the approved GPU worker.'],
    delegate_work: ['Running specialists','Received specialist results','finish specialist tasks','Waiting for specialist results.'],
    list_orders: ['Checking orders', 'Checked orders', 'check orders', 'Reading the matching orders.'],
    order_details: ['Reading order details', 'Read order details', 'read the order details', 'Reading the selected order and its line items.'],
    list_inventory: ['Checking inventory', 'Checked inventory', 'check inventory', 'Reading current inventory and stock levels.'],
    business_overview: ['Checking the business overview', 'Checked the business overview', 'check the business overview', 'Reading the current business overview.'],
    customer_requests: ['Checking customer requests', 'Checked customer requests', 'check customer requests', 'Reading the requested customer records.'],
    stripe_balance: ['Checking the Stripe balance', 'Checked the Stripe balance', 'check the Stripe balance', 'Reading the Stripe account balance.']
  });
  const names = Object.freeze({
    list_connections: 'connections', find_connection_tools: 'tools', list_computers: 'computer',
    workspace_files: 'read_files', search_files: 'read_files', read_file: 'read_files', project_reference: 'read_files',
    reference_search: 'search', web_search: 'search', web_fetch: 'inspect_page',
    create_artifact: 'create_file', generate_image: 'generate_image', generate_image_paid: 'generate_image', inspect_image: 'inspect_image',
    calculate: 'analyze', delegate_analysis: 'analyze', remember: 'memory', schedule_task: 'schedule', cancel_scheduled_task: 'schedule',
    business_overview: 'read_records', list_orders: 'read_records', order_details: 'read_records', list_inventory: 'read_records', customer_requests: 'read_records', marketing_workspace: 'read_records', list_scheduled_tasks: 'read_records',
    stripe_account: 'read_records', stripe_balance: 'read_records', stripe_list: 'read_records', stripe_retrieve: 'read_records',
    inventory_command: 'update_records', update_request: 'update_records'
  });
  const numbers = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  const count = value => numbers[value] || String(value);
  const capital = value => value.charAt(0).toUpperCase() + value.slice(1);
  const own = (object, key) => object && typeof object === 'object' ? Object.getOwnPropertyDescriptor(object, key)?.value : undefined;
  const known = (object, key) => typeof key === 'string' && Object.hasOwn(object, key) ? object[key] : undefined;
  const kindFor = step => known(copy, own(step, 'activity')) ? own(step, 'activity') : known(names, own(step, 'name')) || 'tool';
  const appFor = step => known(apps, own(step, 'app'));
  const noun = (value, singular, plural = singular + 's') => count(value) + ' ' + (value === 1 ? singular : plural);
  const receipts = new WeakMap();

  function payload(step) {
    const content = own(step, 'content');
    if (own(step, 'truncated') === true || typeof content !== 'string' || content.length > 65536 || !content.trim()) return null;
    const cached = receipts.get(step);
    if (cached?.content === content) return cached.data;
    let data = null;
    try { const parsed = JSON.parse(content); if (parsed && typeof parsed === 'object') data = parsed; }
    catch { /* Unstructured receipts keep their existing fixed fallback copy. */ }
    // The same receipt appears in progress, the status line and expanded details.
    // Cache only its parse, keyed by object and exact content; replaced steps are
    // reclaimed with their run, and a changed/truncated receipt is never reused.
    receipts.set(step, { content, data }); return data;
  }

  function errorOf(step, data) {
    const direct = own(step, 'error');
    if (direct) return direct;
    const name = own(step, 'name');
    // These names have explicit, known response contracts. A JSON file or search
    // hit containing an "error" field must never turn a successful read red.
    const native = ['list_connections', 'find_connection_tools', 'inventory_command', 'update_request', 'schedule_task', 'cancel_scheduled_task', 'generate_image', 'generate_image_paid', 'computer_action'];
    if (native.includes(name) && own(data, 'error')) return own(data, 'error');
    if (name === 'computer_action' && (own(data, 'stopped') === true || Number.isInteger(own(data, 'exit_code')) && own(data, 'exit_code') !== 0)) return { code: 'COMMAND_FAILED' };
    if (name === 'call_connection_tool' && own(data, 'isError') === true) return { code: 'TOOL_REPORTED_ERROR' };
    return null;
  }

  // Translate recognized diagnostic markers to fixed copy. Never echo shell
  // output: even a single line can contain credentials or customer data.
  function commandDescription(data, failed) {
    if (own(data, 'stopped') === true) return 'The computer stopped the command before it could report a successful exit.';
    const exit = own(data, 'exit_code'), output = own(data, 'output');
    const code = Number.isInteger(exit) && exit >= 0 && exit <= 255 ? exit : null;
    if (failed) {
      const hint = typeof output === 'string' ? [
        [/\bcommand not found\b/i, 'The shell reported that a command was unavailable.'],
        [/\bpermission denied\b/i, 'The output reported a permission denial.'],
        [/\bno such file or directory\b/i, 'The output reported a missing file or directory.'],
        [/\b(?:ENOTFOUND|EAI_AGAIN|could not resolve host)\b/i, 'The output reported a hostname lookup failure.'],
        [/^fatal: not a git repository/m, 'Git did not find a repository in the working directory.']
      ].find(([pattern]) => pattern.test(output))?.[1] : null;
      return (code !== null && code !== 0 ? 'Exit code ' + code + '. ' : '') + (hint || 'No specific failure reason was recorded.');
    }
    if (code === 0) {
      const tests = typeof output === 'string' && output.match(/^ℹ pass (\d{1,6})\s*$/m);
      if (tests && /^ℹ fail 0\s*$/m.test(output)) return 'The test runner reported ' + noun(Number(tests[1]), 'passing test') + ' and no failures.';
      return 'Exited with code 0. ' + (typeof output !== 'string' ? 'No output was recorded.' : output.trim() ? 'The command returned output, but no specific outcome could be summarized.' : 'The command produced no output.');
    }
    return 'The computer returned a result, but no exit code or verifiable outcome was recorded.';
  }

  function errorDescription(error, step, kind, data) {
    const code = typeof error === 'string' ? error : own(error, 'code');
    if (['CONNECTION_AUTH_REQUIRED', 'PROVIDER_AUTH', 'CONNECTION_NOT_ENABLED'].includes(code)) return 'Reconnect the app to continue this step.';
    if (['TOOL_NOT_ALLOWED', 'ACCESS_DENIED', 'PROVIDER_ACCESS'].includes(code)) return 'The connected account does not allow this action.';
    if (['TOOL_TIMEOUT', 'PROVIDER_TIMEOUT'].includes(code)) return 'This step took too long and did not finish.';
    if (['PROVIDER_RATE_LIMITED', 'RATE_LIMITED'].includes(code)) return 'The service is busy. Try this step again shortly.';
    if (kind === 'run_commands' && own(step, 'name') === 'computer_action') return commandDescription(data, true);
    const app = appFor(step);
    return (app ? app + ' did not confirm a result.' : 'No result was confirmed.') + ' No specific failure reason was recorded.';
  }

  function connectionsDescription(data) {
    const rows = Array.isArray(data) ? data : own(data, 'connections');
    if (!Array.isArray(rows) || rows.length > 100 || !rows.every(row => typeof own(row, 'id') === 'string' && ['connected', 'needs_authorization', 'error', 'unavailable'].includes(own(row, 'state')))) return null;
    if (!rows.length) return 'No apps are enabled for this task.';
    const attention = rows.filter(row => own(row, 'state') !== 'connected').length;
    const viewing = rows.filter(row => own(row, 'state') === 'connected' && own(row, 'allow_writes') === false).length;
    const base = attention ? 'Checked ' + noun(rows.length, 'app') + '.' : 'Checked the ' + noun(rows.length, 'connected app') + '.';
    if (attention) return base + ' ' + capital(count(attention)) + (attention === 1 ? ' needs' : ' need') + ' attention in Plugins.';
    if (viewing) return base + ' ' + capital(count(viewing)) + (viewing === 1 ? ' currently allows' : ' currently allow') + ' viewing only.';
    return base;
  }

  function completedDescription(step, kind, data, words) {
    const name = own(step, 'name'), app = appFor(step);
    if (kind === 'run_commands' && name === 'computer_action') return commandDescription(data, false);
    if (kind === 'connections') return connectionsDescription(data) || 'No verified connection count was recorded.';
    if (kind === 'tools' && Array.isArray(own(data, 'tools'))) {
      const total = own(data, 'total'), rows = own(data, 'tools');
      const size = Number.isSafeInteger(total) && total >= rows.length && total <= 10000 ? total : rows.length;
      return size ? 'Found ' + noun(size, 'available action') + (app ? ' in ' + app : '') + '.' : 'No matching actions were available' + (app ? ' in ' + app : '') + '.';
    }
    if (name === 'capability_search' && Array.isArray(own(data,'results'))) {
      const groups=own(data,'results');
      if(groups.length!==1 || own(groups[0],'status')!=='checked' || !Array.isArray(own(groups[0],'items')))return 'The registry did not confirm a result.';
      const found=own(groups[0],'items').length;
      return found?'Found '+noun(found,'public listing')+'. No software was installed.':'The registry returned no matches.';
    }
    if (name === 'capability_inspect' && own(data,'untrusted')===true)
      return own(data,'state')==='candidate'?'The listing passed preliminary checks. Offline testing is still required.':'Review the public listing before using this capability.';
    if (name === 'capability_draft' && own(data,'state')==='draft')return 'Prepared a draft for review. No software was installed or activated.';
    if (name === 'compute_catalog' && Array.isArray(own(data,'profiles'))) {
      const ready=own(data,'profiles').filter(p=>own(p,'state')==='ready').length;
      return ready?'Found '+noun(ready,'ready worker profile')+'.':'No matching worker profiles are ready.';
    }
    if (name === 'knowledge_search' && Array.isArray(own(data,'matches')))return 'Found '+noun(own(data,'matches').length,'knowledge entry','knowledge entries')+'.';
    if (name === 'delegate_work' && own(data,'state')==='completed' && Number.isInteger(own(data,'total')) &&
      own(data,'total')===own(data,'completed') && own(data,'total')>=2 && own(data,'total')<=6)
      return 'Completed '+noun(own(data,'total'),'specialist task')+'.';
    if (['compute_run','compute_run_paid'].includes(name) && own(data,'state')==='completed' && Array.isArray(own(data,'artifact_ids'))) {
      const files=own(data,'artifact_ids').length;
      return files?'The worker returned '+noun(files,'verified file')+'.':'The worker returned a completed job receipt.';
    }
    if (kind === 'search' && Array.isArray(own(data, 'results'))) {
      const size = own(data, 'results').length;
      return size ? 'Returned ' + noun(size, 'search result') + '.' : 'No matching results were returned.';
    }
    if (name === 'workspace_files' && Array.isArray(data)) return data.length ? 'Found ' + noun(data.length, 'file') + ' in the workspace.' : 'No files were found in the workspace.';
    if (name === 'read_file' && own(data, 'file')) {
      if (own(data, 'text') === '') return 'Opened the file; no readable text was available.';
      if (typeof own(data, 'text') === 'string') return own(data, 'next_offset') !== null && own(data, 'next_offset') !== undefined || own(data, 'offset') > 0 ? 'Read part of the selected file.' : 'Read the selected file.';
    }
    if (kind === 'update_records' && own(data, 'changed') === false) return 'The service reported no changes.';
    if (name === 'create_artifact' && own(data, 'created') === true && own(data, 'file')) return 'Created the file for this conversation.';
    if (name === 'cancel_scheduled_task' && own(data, 'deleted') === true) return 'Removed the scheduled task.';
    if (name === 'schedule_task' && own(data, 'background_ready') === false) return 'Saved the schedule. Background execution still needs setup.';
    if (name === 'list_computers' && Array.isArray(data)) return data.length ? 'Found ' + noun(data.length, 'paired computer') + '.' : 'No computers are paired yet.';
    if (name === 'list_orders' && Array.isArray(own(data, 'orders'))) {
      const rows = own(data, 'orders'), total = own(own(data, 'pagination'), 'total');
      return rows.length ? 'Retrieved ' + noun(rows.length, 'order') + (Number.isSafeInteger(total) && total > rows.length ? ' from ' + count(total) + ' matching orders' : '') + '.' : 'No orders matched the requested filters.';
    }
    if (name === 'list_inventory' && Array.isArray(own(data, 'items'))) {
      const rows = own(data, 'items'), total = own(data, 'total_matches');
      return rows.length ? 'Retrieved ' + noun(rows.length, 'inventory item') + (Number.isSafeInteger(total) && total > rows.length ? ' from ' + count(total) + ' matching items' : '') + '.' : 'No inventory items matched the requested filters.';
    }
    if (name === 'computer_action' && own(data, 'written') === true) return 'Saved the requested file changes.';
    if (name === 'call_connection_tool' && app === 'Vercel') {
      const rows = own(data, 'content');
      let record = own(data, 'structuredContent');
      if (!record && Array.isArray(rows) && rows.length === 1 && own(rows[0], 'type') === 'text' && typeof own(rows[0], 'text') === 'string') {
        try { record = JSON.parse(own(rows[0], 'text')); } catch { /* Connector did not return structured details. */ }
      }
      const deployment = own(own(record, 'result'), 'deployment');
      const deploymentState = own(deployment, 'readyState');
      if (['READY', 'BUILDING', 'QUEUED', 'ERROR', 'CANCELED'].includes(deploymentState)) {
        const state = { READY: 'ready', BUILDING: 'still building', QUEUED: 'queued', ERROR: 'failed', CANCELED: 'canceled' }[deploymentState];
        return 'Vercel reported that the ' + (own(deployment, 'target') === 'production' ? 'production ' : '') + 'deployment was ' + state + '.';
      }
    }
    return (app ? app + ' returned a response.' : 'The tool returned a response.') + ' No specific outcome could be verified from the saved details.';
  }

  function present(step = {}, suppliedState) {
    const kind = kindFor(step), words = known(nativeCopy, own(step, 'name')) || copy[kind], data = payload(step), error = errorOf(step, data);
    const requested = typeof suppliedState === 'string' ? suppliedState : own(suppliedState, 'state') || own(step, 'status');
    let status = ['running', 'completed', 'failed', 'cancelled', 'waiting', 'stopped', 'queued', 'starting'].includes(requested) ? requested : 'waiting';
    if (error && status === 'completed') status = 'failed';
    if (status === 'failed') return { kind, status, label: 'Could not ' + words[2], description: errorDescription(error, step, kind, data) };
    if (['cancelled', 'stopped'].includes(status)) return { kind, status: 'cancelled', label: 'Stopped this step', description: 'Stopped before this step finished.' };
    if (['waiting', 'queued', 'starting'].includes(status)) {
      const meta = own(suppliedState, 'meta');
      if (meta === 'Interrupted') return { kind, status: 'waiting', label: 'Step interrupted', description: 'This step ended before a result was confirmed.' };
      if (meta === 'Stopping') return { kind, status: 'waiting', label: 'Stopping this step', description: 'Waiting for this step to stop.' };
      if (meta === 'Reconnecting') return { kind, status: 'waiting', label: 'Waiting for the computer to reconnect', description: 'The connected computer is offline. This step will resume when it reconnects.' };
      if (meta === 'Device queued') return { kind, status: 'waiting', label: 'Queued for ' + (appFor(step) || 'the computer'), description: 'This step is queued on the connected computer and will start automatically.' };
      if (meta === 'Paused') return { kind, status: 'waiting', label: 'Paused while ' + words[0].toLowerCase(), description: 'This step is paused and can continue when the task resumes.' };
      return { kind, status: 'waiting', label: 'Waiting to ' + words[2], description: 'This step is waiting to continue.' };
    }
    if (status === 'running') return { kind, status, label: words[0], description: words[3] };
    let label = words[1];
    if (kind === 'update_records' && own(data, 'changed') === false) label = 'Checked the update';
    if (own(step, 'name') === 'create_artifact' && own(data, 'created') === true && own(data, 'file')) label = 'Created a file';
    if (own(step, 'name') === 'cancel_scheduled_task' && own(data, 'deleted') === true) label = 'Removed a scheduled task';
    const description = completedDescription(step, kind, data, words);
    return { kind, status, label, description };
  }
  function summary(step, status) {
    const value = present(step, status), app = appFor(step);
    if (value.status === 'running') return value.label + (app ? ' in ' + app : '') + '.';
    if (/No specific outcome could be verified|No verified connection count/.test(value.description)) return value.label + (app ? ' in ' + app : '') + '.';
    return value.description;
  }
  const stageLabels = {
    starting:'Starting worker', validating:'Checking inputs', downloading:'Downloading', loading:'Loading',
    running:'Running', rendering:'Rendering', encoding:'Encoding', checking:'Verifying',
    uploading:'Uploading', cleanup:'Cleaning up', stopping:'Stopping'
  };
  function workerStatus(run) {
    const live=run?.worker_activity;
    if(run?.status!=='waiting'||run?.wait_reason!=='awaiting_tool'||run?.cancel_requested||
        !live?.step_id||run.device_wait?.step_id&&run.device_wait.step_id!==live.step_id)return '';
    const step=run.steps?.find(s=>s.id===live.step_id&&s.status==='running');
    const items=live.items;
    if(!step||!['compute_run','compute_run_paid','delegate_work'].includes(step.name)||
      !Array.isArray(items)||!items.length||items.length>6||(step.name==='delegate_work')!==(items.length>1))return '';
    const states=['queued','pending','claimed','running','completed','failed','skipped','unresponsive','uncertain','cancelled','verifying'];
    if(items.some(x=>!states.includes(x?.state)))return '';
    const tally=state=>items.filter(x=>x.state===state).length;
    const running=items.filter(x=>x.state==='running');
    const first=running[0];
    const progress=first&&known(stageLabels,first.stage);
    const percent=progress&&Number.isInteger(first.percent)&&first.percent>=0&&first.percent<=100?' '+first.percent+'%':'';
    let label='';
    if(tally('unresponsive'))label='Worker heartbeat overdue';
    else if(running.length>1)label=running.length+' running';
    else if(first)label=(progress||'Worker running')+percent;
    else if(tally('verifying'))label='Verifying result';
    else if(tally('claimed'))label='Worker starting';
    else if(tally('queued'))label='Queued';
    else if(tally('failed')||tally('uncertain'))label='Needs review';
    else if(tally('pending'))label='Waiting';
    return items.length===1?label:[tally('completed')+' of '+items.length+' done',label].filter(Boolean).join(' · ');
  }
  function activityCount(steps){
    if(steps.length===1&&steps[0].name==='delegate_work'){
      const result=payload(steps[0]);
      if(Number.isInteger(result?.total)&&result.total>=2&&result.total<=6&&
         Array.isArray(result.tasks)&&result.tasks.length===result.total)return result.total+' tasks';
    }
    return steps.length+(steps.length===1?' step':' steps');
  }
  // Only predefined operations describe live work. The past-tense labels are
  // deliberately neutral about the final effect of a remote action.
  const operations = {
    run_command:['Running a terminal command','Terminal command','run_commands'],
    command_start:['Starting a background command','Background command','run_commands'],
    command_check:['Checking a background command','Command progress','run_commands'], command_stop:['Stopping a background command','Command stop','run_commands'],
    list_files:['Listing files','Listed files','read_files'], read_file:['Reading a file','File read','read_files'],
    write_file:['Writing a file','File write','edit_file'],
    browser_open:['Opening a tab','Tab navigation'], browser_start:['Starting a browser','Browser session'],
    browser_snapshot:['Reading the page','Page snapshot'], browser_accessibility:['Inspecting page controls','Page controls'],
    browser_click:['Clicking a page control','Page click'], browser_choose:['Choosing an option','Option selection'],
    browser_fill:['Filling a field','Field entry'], browser_key:['Sending a key','Key input'],
    browser_screenshot:['Capturing the page','Page capture'], browser_scroll:['Scrolling the page','Page scroll'],
    browser_tabs:['Checking open tabs','Tab list'], browser_select:['Switching tabs','Tab selection'],
    browser_back:['Going back','Back navigation'], browser_close:['Closing a tab','Tab closure'],
    browser_upload:['Uploading a file','File upload'], browser_download:['Downloading a file','File download']
  };
  const titles = {
    current_time:['Checking the time','Checked the time','schedule'], calculate:['Calculating','Calculation','analyze'],
    list_computers:['Checking paired devices','Checked paired devices','computer'],
    list_connections:['Checking enabled plugins','Checked enabled plugins','connections'],
    find_connection_tools:['Finding available actions','Available actions','tools'],
    call_connection_tool:['Using a plugin','Plugin request','tools'],
    computer_action:['Using the computer','Computer action','computer'],
    browser_action:['Using the browser','Browser action','browser_action'],
    web_search:['Searching the web','Web search','search'], reference_search:['Searching Wikipedia','Wikipedia search','search'],
    search_files:['Searching files','File search','read_files'], web_fetch:['Reading a web page','Web page','inspect_page']
  };
  function line(step, state) {
    const {label, kind, status} = present(step, state);
    const name = own(step, 'name'), app = appFor(step) ? own(step, 'app') : undefined;
    const service = appFor(step);
    const op = ['computer_action','browser_action'].includes(name) && known(operations, own(step,'operation'));
    const specific = op || (kind === 'tool' || kind === 'computer' || !['computer_action','call_connection_tool'].includes(name)) && known(titles, name);
    const icon = op ? op[2] || 'browser_action' : specific?.[2] || kind;
    let text = label;
    if (status === 'running' || status === 'completed') {
      const live = status === 'running';
      if (specific) text = specific[live ? 0 : 1];
      if (service && name === 'call_connection_tool' && kind === 'tool') text = live ? 'Using ' + service : service + ' request';
      else if (service && !['terminal','chromium'].includes(app) && !text.includes(service)) {
        if (kind === 'browser_action' && !op) text = live ? 'Using ' + service : service + ' action';
        else text += ' in ' + service;
      }
    }
    return {label:text, kind:icon, app, status};
  }
  function icon(row, document) {
    const logo = known(apps,row.app) && typeof window === 'object' && window.PureStudioModules?.apps?.icon(row.app);
    return logo || activityIcon(known(activityPaths,row.kind) ? row.kind : 'tool','st-activity-icon',document);
  }
  function deviceUpdate({macOnline,chromeOnline,totalDevices}) {
    if (!Number.isSafeInteger(totalDevices) || totalDevices < 0 || totalDevices > 100) return '';
    if (!totalDevices) return 'I found no paired devices.';
    if (totalDevices >= 2 && macOnline === true && chromeOnline === true) return 'Your Mac and Chrome both reported online.';
    if (chromeOnline === true) return 'The paired Chrome extension reported online.';
    if (macOnline === true) return 'Your Mac reported online.';
    return '';
  }
  function milestone(step) {
    if (!step || own(step,'status') !== 'completed') return '';
    const data = payload(step), name = own(step,'name');
    if (!data || errorOf(step,data)) return '';
    if (name === 'list_computers' && Array.isArray(data)) {
      const online = data.filter(item => own(item,'state') === 'online');
      return deviceUpdate({totalDevices:data.length, macOnline:online.some(item => /^darwin /i.test(own(item,'platform'))),
        chromeOnline:online.some(item => own(item,'platform') === 'Chrome MV3' && own(item,'transport') === 'chrome_extension')});
    }
    if (name === 'list_connections') return connectionsDescription(data) || '';
    if (name === 'find_connection_tools' && Array.isArray(own(data,'tools')) ||
        ['web_search','reference_search'].includes(name) && Array.isArray(own(data,'results')) ||
        name === 'list_inventory' && Array.isArray(own(data,'items')) ||
        name === 'list_orders' && Array.isArray(own(data,'orders'))) return present(step).description;
    if (name === 'computer_action' && kindFor(step) === 'run_commands' && own(data,'exit_code') === 0) {
      const outcome = commandDescription(data, false);
      if (outcome.startsWith('The test runner')) return outcome;
    }
    return '';
  }
  return Object.freeze({ present, summary, line, icon, deviceUpdate, milestone, workerStatus, activityCount, describe: (step, status) => present(step, status).description, label: (step, status) => present(step, status).label });
});
