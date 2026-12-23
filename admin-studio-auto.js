(() => {
  'use strict';
  // Auto approval for one conversation: Studio answers its own confirmations and
  // keeps going after a pause. The server stores the choice, so a task continues
  // with this page closed. It is off for every new conversation.
  const modules = window.PureStudioModules = window.PureStudioModules || {};
  const LIMITS = [null, 5, 10, 25, 50, 100, 250];
  modules.auto = ctx => {
    const { node, button, api } = ctx, control = ctx.control;
    let thread, value = { on: false, limit_usd: null }, known = false, selection = null, ticket = 0, saving = false, preferred = null;
    const clean = row => ({ on: row?.on === true, limit_usd: row?.on === true && LIMITS.includes(row.limit_usd) ? row.limit_usd : null });
    const limitText = limit => limit ? 'up to $' + limit + ' per task' : 'no spending limit';
    function paint() {
      control.hidden = !ctx.available();
      control.setAttribute('aria-pressed', String(value.on));
      control.disabled = saving;
      const text = value.on ? 'Auto approval is on, ' + limitText(value.limit_usd) + '. Turn it off' : 'Turn on auto approval';
      control.setAttribute('aria-label', text); control.title = text;
    }
    // Follow the open conversation. A draft keeps its choice when it is saved.
    function sync() {
      const id = ctx.threadId() || null;
      if (id !== thread) {
        const wasDraft = thread === null && id && selection === ctx.selection();
        thread = id; selection = ctx.selection(); ticket++;
        if (!wasDraft) { value = clean(null); known = !id; if (id && ctx.available()) void load(id, ticket); }
      } else if (id && !known && ctx.available()) void load(id, ++ticket);
      paint();
    }
    async function load(id, mine) {
      known = true;
      try {
        const result = await api('run_auto&thread_id=' + encodeURIComponent(id));
        if (mine !== ticket || id !== thread) return;
        value = clean(result?.auto); ctx.changed();
      } catch { /* The safe reading of an unknown setting is off. */ }
    }
    async function set(next) {
      const id = thread, mine = ++ticket, before = value;
      value = clean(next); saving = Boolean(id); known = true; if (value.on) preferred = value.limit_usd; ctx.changed();
      if (!id) return true;
      try {
        const result = await api('run_auto', { thread_id: id, on: value.on, limit_usd: value.limit_usd });
        if (mine === ticket && id === thread) value = clean(result?.auto);
        return true;
      } catch (error) {
        if (mine === ticket && id === thread) value = before;
        ctx.notice('Auto approval could not be changed. ' + error.message, true); return false;
      } finally { if (mine === ticket) saving = false; ctx.changed(); }
    }
    async function turnOn(limit) {
      if (!await set({ on: true, limit_usd: limit })) return false;
      ctx.notice('Auto approval is on for this conversation. You can close this page; the task keeps going.');
      await ctx.resume(); return true;
    }
    function open(trigger = control) {
      const content = ctx.openDialog('Auto approval', trigger); let limit = preferred;
      const list = node('ul', 'st-auto-list');
      for (const text of ['Approves its own steps: messages, account changes, files, terminal and browser actions.', 'Keeps going after errors and pauses, also with this page closed.',
        'Skips and lists what needs you: sign-ins, codes, CAPTCHAs, payments, and any single step that could cost over $5.']) list.append(node('li', null, text));
      content.append(node('p', 'st-dialog-description', 'Studio works through the whole task in this conversation without asking.'), list);
      const label = node('label', 'st-field', 'Spending limit per task'), select = node('select');
      for (const value of LIMITS) { const option = node('option', null, value ? '$' + value : 'No limit'); option.value = value ?? ''; select.append(option); }
      select.value = limit ?? ''; select.onchange = () => { limit = select.value ? Number(select.value) : null; }; label.append(select);
      content.append(label, node('p', 'st-form-help', 'The limit covers model and tool charges. A task stops when it reaches the limit.'));
      const actions = node('div', 'st-dialog-actions');
      actions.append(button('Cancel', 'st-button', () => ctx.closeDialog()), button('Turn on', 'st-button st-primary', () => { ctx.closeDialog(); void turnOn(limit); }));
      content.append(actions);
    }
    control.addEventListener('click', () => { if (saving) return; if (value.on) void set({ on: false }).then(done => { if (done) ctx.notice('Auto approval is off. Studio asks before each protected step.'); }); else open(); });
    paint();
    return { sync, open, on: () => value.on && ctx.available(), hidden: () => !ctx.available(), limit: () => value.limit_usd, value: () => ({ ...value }), reset() { thread = undefined; ticket++; saving = false; preferred = null; value = clean(null); known = false; paint(); } };
  };
})();
