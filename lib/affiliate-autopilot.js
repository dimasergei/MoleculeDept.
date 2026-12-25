'use strict';

// Instagram assistant for the affiliate program. Off until the owner turns it
// on. It answers only people who wrote first, only about the program, and only
// inside the reply window Instagram allows. Everything else waits for the owner.
const { problem, clean, storeFor } = require('./marketing-ai-engine');
const KEY = 'ig-autopilot', HOUR = 3600000, DAY = 24 * HOUR;
const PER_PERSON = 6, PER_TICK = 3;
const TOPIC = /\b(?:affiliat\w*|partner(?:s|ship|ships|ing)?|collab\w*|commissions?|ambassador\w*|sponsor\w*|promot\w*|promo|discount codes?|referrals?|brand deals?|work (?:with|together)|creator program)\b/i;
const outreach = () => require('./affiliate-outreach');
const platform = deps => deps.platform || require('./admin-marketing-platform');

async function load(deps) { return await storeFor(deps).recordGet({ namespace: 'job', key: KEY }); }
async function save(deps, row, people, retry = '') {
  const old = Date.now() - 30 * DAY;
  const kept = Object.fromEntries(Object.entries(people).filter(([, person]) => Date.parse(person.at) > old).sort((a, b) => Date.parse(b[1].at) - Date.parse(a[1].at)).slice(0, 150));
  return await storeFor(deps).recordPut({ namespace: 'job', key: KEY, version: row?.version || null, value: { kind: 'instagram_assistant', people: kept, ...(retry ? { retry_at: retry } : {}) } });
}
async function threads(deps, account) {
  const { data, error } = await deps.db.from('ap_marketing_ig_messages').select('provider_message_id,participant_id,direction,body,message_at')
    .eq('ig_user_id', account).gte('message_at', new Date(Date.now() - 7 * DAY).toISOString()).order('message_at', { ascending: false }).limit(400);
  if (error) throw problem(503, 'INSTAGRAM_UNAVAILABLE', 'Instagram messages could not be read.');
  const people = new Map();
  for (const row of [...(data || [])].reverse()) people.set(row.participant_id, [...(people.get(row.participant_id) || []), row]);
  return people;
}
// What a conversation needs from the assistant now, or null.
function due(rows, person, now = Date.now()) {
  const last = rows.at(-1), incoming = rows.findLast(row => row.direction === 'incoming'), sent = person?.sent || [], ours = new Set(sent.map(row => row.mid));
  // A sync can list our own message under a second id, so its words count too.
  const said = new Set(rows.filter(row => ours.has(row.provider_message_id)).map(row => row.body));
  if (!incoming || person?.hold || rows.some(row => row.direction === 'outgoing' && !ours.has(row.provider_message_id) && !said.has(row.body))) return null;
  const age = now - Date.parse(incoming.message_at);
  if (last === incoming) {
    // Wait a little, because people often send one thought in several messages.
    if (age < 45000 || age > 23 * HOUR || person?.seen === incoming.provider_message_id) return null;
    if (sent.filter(row => now - Date.parse(row.at) < DAY).length >= PER_PERSON) return null;
    return sent.length || rows.some(row => row.direction === 'incoming' && TOPIC.test(row.body || '')) ? { kind: 'answer', mid: incoming.provider_message_id } : null;
  }
  return sent.length && !person.nudged && age > 20 * HOUR && age < 23 * HOUR ? { kind: 'nudge', mid: person.seen } : null;
}
async function tick(deps) {
  const work = await outreach().currentWorkspace(deps), set = outreach().settings(work.outreach);
  if (!set.autopilot) return null;
  const started = Date.now(), { data: account, error } = await deps.db.from('ap_marketing_ig_auth').select('ig_user_id').order('updated_at', { ascending: false }).limit(1).maybeSingle();
  if (error || !account) return null;
  let row = await load(deps), people = { ...row?.value?.people };
  if (Date.parse(row?.value?.retry_at || '') > started) return null;
  const pending = found => [...found].map(([id, rows]) => ({ id, rows, job: due(rows, people[id]) })).filter(item => item.job);
  if (!pending(await threads(deps, account.ig_user_id)).length) return null;
  // Replies typed on the phone reach us only through a sync. Without it the
  // assistant could talk over the owner, so a failed sync stops this round.
  try { await platform(deps).syncInbox(deps.db, deps.env, deps.fetchImpl || fetch); }
  catch { await save(deps, row, people, new Date(started + 15 * 60000).toISOString()); return { answered: 0, left: 0, error: 'INSTAGRAM_UNAVAILABLE' }; }
  let answered = 0, left = 0;
  for (const { id, rows, job } of pending(await threads(deps, account.ig_user_id)).slice(0, PER_TICK)) {
    if (Date.now() - started > 90000) break;
    const before = people[id] || {}, at = new Date().toISOString();
    const keep = async change => { people = { ...people, [id]: { ...people[id], ...change, at } }; row = await save(deps, row, people); };
    // Recorded first: a message whose answer fails is left to the owner and is never answered twice.
    await keep({ sent: before.sent || [], seen: job.mid, ...(job.kind === 'nudge' ? { nudged: true } : {}), note: 'Waiting for you' });
    let result;
    try {
      result = await outreach().compose({ step: job.kind === 'nudge' ? 'followup_1' : 'reply', channel: 'dm', name: 'Instagram contact', platform: 'Instagram', style: work.style, settings: set,
        context: rows.slice(-10).map(item => (item.direction === 'incoming' ? 'Them: ' : 'Us: ') + clean(item.body, 500)).join('\n') }, deps);
    } catch { left++; continue; }
    if (job.kind === 'answer') {
      if (result.intent === 'unsubscribe') { await keep({ hold: true, note: 'Asked us to stop writing' }); left++; continue; }
      if (!result.about_program || result.needs_owner || result.problems?.length || !result.message || !['interested', 'question', 'not_interested'].includes(result.intent)) {
        await keep({ note: result.summary || 'Needs your answer' }); left++; continue;
      }
    }
    const message = (before.sent?.length ? '' : outreach().ASSISTANT + ' A person reads this inbox too.\n\n') + result.message;
    if (message.length > 1000) { left++; continue; }
    try {
      const receipt = await platform(deps).sendReply(deps.db, { recipient_id: id, message }, deps.env, deps.fetchImpl || fetch);
      await keep({ sent: [...(before.sent || []), { mid: String(receipt.message_id), at: new Date().toISOString() }].slice(-30), note: '' }); answered++;
    } catch (failure) { if (failure.code === 'CONFLICT') throw failure; left++; }
  }
  return { answered, left };
}
async function summary(deps) {
  const people = Object.entries((await load(deps))?.value?.people || {}), week = Date.now() - 7 * DAY;
  return { answered: people.reduce((sum, [, person]) => sum + (person.sent || []).filter(row => Date.parse(row.at) > week).length, 0),
    waiting: people.filter(([, person]) => person.note && Date.parse(person.at) > week).map(([id, person]) => ({ participant_id: id, note: clean(person.note, 240) })).slice(0, 50) };
}
module.exports = { tick, due, summary, TOPIC };
