(() => {
  'use strict';

  if (!document.body.classList.contains('st-body')) return;

  const $ = selector => document.querySelector(selector);
  const auth = window.PureAdminAuth;
  const THREADS_URL = '/api/customer-config?studio=threads';
  const THREAD_URL = id => '/api/customer-config?studio=thread&id=' + encodeURIComponent(id);
  const API_URL = action => '/api/customer-config?studio=' + action;
  const groupStateKey = 'pure-studio-chat-groups-v1';
  const routineNotice = /^(?:Conversation updated\.?|Conversation renamed\.?|Conversation moved\.?|Pinned\.?|Unpinned\.?|Archived\.?|Unarchived\.?|Conversation deleted\.?|Local model selected\.?)$/i;

  let groupState = { pinned: true, recent: true };
  let syncing = false;
  let syncTimer = 0;
  let threadCache = { at: 0, rows: [] };
  let localSettingsHome = null;
  let localSettingsNext = null;

  try {
    const saved = JSON.parse(localStorage.getItem(groupStateKey) || '{}');
    groupState = { pinned: saved.pinned !== false, recent: saved.recent !== false };
  } catch {}

  const icon = path => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const element = document.createElementNS(svg.namespaceURI, 'path');
    element.setAttribute('d', path);
    svg.append(element);
    return svg;
  };

  const pinIcon = () => icon('M8 3h8l-1 6 4 4v2H5v-2l4-4zM12 15v6');
  const moreIcon = () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    for (const cx of [5, 12, 19]) {
      const circle = document.createElementNS(svg.namespaceURI, 'circle');
      circle.setAttribute('cx', cx); circle.setAttribute('cy', '12'); circle.setAttribute('r', '1.5');
      svg.append(circle);
    }
    return svg;
  };

  async function json(url, options) {
    if (!auth?.fetch) throw new Error('Studio session is unavailable.');
    const response = await auth.fetch(url, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error?.message || data.error || data.message || 'The conversation could not be updated.');
    return data;
  }

  async function summaries(force = false) {
    if (!force && Date.now() - threadCache.at < 1500) return threadCache.rows;
    const data = await json(THREADS_URL);
    const rows = Array.isArray(data.threads) ? data.threads : [];
    threadCache = { at: Date.now(), rows };
    return rows;
  }

  async function fullThread(id) {
    const data = await json(THREAD_URL(id));
    if (!data.thread) throw new Error('This conversation is unavailable.');
    return data.thread;
  }

  async function organize(id, operation, projectId = null) {
    const thread = await fullThread(id);
    await json(API_URL('thread_organize'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ thread_id: id, version: thread.version, operation, project_id: projectId })
    });
    threadCache.at = 0;
    await syncSidebar(true);
  }

  async function rename(id, current) {
    const title = window.prompt('Rename conversation', current || '');
    if (!title?.trim() || title.trim() === current) return;
    const thread = await fullThread(id);
    await json(API_URL('thread_save'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        thread_id: id, version: thread.version, title: title.trim(), focus: thread.focus,
        model: thread.model, context: thread.context || ''
      })
    });
    threadCache.at = 0;
    await syncSidebar(true);
  }

  async function removeThread(id, title) {
    if (!window.confirm('Delete “' + (title || 'this conversation') + '”? This cannot be undone.')) return;
    const thread = await fullThread(id);
    await json(API_URL('thread_delete'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ thread_id: id, version: thread.version })
    });
    threadCache.at = 0;
    const current = document.querySelector('.st-thread-row[aria-current="true"]');
    if (current?.dataset.threadId === id) $('#st-new')?.click();
    await syncSidebar(true);
  }

  async function projects() {
    const data = await json(API_URL('projects'));
    return (Array.isArray(data.projects) ? data.projects : []).filter(project => !project.archived);
  }

  function closeRowMenus(except) {
    document.querySelectorAll('.st-row-menu:not([hidden])').forEach(menu => {
      if (menu !== except) menu.hidden = true;
    });
  }

  function menuButton(label, action, danger = false) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = label;
    if (danger) button.className = 'is-danger';
    button.addEventListener('click', async event => {
      event.preventDefault(); event.stopPropagation();
      try { await action(); }
      catch (error) { window.alert(error.message || 'The conversation could not be updated.'); }
      finally { closeRowMenus(); }
    });
    return button;
  }

  function rowControls(row, summary) {
    const controls = document.createElement('div');
    controls.className = 'st-row-controls';

    const pin = document.createElement('button');
    pin.type = 'button'; pin.className = 'st-row-pin';
    pin.setAttribute('aria-label', summary.pinned ? 'Unpin conversation' : 'Pin conversation');
    pin.title = summary.pinned ? 'Unpin' : 'Pin'; pin.append(pinIcon());
    pin.addEventListener('click', async event => {
      event.preventDefault(); event.stopPropagation();
      pin.disabled = true;
      try { await organize(summary.id, summary.pinned ? 'unpin' : 'pin'); }
      catch (error) { window.alert(error.message || 'The pin could not be updated.'); }
      finally { pin.disabled = false; }
    });

    const more = document.createElement('button');
    more.type = 'button'; more.className = 'st-row-more';
    more.setAttribute('aria-label', 'Conversation options'); more.title = 'Conversation options';
    more.append(moreIcon());

    const menu = document.createElement('div');
    menu.className = 'st-row-menu'; menu.hidden = true;
    menu.append(
      menuButton(summary.pinned ? 'Unpin' : 'Pin', () => organize(summary.id, summary.pinned ? 'unpin' : 'pin')),
      menuButton('Rename', () => rename(summary.id, summary.title)),
      menuButton('Move to project', async () => {
        const list = await projects();
        const names = ['No project', ...list.map(project => project.name)];
        const answer = window.prompt('Move to project\n\n' + names.map((name, index) => index + ': ' + name).join('\n'), '0');
        if (answer === null) return;
        const index = Number(answer);
        if (!Number.isInteger(index) || index < 0 || index >= names.length) throw new Error('Choose a listed project number.');
        await organize(summary.id, 'move', index === 0 ? null : list[index - 1].id);
      }),
      menuButton(summary.archived ? 'Unarchive' : 'Archive', () => organize(summary.id, summary.archived ? 'unarchive' : 'archive')),
      menuButton('Delete', () => removeThread(summary.id, summary.title), true)
    );

    more.addEventListener('click', event => {
      event.preventDefault(); event.stopPropagation();
      const show = menu.hidden;
      closeRowMenus(menu); menu.hidden = !show;
      more.setAttribute('aria-expanded', String(show));
    });

    controls.append(pin, more, menu);
    return controls;
  }

  function group(name, label, rows) {
    const section = document.createElement('section');
    section.className = 'st-chat-group'; section.dataset.group = name;
    const toggle = document.createElement('button');
    toggle.type = 'button'; toggle.className = 'st-chat-group-toggle';
    toggle.setAttribute('aria-expanded', String(groupState[name]));
    toggle.innerHTML = '<span>' + label + '</span><span class="st-group-count">' + rows.length + '</span><span class="st-group-chevron" aria-hidden="true"></span>';
    const list = document.createElement('div');
    list.className = 'st-chat-group-list'; list.hidden = !groupState[name];
    for (const shell of rows) list.append(shell);
    toggle.addEventListener('click', () => {
      groupState[name] = !groupState[name];
      list.hidden = !groupState[name]; toggle.setAttribute('aria-expanded', String(groupState[name]));
      try { localStorage.setItem(groupStateKey, JSON.stringify(groupState)); } catch {}
    });
    section.append(toggle, list);
    return section;
  }

  async function syncSidebar(force = false) {
    clearTimeout(syncTimer);
    if (syncing) return;
    const container = $('#st-thread-list');
    if (!container || !auth?.authenticated) return;
    const rawRows = [...container.querySelectorAll(':scope > .st-thread-row, :scope > .st-chat-row-shell > .st-thread-row, .st-chat-group-list > .st-chat-row-shell > .st-thread-row')];
    if (!rawRows.length) return;
    syncing = true;
    try {
      const data = await summaries(force);
      const byId = new Map(data.map(row => [row.id, row]));
      const pinned = [], recent = [];
      for (const row of rawRows) {
        const summary = byId.get(row.dataset.threadId) || { id: row.dataset.threadId, title: row.querySelector('strong')?.textContent || 'Conversation', pinned: false };
        row.querySelector('strong').textContent = summary.title || 'New conversation';
        const shell = document.createElement('div');
        shell.className = 'st-chat-row-shell'; shell.dataset.threadId = summary.id;
        shell.append(row, rowControls(row, summary));
        (summary.pinned ? pinned : recent).push(shell);
      }
      container.replaceChildren();
      if (pinned.length) container.append(group('pinned', 'Pinned', pinned));
      container.append(group('recent', 'Recents', recent));
    } catch {
      // Keep the native flat list if the summaries endpoint is unavailable.
    } finally { syncing = false; }
  }

  function scheduleSidebar(force = false) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => void syncSidebar(force), 70);
  }

  function suppressNotice() {
    const notice = $('#st-notice');
    if (!notice) return;
    const clean = () => {
      const text = [...notice.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join('').trim() || notice.textContent.trim();
      if (routineNotice.test(text)) {
        notice.textContent = ''; notice.hidden = true; notice.removeAttribute('data-parity-close');
        return;
      }
      if (!notice.hidden && text && !notice.querySelector('.st-notice-close')) {
        const close = document.createElement('button');
        close.type = 'button'; close.className = 'st-notice-close'; close.setAttribute('aria-label', 'Dismiss notification'); close.textContent = '×';
        close.onclick = () => { notice.textContent = ''; notice.hidden = true; };
        notice.append(close);
      }
    };
    new MutationObserver(clean).observe(notice, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    clean();
  }

  function restoreLocalSettings() {
    const settings = document.querySelector('.st-local-settings[data-parity-moved="true"]');
    if (!settings || !localSettingsHome) return;
    settings.removeAttribute('data-parity-moved');
    settings.hidden = true;
    if (localSettingsNext?.parentNode === localSettingsHome) localSettingsHome.insertBefore(settings, localSettingsNext);
    else localSettingsHome.append(settings);
    localSettingsHome = localSettingsNext = null;
  }

  function installSettingsEntry() {
    const dialog = $('#st-dialog');
    const title = $('#st-dialog-title');
    const content = $('#st-dialog-content');
    if (!dialog?.open || title?.textContent !== 'Studio settings' || content?.querySelector('[data-parity-local-settings]')) return;
    const local = document.querySelector('.st-local-main-controls .st-local-settings');
    if (!local) return;
    const section = document.createElement('section'); section.className = 'st-settings-section'; section.dataset.parityLocalSettings = '';
    const heading = document.createElement('h3'); heading.textContent = 'Local models';
    const button = document.createElement('button'); button.type = 'button'; button.className = 'st-button'; button.textContent = 'Memory and context';
    button.onclick = () => {
      localSettingsHome = local.parentNode; localSettingsNext = local.nextSibling;
      local.dataset.parityMoved = 'true'; local.hidden = false; local.open = true;
      content.replaceChildren();
      const back = document.createElement('button'); back.type = 'button'; back.className = 'st-text-button'; back.textContent = '‹ Settings';
      back.onclick = () => { restoreLocalSettings(); $('#st-rail-settings')?.click(); };
      title.textContent = 'Memory and context'; content.append(back, local);
    };
    section.append(heading, button); content.append(section);
  }

  function cleanLayout() {
    const heading = $('#st-empty h2');
    if (heading && heading.textContent !== 'What’s on your mind today?') heading.textContent = 'What’s on your mind today?';
    const topOptions = $('#st-thread-options');
    if (topOptions && !topOptions.hidden) { topOptions.hidden = true; topOptions.setAttribute('aria-hidden', 'true'); topOptions.tabIndex = -1; }
    const subtext = $('.st-composer-meta'); if (subtext && !subtext.hidden) subtext.hidden = true;
    const localSettings = document.querySelector('.st-local-main-controls .st-local-settings:not([data-parity-moved])');
    if (localSettings && !localSettings.hidden) localSettings.hidden = true;
    installSettingsEntry();
  }

  document.addEventListener('click', event => {
    if (!event.target.closest('.st-row-controls')) closeRowMenus();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeRowMenus();
  });

  const threadList = $('#st-thread-list');
  if (threadList) new MutationObserver(() => {
    if (!syncing && threadList.querySelector(':scope > .st-thread-row')) scheduleSidebar();
  }).observe(threadList, { childList: true, subtree: false });
  const app = $('#st-app');
  if (app) new MutationObserver(cleanLayout).observe(app, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'open'] });
  const dialog = $('#st-dialog');
  if (dialog) {
    new MutationObserver(() => { cleanLayout(); installSettingsEntry(); }).observe(dialog, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
    dialog.addEventListener('close', restoreLocalSettings);
  }

  suppressNotice(); cleanLayout(); scheduleSidebar(true);
})();
