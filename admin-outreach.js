// Affiliate outreach: one queue that says who to write to next, what to say and
// when to follow up. Loaded before admin-marketing.js, which owns the records.
window.MoleculeOutreach = {mount(ctx) {
  'use strict';
  const {$, elem, clean, fmt, uid, today, safeURL, endpoint} = ctx;
  const o = id => $('mk-out-' + id);
  const DAYS = {email: [4, 6, 7], dm: [5, 7]};
  const STEP = ['intro', 'followup_1', 'followup_2'];
  const STEP_NAME = {intro: 'First message', followup_1: 'Second message', followup_2: 'Last message'};
  const DM_LIMIT = 900;
  let server = {}, current = '', busy = false, later = [], drafts = {}, checked = false;
  let talk = null, adding = {id: '', value: ''}; // The email conversation that is open, and the contact being typed in.
  const requests = new Map(); // What was sent, and under which request.
  const leads = () => ctx.data().leads;
  const rules = () => ({address: '', sender_name: '', daily_limit: 20, samples: false, must: '', avoid: '', answers: '', autopilot: false, questions: [], ...(ctx.data().outreach || {})});
  const day = add => { const date = new Date(); date.setDate(date.getDate() + add); return date.toLocaleDateString('en-CA'); };
  const say = (text, error = false) => { const el = o('status'); el.textContent = text || ''; el.classList.toggle('is-error', error); };
  const profile = lead => safeURL(lead.profile_url) || (lead.platform !== 'Other' ? safeURL(lead.url) : '');
  // Without a mailing address cold email is not lawful, so everything goes by direct message.
  const mailOn = () => rules().address.trim().length >= 12;
  const channel = lead => lead.step > 0 && lead.channel ? lead.channel : profile(lead) && (lead.channel === 'dm' || !lead.email || !mailOn()) ? 'dm' : lead.email ? 'email' : 'dm';
  const step = lead => STEP[lead.step || 0];
  const open = lead => !lead.do_not_contact && !['Dormant', 'Partner'].includes(lead.stage);
  const held = lead => lead.risk === 'human_use' && !lead.risk_ok;
  const unsent = lead => open(lead) && !lead.step && ['New', 'Qualified', 'Drafted'].includes(lead.stage);
  const reachable = lead => Boolean(profile(lead) || lead.email && mailOn());
  const due = lead => open(lead) && lead.step > 0 && lead.step < DAYS[channel(lead)].length && lead.stage === 'Contacted' && lead.followup && lead.followup <= today() && (channel(lead) === 'dm' || mailOn());
  const written = lead => Boolean(lead.draft) && lead.affiliate === true;

  function groups() {
    const all = leads();
    const reply = all.filter(lead => lead.reply_pending && !lead.do_not_contact), follow = all.filter(due);
    const fresh = all.filter(lead => unsent(lead) && written(lead) && !held(lead) && reachable(lead)).sort((a, b) => (b.fit_score || 0) - (a.fit_score || 0));
    const write = all.filter(lead => unsent(lead) && !written(lead) && !held(lead) && reachable(lead));
    return {reply, follow, fresh, write, held: all.filter(lead => unsent(lead) && held(lead)), missing: all.filter(lead => unsent(lead) && !reachable(lead))};
  }
  function queue() {
    const {reply, follow, fresh} = groups(), all = [...reply, ...follow, ...fresh];
    return [...all.filter(lead => !later.includes(lead.id)), ...later.map(id => all.find(lead => lead.id === id)).filter(Boolean)];
  }
  // A last message without an answer closes the prospect after its waiting time.
  function closeQuiet() {
    let changed = false;
    for (const lead of leads()) if (lead.affiliate && lead.stage === 'Contacted' && !lead.reply_pending && lead.step >= DAYS[channel(lead)].length && lead.followup && lead.followup <= today()) {
      lead.stage = 'Dormant'; lead.followup = ''; lead.updated = new Date().toISOString(); changed = true;
    }
    return changed;
  }
  // Someone who answered on Instagram is with the assistant now, so the queue stops writing to them.
  function fromInstagram() {
    let changed = false; const plain = value => String(value || '').toLowerCase().replace(/^@/, '').trim();
    for (const row of server.autopilot?.contacts || []) for (const lead of leads()) {
      if (!lead.affiliate || lead.do_not_contact || !row.username || plain(lead.handle) !== plain(row.username)) continue;
      const next = row.stage === 'stopped' ? {do_not_contact: true, stage: 'Dormant'} : row.joined ? {stage: 'Partner'} : ['New', 'Qualified', 'Drafted', 'Contacted'].includes(lead.stage) ? {stage: 'Replied', replied_at: row.at} : null;
      if (!next || next.stage === lead.stage && !next.do_not_contact) continue;
      Object.assign(lead, next, {followup: ''}); touch(lead); changed = true;
    }
    return changed;
  }
  const button = (label, action, outline = true) => { const el = elem('button', label, 'mk-button' + (outline ? ' mk-outline' : '')); el.type = 'button'; el.addEventListener('click', action); return el; };
  const persist = () => { ctx.save(); ctx.render(); };
  const touch = lead => { lead.updated = new Date().toISOString(); };

  function request(lead, extra = {}) {
    return endpoint({action: 'affiliate_write', step: step(lead), channel: channel(lead), name: lead.name, handle: lead.handle, platform: lead.platform, niche: lead.niche, notes: lead.notes, fit_notes: lead.fit_notes,
      source_url: lead.source_url || lead.url, source_excerpt: lead.source_excerpt, style: ctx.data().style, settings: rules(), ...extra});
  }
  function keepDraft(lead, result) {
    lead.affiliate = true; lead.draft = clean(result.message, 6000); lead.draft_subject = clean(result.subject, 200);
    if (!lead.step && result.risk) { lead.risk = result.risk; lead.fit_score = result.fit_score; lead.fit_notes = clean(result.fit_notes, 300); }
    if (['New', 'Qualified'].includes(lead.stage)) lead.stage = 'Drafted';
    delete drafts[lead.id]; touch(lead);
  }
  async function writeMany(list) {
    const epoch = ctx.epoch(), work = list.slice(0, 10); let done = 0, failed = '';
    say('Writing ' + work.length + (work.length === 1 ? ' message…' : ' messages…'));
    const next = [...work];
    await Promise.all([0, 1, 2].map(async () => {
      while (next.length && ctx.epoch() === epoch) {
        const lead = next.shift();
        try { const result = await request(lead); if (ctx.epoch() !== epoch) return; keepDraft(lead, result); done++; say('Wrote ' + done + ' of ' + work.length + '…'); }
        catch (error) { failed = error.message; }
      }
    }));
    if (ctx.epoch() !== epoch) return;
    persist();
    const out = work.filter(held).length;
    say(done + (done === 1 ? ' message is' : ' messages are') + ' ready to review.' + (out ? ' ' + out + ' held back: the page tells people how to take peptides.' : '') + (failed ? ' ' + failed : ''), Boolean(failed && !done));
  }
  async function run(task) {
    if (busy) return; const epoch = ctx.epoch(); busy = true; buttons();
    try { await task(); } catch (error) { if (ctx.epoch() === epoch) say(error.message, true); }
    finally { busy = false; if (ctx.epoch() === epoch) render(); else buttons(); }
  }
  const canWrite = () => ctx.engine().available === true;
  const canFind = () => canWrite() && ctx.engine().search_available === true;
  const canSend = () => ctx.mailbox().connected === true && ctx.mailbox().sending_enabled === true;
  function buttons() {
    o('find').disabled = busy || !canFind(); o('find').textContent = busy ? 'Working…' : 'Find and write';
    o('write').disabled = busy; o('refresh').disabled = busy;
    o('root').classList.toggle('is-busy', busy);
  }

  async function find(pages) {
    const audience = pages ? '' : o('audience').value, query = pages ? '' : clean(o('query').value, 300);
    if (audience === 'custom' && !query) { say('Describe who you are looking for.', true); o('query').focus(); return; }
    const epoch = ctx.epoch(); say(pages ? 'Reading those pages and checking the fit. This can take a minute…' : 'Searching public pages and checking the fit. This can take a minute…');
    const hosts = [...new Set(leads().map(lead => { try { return new URL(lead.source_url || lead.url).hostname.replace(/^www\./, ''); } catch { return ''; } }).filter(Boolean))];
    const result = await endpoint({action: 'affiliate_find', audience, query, known_hosts: hosts.slice(0, 1000), settings: rules(), ...(pages ? {pages} : {})});
    if (ctx.epoch() !== epoch) return;
    const added = [];
    for (const row of Array.isArray(result.leads) ? result.leads : []) {
      if (!clean(row?.name, 150) || !safeURL(row.source_url) || ctx.discoveredMatch(row) || leads().length >= 5000) continue;
      const lead = ctx.normalize({...row, id: uid(), affiliate: true, stage: (row.fit_score || 0) >= 50 ? 'Qualified' : 'New'});
      delete lead.draft; lead.draft = ''; leads().push(lead); added.push(lead);
    }
    if (!added.length) { say((result.notes || []).map(note => clean(note, 300)).join(' ') || 'Everyone found is already on your list. Try other words.'); return; }
    persist();
    const good = added.filter(lead => !held(lead) && reachable(lead));
    if (good.length) await writeMany(good);
    if (ctx.epoch() !== epoch) return;
    say('Found ' + added.length + ' new. ' + good.filter(written).length + ' ready to review' + (added.length > good.length ? ', ' + (added.length - good.length) + ' set aside below.' : '.'));
  }

  // Replies: a thread whose latest message comes from someone we wrote to.
  async function refresh() {
    const epoch = ctx.epoch(), notes = [];
    if ([closeQuiet(), fromInstagram()].some(Boolean)) persist();
    const waiting = leads().filter(lead => lead.affiliate && lead.email && lead.step > 0 && open(lead));
    if (waiting.length && ctx.mailbox().connected === true) {
      say('Checking for replies…'); let found = 0;
      for (let start = 0; start < Math.min(waiting.length, 100); start += 25) {
        const some = waiting.slice(start, start + 25);
        await ctx.mailRequest({action: 'email_inbox', query: 'newer_than:45d {' + some.map(lead => 'from:' + lead.email).join(' ') + '}'}, result => {
          for (const thread of Array.isArray(result.threads) ? result.threads : []) {
            const from = ctx.emailAddress(thread.from).toLowerCase(), lead = some.find(row => row.email.toLowerCase() === from);
            if (!lead || lead.reply_pending || Date.parse(thread.date) <= Date.parse(lead.replied_at || lead.last_sent_at || 0)) continue;
            Object.assign(lead, {reply_pending: true, reply_thread: clean(thread.id, 200), reply_snippet: clean(thread.snippet, 500), replied_at: new Date(thread.date).toISOString(), followup: ''});
            if (lead.stage === 'Contacted') lead.stage = 'Replied';
            touch(lead); found++;
          }
        }, o('status'));
        if (ctx.epoch() !== epoch) return;
      }
      notes.push(found ? found + (found === 1 ? ' new reply.' : ' new replies.') : 'No new replies.');
    }
    if (leads().some(lead => lead.affiliate && lead.email)) {
      const result = await endpoint({action: 'affiliate_joined'}); if (ctx.epoch() !== epoch) return;
      let count = 0;
      for (const row of result.partners || []) {
        const lead = ctx.find(row.lead_id); if (!lead || lead.partner_code) continue;
        Object.assign(lead, {partner_code: clean(row.code, 40), joined_at: clean(row.joined_at, 40), stage: 'Partner', followup: ''}); delete lead.reply_pending; touch(lead); count++;
      }
      if (count) notes.push(count + (count === 1 ? ' person has joined.' : ' people have joined.'));
    }
    persist(); say(notes.join(' ') || 'Up to date.');
  }
  const INTENT = {interested: 'They are interested.', question: 'They have a question.', negotiating: 'They want different terms.', not_interested: 'They are not interested.', unsubscribe: 'They asked us to stop writing.', other: ''};
  function explain(result) {
    const parts = [INTENT[result.intent], clean(result.summary, 240)];
    if (result.intent === 'unsubscribe') parts.push('Do not reply. Mark them “Do not contact”.');
    else if (result.needs_owner) parts.push('This one needs your decision before you send.');
    for (const issue of result.problems || []) parts.push('Check: ' + clean(issue, 200) + '.');
    return [...parts.filter(Boolean), 'Nothing was sent.'].join(' ');
  }
  // Open their conversation right in the queue and write an answer to it.
  async function readReply(lead) {
    say('Opening the conversation…');
    await ctx.mailRequest({action: 'email_thread', thread_id: lead.reply_thread}, async result => {
      const thread = result.thread; if (!thread || !Array.isArray(thread.messages)) throw Error('Gmail did not return this conversation.');
      const theirs = [...thread.messages].reverse().find(row => row.outgoing !== true && ctx.emailAddress(row.from) && (row.outgoing === false || ctx.emailAddress(row.from).toLowerCase() === lead.email.toLowerCase()));
      const subject = clean(thread.subject || 'Affiliate program', 196);
      talk = {id: lead.id, thread, to: theirs ? ctx.emailAddress(theirs.from) : lead.email, subject: /^re:/i.test(subject) ? subject : 'Re: ' + subject, text: ''};
      say(''); render();
      if (canWrite()) await writeReply(lead);
    }, o('status'));
  }
  async function writeReply(lead) {
    const epoch = ctx.epoch(), open = talk, messages = open.thread.messages.slice(-4).map(row => clean(row.from, 250) + ': ' + clean(row.body, 1500)).join('\n\n').slice(-5800);
    say('Writing an answer to this conversation…');
    const result = await request(lead, {step: 'reply', channel: 'email', context: (open.thread.truncated ? 'Partial conversation: earlier or longer messages were left out.\n\n' : '') + messages, previous: lead.draft});
    if (ctx.epoch() !== epoch || talk !== open) return;
    lead.reply_intent = result.intent; lead.reply_note = clean(result.summary, 300); touch(lead); open.text = clean(result.message, 6000);
    if (result.intent === 'unsubscribe') { await stop(lead, 'Asked us to stop in a reply'); talk = null; } else persist();
    say(explain(result) + (result.intent === 'unsubscribe' ? ' They are now on your do-not-contact list.' : '')); render();
  }
  async function sendReply(lead) {
    const open = talk, to = clean(open.to, 254), subject = clean(open.subject, 200), message = clean(open.text, 6000);
    if (!to || ctx.emailAddress(to) !== to || !subject || !message) { say('Check the address, the subject and the message first.', true); return; }
    say('Sending…');
    await deliver({action: 'email_send', to, subject, body: message, thread_id: open.thread.id}, result => {
      const at = new Date().toISOString(); note(lead, 'email', subject, message, at, result.receipt?.id);
      if (lead.email.toLowerCase() !== to.toLowerCase()) { lead.email = to; lead.contact_verified = false; }
      if (['New', 'Qualified', 'Drafted', 'Contacted', 'Replied'].includes(lead.stage)) lead.stage = 'Negotiating';
      delete lead.reply_pending; lead.last_sent_at = at; talk = null; current = ''; touch(lead); persist(); say('Your answer to ' + lead.name + ' is sent.');
    });
  }
  async function stop(lead, reason) {
    if (lead.email) await endpoint({action: 'affiliate_stop', email: lead.email, reason});
    Object.assign(lead, {do_not_contact: true, stage: 'Dormant', followup: ''}); delete lead.reply_pending; touch(lead); persist();
  }
  const note = (lead, via, subject, message, at, receipt) => ctx.data().messages.push({id: uid(), lead_id: lead.id, type: 'outbound', channel: via, confirmed: via === 'email', provider_receipt: clean(receipt, 300), text: clean((subject ? subject + '\n\n' : '') + message, 4000), at});
  // The same words keep the same request, so a retry can never send twice.
  async function deliver(body, done) {
    const print = JSON.stringify(body), send = () => {
      if (!requests.has(print)) requests.set(print, uid());
      return ctx.mailRequest({...body, request_id: requests.get(print), reviewed: true}, result => {
        if (result.sent !== true) throw Error('Gmail has not confirmed this email. Check Gmail Sent before you try again.');
        requests.delete(print); done(result);
      }, o('status'));
    };
    try { await send(); }
    catch (error) {
      // The mailbox recorded that this request never left. Only then start another.
      if (!/failed before completion/.test(error.message)) throw error;
      requests.delete(print); await send();
    }
  }
  function sentStep(lead, subject, message, via, receipt = '') {
    const at = new Date().toISOString(), done = (lead.step || 0) + 1, wait = DAYS[via][done - 1];
    note(lead, via, subject, message, at, receipt);
    Object.assign(lead, {affiliate: true, channel: via, step: done, last_sent_at: at, stage: 'Contacted', followup: wait ? day(wait) : '', draft: '', draft_subject: ''});
    delete drafts[lead.id]; later = later.filter(id => id !== lead.id); current = ''; touch(lead); persist();
  }
  async function sendEmail(lead, view) {
    const now = step(lead), content = {lead_id: lead.id, step: now, subject: view.subject.value.trim(), message: view.text.value.trim(), contact_confirmed: lead.contact_verified === true || view.confirm?.checked === true};
    if (!content.contact_confirmed) { say('Tick the box to confirm that this is their published business address.', true); view.confirm.focus(); return; }
    if (content.contact_confirmed) lead.contact_confirmed = true;
    say('Sending…'); ctx.save(); await ctx.flush();
    await deliver({action: 'affiliate_send', ...content}, result => {
      server.sent_today = (server.sent_today || 0) + 1;
      sentStep(lead, content.subject, content.message, 'email', result.receipt?.id || '');
      say('Sent to ' + lead.name + '.');
    });
  }

  const entry = (label, value, keep, tag = 'input') => { const box = elem('label', label), el = elem(tag); el.value = value; el.addEventListener('input', () => keep(el.value)); box.append(el); return [box, el]; };
  function replyCard(lead) {
    const card = elem('article', undefined, 'mk-out-card'), open = talk?.id === lead.id ? talk : null, actions = elem('div', undefined, 'mk-out-actions');
    card.append(heading(lead, 'Reply'));
    if (!open && lead.reply_snippet) card.append(elem('blockquote', lead.reply_snippet, 'mk-out-quote'));
    if (lead.reply_note) card.append(elem('p', lead.reply_note, 'mk-muted'));
    if (open) {
      const log = elem('div', undefined, 'mk-dm-log'); log.tabIndex = 0; log.setAttribute('role', 'log'); log.setAttribute('aria-label', 'Emails with ' + lead.name);
      for (const row of open.thread.messages) {
        const box = elem('div', undefined, 'mk-dm-bubble' + (row.outgoing === true ? ' is-us' : ''));
        box.append(elem('div', clean(row.body, 50000), 'mk-dm-text'), elem('small', (row.outgoing === true ? 'You' : clean(row.from, 200)) + (row.date ? ' · ' + ctx.displayTime(row.date) : ''))); log.append(box);
      }
      card.append(log);
      if (open.thread.truncated) card.append(elem('p', 'This conversation is shortened. Read all of it in Gmail before you answer.', 'mk-out-warning'));
      const [toBox, to] = entry('To', open.to, value => { open.to = value; }), [subjectBox, subject] = entry('Subject', open.subject, value => { open.subject = value; }), [textBox, text] = entry('Your answer', open.text, value => { open.text = value; }, 'textarea');
      to.type = 'email'; to.maxLength = 254; subject.maxLength = 200; text.rows = 8; text.maxLength = 6000;
      const grid = elem('div', undefined, 'mk-form-grid'); grid.append(toBox, subjectBox); card.append(grid, textBox);
      if (!canSend()) card.append(elem('p', ctx.mailbox().reason || 'Connect Gmail in Studio, with sending allowed, to answer from here.', 'mk-out-warning'));
      const go = button('Send answer', () => void run(() => sendReply(lead)), false), again = button('Write it again', () => void run(() => writeReply(lead))); go.disabled = !canSend(); again.disabled = !canWrite(); actions.append(go, again);
    } else actions.append(button('Read and answer', () => void run(() => readReply(lead)), false));
    actions.append(button('Answered already', () => { delete lead.reply_pending; if (lead.stage === 'Replied') lead.stage = 'Negotiating'; talk = null; touch(lead); persist(); }), ...common(lead));
    card.append(actions); return card;
  }
  function heading(lead, label) {
    const head = elem('div', undefined, 'mk-out-head'), title = elem('div');
    title.append(elem('p', label, 'mk-out-kind'), elem('h3', lead.name));
    const meta = elem('p', undefined, 'mk-muted mk-out-meta');
    meta.append(elem('span', channel(lead) === 'email' ? lead.email : (lead.handle || lead.platform + ' message')));
    if (lead.followers > 0) meta.append(elem('span', fmt(lead.followers) + ' followers'));
    const link = safeURL(lead.source_url) || safeURL(lead.url);
    if (link) { const a = elem('a', 'See their page'); a.href = link; a.target = '_blank'; a.rel = 'noopener noreferrer'; meta.append(a); }
    title.append(meta); head.append(title);
    if (Number.isFinite(lead.fit_score)) head.append(elem('span', 'Fit ' + lead.fit_score, 'mk-status mk-out-fit'));
    return head;
  }
  const common = lead => [button('Later', () => { later = [...later.filter(id => id !== lead.id), lead.id]; current = ''; render(); }),
    button('Not a fit', () => { lead.stage = 'Dormant'; lead.followup = ''; delete lead.reply_pending; touch(lead); current = ''; persist(); say(lead.name + ' is off the queue.'); }),
    button('Do not contact', () => { if (confirm('Never write to ' + lead.name + ' again?')) void run(async () => { await stop(lead, 'Set by the owner'); say(lead.name + ' will not be contacted again.'); }); })];
  function messageCard(lead) {
    const via = channel(lead), now = step(lead), card = elem('article', undefined, 'mk-out-card'), kept = drafts[lead.id] || {};
    card.append(heading(lead, STEP_NAME[now]));
    if (lead.fit_notes && !lead.step) card.append(elem('p', lead.fit_notes, 'mk-out-why'));
    if (lead.risk === 'unclear' && !lead.step) card.append(elem('p', 'Their page says too little to judge the fit. Look at it before you send.', 'mk-out-warning'));
    if (lead.email && mailOn() && profile(lead) && !lead.step) {
      const label = elem('label', 'Send by'), select = elem('select');
      select.append(new Option('Email', 'email'), new Option(lead.platform + ' message', 'dm')); select.value = via;
      select.addEventListener('change', () => { lead.channel = select.value; delete drafts[lead.id]; persist(); void run(() => writeMany([lead])); });
      label.append(select); card.append(label);
    }
    if (!lead.draft) {
      card.append(elem('p', 'They have not answered since ' + (lead.last_sent_at ? new Date(lead.last_sent_at).toLocaleDateString() : 'the last message') + '.', 'mk-muted'));
      const actions = elem('div', undefined, 'mk-out-actions');
      actions.append(button('Write the follow-up', () => void run(() => writeMany([lead])), false), ...common(lead)); card.append(actions); return card;
    }
    const view = {};
    if (via === 'email') {
      const label = elem('label', 'Subject'); view.subject = elem('input'); view.subject.maxLength = 200; view.subject.value = kept.subject ?? lead.draft_subject; label.append(view.subject); card.append(label);
    }
    const label = elem('label', 'Message'); view.text = elem('textarea'); view.text.rows = via === 'email' ? 12 : 8; view.text.maxLength = via === 'email' ? 6000 : DM_LIMIT; view.text.value = kept.message ?? lead.draft; label.append(view.text); card.append(label);
    const remember = () => { drafts[lead.id] = {subject: view.subject?.value, message: view.text.value}; };
    view.text.addEventListener('input', remember); view.subject?.addEventListener('input', remember);
    const actions = elem('div', undefined, 'mk-out-actions');
    if (via === 'email') {
      card.append(elem('p', 'Added under it: Molecule Dept., ' + (server.company || 'your company') + ', ' + (rules().address || 'your mailing address') + ', and how to opt out.', 'mk-muted'));
      if (lead.contact_verified !== true) {
        const check = elem('label', undefined, 'mk-out-check'); view.confirm = elem('input'); view.confirm.type = 'checkbox'; view.confirm.checked = lead.contact_confirmed === true;
        check.append(view.confirm, elem('span', 'I checked that they publish this address for business.')); card.append(check);
      }
      const go = button('Send email', () => void run(() => sendEmail(lead, view)), false); go.disabled = !canSend(); actions.append(go);
      if (!canSend()) card.append(elem('p', ctx.mailbox().reason || 'Connect Gmail in Studio, with sending allowed, to send from here.', 'mk-out-warning'));
    } else {
      card.append(elem('p', (lead.platform === 'Other' ? 'Apps cannot send this one for you.' : lead.platform + ' does not let apps send the first message.') + ' Copy this, paste it in their inbox, then mark it as sent.', 'mk-muted'));
      const link = profile(lead);
      actions.append(button('Copy and open profile', () => {
        const tab = link ? window.open(link, '_blank') : null; if (tab) tab.opener = null;
        navigator.clipboard.writeText(view.text.value).then(() => say('Copied. Paste it, send it, then choose “Mark as sent”.'), () => { view.text.focus(); view.text.select(); say('Select and copy the text by hand.', true); });
      }, false), button('Mark as sent', () => { const text = view.text.value.trim(); if (text) { sentStep(lead, '', text, 'dm'); say('Marked as sent to ' + lead.name + '.'); } }));
    }
    const again = button('Rewrite', () => void run(() => writeMany([lead]))); again.disabled = !canWrite(); actions.append(again, ...common(lead));
    card.append(actions); return card;
  }
  function renderQueue() {
    const root = o('queue'), all = queue(), active = document.activeElement, typing = root.contains(active) && ['TEXTAREA', 'INPUT'].includes(active.tagName);
    const lead = all.find(row => row.id === current) || all[0], look = lead && [lead.id, talk?.id === lead.id ? talk.thread.id : '', lead.step || 0, lead.draft, channel(lead), Boolean(lead.reply_pending), lead.contact_verified, rules().address, canSend(), busy].join('|');
    current = lead?.id || '';
    o('position').textContent = all.length ? (all.indexOf(lead) + 1) + ' of ' + all.length : '';
    if (typing && root.dataset.look === look) return;
    root.dataset.look = look || '';
    root.replaceChildren();
    if (!lead) { root.append(elem('p', groups().write.length ? 'Nothing is waiting to be sent. Write the messages below to fill the queue.' : 'The queue is empty. Find people below to start.', 'mk-out-empty')); return; }
    const card = lead.reply_pending ? replyCard(lead) : messageCard(lead), log = card.querySelector('.mk-dm-log'); root.append(card); if (log) log.scrollTop = log.scrollHeight;
    if (busy) for (const control of card.querySelectorAll('button,input,textarea,select')) control.disabled = true;
  }
  // An email address or a profile link, typed in by the owner.
  function contactForm(lead) {
    const form = elem('form', undefined, 'mk-out-contact'), [box, input] = entry('Their email or profile link', adding.value, value => { adding.value = value; }), save = elem('button', 'Save', 'mk-button');
    input.maxLength = 1000; input.autocomplete = 'off'; save.type = 'submit'; form.append(box, save);
    form.addEventListener('submit', event => {
      event.preventDefault(); const value = input.value.trim(), email = ctx.emailAddress(value);
      let url = null; try { url = new URL(/^https?:/i.test(value) ? value : 'https://' + value); } catch {}
      const site = url && Object.entries({Instagram: 'instagram.com', TikTok: 'tiktok.com', YouTube: 'youtube.com'}).find(([, host]) => url.hostname === host || url.hostname.endsWith('.' + host))?.[0], page = url?.pathname.split('/')[1] || '';
      if (email && email === value) Object.assign(lead, {email, contact_verified: false, contact_confirmed: false});
      else if (url && !url.username && /\.[a-z]{2,}$/i.test(url.hostname) && (!site || page)) {
        lead.profile_url = url.href; if (site) lead.platform = site;
        if (['Instagram', 'TikTok'].includes(site)) lead.handle = '@' + page.replace(/^@/, '');
      } else { say('Enter an email address or the full link to their profile.', true); input.focus(); return; }
      adding = {id: '', value: ''}; touch(lead); input.blur(); persist(); say(reachable(lead) ? lead.name + ' is back on your list.' : 'Saved. Cold email is off, so add a profile link too.');
    });
    return form;
  }
  function renderEveryone() {
    const all = leads(), root = o('everyone-rows'); o('everyone-title').textContent = 'Everyone on your list (' + fmt(all.length) + ')';
    if (!o('everyone').open) return;
    const look = o('search').value.trim().toLowerCase(), rows = all.filter(lead => !look || [lead.name, lead.handle, lead.email].some(value => String(value || '').toLowerCase().includes(look))).sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
    const state = lead => lead.do_not_contact ? 'Do not contact' : lead.stage === 'Partner' ? 'Joined' : lead.reply_pending ? 'Waiting for your answer' : lead.stage === 'Dormant' ? 'Closed' : lead.stage === 'Negotiating' ? 'Talking' : lead.stage === 'Replied' ? 'Replied' : lead.step > 0 ? 'Written to ' + (lead.step === 1 ? 'once' : lead.step === 2 ? 'twice' : lead.step + ' times') + (lead.followup ? ', next on ' + new Date(lead.followup + 'T12:00').toLocaleDateString() : '') : lead.stage === 'Contacted' ? 'Written to' : 'Not written to yet';
    root.replaceChildren(...rows.slice(0, 100).map(lead => {
      const row = elem('div', undefined, 'mk-out-row'), text = elem('div'), actions = elem('div', undefined, 'mk-out-actions'), link = safeURL(lead.profile_url) || safeURL(lead.url) || safeURL(lead.source_url);
      const meta = elem('p', undefined, 'mk-muted mk-out-meta'); meta.append(...[state(lead), lead.handle || lead.email].filter(Boolean).map(value => elem('span', value)));
      if (link) { const a = elem('a', 'See their page'); a.href = link; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.setAttribute('aria-label', 'See the page of ' + lead.name); meta.append(a); }
      text.append(elem('strong', lead.name), meta);
      if (!lead.do_not_contact && lead.stage === 'Dormant') actions.append(button('Put back', () => { lead.stage = lead.replied_at ? 'Negotiating' : lead.step > 0 ? 'Contacted' : lead.draft ? 'Drafted' : 'New'; if (lead.stage === 'Contacted' && lead.step < DAYS[channel(lead)].length) lead.followup = today(); touch(lead); persist(); say(lead.name + ' is back on your list.'); }));
      // Whoever asked us to stop stays on the list, or the next search would find them again.
      if (!lead.do_not_contact) actions.append(button('Remove', () => {
        if (!confirm('Remove ' + lead.name + ' and the messages saved with them? This cannot be undone.')) return;
        ctx.data().leads = all.filter(row => row !== lead); ctx.data().messages = ctx.data().messages.filter(row => row.lead_id !== lead.id); persist(); say(lead.name + ' is removed.');
      }));
      row.append(text, actions); return row;
    }));
    if (!rows.length) root.append(elem('p', all.length ? 'Nobody matches.' : 'Nobody yet. Find people above to start.', 'mk-muted'));
    if (rows.length > 100) root.append(elem('p', 'Showing the 100 latest. Search to see others.', 'mk-muted'));
  }
  function renderAside(kept) {
    const root = o('aside'); if (root.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
    root.replaceChildren();
    const rows = [...kept.held.map(lead => [lead, lead.fit_notes || 'Their page tells people how to take peptides. Working with them could tie the store to human use.', true]), ...kept.missing.map(lead => [lead, lead.email ? 'Only an email address was found, and cold email is off without a mailing address.' : 'No email or profile found.', false])];
    o('aside-box').hidden = !rows.length; o('aside-title').textContent = 'Set aside (' + rows.length + ')';
    for (const [lead, why, risky] of rows.slice(0, 50)) {
      const row = elem('div', undefined, 'mk-out-row'), text = elem('div'); text.append(elem('strong', lead.name), elem('p', why, 'mk-muted')); row.append(text);
      const actions = elem('div', undefined, 'mk-out-actions');
      actions.append(risky ? button('Review anyway', () => { lead.risk_ok = true; touch(lead); persist(); say(lead.name + ' is back on your list.'); }) : button('Add contact', () => { adding = {id: lead.id, value: ''}; render(); root.querySelector('form input').focus(); }),
        button('Not a fit', () => { lead.stage = 'Dormant'; touch(lead); persist(); }));
      row.append(actions); root.append(row);
      if (adding.id === lead.id) root.append(contactForm(lead));
    }
  }
  function renderNumbers(kept) {
    const all = leads().filter(lead => lead.affiliate), rows = [['To send', kept.fresh.length], ['Follow-ups due', kept.follow.length], ['Replies to answer', kept.reply.length], ['Joined', all.filter(lead => lead.stage === 'Partner').length]];
    o('numbers').replaceChildren(...rows.map(([name, value]) => { const box = elem('div'); box.append(elem('dt', name), elem('dd', fmt(value))); return box; }));
    o('today').textContent = mailOn() ? fmt(server.sent_today) + ' of ' + rules().daily_limit + ' emails sent in the last 24 hours' : 'Cold email is off, so messages go out as direct messages';
    const helper = server.autopilot, waiting = helper?.waiting?.length || 0;
    if (rules().autopilot && helper) o('today').textContent += '. Instagram assistant: ' + fmt(helper.answered) + ' answered in 7 days, ' + fmt(waiting) + ' left for you';
    const body = o('results'); body.replaceChildren();
    for (const [name, via] of [['Email', 'email'], ['Direct message', 'dm']]) {
      const some = all.filter(lead => lead.step > 0 && channel(lead) === via), replied = some.filter(lead => lead.replied_at || ['Replied', 'Negotiating', 'Partner'].includes(lead.stage)).length, joined = some.filter(lead => lead.stage === 'Partner').length;
      const row = elem('tr'), head = elem('th', name); head.scope = 'row'; row.append(head);
      for (const value of [fmt(some.length), fmt(replied) + (some.length ? ' (' + Math.round(replied / some.length * 100) + '%)' : ''), fmt(joined)]) row.append(elem('td', value)); body.append(row);
    }
  }
  function render() {
    const kept = groups();
    renderNumbers(kept); renderQueue(); renderAside(kept); renderEveryone();
    o('write-box').hidden = !kept.write.length; o('write-text').textContent = kept.write.length + (kept.write.length === 1 ? ' person on your list has' : ' people on your list have') + ' no message yet.';
    o('write').textContent = 'Write ' + Math.min(10, kept.write.length) + (kept.write.length === 1 ? ' message' : ' messages');
    o('find-help').textContent = canFind() ? 'Searches public pages, checks the fit and writes the first messages. You review each one before it goes out.' : ctx.engine().reason || 'Connect Venice AI and a search service in Studio first.';
    buttons();
  }
  let filled = '';
  function fillRules() {
    // Only when something changed, so words that are typed but not saved yet stay.
    const set = rules(), deal = server.offer, print = JSON.stringify([set, ctx.data().style, deal]); if (print === filled || o('rules').contains(document.activeElement)) return; filled = print;
    o('address').value = set.address; o('sender').value = set.sender_name; o('limit').value = set.daily_limit; o('samples').checked = set.samples === true;
    for (const name of ['must', 'avoid', 'answers']) o(name).value = set[name]; o('voice').value = ctx.data().style || '';
    o('offer').textContent = deal ? deal.first_order + ' of a first order, ' + deal.later_orders + ' of every later one, ' + deal.customer_discount + ' off for the customer. ' + deal.link_days + '-day links, paid monthly from ' + deal.minimum_payout + '.' : '';
  }
  const select = o('audience');
  select.addEventListener('change', () => { o('query-label').textContent = select.value === 'custom' ? 'Describe them' : 'Anything to add? (optional)'; });
  o('find-form').addEventListener('submit', event => { event.preventDefault(); void run(() => find()); });
  o('write').addEventListener('click', () => void run(() => writeMany(groups().write)));
  o('refresh').addEventListener('click', () => void run(refresh));
  o('rules-form').addEventListener('submit', event => {
    event.preventDefault();
    ctx.data().outreach = {...rules(), address: clean(o('address').value, 240), sender_name: clean(o('sender').value, 80), daily_limit: Math.min(50, Math.max(1, Math.floor(Number(o('limit').value)) || 20)), samples: o('samples').checked,
      must: clean(o('must').value, 400), avoid: clean(o('avoid').value, 400), answers: clean(o('answers').value, 2500)};
    ctx.data().style = clean(o('voice').value, 2000);
    if (ctx.save()) { render(); o('rules-status').textContent = 'Saved. New messages use these rules.'; }
  });
  o('learn').addEventListener('click', () => void run(async () => {
    const status = o('rules-status'); status.textContent = 'Reading your past messages…';
    try { const result = await endpoint({action: 'affiliate_voice'}); o('voice').value = clean(result.style, 2000); status.textContent = 'Learned from ' + fmt(result.samples) + ' of your messages. Read it, change what you like, then save.'; o('voice').focus(); }
    catch (error) { status.textContent = error.message; }
  }));
  o('everyone').addEventListener('toggle', renderEveryone); o('search').addEventListener('input', renderEveryone);
  return {
    cancelled(id) { for (const [print, value] of requests) if (value === id) requests.delete(print); },
    render() { fillRules(); render(); },
    // Signed out: other people's messages leave the page.
    reset() { talk = null; drafts = {}; later = []; current = ''; checked = false; filled = ''; adding = {id: '', value: ''}; for (const id of ['queue', 'aside', 'everyone-rows']) o(id).replaceChildren(); delete o('queue').dataset.look; say(''); },
    status(value) {
      server = value || {}; select.replaceChildren(...(server.audiences || []).map(row => new Option(row.name, row.id)), new Option('Someone else', 'custom'));
    },
    recruit(pages) { ctx.switchPanel('outreach'); return run(() => find(pages)); },
    open() { if ([closeQuiet(), fromInstagram()].some(Boolean)) persist(); render(); if (!checked && !busy && leads().some(lead => lead.affiliate && lead.step > 0 && open(lead))) { checked = true; void run(refresh); } }
  };
}};
