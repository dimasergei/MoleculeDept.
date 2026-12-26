// Affiliate outreach: one queue that says who to write to next, what to say and
// when to follow up. Loaded before admin-marketing.js, which owns the records.
// While the daily run is on, the server finds, writes, sends and reads. The queue then holds only what is left for the
// owner's own hand, and nothing here starts that work a second time.
window.MoleculeOutreach = {
// First words of a link that lead to a post or to a page of the site itself, never to a person. The server keeps the
// same list (NOT_A_NAME in lib/affiliate-outreach.js), and a test holds the two together.
NOT_A_NAME: ['p', 'popular', 'reel', 'reels', 'explore', 'watch', 'channel', 'c', 'user', 'tag', 'shorts', 'playlist', 'results', 'home', 'i', 'search', 'intent', 'hashtag', 'settings', 'messages', 'notifications', 'r', 'comments', 'submit', 'login', 'signup', 'share', 'compose', 'stories', 'tv', 'accounts', 'direct', 'about', 'tos', 'privacy', 'jobs', 'download', 'premium', 'account', 'logout', 'legal', 'help', 'live', 'feed', 'hashtags', 'developer', 'press', 'terms', 'web', 'n', 's'],
// Whose profile a link on X or Reddit is, or null for any other site. The handle is empty when the link leads
// to a community, a search or a page of the site itself.
whose(link) {
  let url; try { url = new URL(link); } catch { return null; }
  const host = url.hostname.replace(/^(?:www|m|mobile|old|new|np)\./, ''), platform = host === 'reddit.com' ? 'Reddit' : ['x.com', 'twitter.com'].includes(host) ? 'X' : ''; if (!platform) return null;
  const [page = '', next = ''] = url.pathname.split('/').filter(Boolean), name = page.replace(/^@/, '');
  // Reddit keeps people under /user/ and /u/. Everything else there is a community or a page of the site.
  if (platform === 'Reddit') return ['user', 'u'].includes(page.toLowerCase()) && /^[\w-]{3,20}$/.test(next) ? {platform, handle: 'u/' + next, url: 'https://www.reddit.com/user/' + next + '/'} : {platform, handle: '', page};
  return /^\w{1,15}$/.test(name) && !this.NOT_A_NAME.includes(name.toLowerCase()) ? {platform, handle: '@' + name, url: 'https://x.com/' + name} : {platform, handle: '', page};
},
mount(ctx) {
  'use strict';
  const {$, elem, clean, fmt, uid, today, safeURL, endpoint} = ctx;
  const o = id => $('mk-out-' + id);
  const DAYS = {email: [4, 6, 7], dm: [5, 7]};
  const STEP = ['intro', 'followup_1', 'followup_2'];
  const STEP_NAME = {intro: 'First message', followup_1: 'Second message', followup_2: 'Last message'};
  const DM_LIMIT = 900;
  // Where a person can be reached by direct message, and the sites that belong to each place.
  const PLACES = ['Instagram', 'TikTok', 'YouTube', 'X', 'Reddit', 'Other'];
  const SITES = [['Instagram', 'instagram.com'], ['TikTok', 'tiktok.com'], ['YouTube', 'youtube.com'], ['X', 'x.com'], ['X', 'twitter.com'], ['Reddit', 'reddit.com']];
  const ELSEWHERE = ['TikTok', 'YouTube', 'X', 'Reddit'];
  const {NOT_A_NAME} = window.MoleculeOutreach;
  const NOT_A_CHANNEL = ['watch', 'shorts', 'playlist', 'results', 'embed', 'live', 'clip', 'hashtag', 'feed', 'post'];
  let server = {}, current = '', wanted = '', busy = false, later = [], drafts = {}, checked = false;
  let talk = null, adding = {id: '', value: ''}; // The email conversation that is open, and the contact being typed in.
  let heard = {id: '', value: '', at: ''}; // The answer someone gave on a channel no app can read, being pasted in.
  const requests = new Map(); // What was sent, and under which request.
  const leads = () => ctx.data().leads;
  const rules = () => ({address: '', sender_name: '', daily_limit: 400, samples: false, must: '', avoid: '', answers: '', autopilot: false, questions: [], ...(ctx.data().outreach || {})});
  // 20 was the start value of this page once, so a saved 20 means 400 unless the owner chose it since. The server reads it the same way.
  const limit = () => rules().daily_limit === 20 && rules().limit_set !== true ? 400 : rules().daily_limit;
  const auto = () => ctx.automatic();
  const day = add => { const date = new Date(); date.setDate(date.getDate() + add); return date.toLocaleDateString('en-CA'); };
  const say = (text, error = false) => { const el = o('status'); el.textContent = text || ''; el.classList.toggle('is-error', error); };
  const profile = lead => safeURL(lead.profile_url) || (lead.platform !== 'Other' ? safeURL(lead.url) : '');
  // Without a mailing address cold email is not lawful, so everything goes by direct message.
  const mailOn = () => rules().address.trim().length >= 12;
  const channel = lead => lead.step > 0 && lead.channel ? lead.channel : profile(lead) && (lead.channel === 'dm' || !lead.email || !mailOn()) ? 'dm' : lead.email ? 'email' : 'dm';
  const step = lead => STEP[lead.step || 0];
  // The rules of their platform, which the server owns: the longest first message, whether it may carry a link,
  // the wait before the one follow-up and what to tell the owner. Without them the page keeps the rules it always had.
  const ruleOf = lead => server.channels?.[lead.platform] || server.channels?.Other || {limit: DM_LIMIT, link: true, wait: DAYS.dm[0], notice: lead.platform === 'Other' ? 'Apps cannot send this one for you.' : lead.platform + ' does not let apps send the first message.'};
  // What in a direct message breaks the rule of its platform. Messages saved under older rules, or written as an email, can.
  const WEB = /https?:\/\/|\bwww\.|\b[A-Za-z0-9][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)*\.(?:[a-z]{2,}|[A-Z]{2,})(?![\w-])|\bdot (?:com|net|org|io|shop|store|site)\b/;
  const misfit = (lead, text) => {
    const law = ruleOf(lead), words = text.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, ' ');
    return [!law.link && WEB.test(words) && 'It has a web address in it.', text.length > law.limit && 'It is ' + text.length + ' characters long, and the limit is ' + law.limit + '.',
      lead.platform === 'Reddit' && !/\b(?:I|we) (?:run|own)\b/i.test(text) && 'It does not say that you run the store.'].filter(Boolean).join(' ');
  };
  const waits = (lead, via = channel(lead)) => via === 'dm' ? [ruleOf(lead).wait, DAYS.dm[1]] : DAYS.email;
  // How they are reached, for the list and the results: by email, or on their platform.
  const place = lead => channel(lead) === 'email' ? 'Email' : PLACES.includes(lead.platform) ? lead.platform : 'Other';
  const open = lead => !lead.do_not_contact && !['Dormant', 'Partner'].includes(lead.stage);
  const held = lead => lead.risk === 'human_use' && !lead.risk_ok;
  const unsent = lead => open(lead) && !lead.step && ['New', 'Qualified', 'Drafted'].includes(lead.stage);
  const reachable = lead => Boolean(profile(lead) || lead.email && mailOn());
  const due = lead => open(lead) && lead.step > 0 && lead.step < waits(lead).length && lead.stage === 'Contacted' && lead.followup && lead.followup <= today() && (channel(lead) === 'dm' || mailOn());
  // The engine finds answers by email and on Instagram itself. On every other channel the owner tells it that someone answered.
  const byHand = lead => lead.affiliate === true && lead.step > 0 && channel(lead) === 'dm' && lead.platform !== 'Instagram' && !lead.do_not_contact && !lead.reply_pending;
  const direct = lead => !lead.reply_thread && channel(lead) === 'dm';
  const written = lead => Boolean(lead.draft) && lead.affiliate === true;
  // Whose answer is still looked for: everyone we wrote to who is waiting, and for 45 days whoever was closed
  // or has joined. An answer to the last message often comes after its waiting time.
  const lately = lead => Date.now() - Date.parse(lead.last_sent_at) < 45 * 86400000;
  // On the list, but not by their own request, so the owner could take them off again.
  const undoable = lead => lead.affiliate && lead.step > 0 && lead.do_not_contact === true && ['owner', 'no'].includes(lead.stopped_by) && lately(lead);
  const answerable = lead => lead.affiliate && lead.step > 0 && !lead.do_not_contact && (open(lead) || lately(lead));

  // YouTube and plain websites have no chat, so nobody can send those by hand. The daily run looks for an address of theirs instead.
  const chats = lead => !['YouTube', 'Other'].includes(lead.platform) || lead.step > 0;

  function groups() {
    const all = leads();
    const reply = all.filter(lead => lead.reply_pending && !lead.do_not_contact), follow = all.filter(due);
    const fresh = all.filter(lead => unsent(lead) && written(lead) && !held(lead) && reachable(lead)).sort((a, b) => (b.fit_score || 0) - (a.fit_score || 0));
    const write = all.filter(lead => unsent(lead) && !written(lead) && !held(lead) && reachable(lead));
    return {reply, follow, fresh, write, held: all.filter(lead => unsent(lead) && held(lead)), missing: all.filter(lead => unsent(lead) && !reachable(lead))};
  }
  // Emails the daily run sends without the owner. It names the first hundred, and says how many there are.
  const going = () => auto() ? (ctx.daily().sending || []).filter(row => row.lead_id) : [];
  function mine() {
    const {reply, follow, fresh} = groups(); if (!auto()) return [...reply, ...follow, ...fresh];
    const run = ctx.daily(), sent = new Set(going().map(row => row.lead_id)), asked = new Set((run.needs_you || []).map(row => row.lead_id)), more = (run.counts?.waiting || 0) > sent.size || !run.day;
    // An answer by email is read and answered by the daily run, unless it says that it needs the owner.
    const left = [...reply.filter(lead => direct(lead) || asked.has(lead.id)), ...[...follow, ...fresh].filter(lead => channel(lead) === 'dm' ? chats(lead) : asked.has(lead.id) || !sent.has(lead.id) && !more)];
    return [...left.filter(lead => asked.has(lead.id)), ...left.filter(lead => !asked.has(lead.id))];
  }
  function queue() {
    const all = mine(), picked = wanted && wanted === current && leads().find(lead => lead.id === wanted); if (picked && !all.includes(picked) && (picked.reply_pending || due(picked) || unsent(picked) && written(picked) && reachable(picked)) && !picked.do_not_contact) all.unshift(picked);
    return [...all.filter(lead => !later.includes(lead.id)), ...later.map(id => all.find(lead => lead.id === id)).filter(Boolean)];
  }
  // A last message without an answer closes the prospect after its waiting time. People we emailed are closed
  // only after the mailbox was asked about them, or an answer to the last message would not be found.
  function closeQuiet(mailAsked) {
    let changed = false;
    for (const lead of leads()) if (lead.affiliate && lead.stage === 'Contacted' && !lead.reply_pending && lead.step >= waits(lead).length && lead.followup && lead.followup <= today() && (mailAsked || channel(lead) !== 'email' || !lately(lead))) {
      lead.stage = 'Dormant'; lead.followup = ''; lead.updated = new Date().toISOString(); changed = true;
    }
    return changed;
  }
  // The mark goes to every record with the same address, because an email to one of them reaches the same person. The
  // server has not blocked that address yet, and stop_unsaved says so until it has.
  function stopAll(lead, mark, at = '') {
    const email = address(lead).toLowerCase(), rows = leads().filter(row => !row.do_not_contact && !(at && row.unstopped_at > at) && (row === lead || email && address(row).toLowerCase() === email));
    for (const row of rows) ctx.stopFor(row, {...mark, stop_unsaved: Boolean(row.email)}); return rows.length > 0;
  }
  // Someone who answered on Instagram is with the assistant now, so the queue stops writing to them.
  function fromInstagram() {
    let changed = false; const plain = value => String(value || '').toLowerCase().replace(/^@/, '').trim();
    for (const row of server.autopilot?.contacts || []) for (const lead of leads()) {
      // The same name on another platform is someone else.
      if (!lead.affiliate || !row.username || ELSEWHERE.includes(lead.platform) || plain(lead.handle) !== plain(row.username)) continue;
      // Stopped in the chat, so no email goes to them either, from any record. Someone who was taken off the list after that stays off it.
      if (row.stage === 'stopped') { if (lead.do_not_contact || !(lead.unstopped_at > String(row.at || ''))) changed = stopAll(lead, {stopped_by: lead.do_not_contact ? lead.stopped_by : row.by}, String(row.at || '')) || changed; continue; }
      if (lead.do_not_contact) continue;
      const next = row.joined ? {stage: 'Partner'} : ['New', 'Qualified', 'Drafted', 'Contacted'].includes(lead.stage) ? {stage: 'Replied', replied_at: row.at} : null;
      if (!next || next.stage === lead.stage) continue;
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
    if (auto()) { say('The daily run finds people by itself. Turn it off first to search from here.', true); return; }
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
  const address = lead => ctx.emailAddress(lead.email);
  // Someone on the do-not-contact list is not answered. If they wrote since, the server reads whether they ask for it themselves.
  function replies(some, threads, wrote) {
    let found = 0;
    for (const thread of Array.isArray(threads) ? threads : []) {
      const from = ctx.emailAddress(thread.from).toLowerCase(), lead = some.find(row => address(row).toLowerCase() === from);
      // Only an email that is newer than our last message, or than the answer we already know, counts.
      if (!lead || lead.reply_pending || !(Date.parse(thread.date) > (Date.parse(lead.replied_at || lead.last_sent_at) || 0))) continue;
      if (lead.do_not_contact) { if (!(Date.parse(wrote.get(lead)?.date) > Date.parse(thread.date))) wrote.set(lead, thread); continue; }
      // What the last answer said does not speak for this one.
      delete lead.reply_intent; delete lead.reply_note;
      Object.assign(lead, {reply_pending: true, reply_thread: clean(thread.id, 200), reply_snippet: clean(thread.snippet, 500), replied_at: new Date(thread.date).toISOString(), followup: ''});
      // Someone who was closed for staying silent is open again.
      if (['Contacted', 'Dormant'].includes(lead.stage)) lead.stage = 'Replied';
      touch(lead); found++;
    }
    return found;
  }
  // One question to the mailbox about a group of people, page by page. true: it answered in full. false: it
  // had more than fits. null: it wants a confirmation first or the owner cancelled, so nobody here is checked.
  async function inbox(some, tally) {
    const query = 'newer_than:45d {' + some.map(lead => 'from:' + address(lead)).join(' ') + '}'; let token = '', pages = 0, whole = true, late = false;
    do {
      let answer = null;
      await ctx.mailRequest({action: 'email_inbox', query, ...(token ? {page_token: token} : {})}, result => { answer = result; const found = replies(some, result.threads, tally.wrote); tally.found += found; if (late && found) persist(); }, o('status'));
      if (!answer) { late = true; return null; }
      token = clean(answer.next_page_token, 1500); if (answer.truncated) whole = false;
    } while (token && ++pages < 4);
    return whole && !token;
  }
  // More emails than one answer holds: ask again for half of the people at a time, down to one person.
  async function lookUp(some, tally) {
    const whole = await inbox(some, tally); if (whole === null) return false;
    if (whole || some.length === 1) { tally.checked += some.length; return true; }
    const half = Math.ceil(some.length / 2);
    return await lookUp(some.slice(0, half), tally) && await lookUp(some.slice(half), tally);
  }
  // An email from somebody the owner stopped, or who said a plain no. Their own request takes the place of that mark.
  async function wroteAgain(lead, thread) {
    const epoch = ctx.epoch(); let result;
    // What cannot be read now is found at the next check, and read again before anybody comes off the list.
    try { result = await endpoint({action: 'affiliate_stop', email: address(lead), lead_id: lead.id, reason: WHY[lead.stopped_by], wrote: true}); } catch { return false; }
    if (ctx.epoch() !== epoch) return false;
    Object.assign(lead, {reply_thread: clean(thread.id, 200), reply_snippet: clean(thread.snippet, 500), replied_at: new Date(thread.date).toISOString()});
    if (result.theirs === true) ctx.stopFor(lead, {stopped_by: 'them'}); else touch(lead);
    persist(); return result.theirs === true;
  }
  async function refresh() {
    if (auto()) return;
    const epoch = ctx.epoch(), notes = []; let complete = true, blocked = true;
    if (fromInstagram()) persist();
    // A block the server did not take is tried again. Until then the mark on the list keeps the person safe.
    // One that fails does not hold up the others.
    const failed = new Map();
    for (const lead of leads().filter(row => row.do_not_contact && row.stop_unsaved)) {
      if (!lead.stop_unsaved) continue;
      const why = await block(lead); if (ctx.epoch() !== epoch) return; if (why) { failed.set(why, [...failed.get(why) || [], lead.name]); blocked = false; }
    }
    for (const [why, names] of failed) notes.push(blockNote(why, ' for ' + names.join(', ')));
    const waiting = leads().filter(lead => (answerable(lead) && !lead.reply_pending || undoable(lead)) && address(lead)), reads = ctx.mailbox().connected === true;
    // Without a mailbox nobody was asked, and “Up to date” would not be true for people we emailed.
    if (!reads && waiting.some(lead => channel(lead) === 'email')) notes.push('Gmail is not connected, so replies by email were not checked.');
    if (waiting.length && reads) {
      // Everyone is asked about, 25 people at a time, and never with more words than the mailbox takes in one search.
      const sets = [[]], tally = {found: 0, checked: 0, wrote: new Map()}; let size = 0, broken = '';
      for (const lead of waiting) { const more = address(lead).length + 6; if (sets[sets.length - 1].length >= 25 || size + more > 1700) { sets.push([]); size = 0; } sets[sets.length - 1].push(lead); size += more; }
      for (const some of sets) {
        say('Checking for replies…' + (sets.length > 1 ? ' ' + fmt(tally.checked) + ' of ' + fmt(waiting.length) : ''));
        // A mailbox that fails half way does not undo what was found before.
        try { complete = await lookUp(some, tally); } catch (error) { complete = false; broken = error.message + ' '; }
        if (ctx.epoch() !== epoch) return; if (!complete) break;
      }
      if (tally.found) persist();
      const asks = []; for (const [lead, thread] of tally.wrote) { if (await wroteAgain(lead, thread)) asks.push(lead.name); if (ctx.epoch() !== epoch) return; }
      if (tally.found || complete) notes.push(tally.found ? tally.found + (tally.found === 1 ? ' new reply.' : ' new replies.') : 'No new replies.');
      if (asks.length) notes.push(asks.join(', ') + ' wrote again and asked you to stop, so only they can undo that now.');
      // The mailbox did not answer for everyone, and the page says so instead of “No new replies”.
      if (!complete) notes.push(broken + (tally.checked ? 'Only ' + fmt(tally.checked) + ' of ' + fmt(waiting.length) + ' people were checked. Choose “Check replies” to check the rest.' : 'Replies could not be checked. Choose “Check replies” to try again.'));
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
    closeQuiet(complete && reads);
    persist(); say(notes.join(' ') || 'Up to date.', !complete || !blocked);
  }
  const INTENT = {interested: 'They are interested.', question: 'They have a question.', negotiating: 'They want different terms.', not_interested: 'They are not interested.', unsubscribe: 'They asked us to stop writing.', other: ''};
  function explain(result) {
    const parts = [INTENT[result.intent], clean(result.summary, 240)];
    if (result.intent === 'unsubscribe') parts.push('Do not reply. Mark them “Do not contact”.');
    else if (result.intent === 'not_interested') parts.push('Once your thank you is sent, they go on your do-not-contact list.');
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
      talk = {id: lead.id, thread, to: theirs ? ctx.emailAddress(theirs.from) : lead.email, subject: /^re:/i.test(subject) ? subject : 'Re: ' + subject, text: auto() ? clean(lead.draft, 6000) : ''};
      say(''); render();
      // The daily run has written its answer already, or it says why the owner has to.
      if (canWrite() && !auto()) await writeReply(lead);
    }, o('status'));
  }
  // What was said so far. By email it is the open conversation. On other channels it is what we sent and what the owner pasted in.
  const said = (lead, open) => open ? (open.thread.truncated ? 'Partial conversation: earlier or longer messages were left out.\n\n' : '') + open.thread.messages.slice(-4).map(row => clean(row.from, 250) + ': ' + clean(row.body, 1500)).join('\n\n').slice(-5800)
    : (ctx.data().messages.filter(row => row.lead_id === lead.id).slice(-6).map(row => (row.type === 'inbound' ? 'Them: ' : 'Us: ') + clean(row.text, 1500)).join('\n\n') || 'Them: ' + clean(lead.reply_snippet, 500)).slice(-5800);
  async function writeReply(lead) {
    const epoch = ctx.epoch(), open = direct(lead) ? null : talk;
    say('Writing an answer to this conversation…');
    const result = await request(lead, {step: 'reply', channel: open ? 'email' : 'dm', context: said(lead, open), previous: lead.draft});
    if (ctx.epoch() !== epoch || (open ? talk !== open : !lead.reply_pending)) return;
    lead.reply_intent = result.intent; lead.reply_note = clean(result.summary, 300); touch(lead);
    if (open) open.text = clean(result.message, 6000); else drafts[lead.id] = {message: clean(result.message, DM_LIMIT)};
    let failed = '';
    if (result.intent === 'unsubscribe') { if (open) talk = null; else delete drafts[lead.id]; failed = await stop(lead, 'them'); } else persist();
    say(explain(result) + (result.intent === 'unsubscribe' ? ' They are now on your do-not-contact list.' + failed : ''), Boolean(failed)); render();
  }
  // Their answer on a channel no app can read. It is kept in the fields an email reply uses, so the same card
  // and the same writer take it from here, and a “no” puts them on the do-not-contact list.
  async function takeAnswer(lead, text) {
    const at = new Date().toISOString();
    ctx.data().messages.push({id: uid(), lead_id: lead.id, type: 'inbound', channel: 'dm', text, at});
    Object.assign(lead, {reply_pending: true, reply_snippet: clean(text, 500), replied_at: at, followup: ''});
    for (const name of ['reply_thread', 'reply_intent', 'reply_note']) delete lead[name];
    if (['Contacted', 'Dormant'].includes(lead.stage)) lead.stage = 'Replied';
    heard = {id: '', value: '', at: ''}; delete drafts[lead.id]; later = later.filter(id => id !== lead.id); current = lead.id; touch(lead); persist();
    if (canWrite()) await writeReply(lead); else say('Saved. Write your answer under Next up.');
  }
  // Our answer is out. It is kept with their messages, and they leave the replies to answer.
  function answered(lead, via, subject, message, receipt) {
    const at = new Date().toISOString(); note(lead, via, subject, message, at, receipt);
    if (['New', 'Qualified', 'Drafted', 'Contacted', 'Replied'].includes(lead.stage)) lead.stage = 'Negotiating';
    delete lead.reply_pending; delete drafts[lead.id]; lead.last_sent_at = at; lead.draft = ''; lead.draft_subject = ''; talk = null; current = ''; touch(lead); persist();
  }
  // Our emails say that “no thanks” is enough, so by email these words are a request of their own, and the server never
  // lets the owner undo it. What stands under the line of a mail program is our own email, not theirs.
  const saidNo = lead => Boolean(lead.reply_thread) && [lead.reply_snippet, ...(talk?.id === lead.id ? talk.thread.messages.filter(row => row.outgoing !== true).map(row => row.body) : [])]
    .some(text => /\bno[,.!]?\s+(?:thanks?|thank you)\b/i.test(String(text || '').split(/\n[ \t]*>|\bOn (?:[A-Z][a-z]{2}[a-z]*,? |\d)[^\n]{5,200}(?:\n[^\n]{0,120})?\bwrote:|\bFrom: |This is an invitation to our affiliate program/)[0]));
  // A “no” gets one thank you, and then nobody writes to them again. The page says so before it is sent.
  async function endNo(lead, final) {
    if (lead.reply_intent !== 'not_interested') return '';
    if (final) return ' They said no thanks to our email, so they are now on your do-not-contact list.' + await stop(lead, 'them');
    return ' They said no, so they are now on your do-not-contact list. To undo it, open “Everyone on your list” and choose “Take off the list”.' + await stop(lead, 'no');
  }
  async function sendReply(lead) {
    const open = talk, final = saidNo(lead), to = clean(open.to, 254), subject = clean(open.subject, 200), message = clean(open.text, 6000);
    if (!to || ctx.emailAddress(to) !== to || !subject || !message) { say('Check the address, the subject and the message first.', true); return; }
    say('Sending…');
    await deliver({action: 'email_send', to, subject, body: message, thread_id: open.thread.id, lead_id: lead.id}, async result => {
      if (lead.email.toLowerCase() !== to.toLowerCase()) { lead.email = to; lead.contact_verified = false; }
      answered(lead, 'email', subject, message, result.receipt?.id); say('Your answer to ' + lead.name + ' is sent.' + await endNo(lead, final));
    });
  }
  // Who put someone on the list decides who may take them off again: the owner, their plain “no”, or their own request.
  const WHY = {owner: 'Set by the owner', no: 'Said no in a reply', them: 'Asked us to stop in a reply'};
  // The address is blocked on the server as well. The answer is what went wrong, or nothing.
  async function block(lead) {
    const epoch = ctx.epoch(), email = address(lead) || lead.email, done = () => { for (const row of leads()) if (row === lead || row.do_not_contact && row.stopped_by === lead.stopped_by && (address(row) || row.email).toLowerCase() === email.toLowerCase()) { delete row.stop_unsaved; touch(row); } persist(); };
    try { await endpoint({action: 'affiliate_stop', email, lead_id: lead.id, reason: WHY[lead.stopped_by] || 'Asked us to stop'}); }
    catch (error) {
      if (ctx.epoch() !== epoch) throw error;
      // An address the server does not take as one gets no email either, so trying again would change nothing.
      if (error.status === 400) { done(); return '“' + email + '” is not a valid email address, so there is nothing to block.'; }
      return error.message;
    }
    done(); return '';
  }
  const blockNote = (why, whose = '') => 'The email block' + whose + ' could not be saved: ' + why + (/nothing to block\.$/.test(why) ? '' : ' Choose “Check replies” to try again.');
  // The mark is saved first, so no request that fails afterwards can lose it. What is left to do is said, not thrown.
  async function stop(lead, by) {
    const mark = {stopped_by: lead.reply_intent === 'unsubscribe' ? 'them' : by};
    ctx.stopFor(lead, {...mark, stop_unsaved: Boolean(lead.email)}); stopAll(lead, mark); persist(); if (!lead.email) return '';
    const failed = await block(lead); return failed && ' ' + blockNote(failed);
  }
  // The server knows whether they asked for it themselves, and then it refuses. It reads the saved list, so that goes first.
  async function unstop(lead) {
    const epoch = ctx.epoch(); say('Checking who asked for it…'); await ctx.flush(); let result;
    try { result = await endpoint({action: 'affiliate_unstop', ...(lead.email ? {email: lead.email} : {}), lead_id: lead.id}); }
    catch (error) {
      if (ctx.epoch() !== epoch || error.status >= 400 && error.status < 500) throw error;
      // No clear no: the server may have let go before the answer was lost. They are still on this list, so the address is blocked again.
      if (lead.email) { lead.stop_unsaved = true; touch(lead); persist(); }
      throw Error(error.message + ' ' + lead.name + ' stays on your do-not-contact list.' + (lead.email ? ' Choose “Check replies” to save the email block again.' : ''));
    }
    if (ctx.epoch() !== epoch) return;
    // The server let go of every record of this person, also through a third one, so the page does the same.
    const same = [lead]; for (const one of same) for (const row of leads()) if (!same.includes(row) && ctx.samePerson(row, one)) same.push(row);
    for (const row of same) if (row === lead || row.do_not_contact) { ctx.unstopFor(row); row.updated = lead.updated; }
    persist(); say(lead.name + ' is off your do-not-contact list. To write to them again, choose “Put back”.' + (result.unseen?.length ? ' Their messages on ' + result.unseen.join(' and ') + ' could not be checked, so look there first for one that asks you to stop.' : ''));
  }
  const note = (lead, via, subject, message, at, receipt) => ctx.data().messages.push({id: uid(), lead_id: lead.id, type: 'outbound', channel: via, confirmed: via === 'email', provider_receipt: clean(receipt, 300), text: clean((subject ? subject + '\n\n' : '') + message, 4000), at});
  // The same words keep the same request, so a retry can never send twice.
  async function deliver(body, done) {
    const print = JSON.stringify(body), send = () => {
      if (!requests.has(print)) requests.set(print, uid());
      return ctx.mailRequest({...body, request_id: requests.get(print), reviewed: true}, result => {
        if (result.sent !== true) throw Error('Gmail has not confirmed this email. Check Gmail Sent before you try again.');
        requests.delete(print); return done(result);
      }, o('status'));
    };
    try { await send(); }
    catch (error) {
      // The mailbox recorded that this request never left. Only then start another.
      if (!/failed before completion/.test(error.message)) throw error;
      requests.delete(print); await send();
    }
  }
  const nextEmail = () => canSend() ? going().filter(row => row.state === 'waiting' && row.step !== 'reply').map(row => ctx.find(row.lead_id)).find(lead => lead?.draft && lead.draft_subject && !lead.reply_pending && open(lead) && (lead.contact_verified || lead.contact_confirmed)) : undefined;
  function sentStep(lead, subject, message, via, receipt = '') {
    const at = new Date().toISOString(), done = (lead.step || 0) + 1, wait = waits(lead, via)[done - 1];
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

  // The daily run left this one out. The owner looked at it, and hands it over, with their own words when they changed any.
  async function release(lead, view) {
    if (lead.contact_verified !== true && view.confirm?.checked !== true) { say('Tick the box to confirm that this is their published business address.', true); view.confirm.focus(); return; }
    if (view.confirm?.checked) lead.contact_confirmed = true;
    const subject = view.subject.value.trim(), message = view.text.value.trim(); if (!subject || !message) { say('Check the subject and the message first.', true); return; }
    Object.assign(lead, {draft: message, draft_subject: subject}); delete drafts[lead.id]; touch(lead); ctx.save(); await ctx.flush();
    const no = (await endpoint({action: 'daily_approve', ids: [lead.id]})).refused?.[0]; if (no) { say(no.why, true); return; }
    current = ''; await ctx.look(); say('The email to ' + lead.name + ' goes out by itself.');
  }
  const entry = (label, value, keep, tag = 'input') => { const box = elem('label', label), el = elem(tag); el.value = value; el.addEventListener('input', () => keep(el.value)); box.append(el); return [box, el]; };
  // No app may send a direct message for the owner, so the text is copied and their profile opens beside it.
  const copyOpen = (lead, field) => button('Copy and open profile', () => {
    const link = profile(lead), tab = link ? window.open(link, '_blank') : null; if (tab) tab.opener = null;
    navigator.clipboard.writeText(field.value).then(() => say('Copied. Paste it, send it, then choose “Mark as sent”.'), () => { field.focus(); field.select(); say('Select and copy the text by hand.', true); });
  }, sendable(lead));
  // One press sends one message. The small extension in companion/sender does it in the owner's own signed-in Chrome,
  // and marks here only what really left. It works on the two platforms that have a chat on the web for everyone.
  const SENDS = {Instagram: /^[\w.]{1,30}$/, X: /^\w{1,15}$/};
  const who = lead => { let name = String(lead.handle || '').replace(/^@/, ''); if (!name) try { name = new URL(profile(lead)).pathname.split('/')[1]; } catch { /* No name, no button. */ } return name; };
  const sendable = lead => { const name = who(lead); return Boolean(SENDS[lead.platform]?.test(name)) && !NOT_A_NAME.includes(name.toLowerCase()); }, sender = () => Number(document.documentElement.dataset.sender) || 0, hasSender = () => sender() > 0;
  function hand(lead, text, sweepId) {
    return new Promise(resolve => {
      const id = ctx.uid(), end = result => { clearTimeout(timer); window.removeEventListener('message', heard); resolve(result); };
      const heard = event => { if (event.source === window && event.data?.sender === 'done' && event.data.id === id) end(event.data); };
      const timer = setTimeout(() => end({ok: false, why: 'Chrome did not say whether the message left. Look at the chat before you try again.'}), 90000);
      window.addEventListener('message', heard); window.postMessage({sender: 'send', id, platform: lead.platform, handle: who(lead), text, ...(sweepId ? {run: sweepId} : {})}, location.origin);
    });
  }
  const sendButton = (lead, field, sent) => {
    const go = button('Send on ' + lead.platform, () => {
      const text = field.value.trim(); if (!text) return;
      if (!hasSender()) { say('Add the Send button to Chrome once: open chrome://extensions, turn on Developer mode, choose “Load unpacked” and pick the folder “Molecule Send button” on your Desktop. Then reload this page.', true); return; }
      say('Sending to ' + lead.name + '…'); void run(async () => { const result = await hand(lead, text); if (result.ok) await sent(text); else say(result.why, true); });
    }, false); return go;
  };
  // One press may also send every ready message, one after the other. The extension sets the pace and ends a run
  // after 25 messages. A refusal by the platform, or anything unclear, ends it at once; somebody who takes no messages
  // is left out. Each platform gets at most twenty a day this way, because more gets an account blocked.
  const MOST_A_DAY = 20, ENDS = /Sign in|unlock Chat|refused|did not show|did not answer|did not say|closed or changed/i, bar = elem('div', undefined, 'mk-out-bar'), skipped = new Set();
  let sweep = null;
  const sentToday = site => leads().filter(lead => lead.platform === site && lead.channel === 'dm' && lead.step > 0 && lead.last_sent_at && new Date(lead.last_sent_at).toDateString() === new Date().toDateString()).length;
  const ready = () => { const room = {}; return queue().filter(lead => !lead.reply_pending && lead.draft?.trim() && !lead.do_not_contact && channel(lead) === 'dm' && sendable(lead) && !skipped.has(lead.id) && !misfit(lead, lead.draft.trim()) && (room[lead.platform] ??= MOST_A_DAY - sentToday(lead.platform)) > 0 && room[lead.platform]-- > 0); };
  function renderSweep(now) {
    const list = sweep ? [] : ready(); bar.hidden = !sweep && list.length < 2; bar.replaceChildren(); if (bar.hidden) return;
    if (sweep) { bar.append(elem('p', sweep.stop ? 'Stopping…' : now ? 'Sending ' + (sweep.done + 1) + ' of ' + sweep.total + ', to ' + now.name + '…' : sweep.sent + ' of ' + sweep.total + ' sent. The next one goes in about a minute. Keep this tab open.'), button('Stop', () => { sweep.stop = true; sweep.wake?.(); renderSweep(); })); return; }
    bar.append(elem('p', list.length + ' messages are ready for ' + [...new Set(list.map(lead => lead.platform))].join(' and ') + '. One press sends them one after the other, about a minute apart.'), button('Send all ' + list.length, () => void sendAll(), false));
  }
  async function sendAll() {
    if (sweep) return; const ids = ready().map(lead => lead.id), id = uid(); if (!ids.length) return;
    if (sender() < 2) { say(sender() ? 'Update the Send button once: open chrome://extensions, press the round arrow on “Molecule Dept. Send button”, then reload this page.' : 'Add the Send button to Chrome once: open chrome://extensions, turn on Developer mode, choose “Load unpacked” and pick the folder “Molecule Send button” on your Desktop. Then reload this page.', true); return; }
    const mine = sweep = {total: ids.length, done: 0, sent: 0, out: [], stop: false, why: ''}; window.postMessage({sender: 'run', id}, location.origin); say('');
    for (const leadId of ids) {
      const lead = ctx.find(leadId), text = lead?.draft?.trim(); if (mine.stop) break;
      if (!text || lead.reply_pending || !sendable(lead)) { mine.done++; continue; }
      renderSweep(lead); const result = await hand(lead, text, id);
      if (result.ok) { mine.sent++; sentStep(lead, '', text, 'dm'); } else if (result.halt || ENDS.test(result.why)) { mine.why = result.why; break; } else { mine.out.push(lead.name); skipped.add(lead.id); }
      if (++mine.done < ids.length && !mine.stop) { renderSweep(); await new Promise(resolve => { mine.wake = resolve; setTimeout(resolve, result.next ?? 60000); }); }
    }
    window.postMessage({sender: 'stop'}, location.origin); sweep = null; render();
    say('Sent ' + mine.sent + ' of ' + mine.total + '.' + (mine.out.length ? ' Not sent to ' + mine.out.join(', ') + ', who cannot be messaged there.' : '') + (mine.why ? ' It stopped: ' + mine.why : mine.stop ? ' You stopped it.' : ''), Boolean(mine.why));
  }
  // “They answered” opens a box for what the person wrote. Nothing about them changes until it is saved.
  const heardButton = (lead, at) => button('They answered', () => {
    // One box at a time: a box that was open for someone else closes, wherever the keyboard was.
    document.activeElement?.closest?.('.mk-out-heard') && document.activeElement.blur();
    heard = {id: lead.id, value: '', at}; render(); o(at === 'queue' ? 'queue' : 'everyone-rows').querySelector('.mk-out-heard textarea')?.focus();
  });
  function heardForm(lead) {
    const form = elem('form', undefined, 'mk-out-contact mk-out-heard'), [box, input] = entry('What they wrote', heard.value, value => { heard.value = value; }, 'textarea'), save = elem('button', 'Read and answer', 'mk-button');
    input.rows = 4; input.maxLength = 4000; save.type = 'submit'; form.append(box, save, button('Cancel', () => { heard = {id: '', value: '', at: ''}; render(); }));
    form.addEventListener('submit', event => {
      event.preventDefault(); const text = clean(input.value, 4000);
      if (!text) { say('Paste what they wrote first.', true); input.focus(); return; }
      input.blur(); void run(() => takeAnswer(lead, text));
    });
    return form;
  }
  function replyCard(lead) {
    const card = elem('article', undefined, 'mk-out-card'), open = talk?.id === lead.id ? talk : null, actions = elem('div', undefined, 'mk-out-actions');
    card.append(heading(lead, 'Reply'));
    if (!open && lead.reply_snippet) card.append(elem('blockquote', lead.reply_snippet, 'mk-out-quote'));
    if (lead.reply_note) card.append(elem('p', lead.reply_note, 'mk-muted'));
    if (direct(lead)) {
      // The answer goes out the way the first message did: written here, sent by the owner.
      const kept = drafts[lead.id]?.message ?? (auto() ? lead.draft : ''), [box, text] = entry('Your answer', kept, value => { drafts[lead.id] = {message: value}; }, 'textarea');
      text.rows = 8; text.maxLength = DM_LIMIT; card.append(box, elem('p', sendable(lead) ? 'Send puts this in your chat with them, from your own account.' : 'Copy this, paste it in your chat with them, then mark it as sent.', 'mk-muted'));
      const gone = async message => { answered(lead, 'dm', '', message); say('Sent to ' + lead.name + '.' + await endNo(lead)); };
      const again = button(kept ? 'Write it again' : 'Write the answer', () => void run(() => writeReply(lead))); again.disabled = !canWrite();
      actions.append(...(sendable(lead) ? [sendButton(lead, text, gone)] : []), copyOpen(lead, text), button('Mark as sent', () => void run(async () => { const message = text.value.trim(); if (message) { answered(lead, 'dm', '', message); say('Marked as sent to ' + lead.name + '.' + await endNo(lead)); } })), again);
    } else if (open) {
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
      const go = button('Send answer', () => void run(() => sendReply(lead)), false), again = button(open.text ? 'Write it again' : 'Write the answer', () => void run(() => writeReply(lead))); go.disabled = !canSend(); again.disabled = !canWrite(); actions.append(go, again);
    } else actions.append(button('Read and answer', () => void run(() => readReply(lead)), false));
    actions.append(button('Answered already', () => void run(async () => { const final = saidNo(lead); delete lead.reply_pending; delete drafts[lead.id]; if (lead.stage === 'Replied') lead.stage = 'Negotiating'; talk = null; touch(lead); persist(); const note = await endNo(lead, final); if (note) say(note.trim()); })), ...common(lead));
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
    button('Do not contact', () => { if (confirm('Never write to ' + lead.name + ' again?')) void run(async () => { const failed = await stop(lead, 'owner'); say(lead.name + ' will not be contacted again.' + failed, Boolean(failed)); }); })];
  function messageCard(lead) {
    const via = channel(lead), now = step(lead), card = elem('article', undefined, 'mk-out-card'), kept = drafts[lead.id] || {}, law = ruleOf(lead);
    // Someone we wrote to on a channel no app can read may have answered since. The owner says so here.
    const theirs = byHand(lead) ? [heardButton(lead, 'queue')] : [], pasting = () => { if (heard.id === lead.id && heard.at === 'queue') card.append(heardForm(lead)); };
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
      actions.append(button('Write the follow-up', () => void run(() => writeMany([lead])), false), ...theirs, ...common(lead)); card.append(actions); pasting(); return card;
    }
    const view = {};
    if (via === 'email') {
      const label = elem('label', 'Subject'); view.subject = elem('input'); view.subject.maxLength = 200; view.subject.value = kept.subject ?? lead.draft_subject; label.append(view.subject); card.append(label);
    }
    const label = elem('label', 'Message'); view.text = elem('textarea'); view.text.rows = via === 'email' ? 12 : 8; view.text.maxLength = via === 'email' ? 6000 : law.limit; view.text.value = kept.message ?? lead.draft; label.append(view.text); card.append(label);
    const remember = () => { drafts[lead.id] = {subject: view.subject?.value, message: view.text.value}; };
    view.text.addEventListener('input', remember); view.subject?.addEventListener('input', remember);
    const actions = elem('div', undefined, 'mk-out-actions');
    if (via === 'email') {
      card.append(elem('p', 'Added under it: Molecule Dept., ' + (server.company || 'your company') + ', ' + (rules().address || 'your mailing address') + ', and how to opt out.', 'mk-muted'));
      if (lead.contact_verified !== true) {
        const check = elem('label', undefined, 'mk-out-check'); view.confirm = elem('input'); view.confirm.type = 'checkbox'; view.confirm.checked = lead.contact_confirmed === true;
        check.append(view.confirm, elem('span', 'I checked that they publish this address for business.')); card.append(check);
      }
      const go = button('Send email', () => void run(() => sendEmail(lead, view)), auto()); go.disabled = !canSend();
      if (auto()) actions.append(button('Let it go out', () => void run(() => release(lead, view)), false));
      actions.append(go);
      if (!canSend()) card.append(elem('p', ctx.mailbox().reason || 'Connect Gmail in Studio, with sending allowed, to send from here.', 'mk-out-warning'));
    } else {
      const hint = elem('p', undefined, 'mk-muted'), warning = elem('p', undefined, 'mk-out-warning'), copy = copyOpen(lead, view.text), go = sendable(lead) ? sendButton(lead, view.text, text => { sentStep(lead, '', text, 'dm'); say('Sent to ' + lead.name + '.'); }) : null;
      const sent = button('Mark as sent', () => { const text = view.text.value.trim(); if (text && !misfit(lead, text)) { sentStep(lead, '', text, 'dm'); say('Marked as sent to ' + lead.name + '.'); } });
      // It can be used only once it fits the platform, whether the owner changes it or has it written again.
      const check = () => {
        const text = view.text.value.trim(), wrong = text && misfit(lead, text); copy.disabled = sent.disabled = !text || Boolean(wrong); if (go) go.disabled = copy.disabled; warning.hidden = !wrong; hint.hidden = Boolean(wrong);
        warning.textContent = wrong ? 'This message does not fit ' + (lead.platform === 'Other' ? 'a direct message' : lead.platform) + ' yet. ' + wrong + ' Choose “Rewrite” or change it before you copy it.' : '';
        hint.textContent = wrong ? '' : law.notice + (law.link ? '' : ' It has no link, because the link goes in your answer once they reply.') + (go ? ' Send opens their page in Chrome and sends this one from your own account.' : ' Copy this, paste it in their inbox, then mark it as sent.');
      };
      warning.setAttribute('role', 'status'); view.text.addEventListener('input', check); check(); card.append(warning, hint); actions.append(...(go ? [go] : []), copy, sent);
    }
    const again = button('Rewrite', () => void run(() => writeMany([lead]))); again.disabled = !canWrite(); actions.append(again, ...theirs, ...common(lead));
    card.append(actions); pasting(); return card;
  }
  function renderQueue() {
    const root = o('queue'), all = queue(), active = document.activeElement, typing = root.contains(active) && ['TEXTAREA', 'INPUT'].includes(active.tagName);
    const lead = all.find(row => row.id === current) || all[0], look = lead && [lead.id, talk?.id === lead.id ? talk.thread.id : '', lead.step || 0, lead.draft, channel(lead), Boolean(lead.reply_pending), lead.contact_verified, rules().address, canSend(), busy, heard.at === 'queue' ? heard.id : '', auto()].join('|');
    current = lead?.id || ''; renderSweep();
    o('position').textContent = all.length ? (all.indexOf(lead) + 1) + ' of ' + all.length : '';
    if (typing && root.dataset.look === look) return;
    root.dataset.look = look || '';
    root.replaceChildren(bar);
    if (!lead) { root.append(elem('p', auto() ? 'Nothing here needs your hand.' : groups().write.length ? 'Nothing is waiting to be sent. Write the messages below to fill the queue.' : 'The queue is empty. Find people below to start.', 'mk-out-empty')); return; }
    const card = lead.reply_pending ? replyCard(lead) : messageCard(lead), log = card.querySelector('.mk-dm-log'); root.append(card); if (log) log.scrollTop = log.scrollHeight;
    if (busy) for (const control of card.querySelectorAll('button,input,textarea,select')) control.disabled = true;
  }
  const HOLD = {'waiting': 'Goes out soon', 'on its way': 'Leaves now', 'being saved': 'Sent, being saved', 'waiting for your confirmation in Gmail': 'Google waits for your answer', 'not confirmed': 'Gmail did not confirm it'};
  // What the daily run sends next. The owner can read each one, and stop it.
  function renderSoon() {
    const root = o('soon'), rows = going(), more = Math.max(0, (ctx.daily()?.counts?.waiting || 0) - rows.filter(row => row.state === 'waiting').length); o('soon-box').hidden = !rows.length;
    o('soon-title').textContent = 'Goes out by itself (' + fmt(rows.length + more) + ')'; if (root.contains(document.activeElement) && root.querySelector('details[open]')) return;
    const read = new Set([...root.querySelectorAll('details[open]')].map(el => el.dataset.id));
    root.replaceChildren(...rows.map(row => {
      const lead = ctx.find(row.lead_id), line = elem('div', undefined, 'mk-out-row'), text = elem('div'), name = lead?.name || 'Someone on your list';
      text.append(elem('strong', name), elem('p', (row.step === 'reply' ? 'Answer' : STEP_NAME[row.step] || 'Email') + '. ' + (HOLD[row.state] || row.state) + '.', 'mk-muted'));
      if (lead?.draft) { const words = elem('details', undefined, 'mk-out-words'); words.dataset.id = lead.id; words.open = read.has(lead.id); words.append(elem('summary', 'Read it'), elem('p', (lead.draft_subject ? lead.draft_subject + '\n\n' : '') + lead.draft, 'mk-out-quote')); text.append(words); }
      line.append(text);
      if (['waiting', 'waiting for your confirmation in Gmail'].includes(row.state)) { const halt = button('Stop', () => void run(async () => { await endpoint({action: 'daily_cancel', ids: [row.lead_id]}); await ctx.look(); say('The email to ' + name + ' does not go out.'); })); halt.setAttribute('aria-label', 'Stop the email to ' + name); halt.disabled = busy; line.append(halt); }
      return line;
    }));
    if (more) root.append(elem('p', 'And ' + fmt(more) + ' more after these.', 'mk-muted'));
  }
  // Emails and pasted messages as they were saved, newest person first.
  function renderTalks() {
    const root = o('talks'); if (!ctx.opened('assistant')) return;
    const byLead = new Map(); for (const row of ctx.data().messages) if (row.lead_id && row.text) byLead.set(row.lead_id, [...byLead.get(row.lead_id) || [], row]);
    const rows = [...byLead].filter(([, list]) => list.some(row => row.type === 'inbound')).map(([id, list]) => [ctx.find(id), list.sort((a, b) => String(a.at).localeCompare(String(b.at)))]).filter(([lead]) => lead).sort((a, b) => String(b[1].at(-1).at).localeCompare(String(a[1].at(-1).at)));
    const look = JSON.stringify(rows.slice(0, 50).map(([lead, list]) => [lead.id, lead.name, list.length, list.at(-1).at])); if (root.dataset.look === look) return; root.dataset.look = look;
    const read = new Set([...root.querySelectorAll('details[open]')].map(el => el.dataset.id));
    root.replaceChildren(...rows.slice(0, 50).map(([lead, list]) => {
      const box = elem('details', undefined, 'mk-out-talk'), head = elem('summary'), log = elem('div', undefined, 'mk-dm-log'), last = list.at(-1); box.dataset.id = lead.id; box.open = read.has(lead.id);
      head.append(elem('strong', lead.name), elem('span', (last.type === 'inbound' ? 'They wrote ' : 'We wrote ') + ctx.displayTime(last.at) + ', ' + list.length + (list.length === 1 ? ' message' : ' messages'), 'mk-muted'));
      log.tabIndex = 0; log.setAttribute('role', 'group'); log.setAttribute('aria-label', 'Messages with ' + lead.name);
      for (const row of list.slice(-30)) { const us = row.type !== 'inbound', bubble = elem('div', undefined, 'mk-dm-bubble' + (us ? ' is-us' : '')); bubble.append(elem('div', row.text, 'mk-dm-text'), elem('small', (us ? 'You' : lead.name) + ' · ' + ctx.displayTime(row.at))); log.append(bubble); }
      box.append(head, log); return box;
    }));
    if (!rows.length) root.append(elem('p', 'Nobody has answered yet.', 'mk-muted'));
  }
  // An email address or a profile link, typed in by the owner.
  function contactForm(lead) {
    const form = elem('form', undefined, 'mk-out-contact'), [box, input] = entry('Their email or profile link', adding.value, value => { adding.value = value; }), save = elem('button', 'Save', 'mk-button');
    input.maxLength = 1000; input.autocomplete = 'off'; save.type = 'submit'; form.append(box, save);
    form.addEventListener('submit', event => {
      event.preventDefault(); const value = input.value.trim(), email = ctx.emailAddress(value);
      let url = null; try { url = new URL(/^https?:/i.test(value) ? value : 'https://' + value); } catch {}
      const site = url && SITES.find(([, host]) => url.hostname === host || url.hostname.endsWith('.' + host))?.[0], parts = url ? url.pathname.split('/').filter(Boolean) : [], page = parts[0] || '';
      const own = url && window.MoleculeOutreach.whose(url.href), person = page.replace(/^@/, '');
      // A link to a post is not a profile. It would save “p” or “reel” as their name, and their answer on Instagram would never be matched.
      const named = ['Instagram', 'TikTok', 'X', 'Reddit'].includes(site), profile = !site || (site === 'Instagram' ? /^@?[\w.]{1,30}$/.test(page) && !NOT_A_NAME.includes(page.toLowerCase()) : site === 'TikTok' ? /^@[\w.]{2,24}$/.test(page)
        : ['X', 'Reddit'].includes(site) ? Boolean(own?.handle) : !NOT_A_CHANNEL.includes(page.toLowerCase()));
      if (email && email === value) Object.assign(lead, {email, contact_verified: false, contact_confirmed: false});
      else if (url && !url.username && /\.[a-z]{2,}$/i.test(url.hostname) && site && page && !profile) { say('That link does not lead to their profile. Paste the link to the profile itself.', true); input.focus(); return; }
      else if (url && !url.username && /\.[a-z]{2,}$/i.test(url.hostname) && (!site || page)) {
        // A post of theirs names them too. The link kept is the one to the profile.
        lead.profile_url = own ? own.url : named && parts.length > 1 ? url.origin + '/' + page + '/' : url.href; if (site) lead.platform = site;
        if (named) lead.handle = own ? own.handle : '@' + person;
      } else { say('Enter an email address or the full link to their profile.', true); input.focus(); return; }
      // The same address or profile may belong to someone on the do-not-contact list. Then this record is stopped too.
      const same = value => String(value || '').toLowerCase().replace(/^@/, ''), gone = leads().find(row => row !== lead && row.do_not_contact && (lead.email && same(row.email) === same(lead.email) || lead.handle && lead.platform !== 'Other' && row.platform === lead.platform && same(row.handle) === same(lead.handle)));
      adding = {id: '', value: ''}; input.blur();
      if (gone) { ctx.stopFor(lead, {stopped_by: gone.stopped_by}); persist(); say('That contact is on your do-not-contact list, so ' + lead.name + ' is not written to either.', true); return; }
      touch(lead); persist(); say(reachable(lead) ? lead.name + ' is back on your list.' : 'Saved. Cold email is off, so add a profile link too.');
    });
    return form;
  }
  function renderEveryone(asked) {
    const all = leads(), root = o('everyone-rows'); o('everyone-title').textContent = 'Everyone on your list (' + fmt(all.length) + ')';
    // An answer being pasted in is not rebuilt under the owner’s hands, unless they search or filter the list themselves.
    if (!o('everyone').open || !asked && root.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA') return;
    const look = o('search').value.trim().toLowerCase(), where = o('channel').value;
    const rows = all.filter(lead => (!where || place(lead) === where) && (!look || [lead.name, lead.handle, lead.email].some(value => String(value || '').toLowerCase().includes(look)))).sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
    const state = lead => lead.do_not_contact ? 'Do not contact' + (lead.stop_unsaved ? ', email block not saved yet' : '') : lead.stage === 'Partner' ? 'Joined' : lead.reply_pending ? 'Waiting for your answer' : lead.stage === 'Dormant' ? 'Closed' : lead.stage === 'Negotiating' ? 'Talking' : lead.stage === 'Replied' ? 'Replied' : lead.step > 0 ? 'Written to ' + (lead.step === 1 ? 'once' : lead.step === 2 ? 'twice' : lead.step + ' times') + (lead.followup ? ', next on ' + new Date(lead.followup + 'T12:00').toLocaleDateString() : '') : lead.stage === 'Contacted' ? 'Written to' : 'Not written to yet';
    root.replaceChildren(...rows.slice(0, 100).flatMap(lead => {
      const row = elem('div', undefined, 'mk-out-row'), text = elem('div'), actions = elem('div', undefined, 'mk-out-actions'), link = safeURL(lead.profile_url) || safeURL(lead.url) || safeURL(lead.source_url);
      const meta = elem('p', undefined, 'mk-muted mk-out-meta'); meta.append(...[state(lead), place(lead) === 'Other' ? '' : place(lead), lead.handle || lead.email].filter(Boolean).map(value => elem('span', value)));
      if (link) { const a = elem('a', 'See their page'); a.href = link; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.setAttribute('aria-label', 'See the page of ' + lead.name); meta.append(a); }
      text.append(elem('strong', lead.name), meta);
      if (byHand(lead)) actions.append(heardButton(lead, 'list'));
      if (lead.do_not_contact) actions.append(button('Take off the list', () => { if (confirm('Take ' + lead.name + ' off your do-not-contact list? You can then write to them again.')) void run(() => unstop(lead)); }));
      if (!lead.do_not_contact && lead.stage === 'Dormant') actions.append(button('Put back', () => { lead.stage = lead.replied_at ? 'Negotiating' : lead.step > 0 ? 'Contacted' : lead.draft ? 'Drafted' : 'New'; if (lead.stage === 'Contacted' && lead.step < waits(lead).length) lead.followup = today(); touch(lead); persist(); say(lead.name + ' is back on your list.'); }));
      // Whoever asked us to stop stays on the list, or the next search would find them again.
      if (!lead.do_not_contact) actions.append(button('Remove', () => {
        if (!confirm('Remove ' + lead.name + ' and the messages saved with them? This cannot be undone.')) return;
        ctx.data().leads = all.filter(row => row !== lead); ctx.data().messages = ctx.data().messages.filter(row => row.lead_id !== lead.id); persist(); say(lead.name + ' is removed.');
      }));
      row.append(text, actions); return heard.id === lead.id && heard.at === 'list' ? [row, heardForm(lead)] : [row];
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
  function renderNumbers() {
    const all = leads().filter(lead => lead.affiliate), hand = mine().length;
    o('position').closest('.mk-card').querySelector('h2').textContent = auto() ? 'Next up, by your own hand' : 'Next up';
    $('mk-people-title').textContent = 'People (' + fmt(leads().length) + ')' + (hand ? ', ' + fmt(hand) + (auto() ? ' for your own hand' : ' next up') : '');
    o('today').textContent = !mailOn() ? 'Cold email is off until your mailing address is saved' : auto() ? 'Emails go out by themselves. A direct message on Instagram or X leaves when you press Send.' : fmt(server.sent_today) + ' of ' + limit() + ' emails sent in the last 24 hours';
    const body = o('results'); body.replaceChildren();
    // One row for email and one for each platform, so the owner sees which channel brings answers.
    for (const name of ['Email', ...PLACES]) {
      const some = all.filter(lead => lead.step > 0 && place(lead) === name), replied = some.filter(lead => lead.replied_at || ['Replied', 'Negotiating', 'Partner'].includes(lead.stage)).length, joined = some.filter(lead => lead.stage === 'Partner').length;
      const row = elem('tr'), head = elem('th', name); head.scope = 'row'; row.append(head);
      for (const value of [fmt(some.length), fmt(replied) + (some.length ? ' (' + Math.round(replied / some.length * 100) + '%)' : ''), fmt(joined)]) row.append(elem('td', value)); body.append(row);
    }
  }
  function render() {
    const kept = groups();
    renderNumbers(); renderQueue(); renderSoon(); renderTalks(); renderAside(kept); renderEveryone();
    o('write-box').hidden = auto() || !kept.write.length; o('find-box').hidden = o('refresh').hidden = auto(); o('write-text').textContent = kept.write.length + (kept.write.length === 1 ? ' person on your list has' : ' people on your list have') + ' no message yet.';
    o('write').textContent = 'Write ' + Math.min(10, kept.write.length) + (kept.write.length === 1 ? ' message' : ' messages');
    o('find-help').textContent = canFind() ? 'Searches public pages, checks the fit and writes the first messages. You review each one before it goes out.' : ctx.engine().reason || 'Connect Venice AI and a search service in Studio first.';
    buttons();
  }
  // What the page itself last put in each rule field. A field that shows something else holds words the owner
  // typed, or the voice that was learned, and they stay until the owner saves.
  let filled = {};
  function fillRules(all) {
    const set = rules(), deal = server.offer, saved = {address: set.address, sender: set.sender_name, limit: limit(), must: set.must, avoid: set.avoid, answers: set.answers, voice: ctx.data().style};
    for (const [name, value] of Object.entries(saved)) {
      const el = o(name), next = String(value ?? ''); if (!all && name in filled && el.value !== filled[name]) continue;
      if (el.value !== next) el.value = next; filled[name] = el.value;
    }
    if (all || !('samples' in filled) || o('samples').checked === filled.samples) filled.samples = o('samples').checked = set.samples === true;
    o('offer').textContent = deal ? deal.first_order + ' of a first order, ' + deal.later_orders + ' of every later one, ' + deal.customer_discount + ' off for the customer. ' + deal.link_days + '-day links, paid monthly from ' + deal.minimum_payout + '.' : '';
  }
  const select = o('audience');
  select.addEventListener('change', () => { o('query-label').textContent = select.value === 'custom' ? 'Describe them' : 'Anything to add? (optional)'; });
  o('find-form').addEventListener('submit', event => { event.preventDefault(); void run(() => find()); });
  o('write').addEventListener('click', () => void run(() => writeMany(groups().write)));
  o('refresh').addEventListener('click', () => void run(refresh));
  o('rules-form').addEventListener('submit', event => {
    event.preventDefault();
    ctx.data().outreach = {...rules(), address: clean(o('address').value, 240), sender_name: clean(o('sender').value, 80), daily_limit: Math.min(400, Math.max(1, Math.floor(Number(o('limit').value)) || 400)), limit_set: true, samples: o('samples').checked,
      must: clean(o('must').value, 400), avoid: clean(o('avoid').value, 400), answers: clean(o('answers').value, 2500)};
    ctx.data().style = clean(o('voice').value, 2000);
    if (ctx.save()) { fillRules(true); render(); o('rules-status').textContent = 'Saved. New messages use these rules.'; }
  });
  o('learn').addEventListener('click', () => void run(async () => {
    const status = o('rules-status'); status.textContent = 'Reading your past messages…';
    try { const result = await endpoint({action: 'affiliate_voice'}); o('voice').value = clean(result.style, 2000); status.textContent = 'Learned from ' + fmt(result.samples) + ' of your messages. Read it, change what you like, then save.'; o('voice').focus(); }
    catch (error) { status.textContent = error.message; }
  }));
  o('channel').replaceChildren(new Option('All channels', ''), ...['Email', ...PLACES].map(name => new Option(name, name)));
  o('everyone').addEventListener('toggle', renderEveryone); o('search').addEventListener('input', renderEveryone); o('channel').addEventListener('change', renderEveryone);
  // Some browsers leave the keyboard in the box when a button is pressed. Pressing one ends the typing, so the list is drawn again.
  o('everyone-rows').addEventListener('click', event => { const at = document.activeElement; if (event.target.closest('button') && at?.tagName === 'TEXTAREA' && o('everyone-rows').contains(at)) at.blur(); }, true);
  return {
    cancelled(id) { for (const [print, value] of requests) if (value === id) requests.delete(print); },
    render() { fillRules(); render(); },
    // Signed out: other people's messages leave the page.
    reset() { talk = null; drafts = {}; later = []; current = wanted = ''; checked = false; filled = {}; adding = {id: '', value: ''}; heard = {id: '', value: '', at: ''}; for (const id of ['queue', 'aside', 'everyone-rows', 'soon', 'talks']) o(id).replaceChildren(); delete o('queue').dataset.look; delete o('talks').dataset.look; say(''); },
    status(value) {
      const kept = select.value; server = value || {}; select.replaceChildren(...(server.audiences || []).map(row => new Option(row.name, row.id)), new Option('Someone else', 'custom')); if (server.audiences?.some(row => row.id === kept)) select.value = kept;
    },
    recruit(pages) { ctx.switchPanel('outreach'); return run(() => find(pages)); },
    // One person, from “Needs you”: their card in the queue, or what was said when there is nothing left to do there.
    show(id) {
      const lead = ctx.find(id); if (!lead) return;
      if (lead.reply_pending || unsent(lead) || due(lead)) { if (!lead.do_not_contact) { current = wanted = id; later = later.filter(item => item !== id); render(); ctx.switchPanel('outreach'); if (lead.reply_pending && !direct(lead) && ctx.mailbox().connected === true && talk?.id !== id) void run(() => readReply(lead)); return; } }
      ctx.switchPanel('assistant'); const box = [...o('talks').querySelectorAll('details')].find(el => el.dataset.id === id);
      if (box) { box.open = true; box.querySelector('summary').focus(); box.scrollIntoView?.({block: 'start'}); } else say('No messages with ' + lead.name + ' are saved here. Look in Gmail.');
    },
    // Google asks for its permission with an email. This is the next one that waits, sent by the owner's own click.
    nextEmail,
    askGoogle: () => run(async () => {
      const lead = nextEmail(); if (!lead) return; ctx.switchPanel('outreach');
      await sendEmail(lead, {subject: {value: lead.draft_subject}, text: {value: lead.draft}}); await ctx.look();
    }),
    open() { if (fromInstagram()) persist(); render(); if (!auto() && !checked && !busy && leads().some(lead => answerable(lead) || lead.stop_unsaved)) { checked = true; void run(refresh); } }
  };
}};
