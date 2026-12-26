// The Instagram assistant: is it on and healthy, who is it talking with, who
// needs a person, and what it may say. Loaded before admin-marketing.js.
window.MoleculeAssistant = {mount(ctx) {
  'use strict';
  const {$, elem, clean, fmt, uid, endpoint} = ctx, root = $('mk-dm-root');
  const LIMIT = 1000, POLL = 30000, OPEN = ['qualifying', 'qualified', 'link_sent'];
  const SOURCE = {message: 'Asked about the program', invitation: 'Answered an invitation', keyword: 'Start word', comment: 'Comment', story: 'Story reply', ad: 'Ad', link: 'Start link', owner: 'Started by you'};
  const EVENT = {started: 'Chat started', answered: 'Answered', nudged: 'Reminder sent', followed_up: 'You sent a follow-up', asked: 'Asked a question', link_sent: 'Join link sent', link_opened: 'Opened the join link', joined: 'Joined', media_sent: 'File sent', handed_over: 'Left for you', taken_over: 'You took over', resumed: 'Assistant took over', not_a_fit: 'Not a fit', stopped: 'Stopped', failed: 'Message failed'};
  const TYPES = {png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', pdf: 'application/pdf'};
  let board = null, chat = null, chosen = '', shown = 'needs_you', busy = false, faulty = false, server = {}, timer = 0, rehearsal = {messages: [], person: {}}, files = [], typed = {};
  const rules = () => ({keywords: ['affiliate', 'partner', 'collab'], start_invited: true, start_ads: false, start_comments: false, qualify: [], link_after: 1, objections: '', nudges: [3, 20], followups: [3, 6], files: [], alerts: true, autopilot: false, ...(ctx.data().outreach || {})});
  const add = (parent, ...children) => { parent.append(...children); return parent; };
  const button = (label, action, outline = true) => { const el = elem('button', label, 'mk-button' + (outline ? ' mk-outline' : '')); el.type = 'button'; el.addEventListener('click', action); return el; };
  const field = (label, control, wide) => add(elem('label', label, wide ? 'mk-wide' : ''), control);
  const input = (tag, more) => Object.assign(elem(tag), more);
  const check = (label, help) => { const box = input('input', {type: 'checkbox'}), row = elem('label', undefined, 'mk-out-check'), text = elem('span', label); if (help) text.append(elem('small', help, 'mk-muted')); row.append(box, text); return {box, row}; };
  const card = title => add(elem('div', undefined, 'mk-card'), elem('h2', title));
  const more = title => { const el = elem('details', undefined, 'mk-card mk-out-more'); el.append(elem('summary', title)); return el; };
  const when = value => value ? new Date(value).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'}) : 'never';
  const name = person => person.username ? '@' + person.username : person.name || 'Instagram user';
  const waits = person => person.stage === 'needs_you' || Boolean(person.draft);
  // The server says whether it is on. Until its first answer, the saved setting stands in.
  const on = () => board ? board.on === true : rules().autopilot === true;

  // The page, built once.
  const state = elem('p', undefined, 'mk-dm-state'), toggle = button('Turn on', () => void run(switchOn), false), test = button('Check connection', () => void run(connection)), link = button('Connect Instagram', () => void run(connect), false), status = elem('p', undefined, 'mk-out-status'), checks = elem('ul', undefined, 'mk-dm-checks');
  status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); checks.hidden = true;
  const numbers = elem('dl', undefined, 'mk-out-numbers mk-dm-numbers'), filters = elem('div', undefined, 'mk-dm-filters'), list = elem('div', undefined, 'mk-email-threads'), detail = elem('div', undefined, 'mk-dm-chat');
  filters.setAttribute('role', 'group'); filters.setAttribute('aria-label', 'Show chats');
  const chats = add(card('Chats'), filters, add(elem('div', undefined, 'mk-email-layout'), list, detail));
  const account = more('Instagram account'), accountName = elem('p'), callback = elem('code', '', 'mk-ig-code'), webhook = elem('code', '', 'mk-ig-code'), leave = button('Disconnect', () => void run(disconnect)), metaApp = elem('a', 'Open the Meta app');
  metaApp.href = 'https://developers.facebook.com/apps/2526228261196996/dashboard/'; metaApp.target = '_blank'; metaApp.rel = 'noopener noreferrer';
  account.append(accountName, elem('p', 'If Meta says that a web address is not allowed, add this one to the Meta app, under Facebook Login, as a valid OAuth redirect:', 'mk-muted'), callback, elem('p', 'Meta reports new messages to:', 'mk-muted'), webhook, add(elem('div', undefined, 'mk-out-actions'), leave, metaApp));
  const results = more('Where people stop'), resultBody = elem('div'); results.append(resultBody);
  const trial = more('Try it yourself'), trialLog = elem('div', undefined, 'mk-dm-log'), trialText = input('textarea', {rows: 2, maxLength: LIMIT, placeholder: 'Write as someone who messages you…'}), trialNote = elem('p', undefined, 'mk-muted'), trialForm = elem('form');
  const trialSend = input('button', {type: 'submit', textContent: 'Send as them', className: 'mk-button'});
  trialNote.setAttribute('role', 'status'); trialForm.append(field('Your message', trialText), add(elem('div', undefined, 'mk-out-actions'), trialSend, button('Start over', () => { rehearsal = {messages: [], person: {}}; trialNote.textContent = ''; drawTrial(); })), trialNote);
  trial.append(elem('p', 'You play the other person. It answers with the same rules, and nothing is sent or saved.', 'mk-muted'), trialLog, trialForm);

  const set = more('What it does and says'), form = elem('form'), saved = elem('span', undefined, 'mk-muted'); saved.setAttribute('role', 'status');
  const words = input('input', {maxLength: 300, autocomplete: 'off'}), invited = check('Answer people who reply to an invitation you sent'), ads = check('Answer everyone who writes from an Instagram ad'), comments = check('Send one private message to people who comment a start word', 'Needs the comment permission from Meta. “Check connection” shows if you have it.');
  const questions = input('textarea', {rows: 4, maxLength: 1000}), after = input('input', {type: 'number', min: 0, max: 5}), objections = input('textarea', {rows: 4, maxLength: 2000, placeholder: 'One per line. e.g. If they say it sounds like a scam: joining is free and payouts show in the dashboard.'});
  const nudges = input('input', {maxLength: 40, autocomplete: 'off'}), followups = input('input', {maxLength: 40, autocomplete: 'off'}), alerts = check('Email me when someone needs a person');
  const fileList = elem('div'), fileName = input('input', {maxLength: 80, placeholder: 'e.g. How payouts work'}), fileWhen = input('input', {maxLength: 200, placeholder: 'e.g. They ask how or when they get paid'}), filePick = input('input', {type: 'file', accept: Object.keys(TYPES).map(end => '.' + end).join(',')}), fileNote = elem('p', undefined, 'mk-muted'), startLink = elem('p', undefined, 'mk-muted');
  fileNote.setAttribute('role', 'status');
  form.append(add(elem('div', undefined, 'mk-form-grid'), field('Start words, separated by commas', words, true)), startLink, invited.row, ads.row, comments.row,
    add(elem('div', undefined, 'mk-form-grid'), field('What it asks, one question per line (5 at most)', questions, true), field('Answers it needs before it gives the join link', after), field('How to answer doubts (optional)', objections, true),
      field('Reminders, hours after their last message', nudges), field('Later follow-ups, days after their last message', followups)),
    elem('p', 'Instagram lets an app write for 24 hours after someone’s last message, so reminders go out by themselves within that time. Later follow-ups are written for you, and you send them.', 'mk-muted'), alerts.row,
    elem('h3', 'Files it may send'), fileList, add(elem('div', undefined, 'mk-form-grid'), field('Name', fileName), field('Send it when', fileWhen), field('Voice note, video, picture or PDF', filePick, true)),
    add(elem('div', undefined, 'mk-out-actions'), button('Add file', () => void run(addFile))), fileNote, elem('p', 'Files are public to anyone who has the link. Pictures can be 8 MB, everything else 25 MB.', 'mk-muted'),
    add(elem('div', undefined, 'mk-out-actions'), input('button', {type: 'submit', textContent: 'Save', className: 'mk-button'}), saved));
  set.append(form);
  root.append(add(elem('div', undefined, 'mk-card mk-dm-top'), state, add(elem('div', undefined, 'mk-out-actions'), link, toggle, test)), status, checks, numbers, chats, results, trial, set, account);

  const say = (text, error = false) => { status.textContent = text || ''; status.classList.toggle('is-error', error); };
  const visible = () => $('mk-panel-assistant').open && !document.hidden;
  async function run(task) {
    if (busy) return; busy = true; controls();
    try { await task(); } catch (error) { say(error.message, true); } finally { busy = false; controls(); }
  }
  function controls() { for (const el of [toggle, test, link, leave, trialSend]) el.disabled = busy; for (const el of detail.querySelectorAll('button,select')) el.disabled = busy || el.dataset.off === 'yes'; toggle.disabled = busy || !on() && !board?.connected; test.disabled = leave.disabled = busy || !board?.connected; }

  async function load() {
    const epoch = ctx.epoch(), next = await endpoint({action: 'assistant_board'}); if (epoch !== ctx.epoch()) return;
    board = next; if (shown === 'needs_you' && !board.people.some(waits)) shown = 'all'; draw();
    if (chosen) await openChat(chosen, true);
  }
  function soon() { clearTimeout(timer); timer = setTimeout(async () => { if (visible() && !busy) await load().catch(() => {}); if ($('mk-panel-assistant').open) soon(); }, POLL); }
  async function store(change) {
    const kept = () => Object.entries(change).every(([name, value]) => JSON.stringify(rules()[name]) === JSON.stringify(value));
    try {
      // A second round, for when another device's settings came in with the save and took one of these back.
      for (let round = 0; ; round++) {
        ctx.data().outreach = {...rules(), ...change}; if (!ctx.save()) throw Error('These settings could not be saved.');
        await ctx.flush(); if (kept()) return; if (round) throw Error('These settings could not be saved.');
      }
    } catch (error) {
      // Not saved, so the page goes back to what the server still has. A switch that never happened must not show, or happen later.
      const was = ctx.saved()?.outreach || {}, now = {...ctx.data().outreach};
      for (const name of Object.keys(change)) if (name in was) now[name] = was[name]; else delete now[name];
      ctx.data().outreach = now; ctx.save(); throw error;
    }
  }
  async function switchOn() {
    if (on()) { await store({autopilot: false}); if (board) board.on = false; say('The assistant is off. It answers nobody.'); return draw(); }
    if (ctx.engine().available !== true) throw Error(ctx.engine().reason || 'Connect Venice AI in Studio first.');
    const result = await endpoint({action: 'assistant_connection'}); drawChecks(result); draw();
    if (!result.login || !result.reads_messages || !result.subscribed.includes('messages')) throw Error('Instagram is not ready yet. See the list below.');
    if (!confirm('Turn it on? From now on it answers people who write to @' + result.username + ' about the affiliate program. It says that it is automated, and stops in a chat when you write there.')) return;
    await store({autopilot: true}); say('The assistant is on. It answers one to two minutes after a message.'); await load();
  }
  // Meta's own page asks for the sign-in, then sends the owner back here.
  async function connect() { const result = await endpoint({action: 'instagram_connect'}); if (!result.authorization_url) throw Error('Meta’s sign-in page could not be opened. Try again.'); say('Opening Meta…'); window.open(result.authorization_url, '_self'); }
  async function disconnect() {
    if (!board?.connected) return;
    if (!confirm('Disconnect @' + board.username + '? This removes the Instagram sign-in, so the assistant answers nobody, and it deletes the messages saved from this account. The people and notes in the assistant are kept.')) return;
    await endpoint({action: 'instagram_disconnect'}); checks.hidden = true; faulty = false; chosen = ''; chat = null; say('Instagram is disconnected.'); await load();
  }
  const BACK = {connected_webhook_pending: 'Instagram is connected, but Meta does not report new messages yet. The list below shows what is missing.', denied: 'Meta sent you back without connecting. Start again and allow everything it asks for.', expired: 'That sign-in is no longer valid. Start again and finish within ten minutes.', unavailable: 'The connection could not be saved just now. Try again in a few minutes.',
    wrong_account: 'You signed in, but no Instagram account was shared. Start again and tick the business that owns it, then the Instagram account itself.',
    choose_one: 'You shared more than one Instagram account. Start again and tick only the store’s account.'};
  async function connection() { say('Asking Instagram…'); drawChecks(await endpoint({action: 'assistant_connection'})); say(''); await load(); }
  function drawChecks(result) {
    const needed = ['instagram_manage_messages', ...(rules().start_comments ? ['instagram_manage_comments'] : [])], missing = result.permissions?.length ? needed.filter(row => !result.permissions.includes(row)) : [];
    const rows = [[result.login, 'Signed in' + (result.username ? ' as @' + result.username : ''), result.error || 'Instagram signed us out. Choose “Connect again”.'], [result.reads_messages, 'Can read messages', 'Cannot read messages. In the Instagram app, allow access to messages for connected tools, then connect again.'],
      [result.subscribed.includes('messages'), 'New messages arrive right away', 'New messages do not arrive right away. Choose “Connect again”.'],
      ...(rules().start_comments ? [[result.subscribed.includes('comments'), 'New comments arrive', 'Comments do not arrive. Meta has not given this app the comment permission.']] : []), ...(missing.length ? [[false, '', 'Not allowed by Meta: ' + missing.join(', ')]] : [])];
    // Only a new sign-in can add a permission, so a missing one for messages shows “Connect again” too.
    faulty = !result.login || !result.reads_messages || !result.subscribed.includes('messages') || missing.includes('instagram_manage_messages'); checks.hidden = false; checks.replaceChildren(...rows.map(([fine, yes, no]) => elem('li', fine ? yes : no, fine ? 'is-ok' : 'is-bad')));
  }

  function draw() {
    const helper = board?.health || {}, days = Math.ceil((Date.parse(helper.token_expires_at || '') - Date.now()) / 86400000);
    const lost = Boolean(board?.connected && (helper.reconnect || faulty || days <= 10)); link.hidden = !board || board.connected && !lost; link.textContent = board?.connected ? 'Connect again' : 'Connect Instagram';
    const known = ctx.instagram?.() || {}; accountName.textContent = board?.connected ? 'Connected as @' + board.username + '.' : 'No account is connected.'; callback.textContent = known.callback_url || 'Not known'; webhook.textContent = known.webhook_url || 'Not known'; leave.hidden = !board?.connected;
    state.replaceChildren(elem('strong', !board ? 'Checking…' : !board.connected ? 'Instagram is not connected' : on() ? 'On for @' + board.username : 'Off'),
      elem('span', !board ? '' : !board.connected ? 'Connect the store’s account to let the assistant read and answer messages.' : helper.error ? helper.error : !on() ? 'It answers nobody until you turn it on.' : helper.last_run_at || helper.last_sync_at ? 'Last checked ' + when(helper.last_sync_at || helper.last_run_at) + '. Last message ' + when(helper.last_message_at) + '.' : 'It starts within a minute.'));
    if (board?.connected && days <= 10) state.append(elem('span', days > 0 ? 'The Instagram login ends in ' + days + (days === 1 ? ' day' : ' days') + '.' : 'The Instagram login has ended. Choose “Connect again”.'));
    state.classList.toggle('is-bad', Boolean(helper.error)); toggle.textContent = on() ? 'Turn off' : 'Turn on'; toggle.classList.toggle('mk-outline', on());
    const f = board?.funnel, share = value => f?.answered ? ' (' + Math.round(value / f.answered * 100) + '%)' : '';
    numbers.replaceChildren(...[['Answered, 30 days', f ? fmt(f.answered) : '0', ''], ['Wrote back', fmt(f?.wrote_back || 0), share(f?.wrote_back || 0)], ['Got the link', fmt(f?.link_sent || 0), share(f?.link_sent || 0)], ['Opened it', fmt(f?.link_opened || 0), share(f?.link_opened || 0)], ['Joined', fmt(f?.joined || 0), share(f?.joined || 0)]].map(([label, value, part]) => { const dd = elem('dd', value); if (part) dd.append(elem('small', part)); return add(elem('div'), elem('dt', label), dd); }));
    drawList(); drawResults(); fill(); controls();
  }
  function drawList() {
    const people = board?.people || [], stages = board?.stages || {}, groups = [['needs_you', 'Needs you', people.filter(waits)], ['all', 'All', people], ...Object.entries(stages).filter(([id]) => !['new', 'needs_you'].includes(id)).map(([id, label]) => [id, label, people.filter(person => person.stage === id)])];
    // The list is rebuilt at every check. Whoever is on it with the keyboard stays on the same chat or filter.
    const active = document.activeElement, place = [filters, list].find(box => box.contains(active)), held = place && active.dataset.id;
    filters.replaceChildren(...groups.filter(([id, , rows]) => rows.length || ['needs_you', 'all'].includes(id)).map(([id, label, rows]) => { const el = button(label + ' ' + rows.length, () => { shown = id; drawList(); }, shown !== id); el.dataset.id = id; el.setAttribute('aria-pressed', String(shown === id)); return el; }));
    const rows = (groups.find(([id]) => id === shown) || groups[1])[2];
    list.replaceChildren(...rows.slice(0, 200).map(person => {
      const el = elem('button', undefined, 'mk-email-thread'); el.type = 'button'; el.dataset.id = person.participant_id; el.setAttribute('aria-pressed', String(person.participant_id === chosen));
      el.append(elem('strong', name(person)), elem('span', person.note || SOURCE[person.source] || ''), elem('small', (stages[person.stage] || person.stage) + (person.mode === 'paused' ? ', paused' : '') + ' · ' + when(person.updated_at)));
      el.addEventListener('click', () => void openChat(person.participant_id).catch(error => say(error.message, true))); return el;
    }));
    if (!rows.length) list.append(elem('p', shown === 'needs_you' ? 'Nobody needs you.' : 'No chats yet.', 'mk-dm-empty'));
    if (!chosen) detail.replaceChildren(elem('p', people.length ? 'Choose a chat to read it.' : 'Chats about the affiliate program appear here.', 'mk-dm-empty'));
    if (place) ([...place.querySelectorAll('button')].find(el => el.dataset.id === held) || place.querySelector('button') || filters.querySelector('[aria-pressed="true"]'))?.focus();
  }
  async function openChat(id, quiet = false) {
    chosen = id; if (!quiet) { drawList(); detail.replaceChildren(elem('p', 'Opening…', 'mk-dm-empty')); }
    const next = await endpoint({action: 'assistant_chat', participant_id: id}); if (chosen !== id) return;
    const print = JSON.stringify(next); if (quiet && chat?.print === print) return;
    if (quiet && detail.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA') return;
    chat = {...next, print}; drawChat();
  }
  const bubble = (from, text, small) => add(elem('div', undefined, 'mk-dm-bubble is-' + from), elem('div', text, 'mk-dm-text'), elem('small', small));
  function drawChat() {
    const person = chat.person; if (!person) { detail.replaceChildren(elem('p', 'The assistant is not in this chat.', 'mk-dm-empty')); return; }
    const change = (label, what, extra, done) => button(label, () => void run(async () => { await endpoint({action: 'assistant_change', participant_id: person.participant_id, change: what, ...extra}); say(done); await load(); }));
    const head = elem('div', undefined, 'mk-out-head'), title = add(elem('div'), elem('h3', name(person)), elem('p', (SOURCE[person.source] || '') + ' · since ' + when(person.created_at), 'mk-muted'));
    const stage = elem('select'); for (const [id, label] of Object.entries(board.stages)) if (id !== 'new') stage.append(new Option(label, id)); stage.value = person.stage; stage.setAttribute('aria-label', 'Stage'); if (person.mode === 'stopped') stage.dataset.off = 'yes';
    stage.addEventListener('change', () => { const to = stage.value; if (to === 'stopped' && !confirm('Never write to ' + name(person) + ' again? This cannot be undone.')) { stage.value = person.stage; return; } void run(async () => { await endpoint({action: 'assistant_change', participant_id: person.participant_id, change: 'stage', stage: to}); say('Moved.'); await load(); }); });
    head.append(title, stage); const parts = [head];
    if (person.note) parts.push(elem('p', person.note, waits(person) ? 'mk-out-warning' : 'mk-muted'));
    if (person.answers.length) parts.push(add(elem('dl', undefined, 'mk-dm-answers'), ...person.answers.flatMap(row => [elem('dt', row.question), elem('dd', row.answer)])));
    const log = elem('div', undefined, 'mk-dm-log'); log.tabIndex = 0; log.setAttribute('role', 'log'); log.setAttribute('aria-label', 'Messages with ' + name(person));
    log.append(...chat.messages.map(row => bubble(row.from === 'them' ? 'them' : 'us', row.text, (row.from === 'them' ? name(person) : row.assistant ? 'Assistant' : row.from === 'us' ? 'Invitation' : 'You') + ' · ' + when(row.at)))); if (!chat.messages.length) log.append(elem('p', 'No messages in the last nine days.', 'mk-dm-empty')); parts.push(log);
    const stopped = person.mode === 'stopped', until = Date.parse(chat.can_reply_until || '') > Date.now();
    if (!stopped) {
      const follow = Boolean(person.draft) && !until, text = input('textarea', {rows: 4, maxLength: LIMIT, value: typed[person.participant_id] ?? person.draft}); text.addEventListener('input', () => { typed[person.participant_id] = text.value; });
      parts.push(field(follow ? 'Follow-up, ready for you to send' : 'Your answer', text));
      const actions = elem('div', undefined, 'mk-out-actions');
      if (until) actions.append(button('Send', () => void run(async () => {
        const message = text.value.trim(); if (!message) { say('Write a message first.', true); return; }
        await endpoint({action: 'instagram_send', recipient_id: person.participant_id, message}); delete typed[person.participant_id]; text.blur(); say('Sent. The assistant stays out of this chat until you let it answer again.'); await load();
      }), false));
      else {
        actions.append(button('Copy and open Instagram', () => {
          const tab = window.open(person.username ? 'https://ig.me/m/' + encodeURIComponent(person.username) : 'https://www.instagram.com/direct/inbox/', '_blank'); if (tab) tab.opener = null;
          navigator.clipboard.writeText(text.value).then(() => say('Copied. Paste it and send it' + (person.draft ? ', then choose “Mark as sent”.' : '.')), () => { text.focus(); text.select(); say('Select and copy the text by hand.', true); });
        }, false));
        if (person.draft) actions.append(change('Mark as sent', 'followed', {}, 'Marked as sent. The assistant answers if they write back.'), change('Skip this one', 'skip', {}, 'Skipped.'));
        parts.push(elem('p', 'Their last message is more than 24 hours old, so Instagram only lets you write from its own app.', 'mk-muted'));
      }
      actions.append(person.mode === 'auto' && OPEN.includes(person.stage) ? change('Pause the assistant', 'pause', {}, 'Paused. It stays out of this chat.') : change('Let the assistant answer', 'start', {}, 'The assistant takes it from here.'),
        button('Stop for good', () => { if (confirm('Never write to ' + name(person) + ' again? This cannot be undone.')) void run(async () => { await endpoint({action: 'assistant_change', participant_id: person.participant_id, change: 'stop'}); say(name(person) + ' will not get messages from the assistant again.'); await load(); }); }));
      parts.push(actions);
    }
    if (chat.events.length) { const box = elem('details', undefined, 'mk-dm-events'); box.append(elem('summary', 'What happened'), add(elem('ul'), ...chat.events.map(row => elem('li', (EVENT[row.kind] || row.kind) + ', ' + when(row.at))))); parts.push(box); }
    detail.replaceChildren(...parts); log.scrollTop = log.scrollHeight; controls();
  }
  function table(heads, rows) {
    const el = elem('table', undefined, 'mk-mobile-table'), head = elem('tr'), body = elem('tbody'); for (const label of heads) { const th = elem('th', label); th.scope = 'col'; head.append(th); }
    for (const [first, ...rest] of rows) { const row = elem('tr'), th = elem('th', first); th.scope = 'row'; row.append(th, ...rest.map(value => elem('td', value))); body.append(row); }
    return add(elem('div', undefined, 'mk-mobile-table-wrap'), add(el, add(elem('thead'), head), body));
  }
  function drawResults() {
    const f = board?.funnel; if (!f?.answered) { resultBody.replaceChildren(elem('p', 'Numbers appear after the first chats.', 'mk-muted')); return; }
    resultBody.replaceChildren(table(['Question', 'Asked', 'Answered'], f.questions.map(row => [row.question, fmt(row.asked), fmt(row.answered)])), table(['Started by', 'People', 'Joined'], f.sources.map(row => [SOURCE[row.source] || row.source, fmt(row.people), fmt(row.joined)])),
      elem('p', (f.median_seconds ? 'Half of the answers went out within ' + Math.max(1, Math.round(f.median_seconds / 60)) + ' min. ' : '') + 'Counts people from the last 30 days. Visitors who ask not to be tracked are left out of “Opened it”.', 'mk-muted'));
  }
  function drawTrial() { trialLog.hidden = !rehearsal.messages.length; trialLog.replaceChildren(...rehearsal.messages.map(row => bubble(row.from === 'them' ? 'them' : 'us', row.text, row.from === 'them' ? 'You, as them' : 'Assistant'))); trialLog.scrollTop = trialLog.scrollHeight; }
  trialForm.addEventListener('submit', event => {
    event.preventDefault(); const text = trialText.value.trim(); if (!text || busy) return;
    void run(async () => {
      const messages = [...rehearsal.messages, {from: 'them', text}]; trialNote.textContent = 'Thinking…';
      try {
        const result = await endpoint({action: 'assistant_try', messages, person: rehearsal.person, settings: rules()});
        rehearsal = {messages: [...messages, ...(result.message ? [{from: 'us', text: result.message}] : [])], person: result.person}; trialText.value = ''; drawTrial();
        trialNote.textContent = [result.message ? '' : 'It would not answer this.', 'Stage: ' + result.stage_name + '.', result.note ? result.note.replace(/[.!?]?$/, '.') : '', result.paused ? 'You would take over from here.' : '', result.file ? 'It would also send “' + result.file + '”.' : ''].filter(Boolean).join(' ');
      } catch (error) { trialNote.textContent = error.message; }
    });
  });

  const numbersIn = text => text.split(/[^\d.]+/).filter(Boolean).map(Number);
  function drawFiles() {
    fileList.replaceChildren(...files.map(file => add(elem('div', undefined, 'mk-out-row'), add(elem('div'), elem('strong', file.name), elem('p', file.when, 'mk-muted')), button('Remove', () => { files = files.filter(row => row !== file); drawFiles(); saved.textContent = 'Not saved yet.'; }))));
    if (!files.length) fileList.append(elem('p', 'No files yet.', 'mk-muted'));
  }
  let filled = '';
  function fill() {
    const now = rules(), print = JSON.stringify([now.keywords, now.start_invited, now.start_ads, now.start_comments, now.qualify, now.link_after, now.objections, now.nudges, now.followups, now.files, now.alerts, board?.username]);
    if (print === filled || form.contains(document.activeElement)) return; filled = print;
    words.value = now.keywords.join(', '); invited.box.checked = now.start_invited; ads.box.checked = now.start_ads; comments.box.checked = now.start_comments; alerts.box.checked = now.alerts;
    questions.value = (now.qualify.length ? now.qualify : server.assistant?.questions || []).join('\n'); after.value = now.link_after; objections.value = now.objections; nudges.value = now.nudges.join(', '); followups.value = now.followups.join(', '); files = [...now.files]; drawFiles();
    startLink.textContent = board?.username ? 'Link that opens a chat with the assistant: https://ig.me/m/' + board.username + '?ref=affiliate' : '';
  }
  async function addFile() {
    const file = filePick.files?.[0], label = clean(fileName.value, 80), use = clean(fileWhen.value, 200), type = TYPES[file?.name.split('.').pop().toLowerCase()];
    if (!file || !label || !use) { fileNote.textContent = 'Choose a file, give it a name and say when to send it.'; return; }
    if (!type) { fileNote.textContent = 'Choose a picture, a voice note (M4A, AAC or WAV), a video (MP4, MOV or WebM) or a PDF.'; return; }
    if (files.length >= 12) { fileNote.textContent = 'Twelve files is the limit. Remove one first.'; return; }
    fileNote.textContent = 'Uploading…';
    try {
      const target = await endpoint({action: 'assistant_file', type, size: file.size}), sent = await fetch(target.upload_url, {method: 'PUT', headers: {'Content-Type': type}, body: file});
      if (!sent.ok) throw Error('The file could not be uploaded. Try again.');
      files.push({id: uid(), name: label, when: use, url: target.url}); await store({files}); filled = ''; fileName.value = fileWhen.value = filePick.value = ''; drawFiles(); fileNote.textContent = '“' + label + '” is ready to use.';
    } catch (error) { fileNote.textContent = error.message; }
  }
  form.addEventListener('submit', event => {
    event.preventDefault(); const asked = questions.value.split('\n').map(row => clean(row, 200)).filter(Boolean).slice(0, 5), usual = server.assistant?.questions || [];
    void run(async () => {
      try {
        await store({keywords: [...new Set(words.value.split(',').map(row => clean(row, 30)).filter(Boolean))].slice(0, 12), start_invited: invited.box.checked, start_ads: ads.box.checked, start_comments: comments.box.checked, alerts: alerts.box.checked, qualify: asked.join('\n') === usual.join('\n') ? [] : asked,
          link_after: Math.min(5, Math.max(0, Math.floor(Number(after.value)) || 0)), objections: clean(objections.value, 2000), nudges: numbersIn(nudges.value).filter(row => row >= 1 && row <= 22).slice(0, 3), followups: numbersIn(followups.value).filter(row => row >= 2 && row <= 30).slice(0, 3), files});
        saved.textContent = 'Saved.'; filled = '';
      } catch (error) { saved.textContent = error.message; }
    });
  });
  drawTrial(); drawFiles();
  return {
    status(value) { server = value || {}; },
    reset() { clearTimeout(timer); board = chat = null; chosen = ''; typed = {}; rehearsal = {messages: [], person: {}}; shown = 'needs_you'; filled = ''; faulty = false; checks.hidden = true; list.replaceChildren(); detail.replaceChildren(); drawTrial(); say(''); draw(); },
    open() { draw(); void load().catch(error => say(error.message, true)); soon(); },
    // Back from Meta's sign-in page. After a connection, ask Meta at once what works.
    connected(result, code) {
      const good = result.startsWith('connected'), text = result === 'connected' ? 'Instagram is connected.' : BACK[result] || 'Meta did not complete the connection' + (/^\d{1,6}$/.test(code || '') ? ' (its code is ' + code + ')' : '') + '. Try again in a few minutes.';
      // The text asks the owner to start again, so the button for it has to be there.
      if (!good) { faulty = true; say(text, true); draw(); return; }
      void run(async () => { await connection(); say(text, result !== 'connected'); });
    }
  };
}};
