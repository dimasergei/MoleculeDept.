'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const outreach = require('../lib/affiliate-outreach');
const contacts = require('../lib/outreach-contacts');
const engine = require('../lib/marketing-ai-engine');
const provider = require('../lib/studio-provider');
const { webFetch } = require('../lib/studio-tools');
const terms = require('../config/conversion.json').partner;
const { fixture } = require('./helpers/studio-storage-fixture.cjs');
const env = { OPENAI_API_KEY: 'synthetic-key', VENICE_API_KEY: 'synthetic-key', TAVILY_API_KEY: 'synthetic-key' };
const DAY = 86400000, address = '1 Example Street, Albuquerque, NM 87101, USA';
let f;
test.before(async () => { f = await fixture(); });
test.beforeEach(async () => { await f.reset(); });
test.after(async () => { await f?.pg.close(); });
function ai(...answers) {
  const calls = [], row = { ...provider.normalizeModel({ id: 'fixture', type: 'text', model_spec: { name: 'fixture', availableContextTokens: 131072, maxCompletionTokens: 8192, capabilities: { supportsReasoning: true }, pricing: { input: { usd: 1, diem: 1 }, output: { usd: 2, diem: 2 } } } }), provider: 'venice' };
  return { calls, provider: { ...provider, catalog: async () => [row], streamTurn: async input => { calls.push(input); const value = answers[Math.min(calls.length, answers.length) - 1]; if (value instanceof Error) throw value; return { assistant: { content: JSON.stringify(value) }, usage: {} }; } } };
}
const lead = { id: 'lead-1', name: 'Ana Diaz', email: 'ana@bench.example.org', contact_verified: true };
async function mailbox(workspace, { fail = false } = {}) {
  const sent = [], key = randomUUID();
  await f.store.recordPut({ namespace: 'connection', key, value: { name: 'Mailbox', endpoint: 'https://gmailmcp.googleapis.com/mcp/v1', state: 'connected', cost_kind: 'free', allow_writes: true } });
  const tool = { name: 'send_message', read_only: false, input_schema: { type: 'object', properties: { to: { type: 'array', items: { type: 'string' } }, subject: { type: 'string' }, body: { type: 'string' }, includeSignature: { type: 'boolean' }, replyThreadId: { type: 'string' } }, required: ['to', 'subject', 'body'], additionalProperties: false } };
  const box = { sent, fail };
  const db = { ...f.db, from() { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { workspace_id: 'main', revision: 1, payload: workspace } }) }; return q; } };
  box.deps = { env, actor: f.actor, db, store: f.store, connections: { toolList: async () => ({ tools: [tool] }), invoke: async (id, name, args) => {
    if (box.fail) throw Object.assign(Error('Offline'), { effect_not_started: true });
    sent.push(args); return { content: { structuredContent: { id: 'gmail-' + sent.length } } }; } } };
  return box;
}
const message = outreach.template(lead, 'intro', 'email', outreach.settings({}));
const mail = extra => ({ lead_id: 'lead-1', step: 'intro', ...message, request_id: randomUUID(), reviewed: true, ...extra });

test('Every template states the live program rates once and keeps to its own wording rules', () => {
  for (const step of contacts.STEPS) for (const channel of ['email', 'dm']) {
    const { message: text, subject } = outreach.template(lead, step, channel, outreach.settings({ sender_name: 'Sam' }));
    assert.deepEqual(outreach.faults(text, { dm: channel === 'dm' }), []); assert.ok(subject); assert.match(text, /^Hi Ana,/); assert.doesNotMatch(text, /\.\./);
    assert.equal(text.split(outreach.JOIN).length, 2);
    if (step === 'intro') for (const bps of [terms.first_order_bps, terms.repeat_order_bps, terms.customer_discount_bps]) assert.ok(text.includes(bps / 100 + '%'));
  }
  assert.match(outreach.template({ name: 'Bench Notes Podcast' }, 'intro', 'email', outreach.settings({})).message, /^Hi,/);
});
test('Wording checks catch other rates, prices, health claims and other links', () => {
  for (const text of ['You earn 50%.', 'Make $500 a week.', 'Great for weight loss.', 'Ask about dosing.', 'Guaranteed sales.', 'See https://example.org/x']) assert.equal(outreach.faults(text).length, 1, text);
  assert.deepEqual(outreach.faults('Earn 40% of a first order of $100. ' + outreach.JOIN + '.'), []);
  assert.equal(outreach.faults('a'.repeat(901), { dm: true }).length, 1); assert.deepEqual(outreach.faults('a'.repeat(901)), []);
});
test('The AI message is rewritten once when it breaks a rule, then the template replaces it', async () => {
  const good = { subject: 'Your HPLC series', message: 'Hi Ana, you earn 40% of a first order.', fit_score: 88, fit_notes: 'Lab methods.', risk: 'none' };
  const fixed = ai({ ...good, message: 'You earn 60%.' }, good), body = { ...lead, step: 'intro', channel: 'email', settings: {} };
  const result = await outreach.compose(body, { env, provider: fixed.provider });
  assert.equal(result.source, 'ai'); assert.equal(fixed.calls.length, 2); assert.match(fixed.calls[1].messages[1].content, /correct_these/);
  assert.ok(result.message.endsWith(outreach.JOIN)); assert.equal(result.fit_score, 88); assert.equal(result.sent, false);
  const broken = ai({ ...good, message: 'It helps with weight loss.' }), replaced = await outreach.compose(body, { env, provider: broken.provider });
  assert.equal(replaced.source, 'template'); assert.equal(broken.calls.length, 2); assert.equal(replaced.message, message.message);
  assert.equal((await outreach.compose(body, { env, provider: ai(Error('down')).provider })).source, 'template');
});
test('Fitness influencers and creators with a rival code are target groups of their own', async () => {
  const searches = [], model = ai({ leads: [{ name: 'Lift With Sam', source_url: 'https://www.instagram.com/liftwithsam/', fit_score: 82, risk: 'none', fit_notes: 'Fitness creator with a sponsor code.' }] });
  const deps = { env, provider: model.provider, webFetch: async () => { throw Error('Login wall'); }, fetchImpl: async (url, options) => { searches.push(JSON.parse(options.body).query); return { ok: true, json: async () => ({ results: [{ url: 'https://www.instagram.com/liftwithsam/', title: 'Lift With Sam (@liftwithsam)', content: 'Lift With Sam. Fitness coach. Code SAM10' }] }) }; } };
  const { leads } = await outreach.find({ audience: 'fitness' }, deps);
  assert.equal(searches.length, 3); assert.equal(leads[0].handle, '@liftwithsam'); assert.equal(leads[0].profile_url, 'https://www.instagram.com/liftwithsam/'); assert.equal(leads[0].fit_score, 82);
  assert.match(model.calls[0].messages[0].content, /Fitness, bodybuilding and coaching creators are welcome/);
  await outreach.find({ audience: 'rivals' }, deps); assert.match(searches.slice(3).join(' '), /Neurolabs.*Amino Club/);
});
test('A personal-use page scores low, and samples are offered only when the owner turned them on', async () => {
  const model = ai({ subject: 's', message: 'Hello.', fit_score: 95, risk: 'human_use', fit_notes: 'Personal use.' });
  const result = await outreach.compose({ ...lead, step: 'intro' }, { env, provider: model.provider });
  assert.equal(result.fit_score, 25); assert.equal(result.risk, 'human_use');
  assert.match(model.calls[0].messages[1].content, /There are no free products/);
  await outreach.compose({ ...lead, step: 'intro', settings: { samples: true } }, { env, provider: model.provider });
  assert.match(model.calls[1].messages[1].content, /own approved lab account can ask for a free sample/);
});
test('Replies are classified, and anything outside the offer goes to the owner', async () => {
  const stop = ai({ intent: 'unsubscribe', message: '', summary: 'Asked us to stop.' });
  const stopped = await outreach.compose({ ...lead, step: 'reply', context: 'Ana: stop emailing me' }, { env, provider: stop.provider });
  assert.equal(stopped.intent, 'unsubscribe'); assert.equal(stopped.message, ''); assert.equal(stop.calls.length, 1);
  const deal = await outreach.compose({ ...lead, step: 'reply', context: 'Ana: can you do 60%?' }, { env, provider: ai({ intent: 'negotiating', message: 'We can do 60%.', needs_owner: false }).provider });
  assert.equal(deal.needs_owner, true); assert.match(deal.problems[0], /60%/);
  await assert.rejects(outreach.compose({ ...lead, step: 'reply' }, { env, provider: stop.provider }), { code: 'OUTREACH_INPUT' });
});
test('Finding people keeps only names, addresses and profiles that the pages contain', async () => {
  const pages = { 'https://bench.example.org/': { title: 'Bench Notes', text: 'Bench Notes is a podcast about analytical chemistry.', contacts: { emails: [], profiles: ['https://www.youtube.com/@benchnotes'], pages: ['https://bench.example.org/contact'] } },
    'https://bench.example.org/contact': { title: 'Contact', text: 'Write to us.', contacts: { emails: ['ads@bench.example.org'], profiles: [], pages: [] } } };
  const searches = [], model = ai({ leads: [
    { name: 'Bench Notes', source_url: 'https://bench.example.org/', email: 'ads@bench.example.org', profile_url: 'https://www.youtube.com/@benchnotes', fit_score: 90, risk: 'none', fit_notes: 'Chemistry show.' },
    { name: 'Made Up Show', source_url: 'https://bench.example.org/', email: 'x@made.example.org', fit_score: 99, risk: 'none' }] });
  const deps = { env, provider: model.provider, fetchImpl: async (url, options) => { searches.push(JSON.parse(options.body).query); return { ok: true, json: async () => ({ results: [{ url: 'https://bench.example.org/', title: 'Bench Notes', content: 'x' }, { url: 'https://known.example.org/', title: 'Known', content: 'y' }] }) }; },
    webFetch: async url => { assert.ok(pages[url], url); return { url, ...pages[url] }; } };
  const { leads } = await outreach.find({ audience: 'science', known_hosts: ['known.example.org'] }, deps);
  assert.equal(searches.length, 2); assert.equal(leads.length, 1);
  assert.equal(leads[0].email, 'ads@bench.example.org'); assert.equal(leads[0].contact_verified, true);
  assert.equal(leads[0].profile_url, 'https://www.youtube.com/@benchnotes'); assert.equal(leads[0].platform, 'YouTube'); assert.equal(leads[0].fit_score, 90);
  await assert.rejects(outreach.find({ audience: 'custom' }, deps), { code: 'OUTREACH_INPUT' });
});
test('Page contacts come from footers and mailto links, and Studio pages stay unchanged', async () => {
  const text = Array.from({ length: 45 }, (_, i) => `<a href="/p${i}">p</a>`).join('') + '<a href="mailto:Hi@Site.example.org?subject=x"><svg></svg></a><a href="https://www.instagram.com/site.name/">IG</a><a href="https://x.com/intent/post">Share</a><a href="/contact">Contact</a>';
  const request = async () => ({ status: 200, headers: { 'content-type': 'text/html' }, text });
  const page = await webFetch('https://site.example.org/', { request, contacts: true });
  assert.deepEqual(page.contacts, { emails: ['hi@site.example.org'], profiles: ['https://www.instagram.com/site.name/'], pages: ['https://site.example.org/contact'] });
  assert.equal('contacts' in await webFetch('https://site.example.org/', { request }), false);
});
test('An outreach email needs a postal address, a confirmed contact and allowed wording, and carries the opt-out', async () => {
  const work = { leads: [{ ...lead }], outreach: {} }, box = await mailbox(work);
  await assert.rejects(outreach.send(mail(), box.deps), { code: 'ADDRESS_REQUIRED' });
  work.outreach.address = address; work.leads[0].contact_verified = false;
  await assert.rejects(outreach.send(mail(), box.deps), { code: 'CONTACT_UNCONFIRMED' });
  await assert.rejects(outreach.send(mail({ contact_confirmed: true, message: 'You earn 90%.' }), box.deps), { code: 'OUTREACH_WORDING' });
  await assert.rejects(outreach.send(mail({ reviewed: false }), box.deps), { code: 'OUTREACH_INPUT' });
  await assert.rejects(outreach.send(mail({ lead_id: 'gone' }), box.deps), { code: 'OUTREACH_INPUT' });
  assert.equal(box.sent.length, 0); assert.equal(await contacts.sentToday(f.store), 0);
  const body = mail({ contact_confirmed: true }); assert.equal((await outreach.send(body, box.deps)).sent, true);
  assert.deepEqual(box.sent[0].to, ['ana@bench.example.org']);
  assert.ok(box.sent[0].body.includes('XYZ Holdings LLC · ' + address)); assert.match(box.sent[0].body, /no thanks/);
  // A retry of the same request returns the receipt; a new request for the same step is refused.
  await outreach.send(body, box.deps); assert.equal(box.sent.length, 1);
  await assert.rejects(outreach.send(mail({ contact_confirmed: true }), box.deps), { code: 'ALREADY_SENT' });
  assert.equal(await contacts.sentToday(f.store), 1);
});
test('Follow-ups keep their order and spacing, and the daily limit holds', async () => {
  const now = Date.now(), one = { email: 'a@x.example.org', limit: 2 }, done = async id => f.store.recordPut({ namespace: 'job', key: 'marketing-mail:' + id, value: { status: 'completed' } });
  await assert.rejects(contacts.claim(f.store, { ...one, step: 'followup_1', requestId: randomUUID(), now }), { code: 'STEP_ORDER' });
  const first = randomUUID(); await contacts.claim(f.store, { ...one, step: 'intro', requestId: first, now }); await done(first);
  await assert.rejects(contacts.claim(f.store, { ...one, step: 'followup_1', requestId: randomUUID(), now: now + DAY }), { code: 'TOO_SOON' });
  await contacts.claim(f.store, { ...one, email: 'b@x.example.org', step: 'intro', requestId: randomUUID(), now });
  await assert.rejects(contacts.claim(f.store, { ...one, email: 'c@x.example.org', step: 'intro', requestId: randomUUID(), now }), { code: 'DAILY_LIMIT' });
  await contacts.claim(f.store, { ...one, step: 'followup_1', requestId: randomUUID(), now: now + 4 * DAY });
  assert.equal(await contacts.sentToday(f.store, now + 4 * DAY), 1);
});
test('A failed send can be tried again without using up another place', async () => {
  const box = await mailbox({ leads: [lead], outreach: { address, daily_limit: 1 } }, { fail: true });
  const body = mail();
  await assert.rejects(outreach.send(body, box.deps), /Offline/); box.fail = false;
  await assert.rejects(outreach.send(body, box.deps), { code: 'REQUEST_FAILED' });
  assert.equal((await outreach.send(mail(), box.deps)).sent, true); assert.equal(box.sent.length, 1);
  assert.equal(await contacts.sentToday(f.store), 1);
});
test('An opt-out outlives the prospect record and also blocks ordinary emails, but not a reply', async () => {
  const box = await mailbox({ leads: [{ ...lead }], outreach: { address } });
  await outreach.stop({ email: 'ANA@bench.example.org' }, box.deps); await outreach.stop({ email: 'ana@bench.example.org' }, box.deps);
  await assert.rejects(outreach.send(mail(), box.deps), { code: 'DO_NOT_CONTACT' });
  const plain = { request_id: randomUUID(), to: 'ana@bench.example.org', subject: 'Hello', body: 'Hello', reviewed: true };
  await assert.rejects(engine.email('email_send', plain, box.deps), { code: 'DO_NOT_CONTACT' }); assert.equal(box.sent.length, 0);
  assert.equal((await engine.email('email_send', { ...plain, thread_id: 'thread_1' }, box.deps)).sent, true);
});
test('A prospect counts as joined when their address has a partner account', async () => {
  const rows = [{ customer_id: 'c1', code: 'ANA', status: 'active', created_at: '2026-12-25T00:00:00Z' }, { customer_id: 'c2', code: 'BOB', status: 'active', created_at: '2026-12-25T00:00:00Z' }];
  const db = { from(name) { const q = { select: () => q, eq: () => q, order: () => q, limit: async () => ({ data: rows }), maybeSingle: async () => ({ data: { payload: { leads: [lead] } } }) }; assert.ok(['commerce_partners', 'ap_marketing_workspaces'].includes(name)); return q; } };
  const result = await outreach.joined({ db, partnerPeople: async () => ({ c1: { email: 'Ana@Bench.example.org' }, c2: { email: 'bob@example.org' } }) });
  assert.deepEqual(result.partners, [{ lead_id: 'lead-1', code: 'ANA', status: 'active', joined_at: rows[0].created_at }]);
});
test('Workspace saves keep the outreach rules within their limits', () => {
  const { validWorkspace } = require('../lib/admin-marketing-platform');
  assert.equal('outreach' in validWorkspace({ leads: [], messages: [] }), false);
  const assistant = { keywords: ['affiliate', 'partner', 'collab'], start_invited: true, start_ads: false, start_comments: false, qualify: [], link_after: 1, objections: '', nudges: [3, 20], followups: [3, 6], files: [], alerts: true };
  assert.deepEqual(validWorkspace({ leads: [], messages: [], outreach: { address: 'A\nB', daily_limit: 900, samples: 'yes', extra: 1 } }).outreach, { address: 'A, B', sender_name: '', daily_limit: 50, samples: false, must: '', avoid: '', answers: '', autopilot: false, questions: [], ...assistant });
  const file = { id: 'pay-1', name: 'Pay', when: 'They ask', url: 'https://files.example.org/pay.pdf' };
  const set = validWorkspace({ leads: [], messages: [], outreach: { keywords: [' Lab ', 'Lab', ''], nudges: [30, 5, 5, 'x'], followups: [], link_after: 9, alerts: false, files: [file, { ...file, id: 'no', url: 'https://files.example.org/x.exe' }, { ...file, id: 'plain-1', url: 'http://files.example.org/a.pdf' }] } }).outreach;
  assert.deepEqual([set.keywords, set.nudges, set.followups, set.link_after, set.alerts, set.files], [['Lab'], [5], [], 5, false, [{ ...file, type: 'file' }]]);
  assert.throws(() => validWorkspace({ leads: [], messages: [], outreach: [] }), /outreach/);
});
