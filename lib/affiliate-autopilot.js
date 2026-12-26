'use strict';

// The Instagram assistant for the affiliate program. Off until the owner turns
// it on. It answers people who wrote to us about the program, one message at a
// time, inside the 24 hours Instagram allows. Later follow-ups are written for
// the owner to send by hand. affiliate-brain.js decides what to say; this file
// decides when, sends it once, and keeps the record.
const { randomBytes } = require('node:crypto');
const brand = require('../config/brand.json');
const { problem, clean, storeFor } = require('./marketing-ai-engine');
const brain = require('./affiliate-brain');
const HEALTH = 'ig-assistant', MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const WINDOW = 23 * HOUR, PER_PERSON = 12, PER_TICK = 6, POLL = 2 * MINUTE;
const PEOPLE = 'ap_marketing_dm_people', EVENTS = 'ap_marketing_dm_events', COMMENTS = 'ap_marketing_ig_comments', MESSAGES = 'ap_marketing_ig_messages';
const TOPIC = /\b(?:affiliat\w*|partner(?:s|ship|ships|ing)?|collab\w*|commissions?|ambassador\w*|sponsor\w*|promot\w*|promo|discount codes?|referrals?|brand deals?|work (?:with|together)|creator program)\b/i;
const outreach = () => require('./affiliate-outreach');
const platform = deps => deps.platform || require('./admin-marketing-platform');
const time = value => Date.parse(value || '') || 0;
const iso = (ms = Date.now()) => new Date(ms).toISOString();
const flat = text => String(text || '').toLowerCase().replace(/https?:\S+/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// One Instagram name, however the list spells it. Exact, because the mark it is matched for ends the chat.
const nameKey = value => outreach().handleKey(value);
// The list holds people from every platform. The same name on X or TikTok is somebody else.
const onList = (work, test = () => true) => (work.leads || []).filter(row => row && outreach().onInstagram(row) && nameKey(row.handle) && test(row));
const NO_CONTACT = 'On your do-not-contact list, so the assistant does not write to them.';
const token = () => { const letters = 'abcdefghjkmnpqrstuvwxyz23456789'; return Array.from(randomBytes(10), byte => letters[byte % letters.length]).join(''); };
const linkFor = person => brand.origin + '/join/' + person.link_token;
function rows(result, message = 'The Instagram assistant’s records could not be read.') { if (result.error) throw problem(503, 'INSTAGRAM_UNAVAILABLE', message); return result.data; }

async function health(deps) { return await storeFor(deps).recordGet({ namespace: 'job', key: HEALTH }); }
async function setHealth(deps, change) {
  const row = await health(deps);
  try { await storeFor(deps).recordPut({ namespace: 'job', key: HEALTH, version: row?.version || null, value: { kind: 'instagram_assistant', ...row?.value, ...change } }); }
  catch (error) { if (error.code !== 'CONFLICT') throw error; }
}
async function igAccount(deps) { return rows(await deps.db.from('ap_marketing_ig_auth').select('ig_user_id,username,token_expires_at,webhook_subscribed').order('updated_at', { ascending: false }).limit(1).maybeSingle()); }
async function everyone(deps, ig) { return rows(await deps.db.from(PEOPLE).select('*').eq('ig_user_id', ig).order('updated_at', { ascending: false }).limit(1000)); }
async function threads(deps, ig, participant) {
  let query = deps.db.from(MESSAGES).select('provider_message_id,participant_id,direction,body,context,message_at').eq('ig_user_id', ig).gte('message_at', iso(Date.now() - 9 * DAY));
  if (participant) query = query.eq('participant_id', participant);
  const people = new Map();
  for (const row of [...rows(await query.order('message_at', { ascending: false }).limit(participant ? 100 : 800))].reverse()) people.set(row.participant_id, [...(people.get(row.participant_id) || []), row]);
  return people;
}
// Change one person only if nobody else did in the meantime.
async function patch(deps, person, change) {
  const next = rows(await deps.db.from(PEOPLE).update({ ...change, version: person.version + 1, updated_at: iso() }).eq('ig_user_id', person.ig_user_id).eq('participant_id', person.participant_id).eq('version', person.version).select('*').maybeSingle());
  if (!next) throw problem(409, 'CONFLICT', 'This chat just changed. Try again.');
  return next;
}
const log = (deps, person, kind, detail = {}) => deps.db.from(EVENTS).insert({ ig_user_id: person.ig_user_id, participant_id: person.participant_id, kind, detail });

// Who wrote each message. Our own can come back from Instagram under a second
// id, and an invitation that the owner pasted by hand is still our message.
function view(messages, person, invitations = new Set()) {
  const auto = messages.filter(row => row.direction === 'outgoing' && row.context?.by === 'assistant');
  const drafted = flat(person?.draft), list = [];
  for (const row of messages) {
    const at = time(row.message_at), base = { id: row.provider_message_id, text: row.body || '', at, context: row.context || {} };
    if (row.direction === 'incoming') { list.push({ ...base, from: 'them' }); continue; }
    if (row.context?.by === 'assistant') { list.push({ ...base, from: 'us' }); continue; }
    if (auto.some(own => own.body === row.body && Math.abs(time(own.message_at) - at) < 10 * MINUTE)) continue;
    const words = flat(row.body), links = (row.body || '').match(/https?:\/\/[^\s)>\]]+/g) || [];
    const invited = links.some(link => outreach().isJoin(link.replace(/[.,;:!?]+$/, ''))) || words.length > 20 && invitations.has(words);
    list.push({ ...base, from: invited || drafted && words === drafted ? 'us' : 'owner', ...(invited ? { invited: true } : {}) });
  }
  return list;
}
const hasWord = (text, words) => words.some(word => new RegExp('(?:^|[^\\p{L}\\p{N}])' + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^\\p{L}\\p{N}])', 'iu').test(text || ''));
// Why the assistant may join a chat it is not part of yet, or empty.
function reason(list, set, now, seen = '') {
  const from = Math.max(list.findLastIndex(row => row.from !== 'them'), seen ? list.findIndex(row => row.id === seen) : -1), fresh = list.slice(from + 1).filter(row => now - row.at < DAY);
  if (!fresh.length) return '';
  if (set.start_ads && fresh.some(row => row.context.ad)) return 'ad';
  if (fresh.some(row => /^affiliate/i.test(row.context.ref || ''))) return 'link';
  if (set.start_invited && list.some(row => row.invited)) return 'invitation';
  if (fresh.some(row => hasWord(row.text, set.keywords))) return fresh.some(row => row.context.story) ? 'story' : 'keyword';
  return fresh.some(row => TOPIC.test(row.text)) ? 'message' : '';
}
// One to two minutes after their last message, different each time.
const pause = id => MINUTE + [...String(id)].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 60000, 7);
const awake = now => { const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(now)); return hour >= 8 && hour < 22; };
// What a chat needs from the assistant now, or null.
function due(list, person, set, now = Date.now()) {
  // They waited for the owner, and the owner has answered.
  if (person?.mode === 'paused' && person.stage === 'needs_you' && list.findLast(row => row.from !== 'us')?.from === 'owner') return { kind: 'settled' };
  if (person && (person.mode !== 'auto' || time(person.claimed_until) > now || time(person.retry_at) > now)) return null;
  const last = list.at(-1), theirs = list.findLast(row => row.from === 'them');
  if (list.some(row => row.from === 'owner' && row.at > time(person?.resumed_at))) return person ? { kind: 'taken_over' } : null;
  if (!theirs) return null;
  const age = now - theirs.at;
  if (last.from === 'them') {
    if (person?.seen_mid === theirs.id) return null;
    const source = !person || person.stage === 'new' && person.source !== 'owner' ? reason(list, set, now, person?.seen_mid) : person.source;
    if (!source) return null;
    if (age > WINDOW) return person ? { kind: 'late', id: theirs.id } : null;
    const first = list[list.findLastIndex(row => row.from !== 'them') + 1], waited = now - first.at;
    // Let them finish, but do not let a long burst postpone the answer forever.
    if (age < (waited > 4 * MINUTE ? 20000 : pause(theirs.id))) return null;
    if (list.filter(row => row.context.by === 'assistant' && now - row.at < DAY).length >= PER_PERSON) return { kind: 'limit', id: theirs.id };
    return { kind: 'answer', id: theirs.id, source, waited };
  }
  if (!person || !['qualifying', 'qualified', 'link_sent'].includes(person.stage) || person.facts?.quiet || person.seen_mid !== theirs.id) return null;
  const nudge = set.nudges[person.nudges], follow = set.followups[person.followups];
  if (nudge && age >= nudge * HOUR && age < WINDOW && now - last.at > 2 * HOUR && awake(now)) return { kind: 'nudge', id: theirs.id };
  if (follow && age >= follow * DAY && !person.draft) return { kind: 'followup', id: theirs.id };
  return null;
}
// It says what it is at the start, after a quiet week, and after a person was in the chat.
function mustDisclose(list, now = Date.now()) {
  const mine = list.findLast(row => row.context.by === 'assistant');
  return !mine || now - mine.at > 7 * DAY || list.some(row => row.from === 'owner' && row.at > mine.at);
}
const opening = (message, needed) => (needed && message !== brain.SAY.bot ? outreach().ASSISTANT + ' A person reads this inbox too.\n\n' : '');
// Tell the owner by email that somebody waits for them.
async function alertOwner(state, person, note) {
  const { deps, set } = state, { emailSender, alertInbox } = require('./brand-display'), to = alertInbox(deps.env || process.env), from = (deps.env || process.env).ORDER_CONFIRMATION_FROM;
  if (!set.alerts || !to || !from) return;
  const who = person.username ? '@' + person.username : 'Someone';
  await (deps.sendEmail || require('./resend-email').sendEmail)({ from: emailSender(from), to: [to], subject: who + ' needs you on Instagram', text: who + ' is talking with the affiliate assistant and needs a person.\n\n' + note + '\n\nOpen the chat: ' + brand.origin + '/admin-marketing.html#assistant' },
    { env: deps.env || process.env, fetchImpl: deps.fetchImpl || fetch, idempotencyKey: 'ig-assistant/' + person.link_token + '/' + person.seen_mid.slice(-60) }).catch(() => {});
}
async function hand(state, person, change, kind = 'handed_over') {
  const next = await patch(state.deps, person, { claimed_until: null, ...change });
  await log(state.deps, next, kind, { note: change.note });
  if (kind === 'handed_over' || kind === 'failed') await alertOwner(state, next, change.note);
  return next;
}
// Meta said no, so nothing went out. Anything else may have arrived.
const refused = error => error.upstream >= 400 && error.upstream < 500 || [400, 409].includes(error.status) && !error.upstream;
function whyRefused(error) {
  if (error.meta_code === 190) return 'Instagram signed us out. Choose “Connect again” under Instagram assistant.';
  if (error.meta_code === 10 || error.status === 409) return 'Instagram no longer allows an answer here. Write to them from the app.';
  if (error.meta_code === 551) return 'This person cannot receive messages right now.';
  return 'Instagram did not accept the message. Answer from the app.';
}
const busy = error => [4, 17, 32, 613].includes(error.meta_code) || error.upstream === 429;

const active = person => (person.link_sent_at ? 'link_sent' : 'qualifying');
async function join(state, id, source) {
  const { deps, ig } = state, profile = state.profiles[id] || {};
  const found = rows(await deps.db.from(PEOPLE).insert({ ig_user_id: ig, participant_id: id, source, username: clean(profile.username, 80), name: clean(profile.name, 120), link_token: token() }).select('*').maybeSingle(), 'The new chat could not be saved.');
  return found;
}
async function handle(state, id, job) {
  const { deps, set, ig, work } = state;
  let person = state.people.get(id);
  // Whoever is on the do-not-contact list gets nothing here either: no answer, no reminder, and no follow-up for the owner to send.
  if (state.barred.has(nameKey(person?.username || state.profiles[id]?.username))) {
    person ||= await join(state, id, job.source || 'message');
    await hand(state, person, { mode: 'stopped', stage: 'stopped', draft: '', ...(job.id ? { seen_mid: job.id } : {}), note: NO_CONTACT }, 'stopped');
    return 'left';
  }
  if (job.kind === 'taken_over') { await hand(state, person, { mode: 'paused', stage: person.stage === 'needs_you' ? active(person) : person.stage, note: 'You are in this chat', draft: '' }, 'taken_over'); return 'left'; }
  if (job.kind === 'settled') { await patch(deps, person, { stage: active(person), note: 'You are in this chat', draft: '' }); return 'left'; }
  if (job.kind === 'late') { await hand(state, person, { stage: 'needs_you', mode: 'paused', seen_mid: job.id, note: 'Not answered within 24 hours. Write to them from the Instagram app.' }); return 'left'; }
  if (job.kind === 'limit') { await hand(state, person, { stage: 'needs_you', mode: 'paused', seen_mid: job.id, note: 'Many messages in one day. Please take a look.' }); return 'left'; }
  const isNew = !person;
  person ||= await join(state, id, job.source);
  person = await patch(deps, person, { claimed_until: iso(Date.now() + 4 * MINUTE), ...(person.stage === 'new' && job.source ? { source: job.source } : {}), ...(!person.username && state.profiles[id]?.username ? { username: clean(state.profiles[id].username, 80), name: clean(state.profiles[id].name, 120) } : {}) });
  if (isNew) await log(deps, person, 'started', { source: job.source });
  const list = view(state.threads.get(id), person, state.invitations), name = nameKey(person.username);
  const lead = name && onList(work, row => nameKey(row.handle) === name)[0], about = lead && { niche: clean(lead.niche, 180), notes: clean(lead.fit_notes || lead.notes, 400), platform: clean(lead.platform, 30) };
  let result;
  try { result = await brain.turn({ kind: job.kind, rows: list, person, set, style: work.style, lead: about }, deps); }
  catch {
    // The AI did not answer. Try twice more, then leave it to the owner.
    if (person.tries >= 2) await hand(state, person, { stage: 'needs_you', mode: 'paused', tries: 0, seen_mid: job.kind === 'answer' ? job.id : person.seen_mid, note: 'The AI did not answer three times in a row.' }, 'failed');
    else await patch(deps, person, { claimed_until: null, tries: person.tries + 1, retry_at: iso(Date.now() + 2 * MINUTE * (person.tries + 1)) });
    return 'left';
  }
  // They or the owner may have written while the AI was thinking.
  const now = view((await threads(deps, ig, id)).get(id) || [], person, state.invitations);
  if (now.some(row => row.from === 'owner' && row.at > time(person.resumed_at))) { await hand(state, person, { mode: 'paused', note: 'You are in this chat' }, 'taken_over'); return 'left'; }
  if (now.findLast(row => row.from === 'them')?.id !== job.id) { await patch(deps, person, { claimed_until: null }); return 'waiting'; }

  const seen = { claimed_until: null, tries: 0, retry_at: null, seen_mid: job.id, ...(job.kind === 'answer' ? { nudges: 0, followups: 0, draft: '' } : {}) };
  if (job.kind === 'followup') {
    if (!result.message) { await patch(deps, person, { ...seen, followups: person.followups + 1 }); return 'left'; }
    await patch(deps, person, { ...seen, draft: result.message.replaceAll('{link}', linkFor(person)), note: 'A follow-up is ready for you to send' });
    return 'drafted';
  }
  if (result.action === 'stop') { await hand(state, person, { ...seen, mode: 'stopped', stage: 'stopped', note: result.note }, 'stopped'); return 'left'; }
  if (result.action === 'leave' && !result.message) {
    if (job.kind === 'nudge') { await patch(deps, person, { ...seen, nudges: person.nudges + 1 }); return 'left'; }
    const change = { ...seen, stage: result.stage, facts: result.facts, note: result.note, ...(result.pause ? { mode: 'paused' } : {}) };
    if (result.stage === 'needs_you') await hand(state, person, change); else await patch(deps, person, change);
    return 'left';
  }
  // A question only the owner can answer stays on their list while the chat goes on.
  const open = result.open ? result.note : person.facts?.open || '';
  if (open && !result.open && ['qualifying', 'qualified', 'link_sent'].includes(result.stage)) Object.assign(result, { stage: 'needs_you', note: open, known: true });
  const message = opening(result.message, mustDisclose(now)) + result.message.replaceAll('{link}', linkFor(person));
  // Recorded first. If this process dies while sending, the person is left to the owner and never gets the same message twice.
  person = await patch(deps, person, { ...seen, claimed_until: iso(Date.now() + 4 * MINUTE), stage: 'needs_you', note: 'Sending did not finish. Check the chat before you answer.' });
  try { await platform(deps).sendReply(deps.db, { recipient_id: id, message, by: 'assistant' }, deps.env, deps.fetchImpl || fetch); }
  catch (error) {
    if (busy(error)) {
      state.stop = true; await setHealth(deps, { retry_at: iso(Date.now() + 15 * MINUTE), error: 'Instagram asked us to slow down.', error_at: iso() });
      await patch(deps, person, { claimed_until: null, seen_mid: job.kind === 'answer' ? '' : job.id, stage: state.people.get(id)?.stage || 'new', note: '' }); return 'waiting';
    }
    await hand(state, person, { mode: 'paused', note: refused(error) ? whyRefused(error) : 'Instagram did not confirm the message. Check the chat before you answer.', draft: message }, 'failed');
    return 'left';
  }
  const files = [...(result.facts.files || [])];
  if (result.media) try {
    await platform(deps).sendFile(deps.db, { recipient_id: id, type: result.media.type, url: result.media.url, name: result.media.name }, deps.env, deps.fetchImpl || fetch);
    files.push(result.media.id); await log(deps, person, 'media_sent', { file: result.media.name });
  } catch { /* The text already answers them. */ }
  person = await patch(deps, person, { claimed_until: null, stage: result.stage, note: result.note, draft: result.draft, facts: { ...result.facts, ...(open ? { open } : {}), ...(files.length ? { files } : {}) }, ...(result.pause ? { mode: 'paused' } : {}),
    ...(job.kind === 'nudge' ? { nudges: person.nudges + 1 } : {}), ...(result.link ? { link_sent_at: person.link_sent_at || iso() } : {}) });
  await log(deps, person, job.kind === 'nudge' ? 'nudged' : 'answered', { intent: result.intent, ...(result.ask ? { ask: result.ask } : {}), ...(job.waited ? { seconds: Math.round(job.waited / 1000) } : {}) });
  if (result.link) await log(deps, person, 'link_sent');
  if (result.stage === 'needs_you' && !result.known) { await log(deps, person, 'handed_over', { note: result.note }); await alertOwner(state, person, result.note); }
  if (result.stage === 'not_a_fit') await log(deps, person, 'not_a_fit', { note: result.note });
  return 'answered';
}

// Somebody commented a start word under a post. Instagram allows one private
// message for it; the chat goes on only if they answer.
function commentText(row, set) {
  const { first_order, later_orders, customer_discount, smallest_order } = outreach().offer(), word = set.keywords.find(item => hasWord(row.body, [item])) || '';
  return outreach().ASSISTANT + ' A person reads this inbox too.\n\nYou commented “' + clean(word, 30) + '” on our post, so here is how our affiliate program works: you earn ' + first_order + ' of a new customer’s first order and ' + later_orders + ' of every later one, and your followers get ' + customer_discount + ' off a first order of ' + smallest_order + ' or more. It is free, and everything we sell is for laboratory research only.\n\nWho follows you, and what do you mostly post about?';
}
async function answerComments(state) {
  const { deps, set, ig } = state; let sent = 0;
  const waiting = rows(await deps.db.from(COMMENTS).select('*').eq('ig_user_id', ig).eq('state', 'new').order('commented_at', { ascending: true }).limit(20));
  for (const row of waiting) {
    if (state.stop || Date.now() - state.started > 90000) break;
    const mark = (from, change) => deps.db.from(COMMENTS).update(change).eq('comment_id', row.comment_id).eq('state', from).select('comment_id').maybeSingle();
    // One private message for each person, never a second for another comment.
    const skip = !hasWord(row.body, set.keywords) ? 'No start word' : state.barred.has(nameKey(row.username)) ? 'On the do-not-contact list' : Date.now() - time(row.commented_at) > 6 * DAY ? 'Too old' : [...state.people.values()].some(person => person.participant_id === row.participant_id || person.username && person.username === row.username) ? 'Already in a chat' : '';
    if (skip) { rows(await mark('new', { state: 'skipped', note: skip, ...(skip === 'No start word' ? { body: '' } : {}) })); continue; }
    if (!rows(await mark('new', { state: 'sending' }))) continue;
    try {
      const receipt = await platform(deps).privateReply(deps.db, { comment_id: row.comment_id, participant_id: row.participant_id, message: commentText(row, set) }, deps.env, deps.fetchImpl || fetch);
      state.profiles[receipt.participant_id] = { username: row.username };
      let person = await join(state, receipt.participant_id, 'comment'); await log(deps, person, 'started', { source: 'comment' });
      const first = brain.questionsOf({ qualify: [] })[0].id;
      person = await patch(deps, person, { stage: 'qualifying', facts: { asked: { [first]: 1 } } }); state.people.set(person.participant_id, person);
      await log(deps, person, 'answered', { intent: 'comment', ask: first });
      rows(await mark('sending', { state: 'sent' })); sent++;
    } catch (error) {
      if (busy(error)) { state.stop = true; await setHealth(deps, { retry_at: iso(Date.now() + 15 * MINUTE), error: 'Instagram asked us to slow down.', error_at: iso() }); await mark('sending', { state: 'new' }); break; }
      await mark('sending', { state: 'failed', note: refused(error) ? 'Instagram did not accept a private message for this comment.' : 'Instagram did not confirm the message.' });
    }
  }
  return sent;
}

// Direct messages on X, Reddit and the others are kept in the same list, and they are no invitation here.
function invited(work) {
  const elsewhere = new Set((work.leads || []).filter(row => row && !outreach().onInstagram(row)).map(row => row.id));
  return new Set((work.messages || []).filter(row => row.type === 'outbound' && row.channel === 'dm' && !elsewhere.has(row.lead_id)).slice(-500).map(row => flat(row.text)));
}
async function tick(deps) {
  const work = await outreach().currentWorkspace(deps), set = outreach().settings(work.outreach);
  if (!set.autopilot) return null;
  const account = await igAccount(deps); if (!account) return null;
  const started = Date.now(), saved = (await health(deps))?.value || {};
  if (time(saved.retry_at) > started) return null;
  const state = { deps, set, work, ig: account.ig_user_id, started, profiles: {}, stop: false,
    barred: new Set(onList(work, row => row.do_not_contact === true).map(row => nameKey(row.handle))), invitations: invited(work) };
  const look = async () => {
    state.people = new Map((await everyone(deps, state.ig)).map(person => [person.participant_id, person])); state.threads = await threads(deps, state.ig);
    return [...state.threads].map(([id, list]) => ({ id, job: due(view(list, state.people.get(id), state.invitations), state.people.get(id), set) })).filter(row => row.job);
  };
  let jobs = await look();
  const comments = set.start_comments && rows(await deps.db.from(COMMENTS).select('comment_id').eq('ig_user_id', state.ig).eq('state', 'new').limit(1)).length > 0;
  if (!jobs.length && !comments && started - time(saved.last_sync_at) < POLL) return null;
  // Replies typed on the phone, and messages a webhook missed, reach us only
  // through a sync. Without it the assistant could talk over the owner, so a
  // failed sync stops this round.
  try {
    const synced = await platform(deps).syncInbox(deps.db, deps.env, deps.fetchImpl || fetch, { since: saved.last_sync_at });
    state.profiles = synced?.participant_profiles || {};
    await setHealth(deps, { last_sync_at: iso(started), retry_at: null, error: '', failures: 0, reconnect: false });
  } catch (error) {
    // 190: the login ended. 200: Meta no longer lets the app act for the person who signed in. Only a new sign-in ends either.
    const failures = (saved.failures || 0) + 1, reconnect = [190, 200].includes(error.meta_code);
    // Say what Instagram answered. "Could not be reached" alone leaves the
    // owner with nothing to act on when Meta refuses the request.
    const why = error.meta_code === 190 ? 'Instagram signed us out. Choose “Connect again”.'
      : error.meta_code === 200 ? 'Meta no longer accepts the login that connected Instagram (its code is 200). Choose “Connect again” and sign in to Facebook.'
      : error.upstream ? ('Instagram did not accept the request (HTTP ' + error.upstream + (error.meta_code ? ', code ' + error.meta_code : '') + ').' + (error.meta_message ? ' ' + error.meta_message : ''))
      : ('Instagram could not be reached.' + (error.message ? ' ' + String(error.message).slice(0, 160) : ''));
    await setHealth(deps, { failures, retry_at: iso(started + Math.min(30, 2 ** failures) * MINUTE), error: why, reconnect, error_at: iso() });
    return { answered: 0, left: 0, error: 'INSTAGRAM_UNAVAILABLE' };
  }
  if (started - time(saved.renewed_at) > DAY) {
    let warning = ''; try { await platform(deps).renew?.(deps.db, deps.env, deps.fetchImpl || fetch); } catch { warning = 'The Instagram login could not be renewed.'; }
    await setHealth(deps, { renewed_at: iso(started), renew_error: warning });
  }
  jobs = await look();
  // Marked do-not-contact after the chat began: they leave the assistant too, also when nothing is due for them.
  for (const person of state.people.values()) if (person.mode !== 'stopped' && state.barred.has(nameKey(person.username)) && !jobs.some(row => row.id === person.participant_id)) jobs.push({ id: person.participant_id, job: { kind: 'barred' } });
  const count = { answered: 0, left: 0, waiting: 0, drafted: 0 };
  if (comments) count.answered += await answerComments(state);
  const order = { barred: 0, taken_over: 0, settled: 0, answer: 1, late: 2, limit: 2, nudge: 3, followup: 4 }, next = jobs.sort((a, b) => order[a.job.kind] - order[b.job.kind]).slice(0, PER_TICK + jobs.filter(row => !order[row.job.kind]).length);
  await Promise.all([0, 1, 2].map(async () => {
    while (next.length && !state.stop && Date.now() - started < 90000) {
      const { id, job } = next.shift();
      try { count[await handle(state, id, job)]++; }
      catch (error) { if (error.code !== 'CONFLICT') { count.left++; await setHealth(deps, { error: 'One chat could not be handled.', error_at: iso() }).catch(() => {}); } }
    }
  }));
  await setHealth(deps, { last_run_at: iso() });
  return { answered: count.answered, left: count.left, ...(count.waiting ? { waiting: count.waiting } : {}), ...(count.drafted ? { drafted: count.drafted } : {}) };
}

// ---- What the owner sees and does ----
const SHOWN = ['participant_id', 'username', 'name', 'stage', 'mode', 'source', 'note', 'draft', 'nudges', 'followups', 'link_sent_at', 'link_clicked_at', 'joined_at', 'created_at', 'updated_at'];
const shown = (person, questions) => ({ ...Object.fromEntries(SHOWN.map(key => [key, person[key]])), answers: questions.filter(row => person.facts?.answers?.[row.id]).map(row => ({ question: row.question, answer: person.facts.answers[row.id] })) });
async function settingsNow(deps) { return outreach().settings((await outreach().currentWorkspace(deps)).outreach); }
const middle = list => (list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] : null);
async function board(deps) {
  const set = await settingsNow(deps), account = await igAccount(deps), saved = (await health(deps))?.value || {}, since = Date.now() - 30 * DAY;
  if (!account) return { on: set.autopilot, connected: false, people: [], funnel: null };
  const questions = brain.questionsOf(set), people = await everyone(deps, account.ig_user_id), recent = people.filter(person => time(person.created_at) > since);
  const events = rows(await deps.db.from(EVENTS).select('participant_id,kind,detail,at').eq('ig_user_id', account.ig_user_id).gte('at', iso(since)).order('at', { ascending: false }).limit(5000));
  const answers = new Map(); for (const row of events) if (row.kind === 'answered') answers.set(row.participant_id, (answers.get(row.participant_id) || 0) + 1);
  const count = test => recent.filter(test).length, talked = recent.filter(person => answers.has(person.participant_id));
  const last = rows(await deps.db.from(MESSAGES).select('message_at').eq('ig_user_id', account.ig_user_id).eq('direction', 'incoming').order('message_at', { ascending: false }).limit(1).maybeSingle());
  return { on: set.autopilot, connected: true, username: account.username, stages: brain.STAGES, people: people.filter(person => person.stage !== 'new' || person.source === 'owner').slice(0, 300).map(person => shown(person, questions)),
    health: { error: saved.error || saved.renew_error || '', reconnect: Boolean(saved.error && saved.reconnect || saved.renew_error), last_sync_at: saved.last_sync_at || null, last_run_at: saved.last_run_at || null, last_message_at: last?.message_at || null, token_expires_at: account.token_expires_at, webhook: account.webhook_subscribed === true },
    funnel: { answered: talked.length, wrote_back: talked.filter(person => answers.get(person.participant_id) > 1).length, qualified: count(person => person.link_sent_at || Object.keys(person.facts?.answers || {}).length >= Math.max(1, set.link_after)),
      link_sent: count(person => person.link_sent_at), link_opened: count(person => person.link_clicked_at), joined: count(person => person.joined_at), median_seconds: middle(events.filter(row => row.kind === 'answered' && row.detail?.seconds).map(row => row.detail.seconds)),
      questions: questions.map(row => ({ question: row.question, asked: count(person => person.facts?.asked?.[row.id]), answered: count(person => person.facts?.asked?.[row.id] && person.facts?.answers?.[row.id]) })),
      sources: [...new Set(talked.map(person => person.source))].map(source => ({ source, people: talked.filter(person => person.source === source).length, joined: talked.filter(person => person.source === source && person.joined_at).length })) } };
}
async function one(deps, id) {
  if (!/^\d{5,30}$/.test(String(id || ''))) throw problem(400, 'ASSISTANT_INPUT', 'Choose a chat first.');
  const account = await igAccount(deps); if (!account) throw problem(409, 'INSTAGRAM_UNAVAILABLE', 'Connect Instagram first.');
  return { account, person: rows(await deps.db.from(PEOPLE).select('*').eq('ig_user_id', account.ig_user_id).eq('participant_id', String(id)).maybeSingle()) };
}
async function chat(body, deps) {
  const { account, person } = await one(deps, body.participant_id), work = await outreach().currentWorkspace(deps), set = outreach().settings(work.outreach);
  const invitations = invited(work);
  const list = view((await threads(deps, account.ig_user_id, String(body.participant_id))).get(String(body.participant_id)) || [], person, invitations), theirs = list.findLast(row => row.from === 'them');
  const events = person ? rows(await deps.db.from(EVENTS).select('kind,detail,at').eq('ig_user_id', account.ig_user_id).eq('participant_id', person.participant_id).order('at', { ascending: false }).limit(40)) : [];
  return { person: person ? shown(person, brain.questionsOf(set)) : null, can_reply_until: theirs ? iso(theirs.at + DAY) : null, messages: list.map(row => ({ from: row.from, text: row.text, at: iso(row.at), assistant: row.context.by === 'assistant' })), events };
}
// Everything the owner can change about one chat.
async function change(body, deps) {
  let { account, person } = await one(deps, body.participant_id); const what = body.change;
  if (!person) {
    if (what !== 'start') throw problem(404, 'ASSISTANT_INPUT', 'The assistant is not in this chat.');
    person = await join({ deps, ig: account.ig_user_id, profiles: { [body.participant_id]: { username: body.username, name: body.name } } }, String(body.participant_id), 'owner'); await log(deps, person, 'started', { source: 'owner' });
  }
  if (person.mode === 'stopped' && what !== 'stage') throw problem(409, 'DO_NOT_CONTACT', 'This person asked us to stop writing.');
  const changes = {
    // The newest message counts as unanswered again, so the assistant picks up where the chat is.
    start: { mode: 'auto', resumed_at: iso(), seen_mid: '', note: '', draft: '', tries: 0, retry_at: null, source: person.stage === 'new' ? 'owner' : person.source, stage: ['needs_you', 'not_a_fit', 'new'].includes(person.stage) ? active(person) : person.stage, facts: { ...person.facts, open: '', quiet: false } },
    pause: { mode: 'paused', note: 'Paused by you' }, stop: { mode: 'stopped', stage: 'stopped', note: 'Stopped by you', draft: '' },
    followed: { mode: 'auto', resumed_at: iso(), followups: person.followups + 1, draft: '', note: '' }, skip: { followups: person.followups + 1, draft: '', note: '' },
    stage: { stage: body.stage, ...(body.stage === 'joined' ? { joined_at: person.joined_at || iso() } : {}), ...(body.stage === 'stopped' ? { mode: 'stopped' } : {}), note: '' } };
  if (!changes[what] || what === 'stage' && (!brain.STAGES[body.stage] || body.stage === 'new' || person.mode === 'stopped')) throw problem(400, 'ASSISTANT_INPUT', 'Choose what to change.');
  person = await patch(deps, person, { claimed_until: null, ...changes[what] });
  const kind = { start: 'resumed', pause: 'taken_over', stop: 'stopped', followed: 'followed_up' }[what] || (what === 'stage' && ['joined', 'not_a_fit', 'stopped'].includes(body.stage) ? body.stage : ''); if (kind) await log(deps, person, kind, { by: 'owner' });
  return { person: shown(person, brain.questionsOf(await settingsNow(deps))) };
}
// The owner's own answer obeys do-not-contact too. The page hides the answer box, but a page that was open before
// the person was stopped, or one that is open while the assistant is off, still has it.
async function byHand(body, deps) {
  const id = String(body.recipient_id || ''), account = /^\d{5,30}$/.test(id) ? await igAccount(deps) : null; if (!account) return;
  let person = rows(await deps.db.from(PEOPLE).select('*').eq('ig_user_id', account.ig_user_id).eq('participant_id', id).maybeSingle()); if (!person) return;
  if (person.mode !== 'stopped' && person.username && onList(await outreach().currentWorkspace(deps), row => row.do_not_contact === true && nameKey(row.handle) === nameKey(person.username)).length) {
    person = await patch(deps, person, { claimed_until: null, mode: 'stopped', stage: 'stopped', draft: '', note: NO_CONTACT }); await log(deps, person, 'stopped', { note: NO_CONTACT });
  }
  if (person.mode === 'stopped') throw problem(409, 'DO_NOT_CONTACT', 'This person asked us to stop writing.');
}
// Before somebody is taken off the do-not-contact list: null when they asked us on Instagram to stop, or when the
// record cannot say who stopped the chat. Otherwise chats names the ones that could be read, byOwner those the owner
// stopped with the button, and open() opens the stopped ones again. They stay paused, so nothing goes out until the
// owner writes or starts the assistant.
async function releasable(deps, names, asked) {
  const byOwner = new Set(); if (!names.length) return { byOwner, chats: new Set(), open: async () => {} };
  const people = (await listed(deps)).filter(person => names.includes(nameKey(person.username))), stopped = people.filter(person => person.mode === 'stopped');
  for (const person of people) {
    const mine = query => query.eq('ig_user_id', person.ig_user_id).eq('participant_id', person.participant_id);
    const theirs = rows(await mine(deps.db.from(MESSAGES).select('body')).eq('direction', 'incoming').order('message_at', { ascending: false }).limit(500));
    if (theirs.some(row => asked(row.body))) return null;
    if (person.mode !== 'stopped') continue;
    const events = rows(await mine(deps.db.from(EVENTS).select('detail')).eq('kind', 'stopped').order('at', { ascending: false }).limit(50));
    // The owner's button and the list are the only two marks that are not the person's own.
    if (!events.length || !events.every(row => row.detail?.by === 'owner' || row.detail?.note === NO_CONTACT)) return null;
    if (events.some(row => row.detail?.by === 'owner')) byOwner.add(nameKey(person.username));
  }
  return { byOwner, chats: new Set(people.map(person => nameKey(person.username))), open: async () => {
    for (const person of stopped) { const next = await patch(deps, person, { claimed_until: null, mode: 'paused', stage: person.joined_at ? 'joined' : active(person), draft: '', note: 'Taken off your do-not-contact list' }); await log(deps, next, 'resumed', { by: 'owner', note: 'Taken off the do-not-contact list' }); }
  } };
}
// Every saved chat, also while Instagram is disconnected.
async function listed(deps) {
  const found = [];
  for (let from = 0; ; from += 1000) { const page = rows(await deps.db.from(PEOPLE).select('*').order('created_at', { ascending: true }).order('participant_id', { ascending: true }).range(from, from + 999)); found.push(...page); if (page.length < 1000) return found; }
}
// The owner plays the other side. Same brain, same rules, and nothing is sent or saved.
async function rehearse(body, deps) {
  const work = await outreach().currentWorkspace(deps), set = outreach().settings({ ...work.outreach, ...(body.settings && typeof body.settings === 'object' ? body.settings : {}) });
  const list = (Array.isArray(body.messages) ? body.messages : []).slice(-40).map((row, i) => ({ id: 't' + i, from: row?.from === 'them' ? 'them' : 'us', text: clean(row?.text, 1000), at: Date.now() - (40 - i) * MINUTE, context: row?.from === 'them' ? {} : { by: 'assistant' } })).filter(row => row.text);
  if (list.at(-1)?.from !== 'them') throw problem(400, 'ASSISTANT_INPUT', 'Write a message as the other person first.');
  const before = body.person && typeof body.person === 'object' ? body.person : {}, stage = brain.STAGES[before.stage] ? before.stage : 'new', facts = before.facts && typeof before.facts === 'object' && JSON.stringify(before.facts).length < 8000 ? before.facts : {};
  const result = await brain.turn({ kind: 'answer', rows: list, set, style: work.style, person: { stage, facts, link_sent_at: before.link_sent_at ? iso() : null } }, deps);
  const message = result.message && opening(result.message, !list.some(row => row.from === 'us')) + result.message.replaceAll('{link}', outreach().JOIN);
  return { message, action: result.action, stage: result.stage, stage_name: brain.STAGES[result.stage], paused: result.pause, note: result.note, file: result.media?.name || '', person: { stage: result.stage, facts: result.facts, link_sent_at: result.link || before.link_sent_at ? true : null } };
}
async function connection(deps) {
  const set = await settingsNow(deps), result = await platform(deps).checkConnection(deps.db, deps.env, deps.fetchImpl || fetch, { comments: set.start_comments });
  if (result.login) await setHealth(deps, { error: '', renew_error: '', failures: 0, retry_at: null, reconnect: false });
  return result;
}
async function summary(deps) {
  const account = await igAccount(deps); if (!account) return null;
  const week = iso(Date.now() - 7 * DAY), events = rows(await deps.db.from(EVENTS).select('id').eq('ig_user_id', account.ig_user_id).eq('kind', 'answered').gte('at', week).limit(5000));
  const people = rows(await deps.db.from(PEOPLE).select('participant_id,username,note,stage,mode,draft,joined_at,updated_at').eq('ig_user_id', account.ig_user_id).order('updated_at', { ascending: false }).limit(1000));
  // Who stopped a chat. When every stop in it was the owner's button, the list says so too and the owner can undo it.
  const stops = people.some(person => person.mode === 'stopped') ? rows(await deps.db.from(EVENTS).select('participant_id,detail').eq('ig_user_id', account.ig_user_id).eq('kind', 'stopped').order('at', { ascending: false }).limit(5000)) : [];
  const byOwner = id => { const own = stops.filter(row => row.participant_id === id && row.detail?.note !== NO_CONTACT); return own.length > 0 && own.every(row => row.detail?.by === 'owner'); };
  return { answered: events.length, waiting: people.filter(person => person.stage === 'needs_you' || person.draft).slice(0, 50).map(person => ({ participant_id: person.participant_id, username: person.username, note: clean(person.note, 240) })),
    // Prospects we invited by hand and who answered, so the queue stops writing to them.
    contacts: people.filter(person => person.username).slice(0, 500).map(person => ({ username: person.username, stage: person.stage, at: person.updated_at, joined: Boolean(person.joined_at), ...(person.mode === 'stopped' && byOwner(person.participant_id) ? { by: 'owner' } : {}) })) };
}
module.exports = { tick, due, view, reason, mustDisclose, pause, awake, summary, board, chat, change, byHand, releasable, rehearse, connection, commentText, linkFor, TOPIC };
