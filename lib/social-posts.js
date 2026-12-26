'use strict';

// Posts and stories on the store's own Instagram account, through Meta's official publishing: one post a day in the
// first week, two in the second, three from the third. A post invites creators to write a start word, and the
// Instagram assistant answers whoever does. Nothing here writes to a stranger, or comments, follows or likes.
// post-writer.js writes and checks every word; this file decides when, and publishes it once. The studio worker calls
// tick every minute, and each call takes at most one step: look at the permission, write, hand the picture to Meta,
// see that it is ready, publish, or look what became of it. A story shows the picture of a post of that day again.
const { randomUUID, createHash } = require('node:crypto');
const brand = require('../config/brand.json');
const { problem, storeFor } = require('./marketing-ai-engine');
const writer = require('./post-writer');
const { about } = require('../scripts/lab-store/facts.cjs');
// The switch is its own record, so the owner can use it while a step holds the other one.
// Neither value may ever carry a field named status: the worker clears away finished jobs by it.
const KEY = 'social-posts', TEXTS = 'social-posts-texts', SWITCH = 'social-posts-switch', ASSISTANT = 'ig-assistant';
const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, ZONE = 'America/New_York';
// How many posts a day in the first week, in the second, and from then on. The weeks start with the first real post,
// and again after this many days without one. The owner chose the most from the first day on (26 December 2026).
const PER_DAY = [3, 3, 3], WEEK = 7, SILENCE = 14;
// Hours in New York. No post is planned for the last LAST minutes, because each one takes a few.
const OPENS = 9, CLOSES = 21, GAP = 3 * HOUR, LAST = 30;
// How long nothing comes back: a subject, a picture, and a text, each in days. ALIKE is explained at alike().
const SUBJECT_DAYS = 7, PICTURE_DAYS = 5, TEXT_DAYS = 60, RUN = 3, ALIKE = .5, REFUSED_DAYS = 2;
// We stay under this share of what Meta lets the account publish, and are quiet this long after it tells us to stop.
const SHARE = .5, PAUSE = 48 * HOUR, STORIES_OFF = 7 * DAY, STORIES_LOST = 3;
// The database takes 65,536 bytes in one record. A month of texts stays under this many.
const ROOM = 60000;
const LEASE = 3 * MINUTE, FAILURES = 3, WRITES = 3, FRESH = 3 * DAY, SETTLE = 5 * MINUTE, SLOW = 20 * MINUTE, SILENT = 3 * HOUR;
const GRAPH = 'https://graph.facebook.com/v27.0/', RIGHTS = ['instagram_content_publish', 'instagram_business_content_publish'];
// The names of prescription medicines, and the water, stay out of posts and pictures. Meta restricts them, and a
// blocked account would also silence the assistant.
const HELD = new Set(['semaglutide', 'tirzepatide', 'retatrutide', 'bacteriostatic-water']);
// The code checks the text for them as well, whatever stands between the letters. The writer itself allows them.
const letters = text => String(text).normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '');
const names = writer.subjects.filter(row => HELD.has(row.product?.id)).flatMap(row => [row.name, row.product.id]).map(letters);
const held = text => names.some(name => letters(text).includes(name));
const PAGES = ['lab-reports', 'lab-accounts', 'shipping-policy', 'refund-policy'].filter(id => writer.subjects.some(row => row.id === id));
const pictured = writer.subjects.filter(row => row.product && !HELD.has(row.product.id)).map(row => ({ subject: row.id, id: row.product.id, name: row.name }));
// The affiliate program has one post in three, so it needs more sides than a week has days. Each side is a subject of its own.
const SIDES = { earn: ['what an affiliate earns on a first order', 'Explain what an affiliate earns on the first order of a new customer.'], customer: ['what a new customer gets with a code', 'Explain what a customer who uses an affiliate’s code gets.'], join: ['how joining works', 'Explain how joining works.'],
  open: ['what an affiliate has to say openly', 'Explain what an affiliate has to say openly to followers.'], payouts: ['how payouts are made', 'Explain when and how payouts are made.'], link: ['how long a link counts', 'Explain how long a link is remembered and what the dashboard shows.'],
  who: ['who can join', 'Explain who the program is for and what is not asked of an affiliate.'], later: ['what later orders earn', 'Explain which later orders count and what they earn.'], base: ['what the commission is worked out on', 'Explain what the commission is worked out on and what is left out.'],
  ready: ['when commission is ready', 'Explain when the commission from a delivered order is ready.'] };
// The cards with one fact on each, which scripts/lab-store/social-cards.cjs draws when the store is built. This list is
// all the worker needs of them: which subject a card belongs to, what the text beside it is about, and its description.
const identity = id => about({ id, code: [] });
const FACTS = { name: ['what this material is', 'Explain what this material is.'], cas: ['its CAS number', 'Explain what a CAS number identifies, with the one of this material.'], formula: ['its formula', 'Explain what the formula of this material tells a chemist.'],
  mass: ['its average mass', 'Explain what the average mass of this material is good for at the bench.'], spectrum: ['the calculated signals in a mass spectrum', 'Explain how a laboratory compares a measured mass with the calculated one.'] };
const PAGE_CARDS = { 'lab-reports': { chromatogram: ['what a chromatogram shows', 'Explain what a chromatogram shows and how a purity figure is read from it.'], spectrum: ['what a mass spectrum shows', 'Explain what a mass spectrum shows about identity.'], lot: ['the lot on a lab report', 'Explain why the lot on a report has to match the lot on the vial.'],
  amount: ['the amount on a lab report', 'Explain what the amount found on a report means.'], count: ['our public lab reports', 'Explain which lab reports are public and what they describe.'] },
'lab-accounts': { who: ['who can buy', 'Explain who can have a lab account.'], steps: ['how to apply for a lab account', 'Explain how applying for a lab account works.'] } };
const card = (subject, kind, what, note, more) => ({ id: subject.split('/').at(-1) + '-' + kind, subject, kind, note, alt: 'Card from ' + brand.name + ' about ' + what, ...more });
const cards = [...pictured.flatMap(row => Object.entries(FACTS).filter(([kind]) => ['name', 'cas'].includes(kind) || identity(row.id).formula).map(([kind, [what, note]]) => card(row.subject, kind, row.name + ': ' + what, note, { product: row.id }))),
  ...Object.entries(PAGE_CARDS).flatMap(([page, kinds]) => Object.entries(kinds).map(([kind, [what, note]]) => card(page, kind, what, note))),
  ...Object.entries(SIDES).map(([side, [what, note]]) => card('affiliates', side, 'the affiliate program: ' + what, note, { side }))];
// The same subject comes back about every ninth day, so each text is also asked to open in another way.
const FORMS = ['Open with a plain statement.', 'Open with a question that the text answers.', 'Open with the most useful number.', 'Write it as a short explanation for someone who is new to this.', 'Open with a common mix-up and clear it up.', 'Write it as three very short paragraphs.', 'Open with who this matters to.'];
const WHERE = 'Marketing → Instagram assistant';
const SAY = {
  off: 'The Instagram posts are switched off.',
  account: 'Instagram is not connected. Connect it in ' + WHERE + '.',
  login: 'Instagram signed us out, so nothing can be posted. Choose “Connect again” in ' + WHERE + '.',
  assistant: 'The Instagram assistant is off, so nobody would answer the people a post invites. Turn it on in ' + WHERE + ' and posts go out again.',
  word: 'The Instagram assistant has no start word, so a post could not invite anyone. Add one in ' + WHERE + '.',
  silent: 'The Instagram assistant has not been able to read messages for some hours, so nobody would answer the people a post invites. Look at ' + WHERE + '. Posts go out again when it can.',
  unreadable: 'The saved Instagram login can no longer be read, so nothing can be posted. Choose “Connect again” in ' + WHERE + '.',
  key: 'The saved Instagram login cannot be read, because its key is missing on the server: put back the setting INSTAGRAM_TOKEN_ENCRYPTION_KEY, or PARTNER_BANK_ENCRYPTION_KEY if that one was used, and we look again within a day.',
  permission: 'Meta does not let us publish posts yet: at developers.facebook.com open the app PURE Marketing, then Facebook Login for Business, then Configurations, add the permission instagram_content_publish to the configuration in use, and choose “Connect again” in ' + WHERE + '.'
};
// With the right to publish in hand, Meta means something else. Its own words are then the only good instruction.
const refusal = look => look.granted ? 'Meta refused our post, although the permission instagram_content_publish is granted.' + (look.said ? ' It said: “' + look.said + '”.' : '') + ' Another permission is probably missing: at developers.facebook.com open the app PURE Marketing, then Facebook Login for Business, then Configurations, add the one that Meta names to the configuration in use, and choose “Connect again” in ' + WHERE + '.'
  : SAY.permission + (look.said ? ' Meta said: “' + look.said + '”.' : '');
const time = value => Date.parse(value || '') || 0;
const iso = ms => new Date(ms).toISOString();
const clock = deps => deps.now ? deps.now() : Date.now();
const hash = text => createHash('sha256').update(text).digest('hex');
const flat = text => String(text || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
const platform = () => require('./admin-marketing-platform');
const outreach = () => require('./affiliate-outreach');

// ---- The time of day in New York ----
const local = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
function there(ms) { const part = Object.fromEntries(local.formatToParts(ms).map(row => [row.type, row.value])); return { day: part.year + '-' + part.month + '-' + part.day, minutes: part.hour * 60 + Number(part.minute) }; }
// The clock never changes between 9 and 21, so the difference seen at the first guess is the right one.
function at(day, minutes) { const wanted = Date.parse(day + 'T00:00:00Z') + minutes * MINUTE, guess = wanted + 5 * HOUR, seen = there(guess); return guess + (wanted - Date.parse(seen.day + 'T00:00:00Z') - seen.minutes * MINUTE); }
const tomorrow = day => iso(Date.parse(day + 'T12:00:00Z') + DAY).slice(0, 10);
const between = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const draw = (name, most) => parseInt(hash('social-posts:' + name).slice(0, 8), 16) % most;
// Worked out from the date itself, so a restart cannot draw a second time for the same day. What is left of the day
// after the gaps is shared out by chance, and then the gaps are put back in.
const slots = (day, count) => { const spare = (CLOSES - OPENS) * 60 - LAST - (count - 1) * GAP / MINUTE;
  return Array.from({ length: count }, (_, i) => draw(day + ':' + i, spare)).sort((a, b) => a - b).map((minutes, i) => at(day, OPENS * 60 + minutes + i * GAP / MINUTE)); };
const closes = day => at(day, CLOSES * 60);

// ---- How many, and when ----
const past = value => Array.isArray(value.history) ? value.history : [];
const perDay = (value, day) => !value.last || !value.since || between(value.last.day, day) >= SILENCE ? PER_DAY[0] : PER_DAY[Math.min(Math.max(0, Math.floor(between(value.since, day) / WEEK)), PER_DAY.length - 1)];
const madeOn = (value, day) => past(value).filter(row => row.day === day && row.subject).length;
const spent = (value, day) => value.spent?.day === day ? value.spent.count : 0;
const spend = (value, day) => ({ spent: { day, count: spent(value, day) + 1 } });
// When the next post of this day may start. A turn whose text or picture failed is used up like one that went out.
function turn(value, day) {
  const count = perDay(value, day), used = madeOn(value, day) + spent(value, day);
  return used >= count ? Infinity : Math.max(slots(day, count)[used], time(value.last?.at) + GAP);
}

// ---- What to post ----
// The one used longest ago comes first, and one never used comes before all of them.
const longest = (list, used) => list.map(id => ({ id, last: used.indexOf(id) })).map(row => ({ id: row.id, rank: row.last < 0 ? used.length : row.last })).sort((a, b) => b.rank - a.rank).map(row => row.id);
const topic = row => row.subject + (row.side ? '/' + row.side : '');
const INVITING = Object.keys(SIDES).map(side => ({ subject: 'affiliates', side })), OTHERS = [...PAGES, ...pictured.map(row => row.subject)].map(subject => ({ subject }));
// A material is shown by its own vial or by a card about it, never by the vial of another one. The pages and the
// affiliate program have cards, and any vial will do when there is none. Vials and cards take turns.
function picture(row, value, now) {
  const busy = new Set(past(value).filter(one => now - time(one.at) < PICTURE_DAYS * DAY).map(one => one.picture)), place = pictured.findIndex(one => one.subject === row.subject);
  const own = time(value.no_cards) > now ? [] : cards.filter(one => topic(one) === topic(row)).map(one => 'cards/' + one.id), vials = (place < 0 ? pictured : [pictured[place]]).map(one => 'square/' + one.id);
  const first = list => longest(list.filter(id => !busy.has(id)), value.shown || [])[0];
  return place < 0 ? first(own) || first(vials) : first(place % 2 ? [...own, ...vials] : [...vials, ...own]);
}
// Nothing when every subject or picture was used too lately. Then there are fewer posts, not the same ones again.
function choose(value, now) {
  const seen = past(value).filter(row => row.subject), invite = !seen.slice(0, 2).some(row => row.subject === 'affiliates');
  const busy = new Set([...seen.filter(row => now - time(row.at) < SUBJECT_DAYS * DAY).map(topic), ...(value.refused || []).filter(row => now - time(row.at) < REFUSED_DAYS * DAY).map(row => row.id)]);
  for (const list of invite ? [INVITING, OTHERS] : [OTHERS]) for (const id of longest(list.map(topic).filter(id => !busy.has(id)), seen.map(topic))) {
    const row = list.find(one => topic(one) === id), shown = picture(row, value, now); if (!shown) continue;
    const note = row.side ? SIDES[row.side][1] : cards.find(one => 'cards/' + one.id === shown)?.note || '';
    return { ...row, picture: shown, note: [note, FORMS[(value.made || 0) % FORMS.length]].filter(Boolean).join(' ') };
  }
  return null;
}
// The moment of the next post, from a moment on. When the material is short, that is when the first of it is free again.
function next(value, from) {
  const free = past(value).flatMap(row => [time(row.at) + SUBJECT_DAYS * DAY, time(row.at) + PICTURE_DAYS * DAY]);
  for (let i = 0, { day } = there(from); i < 10; i++, day = tomorrow(day)) {
    const first = Math.max(turn(value, day), from), found = [first, ...free].filter(ms => ms >= first && ms < closes(day)).sort((a, b) => a - b).find(ms => value.plan?.text || choose(value, ms));
    if (found) return found;
  }
  return 0;
}
// The shop serves both as JPEG: one closed vial, 1200 by 1200, and the cards, 1080 by 1350. Instagram takes them as they are.
const pictureUrl = shown => brand.origin + '/assets/lab-store/' + shown + '.jpg';
const describe = shown => cards.find(row => 'cards/' + row.id === shown)?.alt || 'Product picture of a closed vial of ' + (pictured.find(row => 'square/' + row.id === shown)?.name || '') + ' from ' + brand.name;
const invites = (text, set) => set.keywords.some(word => text.endsWith(writer.invitation(word)));
// How near two texts are: without the invitation, capitals and punctuation, every run of three words in a row is taken
// from both. The share of the runs of the shorter one that also stand in the other decides. From one half on they are
// nearly the same. So a text with only the name and the number changed is caught, and a shared sentence is not.
const OPENING = writer.invitation('').split('“')[0];
const bare = text => String(text).split(/\n{2,}/).filter(part => !part.startsWith(OPENING)).join('\n\n').trim();
function runs(text) { const words = flat(bare(text)).toLowerCase().match(/[\p{L}\p{N}]+(?:[-.,’'][\p{L}\p{N}]+)*/gu) || []; return new Set(words.length < RUN ? [words.join(' ')] : words.slice(RUN - 1).map((_, i) => words.slice(i, i + RUN).join(' '))); }
function alike(one, other) { const [few, many] = [runs(one), runs(other)].sort((a, b) => a.size - b.size); return [...few].filter(run => many.has(run)).length / few.size; }

// ---- Instagram ----
async function call(state, path, { body, wait = 14000 } = {}) {
  const answer = await (state.deps.fetchImpl || fetch)(GRAPH + path, { method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(wait),
    headers: { Authorization: 'Bearer ' + state.token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (answer.ok) return await answer.json();
  let said = {}; try { said = (await answer.json())?.error || {}; } catch { /* The number of the answer is enough. */ }
  throw Object.assign(new Error('Instagram refused'), { upstream: answer.status, code: Number(said.code) || 0, subcode: Number(said.error_subcode) || 0, said: String(said.message || '').split(state.token).join('').slice(0, 200) });
}
// What an error means for us. Only a real refusal counts towards the three that stop the posts. The numbers are the ones
// Meta documents, in its lists of Instagram publishing errors, Graph API errors and rate limits:
// 4, 17, 32, 341, 613 and 80002 are too many calls; 9 with 2207042 is too many posts in a day; 368 is a block for
// breaking a rule; 2207051 (sent with 4) is a post taken for spam; 25 with 2207050 is a restricted account.
const TOO_MANY = [4, 9, 17, 32, 341, 613, 80002], PAUSES = ['rate', 'spam', 'restricted'];
// -1 is an error in Instagram’s own servers, and -2 with 2207003 a picture that took it too long to load. Both ask for
// another try later. 429 is the plain HTTP answer for too many requests, should it come without a code.
function meaning(error) {
  const code = error.upstream ? error.code : 0, { subcode } = error;
  if (code === 190) return 'login';
  if (code === 368 || subcode === 2207051) return 'spam';
  if (code === 25 || subcode === 2207050) return 'restricted';
  if (TOO_MANY.includes(code) || subcode === 2207042 || error.upstream === 429) return 'rate';
  if (code === 3 || code === 10 || code >= 200 && code < 300) return 'permission';
  if (!error.upstream || error.upstream >= 500 || code === 1 || code === 2 || code === -1 || code === -2 && subcode === 2207003) return 'away';
  return 'refused';
}
// What the account itself says it may still publish. Our own numbers are far below it, but someone may post by hand
// or with another app as well. When it cannot be read, our own numbers are enough.
async function room(state) {
  try {
    const row = (await call(state, state.account.ig_user_id + '/content_publishing_limit?fields=config,quota_usage', { wait: 8000 })).data?.[0], total = Number(row?.config?.quota_total), used = Number(row?.quota_usage);
    return !(total > 0 && used >= 0) || used + 1 < total * SHARE;
  } catch (error) { if (meaning(error) === 'login' || PAUSES.includes(meaning(error))) throw error; return true; }
}
const isId = value => /^\d{5,40}$/.test(String(value || ''));

// ---- The record, held by one worker at a time ----
async function hold(state, row, now) {
  const lease = { token: randomUUID(), until: iso(now + LEASE) };
  state.row = { value: { ...row?.value, kind: 'social_posts' }, version: row?.version || null };
  // Every save names the version it read, so a worker that lost its lease can change nothing and stops.
  state.save = async change => { const value = { ...state.row.value, ...change }, kept = await state.store.recordPut({ namespace: 'job', key: KEY, version: state.row.version, value }); state.row = { value, version: kept.version }; };
  state.free = change => state.save({ ...change, lease: null });
  await state.save({ lease });
}
async function failed(state, why, change = {}) {
  const now = clock(state.deps), failures = (state.row.value.failures || 0) + 1, over = failures >= FAILURES;
  await state.free({ ...change, failures, error: why, retry_at: iso(now + (failures > 1 ? 2 * HOUR : 30 * MINUTE)), stopped_at: over ? iso(now) : null });
  return { step: 'failed', ...(over ? { stopped: true } : {}) };
}
// Meta told us to slow down or to stop. Nothing goes out for two days, no post and no story. Too many calls is no
// fault of a post. The reason is kept with the pause, so that overview tells it only while the pause lasts. After the other two the posts stop for good at the third time in a row, as after any refusal.
async function pause(state, kind, number, change) {
  const now = clock(state.deps), failures = (state.row.value.failures || 0) + (kind === 'rate' ? 0 : 1), over = failures >= FAILURES;
  const why = kind === 'rate' ? 'Instagram told us that this is too much for now (its code is ' + number + ').' : kind === 'spam' ? 'Instagram held back a post of ours as spam or as against its rules (its code is ' + number + ').' : 'Instagram has restricted our account (its code is ' + number + '). Open the Instagram app and do what its notice asks.';
  await state.free({ ...change, failures, paused: { until: iso(now + PAUSE), kind, why }, retry_at: null, stopped_at: over ? iso(now) : null, error: over ? why : '' });
  return { step: 'paused', kind, ...(over ? { stopped: true } : {}) };
}
async function trouble(state, error, change = {}) {
  const now = clock(state.deps), kind = meaning(error), number = error.code || error.upstream;
  if (kind === 'login' || kind === 'permission') { await state.free({ ...change, look: { seen: state.account.updated_at, day: there(now).day, state: kind, granted: state.row.value.look?.state === 'ok', said: error.said || '' } }); return { step: kind }; }
  if (PAUSES.includes(kind)) return await pause(state, kind, number, change);
  if (kind === 'away') { await state.free({ ...change, retry_at: iso(now + 30 * MINUTE), error: 'Instagram did not answer the last time. We try again by ourselves.' }); return { step: 'waiting' }; }
  return await failed(state, 'Instagram did not accept the post (its code is ' + number + ').' + (error.said ? ' It said: “' + error.said + '”.' : ''), change);
}
async function posted(state, { id = '', url = '', when }) {
  const value = state.row.value, plan = value.plan, last = { day: plan.day, at: when, text: plan.text, url, subject: plan.subject, media_id: String(id) };
  const since = value.last && value.since && between(value.last.day, plan.day) < SILENCE ? value.since : plan.day;
  await state.save({ last, since, made: (value.made || 0) + 1, story: afterwards(value, plan, clock(state.deps)), plan: null, failures: 0, error: '', retry_at: null, stopped_at: null, history: [{ day: plan.day, at: when, subject: plan.subject, ...(plan.side ? { side: plan.side } : {}), picture: plan.picture }, ...past(value)].slice(0, 60),
    // Every picture once, the newest first. The list above is too short to tell which of them has waited longest.
    shown: [plan.picture, ...(value.shown || []).filter(id => id !== plan.picture)].slice(0, 200) });
  // The address is only for the owner to open. The post counts as made without it.
  if (!url && isId(id)) try { last.url = String((await call(state, id + '?fields=permalink')).permalink || ''); } catch { /* It stays empty. */ }
  await state.free({ last }); return { step: 'posted', subject: last.subject };
}

// ---- The steps ----
// Asked once for each login, and once a day while something is missing. Nothing is sent to Instagram by it.
async function look(state, day) {
  const before = state.row.value.look; let found = 'unknown';
  try {
    const list = await call(state, 'me/permissions'), rows = Array.isArray(list.data) ? list.data : [], given = rows.filter(row => row.status === 'granted').map(row => row.permission);
    if (given.some(name => RIGHTS.includes(name))) found = 'ok';
    else if (given.some(name => /^instagram_/.test(name)) || rows.some(row => RIGHTS.includes(row.permission))) found = 'permission';
  } catch (error) { if (PAUSES.includes(meaning(error))) return await trouble(state, error); if (meaning(error) === 'login') found = 'login'; /* Some logins do not list them. Then the first post shows it. */ }
  // The list can look complete while Meta still refuses the post. What it said yesterday stays in view until a post is out.
  const told = before?.state === 'permission' && before.said !== undefined && before.seen === state.account.updated_at && ['ok', 'unknown'].includes(found) ? { error: refusal(before) } : {};
  await state.free({ look: { seen: state.account.updated_at, day, state: found }, ...told }); return { step: 'look', found };
}
// The texts of one month in New York are one record, because a single one for all of them would be full after some weeks.
// Sixty days can touch four months, so every month in reach is read, the newest first.
const reach = now => [...new Set(Array.from({ length: (TEXT_DAYS * DAY + FRESH) / DAY + 1 }, (_, i) => TEXTS + '-' + there(now - i * DAY).day.slice(0, 7)))];
async function remember(state, now, book, row) {
  const [key] = reach(now), rows = [row, ...(book?.value?.rows || [])], value = { kind: 'social_post_texts', rows };
  while (rows.length > 1 && Buffer.byteLength(JSON.stringify(value)) > ROOM) rows.pop();
  await state.store.recordPut({ namespace: 'job', key, version: book?.version || null, value });
  // With each new month the ones out of reach go. Should that fail, they only lie there until the next month.
  if (!book) try { for (const old of await state.store.recordList({ namespace: 'job', prefix: TEXTS + '-', limit: 200 })) if (old.key < reach(now).at(-1)) await state.store.recordDelete({ namespace: 'job', key: old.key, version: old.version }); } catch { /* Next month. */ }
}
async function write(state, now, day) {
  const value = state.row.value, before = value.plan?.day === day ? value.plan : null, pick = choose(value, now), signal = AbortSignal.timeout(45000);
  // The texts have records of their own, because the worker reads the other one every minute.
  const books = await Promise.all(reach(now).map(key => state.store.recordGet({ namespace: 'job', key }))), texts = books.flatMap(book => book?.value?.rows || []).filter(row => now - time(row.at) < TEXT_DAYS * DAY + FRESH);
  let text = '', quiet = false;
  try {
    const earlier = texts.filter(row => row.subject === pick.subject).slice(0, 3).map(row => row.text);
    const work = (state.deps.writer || writer).write({ platform: 'Instagram', subject: pick.subject, note: pick.note, ...(earlier.length ? { earlier } : {}) }, { ...state.deps, store: state.store, signal });
    let timer; const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('late')), 46000); });
    try { text = String((await Promise.race([work, late])).text || '').trim(); } finally { clearTimeout(timer); }
  } catch (error) { quiet = !['POST_WORDING', 'POST_INPUT'].includes(error?.code); /* Only these two are about the text. */ }
  // Nobody wrote or checked anything, so no text failed. This may last for days and still ends by itself.
  if (quiet) { await state.free({ error: 'The AI did not answer, so today’s post is not written yet. We try again by ourselves.', retry_at: iso(now + 30 * MINUTE) }); return { step: 'waiting' }; }
  if (text && text.length <= 2200 && invites(text, state.set) && !held(text) && !texts.some(row => alike(row.text, text) >= ALIKE)) {
    // Kept before the plan. After a crash in between one text is lost, and none can go out twice.
    try { await remember(state, now, books[0], { at: iso(now), subject: pick.subject, text: bare(text) }); await state.free({ plan: { day, ...pick, text, written_at: iso(now) }, error: '', retry_at: null }); return { step: 'written', subject: pick.subject }; }
    // Without this wait the AI would be asked again every few minutes, for as long as saving fails, and nobody would know.
    catch (error) { if (error.code === 'CONFLICT') throw error; await state.free({ error: 'The text for the next post could not be saved, so nothing was posted. We try again by ourselves.', retry_at: iso(now + 30 * MINUTE) }); return { step: 'waiting' }; }
  }
  const tries = (before?.tries || 0) + 1, why = 'No text for the next post passed our checks, so nothing was posted.';
  // This subject makes room for the next one, today and tomorrow.
  const refused = [{ id: topic(pick), at: iso(now) }, ...(value.refused || []).filter(row => now - time(row.at) < REFUSED_DAYS * DAY)];
  if (tries < WRITES) { await state.free({ plan: { day, tries }, refused, error: why + ' We try again by ourselves.', retry_at: iso(now + 20 * MINUTE) }); return { step: 'no_text' }; }
  const change = { plan: null, refused, ...spend(value, day), unwritten: day };
  // Counted once a day, so that one bad day with the AI does not use up all three.
  if (value.unwritten === day) { await state.free({ ...change, error: why + ' We try again by ourselves.' }); return { step: 'no_text' }; }
  return await failed(state, why, change);
}
async function prepare(state, now) {
  const plan = state.row.value.plan;
  let made;
  try { made = await call(state, state.account.ig_user_id + '/media', { wait: 30000, body: { image_url: pictureUrl(plan.picture), caption: plan.text, alt_text: describe(plan.picture) } }); }
  // 9004 means that the address of the picture gave none.
  catch (error) { return error.code === 9004 && await withoutCard(state, now) || await trouble(state, error); }
  if (!isId(made.id)) return await failed(state, 'Instagram did not confirm that it took the picture.');
  await state.free({ plan: { ...plan, container: String(made.id), prepared_at: iso(now), ready: false }, retry_at: null }); return { step: 'prepared' };
}
// A card is only there once the store was built with it. When Meta cannot take one, the post gets a vial instead, no
// card is used for a day, and it is not a failure.
async function withoutCard(state, now) {
  const { value } = state.row, { plan } = value; if (!plan.picture.startsWith('cards/')) return null;
  const no_cards = iso(now + DAY), shown = picture(plan, { ...value, no_cards }, now);
  await state.free({ no_cards, plan: shown ? { ...plan, picture: shown, container: null, prepared_at: null, ready: false } : null }); return { step: 'other_picture' };
}
const condition = async (state, container) => String((await call(state, container + '?fields=status_code')).status_code || '');
async function ready(state, now) {
  const plan = state.row.value.plan, again = { plan: { ...plan, container: null, prepared_at: null } };
  let seen; try { seen = await condition(state, plan.container); } catch (error) { return await trouble(state, error); }
  if (seen === 'FINISHED') { await state.free({ plan: { ...plan, ready: true } }); return { step: 'ready' }; }
  // We never asked for it, and still it is out. Find it instead of making another.
  if (seen === 'PUBLISHED') { await state.free({ plan: { ...plan, started_at: iso(now) } }); return { step: 'unclear' }; }
  if (seen === 'ERROR') { const other = await withoutCard(state, now); if (other) return other; }
  if (seen === 'ERROR' || seen === 'EXPIRED') return await failed(state, 'Instagram could not use the picture or the text.', again);
  if (now - time(plan.prepared_at) > SLOW) return await failed(state, 'Instagram did not finish preparing the picture.', again);
  await state.free({}); return { step: 'preparing' };
}
async function publish(state, now) {
  try { if (!await room(state)) { await state.free({ retry_at: iso(now + 2 * HOUR), error: 'Our account has already published half of what Instagram allows in a day, so we wait.' }); return { step: 'waiting' }; } }
  catch (error) { return await trouble(state, error); }
  const plan = { ...state.row.value.plan, started_at: iso(now), publish_error: '' };
  // Kept before the request. Whatever happens after this line, the next step looks before it posts.
  await state.save({ plan });
  // Another read of the switch, because the owner may have used it a moment ago.
  if (!isOn(await state.store.recordGet({ namespace: 'job', key: SWITCH }))) { await state.free({ plan: { ...plan, started_at: null } }); return { step: 'off' }; }
  let made; try { made = await call(state, state.account.ig_user_id + '/media_publish', { wait: 40000, body: { creation_id: plan.container } }); }
  // Refused for the login or the permission means that it never went out. After any other answer we look first.
  // The kind of answer is kept, because a refusal is counted here and must not be counted again by the look.
  catch (error) { const kind = meaning(error); return await trouble(state, error, { plan: ['login', 'permission'].includes(kind) ? { ...plan, started_at: null } : { ...plan, publish_error: kind } }); }
  if (!isId(made.id)) { await state.free({}); return { step: 'unclear' }; }
  return await posted(state, { id: made.id, when: iso(clock(state.deps)) });
}
// A publishing request went out and we do not know how it ended. The account itself is asked first.
async function settle(state, now, day) {
  const plan = state.row.value.plan;
  let list, seen;
  try {
    list = await call(state, state.account.ig_user_id + '/media?fields=id,caption,permalink,timestamp&limit=50');
    if (!Array.isArray(list.data)) throw new Error('no list');
    const found = list.data.find(row => flat(row.caption) === flat(plan.text));
    if (found) return await posted(state, { id: found.id, url: String(found.permalink || ''), when: iso(time(found.timestamp) || time(plan.started_at)) });
    // A new post can take a moment to show up in the list.
    if (now - time(plan.started_at) < SETTLE) { await state.free({}); return { step: 'unclear' }; }
    // Instagram forgets a prepared post after a day. The list has already said that this one is not out.
    seen = await condition(state, plan.container).catch(error => { if (meaning(error) !== 'refused') throw error; return 'GONE'; });
  } catch (error) { if (error.sqlCode || error.studioSafe) throw error; return await trouble(state, error); }
  if (seen === 'PUBLISHED') return await posted(state, { when: plan.started_at });
  // Only when Instagram itself says that the prepared post still waits is the same one sent again. One prepared
  // post can go out only once. In every other case this text is given up, and that costs one text.
  // An outage or a limit is not a failure, and a refusal was counted when it came, so none of them adds to the three here.
  const value = state.row.value, retry_at = iso(now + SETTLE);
  if (seen === 'FINISHED' && plan.day === day) { await state.free({ plan: { ...plan, started_at: null }, retry_at }); return { step: 'waiting' }; }
  const drop = { plan: null, ...(plan.day === day ? spend(value, day) : {}) };
  if (seen === 'ERROR' && !plan.publish_error) return await failed(state, 'Instagram did not publish the post.', drop);
  await state.free({ ...drop, error: 'Instagram did not publish the last post. We write a new one by ourselves.', retry_at }); return { step: 'waiting' };
}

// ---- Stories ----
// A post that is out today is shown once more as a story, some time later: the same picture, which was checked with it,
// and no words. So there are never more stories than posts.
function afterwards(value, plan, now) {
  const due = Math.min(now + (45 + draw('story:' + plan.text, 60)) * MINUTE, closes(plan.day) - 10 * MINUTE);
  return time(value.stories_off) > now || there(now).day !== plan.day || due < now + 10 * MINUTE ? null : { day: plan.day, picture: plan.picture, due: iso(due) };
}
const storyDue = (value, now, day) => Boolean(value.story) && value.story.day === day && time(value.story.due) <= now && now < closes(day) && time(value.story.retry_at) <= now;
const storiesOn = (value, day) => value.stories?.day === day ? value.stories.count : 0;
// These are about one picture or one prepared story, not about stories as such: only this story is given up.
// When that happens to several in a row, no story can be made for now, and that is the same as a refusal of all.
const ONE_PICTURE = [-2, 24, 9004, 9007, 36000, 36001, 36003];
async function story(state, now, day) {
  const kept = state.row.value.story, out = async () => { await state.free({ story: null, stories: { day, count: storiesOn(state.row.value, day) + 1 }, stories_lost: 0 }); return { step: 'story' }; };
  const off = async () => { await state.free({ story: null, stories_lost: 0, stories_off: iso(now + STORIES_OFF) }); return { step: 'stories_off' }; };
  const drop = async (theirs = true) => { const stories_lost = (state.row.value.stories_lost || 0) + (theirs ? 1 : 0); if (stories_lost >= STORIES_LOST) return await off(); await state.free({ story: null, stories_lost }); return { step: 'no_story' }; };
  try {
    if (!kept.container) {
      const made = await call(state, state.account.ig_user_id + '/media', { wait: 30000, body: { image_url: pictureUrl(kept.picture), media_type: 'STORIES' } });
      if (!isId(made.id)) return await drop();
      await state.free({ story: { ...kept, container: String(made.id), prepared_at: iso(now) } }); return { step: 'story_prepared' };
    }
    if (!kept.ready || kept.started_at) {
      const seen = await condition(state, kept.container);
      if (seen === 'PUBLISHED') return await out();
      // After an unclear answer it is never sent again. A story that may be missing costs less than one shown twice.
      // That one is not counted as refused, unless Instagram says so.
      if (kept.started_at || seen !== 'FINISHED' && (seen !== 'IN_PROGRESS' || now - time(kept.prepared_at) > SLOW)) return await drop(!kept.started_at || seen === 'ERROR');
      await state.free(seen === 'FINISHED' ? { story: { ...kept, ready: true } } : {}); return { step: 'story_' + (seen === 'FINISHED' ? 'ready' : 'preparing') };
    }
    if (!await room(state)) return await drop(false);
    await state.save({ story: { ...kept, started_at: iso(now) } });
    if (!isOn(await state.store.recordGet({ namespace: 'job', key: SWITCH }))) { await state.free({ story: kept }); return { step: 'off' }; }
    const made = await call(state, state.account.ig_user_id + '/media_publish', { wait: 40000, body: { creation_id: kept.container } });
    if (isId(made.id)) return await out(); await state.free({}); return { step: 'unclear' };
  } catch (error) {
    if (error.code === 'CONFLICT' || error.sqlCode || error.studioSafe) throw error;
    const kind = meaning(error);
    if (kind === 'login' || PAUSES.includes(kind)) return await trouble(state, error, { story: null });
    if (kind === 'away') { await state.free({ story: { ...state.row.value.story, retry_at: iso(now + 30 * MINUTE) } }); return { step: 'waiting' }; }
    if (ONE_PICTURE.includes(error.code)) return await drop();
    // Stories are extra, so a refusal is no failure of the posts. We ask again in a week.
    return await off();
  }
}
const isOn = row => row?.value?.on !== false;
// Turned on again after the stop: the count starts over.
const stopped = (value, change) => Boolean(value.stopped_at) && time(change?.value?.at) <= time(value.stopped_at);
const BLOCKS = ['permission', 'login', 'unreadable', 'key'];
// It looks at the assistant's own record: with a lasting error it answers nobody, whatever the kind of error.
const silent = (helper, now) => Boolean(helper?.value?.error) && now - time(helper.value.last_sync_at) > SILENT;
const blocked = (value, account, day) => value.look?.seen === account.updated_at && value.look.day === day && BLOCKS.includes(value.look.state) ? value.look.state : '';
const expired = (account, now) => Boolean(account.token_expires_at) && time(account.token_expires_at) <= now;
async function step(deps) {
  const now = clock(deps), store = storeFor(deps), [row, change] = await Promise.all([KEY, SWITCH].map(key => store.recordGet({ namespace: 'job', key }))), value = row?.value || {}, { day } = there(now);
  if (!isOn(change) || stopped(value, change) || time(value.lease?.until) > now || time(value.paused?.until) > now) return null;
  const db = deps.db, account = await platform().account(db);
  if (!account || expired(account, now) || blocked(value, account, day)) return null;
  const again = Boolean(value.stopped_at), state = { deps, store, account };
  const token = async () => { const kept = await db.from('ap_marketing_ig_auth').select('ciphertext').eq('ig_user_id', account.ig_user_id).single(); if (kept.error) throw new Error('storage'); const env = deps.env || process.env;
    try { state.token = platform().decrypt(kept.data.ciphertext, env); return ''; }
    catch { try { platform().encrypt('x', env); return 'unreadable'; } catch { return 'key'; } } };
  // False when the saved login cannot be read. That is written down, so the owner sees it and it is tried once a day.
  const start = async () => { const wrong = await token(); await hold(state, row, now); if (wrong) { await state.free({ look: { seen: account.updated_at, day, state: wrong } }); return false; } if (again) await state.save({ stopped_at: null, failures: 0, error: '', retry_at: null }); return true; }, unread = { step: 'login' };
  if (value.look?.seen !== account.updated_at || BLOCKS.includes(value.look.state)) return await start() ? await look(state, day) : unread;
  const plan = value.plan, waits = !again && time(value.retry_at) > now, unclear = Boolean(plan?.started_at) && !waits;
  const open = !waits && now >= turn(value, day) && now < closes(day) && Boolean(plan?.text || choose(value, now)), extra = !open && storyDue(value, now, day);
  if (!unclear && !open && !extra) return null;
  // Reading what became of a request is always allowed. Posting needs someone there to answer.
  if (unclear) return await start() ? await settle(state, now, day) : unread;
  state.set = outreach().settings((await outreach().currentWorkspace(deps)).outreach);
  const helper = await store.recordGet({ namespace: 'job', key: ASSISTANT });
  if (!state.set.autopilot || !state.set.keywords.length || helper?.value?.reconnect || silent(helper, now)) return null;
  if (!await start()) return unread;
  if (extra) return await story(state, now, day);
  // A text that was not posted yesterday is still good today. An old one, or one that names a start word nobody answers to any more, is not.
  if (!plan?.text || held(plan.text) || !invites(plan.text, state.set) || now - time(plan.written_at) > FRESH) return choose(state.row.value, now) ? await write(state, now, day) : (await state.free({ plan: null }), null);
  if (plan.day !== day) await state.save({ plan: { ...plan, day, container: null, ready: false } });
  const current = state.row.value.plan;
  return !current.container ? await prepare(state, now) : !current.ready ? await ready(state, now) : await publish(state, now);
}
// Called by the worker every minute. Whatever goes wrong here stays here.
async function tick(deps) {
  try { return await step(deps); }
  catch (error) { return error?.code === 'CONFLICT' ? null : { error: 'POSTS_UNAVAILABLE' }; }
}

// ---- What the owner sees and does ----
async function overview(deps) {
  const shown = { on: true, possible: false, why: '', last: null, next_at: null, today: 0, per_day: PER_DAY[0], stories: { today: 0, on: true, why: '' } };
  try {
    const now = clock(deps), store = storeFor(deps), [row, change, helper, account, work] = await Promise.all([...[KEY, SWITCH, ASSISTANT].map(key => store.recordGet({ namespace: 'job', key })), platform().account(deps.db), outreach().currentWorkspace(deps)]);
    const value = row?.value || {}, set = outreach().settings(work.outreach), { day } = there(now), known = account && value.look?.seen === account.updated_at ? value.look.state : '';
    shown.on = isOn(change);
    shown.today = madeOn(value, day); shown.per_day = perDay(value, day);
    const off = time(value.stories_off) > now; shown.stories = { today: storiesOn(value, day), on: !off, why: off ? 'Instagram refused our last story, so there are only posts. We try a story again on ' + there(time(value.stories_off)).day + '.' : '' };
    if (value.last) shown.last = { at: value.last.at, text: value.last.text, url: value.last.url || null };
    shown.why = !shown.on ? SAY.off : !account ? SAY.account : expired(account, now) || known === 'login' || helper?.value?.reconnect ? SAY.login : known === 'permission' ? refusal(value.look) : ['unreadable', 'key'].includes(known) ? SAY[known]
      : !set.autopilot ? SAY.assistant : !set.keywords.length ? SAY.word : silent(helper, now) ? SAY.silent : stopped(value, change) ? 'The posts stopped, so that nothing goes wrong again and again. ' + (value.error || '') + ' Turn them on again to go on.' : '';
    shown.possible = !shown.why; if (!shown.possible) return shown;
    const paused = Math.max(time(value.paused?.until), value.stopped_at ? 0 : time(value.retry_at)), from = Math.max(now, paused), when = next(value, from), due = Math.max(turn(value, day), from);
    shown.next_at = when ? iso(when) : null;
    // A turn is due today, and nothing new is left for it.
    const short = due < closes(day) && !value.plan?.text && !choose(value, due);
    // Told only while it lasts, with its end, so that nobody expects another two days when it is over.
    const quiet = time(value.paused?.until) > now ? there(time(value.paused.until)) : null, told = quiet ? value.paused.why + ' We post nothing for 48 hours, until ' + quiet.day + ' at ' + [Math.floor(quiet.minutes / 60), quiet.minutes % 60].map(part => String(part).padStart(2, '0')).join(':') + ' New York time, and then go on by ourselves.' : value.error;
    shown.why = told || (short ? 'There is not enough new material for ' + shown.per_day + (shown.per_day === 1 ? ' post' : ' posts') + ' a day, because no subject comes back within ' + SUBJECT_DAYS + ' days and no picture within ' + PICTURE_DAYS + '. So there are fewer.' : '');
    return shown;
  } catch { return { ...shown, possible: false, next_at: null, why: 'The state of the Instagram posts could not be read. Try again in a moment.' }; }
}
async function change(body, deps) {
  if (typeof body?.on !== 'boolean') throw problem(400, 'POSTS_INPUT', 'Choose on or off.');
  const store = storeFor(deps);
  for (let attempt = 0; ; attempt++) {
    const row = await store.recordGet({ namespace: 'job', key: SWITCH });
    try { await store.recordPut({ namespace: 'job', key: SWITCH, version: row?.version || null, value: { kind: 'social_posts_switch', on: body.on, at: iso(clock(deps)) } }); break; }
    catch (error) { if (error.code !== 'CONFLICT' || attempt) throw error; }
  }
  return await overview(deps);
}
module.exports = { tick, overview, change, cards, alike, PER_DAY };
