'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const outreach = require('../lib/affiliate-outreach');
const knowledge = require('../lib/store-knowledge');
const contacts = require('../lib/outreach-contacts');
const engine = require('../lib/marketing-ai-engine');
const provider = require('../lib/studio-provider');
const { webFetch } = require('../lib/studio-tools');
const terms = require('../config/conversion.json').partner;
const { support } = require('../config/brand.json');
const { fixture } = require('./helpers/studio-storage-fixture.cjs');
const { verified } = require('./helpers/assistant-fixture.cjs');
const env = { VENICE_API_KEY: 'synthetic-key', TAVILY_API_KEY: 'synthetic-key' };
const DAY = 86400000, address = '1 Example Street, Albuquerque, NM 87101, USA';
let f;
test.before(async () => { f = await fixture(); });
test.beforeEach(async () => { await f.reset(); });
test.after(async () => { await f?.pg.close(); });
// The second reader says yes, unless a test gives its verdicts in checked. Its questions are kept apart from the writer’s.
function ai(...answers) {
  const calls = [], checks = [], checked = [], row = { ...provider.normalizeModel({ id: 'fixture', type: 'text', model_spec: { name: 'fixture', availableContextTokens: 131072, maxCompletionTokens: 8192, capabilities: { supportsReasoning: true }, pricing: { input: { usd: 1, diem: 1 }, output: { usd: 2, diem: 2 } } } }), provider: 'venice' };
  return { calls, checks, checked, provider: { ...provider, catalog: async () => [row], streamTurn: async input => {
    if (input.messages[0].content.startsWith('You check one message')) { checks.push(input); const verdict = checked.length ? checked[Math.min(checks.length, checked.length) - 1] : { ok: true, problems: [] }; if (verdict instanceof Error) throw verdict; return { assistant: { content: JSON.stringify(verdict) }, usage: {} }; }
    calls.push(input); const value = answers[Math.min(calls.length, answers.length) - 1]; if (value instanceof Error) throw value; return { assistant: { content: JSON.stringify(value) }, usage: {} }; } } };
}
const lead = { id: 'lead-1', name: 'Ana Diaz', email: 'ana@bench.example.org', contact_verified: true };
async function mailbox(workspace, { fail = false } = {}) {
  const sent = [], key = randomUUID();
  await f.store.recordPut({ namespace: 'connection', key, value: { name: engine.MAILBOX, endpoint: 'https://gmailmcp.googleapis.com/mcp/v1', state: 'connected', cost_kind: 'free', allow_writes: true } }); await verified(f.store, key);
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
test('The store knowledge is what the public pages are built from: products, prices, reports, shipping, returns and pages', () => {
  const built = require('../scripts/lab-store/catalog.cjs'), parts = require('../scripts/lab-store/parts.cjs'), source = name => fs.readFileSync(path.join(__dirname, '../scripts/lab-store', name), 'utf8'), shown = built.catalog();
  assert.deepEqual(knowledge.products.map(row => [row.id, row.name, row.sizes.map(size => [size.size, size.price])]), shown.map(row => [row.id, row.name, row.variants.map(size => [size.sizeLabel, size.priceUSD])]));
  assert.equal(knowledge.reports, built.reports().length); assert.deepEqual(knowledge.shipping, { price: parts.shipping.price, free_from: parts.shipping.freeFrom });
  // One short line for each product, with every size and price, and nothing a reader would trip over.
  for (const product of knowledge.products) { const line = knowledge.lines.find(row => row.startsWith(product.name)); for (const size of product.sizes) assert.ok(line.includes(size.size + ' $' + size.price.toFixed(2)), line); }
  assert.equal(knowledge.lines.length, knowledge.products.length + 5); assert.ok(knowledge.lines.join(' ').length < 2500, 'the lines stay short');
  for (const line of knowledge.lines) assert.doesNotMatch(line, /\.\.|undefined|null|NaN|  |!| [-–—] /, line);
  const [reports, shipping, returns, buyers] = knowledge.lines.slice(-4), policy = source('policies.cjs');
  assert.ok(reports.startsWith(built.reports().length + ' lab reports are public.')); assert.match(reports, /matched to our vials by lot number/);
  assert.ok(shipping.includes(parts.shipping.price) && shipping.includes(parts.shipping.freeFrom)); assert.match(shipping, /US addresses only/);
  assert.match(policy, /within 7 calendar days of receiving it/); assert.match(policy, /within 48 hours of delivery/); assert.match(policy, /bought with a promotional or partner code/);
  assert.match(returns, /unused, unopened.*within 7 days of receiving it.*within 48 hours of delivery.*promotional or partner code, cannot be refunded/); assert.ok(returns.includes(support));
  assert.match(buyers, /approved lab account.*research only.*21 or older.*decline personal use/);
  // Every page it offers is one the page builder makes, and it names what the page is for.
  const declared = source('pages.cjs') + policy, ids = new Set(shown.map(row => row.id));
  for (const page of knowledge.pages) {
    const at = new URL(page.url).pathname; assert.ok(page.url.startsWith('https://www.moleculedept.com'), page.url); assert.ok(page.purpose.length > 10 && page.purpose.length < 120, page.url);
    assert.ok(at.startsWith('/product/') ? ids.has(at.slice(9)) : declared.includes("path: '" + at + "'") || declared.includes("'" + at.slice(1) + "': {title"), at);
  }
  for (const wanted of ['/affiliates', '/lab-reports', '/lab-accounts', '/shipping-policy', '/refund-policy', ...shown.map(row => '/product/' + row.id)]) assert.ok(knowledge.isPage('https://www.moleculedept.com' + wanted), wanted);
  assert.equal(knowledge.pages.length, new Set(knowledge.pages.map(page => page.url)).size);
});
test('A price or a link passes only when it is ours: a made-up price or an outside page is refused', () => {
  const [bpc, tb] = ['bpc-157', 'tb-500'].map(id => knowledge.products.find(row => row.id === id)), usd = value => '$' + value.toFixed(2), other = tb.sizes.find(size => !bpc.sizes.some(row => row.price === size.price));
  // Every real price passes beside the name of its product, and nowhere else.
  for (const product of knowledge.products) for (const size of product.sizes) assert.deepEqual(outreach.faults('We carry ' + product.name + '. The ' + size.size + ' size is ' + usd(size.price) + '.'), [], product.name + ' ' + size.size);
  assert.deepEqual(outreach.faults(bpc.name + ': ' + bpc.sizes.map(size => size.size + ' ' + usd(size.price)).join(', ') + '. ' + tb.name + ' ' + other.size + ' is ' + usd(other.price) + '. Shipping is ' + knowledge.shipping.price + ', and free from ' + knowledge.shipping.free_from + '.'), []);
  for (const text of [bpc.name + ' 5 mg is $19.99.', bpc.name + ' 5 mg is ' + usd(other.price) + '.', 'A vial is ' + usd(bpc.sizes[0].price) + '.', bpc.name + ' is 19 dollars.', 'Ipamorelin is $29.00.', bpc.name + ' 5 mg is ' + knowledge.shipping.price + ' with free shipping.'])
    assert.match(outreach.faults(text)[0] || '', /not the price of the product named with it/, text);
  // A real price beside another size of its product is refused too. Where no size stands with it, it passes.
  for (const product of knowledge.products) for (const size of product.sizes) for (const wrong of product.sizes.filter(row => row.price !== size.price))
    assert.deepEqual(outreach.faults(product.name + ' ' + size.size + ' is ' + usd(wrong.price) + '.'), ['“' + usd(wrong.price) + '” is not the price of the size named with it'], product.name + ' ' + size.size);
  const [small, large] = bpc.sizes;
  assert.deepEqual(outreach.faults(bpc.name + ' is ' + usd(large.price) + ' for ' + small.size + ' and ' + usd(small.price) + ' for ' + large.size + '.'), ['“' + usd(large.price) + '” is not the price of the size named with it']);
  for (const text of [bpc.name + ' starts at ' + usd(small.price) + '.', bpc.name + ' ' + small.size.replace(' ', '') + ' is ' + usd(small.price) + ' and ' + large.size.toUpperCase() + ' is ' + usd(large.price) + '.',
    bpc.name + ' comes in ' + small.size + ' (' + usd(small.price) + ') and ' + large.size + ' (' + usd(large.price) + ').', bpc.name + ' is ' + usd(small.price) + ' for ' + small.size + ' and ' + usd(large.price) + ' for ' + large.size + '.']) assert.deepEqual(outreach.faults(text), [], text);
  // A page of ours passes however it is written. Anything else is refused, a look-alike and a made-up product page too.
  for (const page of knowledge.pages) assert.deepEqual(outreach.faults('See ' + page.url + '.'), [], page.url);
  assert.deepEqual(outreach.faults('Reports: www.moleculedept.com/lab-reports. Questions go to ' + support + '. Join: ' + outreach.JOIN), []);
  for (const link of ['https://example.org/x', 'www.example.org/x', 'bit.ly/abc', 'linktr.ee/someone', 'https://www.moleculedept.com.example.org/lab-reports', 'https://www.moleculedept.com/lab-reports?ref=1', 'https://www.moleculedept.com/product/made-up',
    'https://evil.example.org/#https://www.moleculedept.com/lab-reports', 'HTTPS://EXAMPLE.ORG/X']) assert.deepEqual(outreach.faults('See ' + link + ' today.'), ['It links to a page that is not ours'], link);
  // Neither does a bare address, another currency, or a sum or rate in words get past.
  for (const link of ['evil.co', 'peptideking.xyz', 'cheapvials.shop']) assert.deepEqual(outreach.faults('See ' + link + ' today.'), ['It links to a page that is not ours'], link);
  for (const text of [bpc.name + ' is €24.54.', bpc.name + ' is 24 EUR.', bpc.name + ' is forty dollars.', bpc.name + ' is twenty-five bucks.', 'You keep fifteen percent.']) assert.match(outreach.faults(text)[0] || '', /cannot be checked/, text);
  assert.match(outreach.faults('You earn 45 percent.')[0], /not one of our rates/); assert.deepEqual(outreach.faults('You earn ' + outreach.offer().first_order.replace('%', ' percent') + '.'), []);
  // AI-written text may name a product we do not sell only to say so, and gives no email address but ours.
  assert.match(outreach.strangers('Yes, we have Ipamorelin in stock.')[0], /^“Ipamorelin” is not a product we sell/); assert.deepEqual(outreach.strangers('We do not carry Ipamorelin. We do carry ' + bpc.name + '.'), []);
  // The no has to stand with the name, or the name is only mentioned. A no about something else does not cover a product we say we have.
  for (const text of ['Ipamorelin is not something we carry.', 'We carry ' + bpc.name + ' but not Ipamorelin.', 'You asked about Ipamorelin. We do not carry it.', 'We don’t carry Ipamorelin or CJC-1295.', 'Ipamorelin is a popular request, but we do not carry it.'])
    assert.deepEqual(outreach.strangers(text), [], text);
  for (const [text, name] of [['We do not carry Ipamorelin, but we have CJC-1295 in stock.', 'CJC-1295'], ['Yes, we have Ipamorelin. We do not sell it for personal use.', 'Ipamorelin'], ['No problem, we have Ipamorelin.', 'Ipamorelin'],
    ['Sure: ' + bpc.name + ' and Ipamorelin. We do not sell for personal use.', 'Ipamorelin'], ['Ipamorelin? Sure, see the site.', 'Ipamorelin']]) assert.deepEqual(outreach.strangers(text), ['“' + name + '” is not a product we sell. Say that we do not carry it'], text);
  assert.deepEqual(outreach.strangers('Write to sales@example.org.'), ['It gives an email address that is not ours']); assert.deepEqual(outreach.strangers('Write to ' + support + '.'), []);
  // A health claim or a word about use in people is refused as before, whatever else the text gets right.
  for (const text of [bpc.name + ' 5 mg is ' + usd(bpc.sizes[0].price) + ' and helps healing.', bpc.name + ' dosing is on ' + bpc.url + '.', 'Great for weight loss. ' + knowledge.pages[1].url]) assert.equal(outreach.faults(text).length, 1, text);
});
test('X, Reddit and TikTok get their own rules: no link in a first message, a short text, and on Reddit who is writing', () => {
  const { CHANNELS, JOIN, DM_LIMIT } = outreach, set = outreach.settings({ sender_name: 'Sam' });
  assert.deepEqual(Object.keys(CHANNELS), ['Instagram', 'TikTok', 'YouTube', 'X', 'Reddit', 'Other']);
  for (const [name, rule] of Object.entries(CHANNELS)) {
    assert.deepEqual(Object.keys(rule), ['limit', 'link', 'wait', 'style', 'notice'], name); assert.ok(Number.isInteger(rule.limit) && Number.isInteger(rule.wait) && rule.wait >= 5 && typeof rule.link === 'boolean', name);
    // One plain sentence for the owner.
    assert.match(rule.notice, /^[A-Z][^.!?]*\.$/, name); assert.doesNotMatch(rule.notice + rule.style, /!| [-–—] |\.\./, name);
    const bare = ['X', 'Reddit', 'TikTok'].includes(name); assert.equal(rule.link, !bare, name); assert.ok(bare ? rule.limit < 500 && rule.style : rule.limit === DM_LIMIT && !rule.style, name);
  }
  assert.match(CHANNELS.X.notice, /bans automated cold messages.*send it yourself.*answer one of their posts/); assert.match(CHANNELS.TikTok.notice, /only lets you message people who allow it.*send it yourself/);
  assert.match(CHANNELS.Reddit.notice, /bans bulk or automated messages.*communities ban vendors.*send it yourself.*invite business contact/); assert.match(CHANNELS.Reddit.style, /say plainly that you run the store/);
  for (const platform of ['X', 'Reddit', 'TikTok']) for (const step of contacts.STEPS) {
    const { message: text, subject } = outreach.template({ name: 'Ana Diaz', platform }, step, 'dm', set);
    assert.deepEqual(outreach.faults(text, { dm: true, platform }), [], platform + ' ' + step); assert.deepEqual(knowledge.links(text), []); assert.ok(text.length < 500); assert.equal(subject, '');
    assert.match(text, /^Hi Ana,/); assert.doesNotMatch(text, /\.\.|!/); assert.match(text, /send you the details/); assert.equal(/I run Molecule Dept\./.test(text), platform === 'Reddit', platform + ' ' + step);
    if (step === 'intro') for (const bps of [terms.first_order_bps, terms.repeat_order_bps, terms.customer_discount_bps]) assert.ok(text.includes(bps / 100 + '%'));
  }
  // Instagram, YouTube and every other place keep the message they had.
  for (const platform of ['Instagram', 'YouTube', 'Other']) for (const step of contacts.STEPS) assert.deepEqual(outreach.template({ name: 'Ana Diaz', platform }, step, 'dm', set), outreach.template({ name: 'Ana Diaz' }, step, 'dm', set));
  const linked = 'Hi Ana, I run Molecule Dept. The details are here: ' + JOIN;
  for (const platform of ['X', 'Reddit', 'TikTok']) {
    assert.deepEqual(outreach.faults(linked, { dm: true, platform }), ['It carries a link. On ' + platform + ' the link goes in the answer once they reply']);
    assert.match(outreach.faults('Hi Ana, I run Molecule Dept. See moleculedept.com/lab-reports', { dm: true, platform })[0], /^It carries a link/);
    // The answer to someone who wrote back may carry it.
    assert.deepEqual(outreach.faults(linked, { dm: true, platform, reply: true }), []);
    assert.deepEqual(outreach.faults('I run the store. ' + 'a'.repeat(470), { dm: true, platform }), ['It is longer than 480 characters']);
  }
  for (const platform of ['Instagram', 'YouTube', 'Other']) { assert.deepEqual(outreach.faults(linked, { dm: true, platform }), []); assert.deepEqual(outreach.faults('a'.repeat(900), { dm: true, platform }), []); }
  assert.deepEqual(outreach.faults('Hi Ana, would you like to hear about our affiliate program?', { dm: true, platform: 'Reddit' }), ['It does not say plainly that you run the store']);
  assert.deepEqual(outreach.faults('Hi Ana, we run Molecule Dept. Would you like to hear about our affiliate program?', { dm: true, platform: 'Reddit' }), []);
});
test('The writer keeps to the platform and to the store: no link in a first message on X, real prices only, and nothing we do not carry', async () => {
  const person = { name: 'Ana Diaz', platform: 'X', handle: '@ana', channel: 'dm', step: 'intro', settings: {} }, plain = 'Hi Ana, we would like to have you as an affiliate. You earn 40% of a first order. Should we send you the details?';
  const good = ai({ message: plain, fit_score: 70, risk: 'none' }), first = await outreach.compose(person, { env, provider: good.provider });
  assert.equal(first.source, 'ai'); assert.equal(first.message, plain, 'no link is added under it');
  const rules = good.calls[0].messages[0].content, given = JSON.parse(good.calls[0].messages[1].content);
  assert.match(rules, /at most 70 words and 480 characters/); assert.ok(rules.includes(outreach.CHANNELS.X.style)); assert.match(rules, /Write no link and no web address/); assert.doesNotMatch(rules, /give the join link once/);
  assert.deepEqual(given.STORE, knowledge.lines); assert.deepEqual(given.PAGES, knowledge.pages); assert.ok(rules.includes(outreach.STORE_RULE)); assert.match(outreach.STORE_RULE, /say that we do not carry it, and never guess/);
  // A link on X is asked for again without it, and then the template without a link replaces it.
  const linked = ai({ message: plain + ' ' + outreach.JOIN }), replaced = await outreach.compose(person, { env, provider: linked.provider });
  assert.equal(replaced.source, 'template'); assert.equal(linked.calls.length, 2); assert.match(linked.calls[1].messages[1].content, /link goes in the answer once they reply/); assert.deepEqual(knowledge.links(replaced.message), []);
  assert.equal((await outreach.compose({ ...person, platform: 'Reddit' }, { env, provider: ai({ message: plain }).provider })).source, 'template', 'a Reddit message that does not say who runs the store is not used');
  // On Instagram the link is still added, and an email still ends with it.
  assert.ok((await outreach.compose({ ...person, platform: 'Instagram' }, { env, provider: ai({ message: plain }).provider })).message.endsWith(outreach.JOIN));
  // They answered on X. The answer may carry the join link and quotes real prices, and it never offers what we do not carry.
  const bpc = knowledge.products.find(row => row.id === 'bpc-157'), reply = { ...person, step: 'reply', context: 'Us: ' + plain + '\n\nThem: Sure. Do you have BPC-157 and Ipamorelin, and what do they cost?' };
  const priced = 'Yes, we carry BPC-157 for approved US laboratories: ' + bpc.sizes.map(size => size.size + ' is $' + size.price.toFixed(2)).join(' and ') + '. We do not carry Ipamorelin. You can join here: ' + outreach.JOIN;
  const told = ai({ intent: 'question', message: priced, summary: 'Asks what we carry.' }), answer = await outreach.compose(reply, { env, provider: told.provider });
  assert.equal(answer.message, priced); assert.deepEqual([answer.intent, answer.needs_owner, answer.problems], ['question', false, []]); assert.ok(told.calls[0].messages[0].content.includes(outreach.CHANNELS.X.style)); assert.match(told.calls[0].messages[0].content, /from FACTS and STORE only/);
  for (const [text, fault] of [['BPC-157 is $19.99 a vial.', /\$19\.99/], ['Yes, we have Ipamorelin too.', /“Ipamorelin” is not a product we sell/], ['Details: https://example.org/prices', /not ours/], ['Write to me at sam@example.org.', /email address that is not ours/]]) {
    const result = await outreach.compose(reply, { env, provider: ai({ intent: 'question', message: text }).provider }); assert.equal(result.needs_owner, true, text); assert.match(result.problems[0], fault, text);
  }
});
test('X and Reddit profiles are told from pages of the app, on the pages found and in what a search returns', async () => {
  const handles = { 'https://x.com/sam_lab': '@sam_lab', 'https://twitter.com/Sam_Lab/status/1': '@Sam_Lab', 'https://www.reddit.com/user/sam_lab/': 'u/sam_lab', 'https://old.reddit.com/u/sam-lab': 'u/sam-lab', 'https://www.instagram.com/site.name/': '@site.name', 'https://www.youtube.com/@benchnotes': '@benchnotes' };
  for (const [url, handle] of Object.entries(handles)) assert.equal(outreach.handleOf(url), handle, url);
  for (const page of ['home', 'i/web/status/1', 'search?q=peptides', 'intent/follow', 'hashtag/lab', 'explore', 'settings', 'messages', 'notifications', 'login', 'share?text=a', 'site.name']) assert.equal(outreach.handleOf('https://x.com/' + page), '', page);
  for (const page of ['r/Peptides/', 'r/Peptides/comments/abc/title/', 'comments/abc', 'submit', 'user/ab', 'search?q=x']) assert.equal(outreach.handleOf('https://www.reddit.com/' + page), '', page);
  const links = ['https://x.com/sam_lab', 'https://twitter.com/sam_two', 'https://www.reddit.com/user/sam_lab/', 'https://old.reddit.com/u/sam-lab', 'https://x.com/home', 'https://x.com/i/flow/login', 'https://x.com/search?q=a', 'https://x.com/intent/follow?screen_name=a', 'https://x.com/hashtag/lab',
    'https://x.com/explore', 'https://x.com/settings', 'https://x.com/messages', 'https://x.com/notifications', 'https://www.reddit.com/r/Peptides/', 'https://www.reddit.com/comments/abc', 'https://www.reddit.com/submit', 'https://www.reddit.com/r/Peptides/comments/abc/title/'];
  const read = await webFetch('https://links.example.org/sam', { request: async () => ({ status: 200, headers: { 'content-type': 'text/html' }, text: links.map(link => '<a href="' + link + '">x</a>').join('') }), contacts: true });
  assert.deepEqual(read.contacts.profiles, links.slice(0, 4));
  const thread = 'https://www.reddit.com/r/Peptides/comments/abc/title/', pages = { 'https://links.example.org/sam': { title: 'Sam Lab', text: 'Sam Lab. Strength coach. Code SAM10.', contacts: { emails: [], profiles: ['https://www.instagram.com/sam.lab/', 'https://x.com/sam_lab'], pages: [] } },
    [thread]: { title: 'Thread', text: 'Bench Bob wrote a long comment.', contacts: { emails: [], profiles: ['https://www.reddit.com/user/bench_bob/'], pages: [] } },
    'https://www.reddit.com/user/lab_lena/': { title: 'lab_lena', text: 'lab_lena. I review lab suppliers. Business contact welcome.', contacts: { emails: [], profiles: [], pages: [] } } };
  const searches = [], model = ai({ leads: [{ name: 'Sam Lab', source_url: 'https://links.example.org/sam', profile_url: 'https://x.com/sam_lab', fit_score: 80, risk: 'none' }, { name: 'Bench Bob', source_url: thread, profile_url: 'https://www.reddit.com/user/bench_bob/', fit_score: 60, risk: 'none' },
    { name: 'lab_lena', source_url: 'https://www.reddit.com/user/lab_lena/', fit_score: 50, risk: 'none' }] });
  const deps = { env, provider: model.provider, webFetch: async url => ({ url, ...pages[url] }), fetchImpl: async (url, options) => { searches.push(JSON.parse(options.body).query); return { ok: true, json: async () => ({ results: Object.keys(pages).map(url => ({ url, title: pages[url].title, content: pages[url].text })) }) }; } };
  const { leads } = await outreach.find({ audience: 'x' }, deps), by = Object.fromEntries(leads.map(lead => [lead.name, lead]));
  assert.equal(searches.length, 2); assert.match(searches.join(' '), /link page.*"x\.com"/s); assert.match(model.calls[0].messages[0].content, /and the one on X when there is one/);
  assert.deepEqual([by['Sam Lab'].platform, by['Sam Lab'].handle, by['Sam Lab'].profile_url], ['X', '@sam_lab', 'https://x.com/sam_lab']);
  // Whoever wrote in a Reddit thread did not ask to hear from a store. A Reddit profile counts when the page is theirs.
  assert.deepEqual([by['Bench Bob'].platform, by['Bench Bob'].handle, by['Bench Bob'].profile_url], ['Other', '', '']);
  assert.deepEqual([by.lab_lena.platform, by.lab_lena.handle, by.lab_lena.profile_url], ['Reddit', 'u/lab_lena', 'https://www.reddit.com/user/lab_lena/']);
  await outreach.find({ audience: 'tiktok' }, deps); assert.match(searches.slice(2).join(' '), /link page.*"tiktok\.com\/@"/s); assert.match(model.calls[1].messages[0].content, /and the one on TikTok when there is one/);
  // The page gets the audiences and the channel rules with the workspace status.
  const status = await outreach.overview({ env, actor: f.actor, db: f.db, store: f.store }, {});
  assert.deepEqual(status.channels, outreach.CHANNELS); assert.deepEqual(status.audiences.slice(-2), [{ id: 'x', name: 'X creators with a public link page' }, { id: 'tiktok', name: 'TikTok creators with a public link page' }]);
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
test('A wide search reads up to thirty-six pages in parts of twelve and keeps the fitting people of every part', async () => {
  const names = Array.from({ length: 20 }, (_, i) => 'Show Number' + i), asked = [], model = ai({ leads: names.map((name, i) => ({ name, source_url: 'https://s' + i + '.example.org/', email: 'ads@s' + i + '.example.org', fit_score: 60, risk: 'none' })) });
  const deps = { env, provider: model.provider, webFetch: async url => { const i = Number(/s(\d+)/.exec(url)[1]); return { url, title: names[i], text: names[i] + ' writes. ads@s' + i + '.example.org', contacts: { emails: ['ads@s' + i + '.example.org'], profiles: [], pages: [] } }; },
    fetchImpl: async (url, options) => { asked.push(JSON.parse(options.body).max_results); return { ok: true, json: async () => ({ results: names.map((name, i) => ({ url: 'https://s' + i + '.example.org/', title: name, content: name })) }) }; } };
  const { leads } = await outreach.find({ audience: 'science', wide: true }, deps); assert.deepEqual(asked, [20, 20]); assert.equal(model.calls.length, 2); assert.equal(new Set(leads.map(lead => lead.email)).size, 20); assert.equal(leads.length, 20);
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
test('An opt-out outlives the prospect record and blocks every email, an answer in a conversation too', async () => {
  const box = await mailbox({ leads: [{ ...lead }], outreach: { address } });
  await outreach.stop({ email: 'ANA@bench.example.org' }, box.deps); await outreach.stop({ email: 'ana@bench.example.org' }, box.deps);
  await assert.rejects(outreach.send(mail(), box.deps), { code: 'DO_NOT_CONTACT' });
  const plain = { request_id: randomUUID(), to: 'ana@bench.example.org', subject: 'Hello', body: 'Hello', reviewed: true };
  await assert.rejects(engine.email('email_send', plain, box.deps), { code: 'DO_NOT_CONTACT' }); assert.equal(box.sent.length, 0);
  await assert.rejects(engine.email('email_send', { ...plain, thread_id: 'thread_1' }, box.deps), { code: 'DO_NOT_CONTACT' }); assert.equal(box.sent.length, 0);
  // They answered from another address, and the list says do-not-contact: the answer names the person, so it stays here too.
  const other = await mailbox({ leads: [{ ...lead, do_not_contact: true }], outreach: { address } }), reply = { request_id: randomUUID(), to: 'ana.private@example.org', subject: 'Re: Hello', body: 'Hello', reviewed: true, thread_id: 'thread_2' };
  await assert.rejects(engine.email('email_send', { ...reply, lead_id: 'lead-1' }, other.deps), { code: 'DO_NOT_CONTACT' }); assert.equal(other.sent.length, 0);
  const open = await mailbox({ leads: [{ ...lead, email: 'ben@bench.example.org' }], outreach: { address } });
  assert.equal((await engine.email('email_send', { ...reply, lead_id: 'lead-1' }, open.deps)).sent, true); assert.equal(open.sent[0].replyThreadId, 'thread_2');
  // Two records share one address, and the other one asked us on Instagram to stop. The address itself is not blocked yet.
  const pair = await mailbox({ leads: [{ ...lead, id: 'lead-2', email: 'Cat@bench.example.org', platform: 'Instagram', do_not_contact: true, stop_unsaved: true }, { ...lead, email: 'cat@bench.example.org' }], outreach: { address } }), to = 'cat@bench.example.org';
  await assert.rejects(outreach.send(mail(), pair.deps), { code: 'DO_NOT_CONTACT' }); await assert.rejects(engine.email('email_send', { ...plain, to, lead_id: 'lead-1' }, pair.deps), { code: 'DO_NOT_CONTACT' });
  await assert.rejects(engine.email('email_send', { ...reply, lead_id: 'lead-1' }, pair.deps), { code: 'DO_NOT_CONTACT' }); assert.equal(pair.sent.length, 0); assert.deepEqual(await contacts.sent(f.store, to), [], 'no place was taken');
});
test('A prospect counts as joined when their address has a partner account', async () => {
  const rows = [{ customer_id: 'c1', code: 'ANA', status: 'active', created_at: '2026-12-25T00:00:00Z' }, { customer_id: 'c2', code: 'BOB', status: 'active', created_at: '2026-12-25T00:00:00Z' }];
  const db = { from(name) { const q = { select: () => q, eq: () => q, order: () => q, range: async (from, to) => ({ data: rows.slice(from, to + 1) }), maybeSingle: async () => ({ data: { payload: { leads: [lead] } } }) }; assert.ok(['commerce_partners', 'ap_marketing_workspaces'].includes(name)); return q; } };
  const result = await outreach.joined({ db, partnerPeople: async () => ({ c1: { email: 'Ana@Bench.example.org' }, c2: { email: 'bob@example.org' } }) });
  assert.deepEqual(result.partners, [{ lead_id: 'lead-1', code: 'ANA', status: 'active', joined_at: rows[0].created_at }]);
});
test('Workspace saves keep the outreach rules within their limits', () => {
  const { validWorkspace } = require('../lib/admin-marketing-platform');
  assert.equal('outreach' in validWorkspace({ leads: [], messages: [] }), false);
  const assistant = { keywords: ['affiliate', 'partner', 'collab'], start_invited: true, start_ads: false, start_comments: false, qualify: [], link_after: 1, objections: '', nudges: [3, 20], followups: [3, 6], files: [], alerts: true };
  assert.deepEqual(validWorkspace({ leads: [], messages: [], outreach: { address: 'A\nB', daily_limit: 900, samples: 'yes', extra: 1 } }).outreach, { address: 'A, B', sender_name: '', daily_limit: 400, samples: false, must: '', avoid: '', answers: '', autopilot: false, questions: [], ...assistant });
  const file = { id: 'pay-1', name: 'Pay', when: 'They ask', url: 'https://files.example.org/pay.pdf' };
  const set = validWorkspace({ leads: [], messages: [], outreach: { keywords: [' Lab ', 'Lab', ''], nudges: [30, 5, 5, 'x'], followups: [], link_after: 9, alerts: false, files: [file, { ...file, id: 'no', url: 'https://files.example.org/x.exe' }, { ...file, id: 'plain-1', url: 'http://files.example.org/a.pdf' }] } }).outreach;
  assert.deepEqual([set.keywords, set.nudges, set.followups, set.link_after, set.alerts, set.files], [['Lab'], [5], [], 5, false, [{ ...file, type: 'file' }]]);
  assert.throws(() => validWorkspace({ leads: [], messages: [], outreach: [] }), /outreach/);
});

const posts = require('../lib/post-writer'), texts = require('./helpers/marketing-texts.cjs');
// The post writer and the second reader answer apart, as they are two calls. Without a verdict the reader says yes.
function desks(values, verdicts = [{ ok: true, problems: [] }]) {
  const writer = ai(...values), checks = [], base = writer.provider.streamTurn;
  return { calls: writer.calls, checks, provider: { ...writer.provider, streamTurn: async input => { if (!input.messages[0].content.startsWith('You check')) return base(input);
    checks.push(input); const value = verdicts[Math.min(checks.length, verdicts.length) - 1]; if (value instanceof Error) throw value; return { assistant: { content: JSON.stringify(value) }, usage: {} }; } } };
}
// The saved workspace and the Instagram sign-in are all the post writer reads.
const desk = (outreachSet = {}, { connected = true, saved } = {}) => ({ from(name) { const q = { select: () => q, eq: () => q, order: () => q, limit: () => q, maybeSingle: async () => ({ data: name === 'ap_marketing_ig_auth' ? connected ? { ig_user_id: '17841400000000001', username: 'dept' } : null : { workspace_id: 'main', revision: 1, payload: { leads: [], messages: [], outreach: outreachSet, ...(saved ? { posts: saved } : {}) } } }) }; return q; } });
const BPC = 'BPC-157 has CAS number 137525-51-0 and the formula C62H98N16O22. A lab report should show the same mass.';
const page = 'https://www.moleculedept.com/product/bpc-157';
test('A post is about one of our own pages, and the code keeps the limits, adds the link and never posts', async () => {
  const written = async (platform, subject, value, db = desk(), note = '') => { const model = desks([value].flat()); return { ...await posts.write({ platform, subject, note }, { env, db, provider: model.provider }), calls: model.calls, checks: model.checks }; };
  const x = await written('X', 'product/bpc-157', { text: BPC });
  assert.equal(x.text, BPC + '\n' + page); assert.ok(x.text.length <= 280); assert.deepEqual([x.title, x.outline, x.posted, x.review_required, x.name], ['', '', false, true, 'BPC-157']);
  const sent = JSON.parse(x.calls[0].messages[1].content); assert.ok(sent.FACTS.some(line => line.includes('137525-51-0'))); assert.equal('NOTE' in sent, false);
  // The assistant's own start word closes an Instagram caption, only while someone is there to answer it. It has no link.
  const on = await written('Instagram', 'lab-reports', { text: 'A lab report names the laboratory, the lot, the purity and the amount found.' }, desk({ autopilot: true, keywords: ['collab', 'partner'] }));
  assert.ok(on.text.endsWith(posts.invitation('collab'))); assert.match(on.text, /“collab” by direct message/); assert.doesNotMatch(on.text, /https?:|moleculedept\.com/); assert.ok(on.text.length <= 600);
  for (const db of [desk({ autopilot: false }), desk({ autopilot: true }, { connected: false }), desk({ autopilot: true, keywords: [] })]) assert.doesNotMatch((await written('Instagram', 'lab-reports', { text: 'A lab report names the lot.' }, db)).text, /Creators|direct message/);
  const video = { text: 'What a CAS number tells you about BPC-157.', outline: ['Every material has a CAS number.', 'For BPC-157 it is 137525-51-0.', 'It names the compound, not one vial.'] }, tiktok = await written('TikTok', 'product/bpc-157', video);
  assert.equal(tiktok.text, video.text); assert.equal(tiktok.outline.split('\n').length, 3);
  const reddit = await written('Reddit', 'product/bpc-157', { title: 'What identifies BPC-157 on a lab report?', text: 'I run Molecule Dept., a store for laboratories. ' + BPC });
  assert.ok(reddit.text.endsWith('\n\n' + page)); assert.equal(reddit.text.split('https://').length, 2); assert.ok(reddit.text.length <= 900 && reddit.title.length <= 120);
  // What was written about this page before goes along, so the next one says something new.
  const again = await written('X', 'product/bpc-157', { text: BPC }, desk({}, { saved: [{ id: 'one', at: '2026-12-25T00:00:00Z', platform: 'X', subject: 'product/bpc-157', text: 'Earlier text' }, { id: 'two', at: '2026-12-25T00:00:00Z', platform: 'X', subject: 'peptides', text: 'Another page' }] }), 'Keep it short');
  const input = JSON.parse(again.calls[0].messages[1].content); assert.deepEqual([input.EARLIER, input.NOTE], [['Earlier text'], 'Keep it short']);
});
test('A post that breaks a rule is written again, and refused with the reason when it stays wrong', async () => {
  const tries = async (platform, subject, ...values) => { const model = desks(values); try { return { calls: model.calls, post: await posts.write({ platform, subject }, { env, db: desk(), provider: model.provider }) }; } catch (error) { return { calls: model.calls, error }; } };
  const fixed = await tries('X', 'product/bpc-157', { text: 'BPC-157 heals. ' + BPC }, { text: BPC }); assert.equal(fixed.calls.length, 2); assert.match(fixed.calls[1].messages[1].content, /correct_these.*heals/); assert.ok(fixed.post.text.startsWith(BPC));
  const own = 'I run Molecule Dept. ', lines = ['One line.', 'Two lines.', 'Three lines.'], refused = [
    ['X', 'product/bpc-157', { text: 'a '.repeat(140) }, /The text has 279 characters and may have 235/], ['Instagram', 'lab-reports', { text: 'a'.repeat(601) }, /601 characters and may have 600/],
    ['TikTok', 'lab-reports', { text: 'a'.repeat(301), outline: lines }, /may have 300/], ['TikTok', 'lab-reports', { text: 'Lab reports.', outline: ['One.'] }, /3 to 5 lines/], ['TikTok', 'lab-reports', { text: 'Lab reports.', outline: ['a'.repeat(111), ...lines] }, /longer than 110/],
    ['Reddit', 'lab-reports', { title: 'a'.repeat(121), text: own }, /title is longer than 120/], ['Reddit', 'lab-reports', { text: own }, /no title/], ['Reddit', 'lab-reports', { title: 'Lab reports', text: own + 'a'.repeat(900) }, /may have/], ['Reddit', 'lab-reports', { title: 'Lab reports', text: 'I run HPLC samples all day.' }, /run the store/],
    ['X', 'lab-reports', { text: '' }, /was empty/], ['Instagram', 'lab-reports', { text: 'Read them at moleculedept.com.' }, /web address/], ['X', 'lab-reports', { text: 'See https://evil.example/x' }, /web address/], ['X', 'lab-reports', { text: 'Lab reports #peptides' }, /hashtag/],
    ['TikTok', 'product/bpc-157', { text: 'Shop BPC-157 with us.', outline: lines }, /“shop” sells/], ['TikTok', 'product/bpc-157', { text: 'BPC-157.', outline: ['Link in bio.', ...lines] }, /“link in bio” sells/],
    ['X', 'product/bpc-157', { text: 'BPC-157 5 mg is $19.99.' }, /\$19\.99/], ['X', 'affiliates', { text: 'Affiliates earn 60% of a first order.' }, /60%/], ['X', 'product/bpc-157', { text: 'BPC-157 has CAS number 137525-51-1.' }, /137525-51-1” is not what our page says/], ['X', 'product/bpc-157', { text: 'BPC-157 is C62H98N16O21.' }, /C62H98N16O21/], ['X', 'lab-reports', { text: 'We publish 500 lab reports.' }, /number “500”/],
    ['X', 'lab-reports', { text: 'We also carry Ipamorelin.' }, /Ipamorelin/], ...['It helps with weight loss.', 'For muscle growth.', 'It supports healing.', 'Used in people.', 'Tested on mice.', 'Good for your skin.', 'Not for human use.'].map(text => ['X', 'lab-reports', { text }, /claim/])];
  for (const [platform, subject, value, reason] of refused) { const { error, calls } = await tries(platform, subject, value); assert.ok(error, JSON.stringify(value)); assert.equal(error.status, 502); assert.match(error.message, reason); assert.match(error.message, /not shown.*Try again, or change your note\.$/s); assert.equal(calls.length, 3); }
  for (const body of [{ platform: 'Facebook', subject: 'lab-reports' }, { platform: 'constructor', subject: 'lab-reports' }, { platform: 'X', subject: 'https://evil.example' }, { platform: 'X' }]) await assert.rejects(posts.write(body, { env, db: desk(), provider: ai({ text: 'Hello' }).provider }), { status: 400 });
});
test('Every page and product can be written about, and what the AI is told about it keeps to the rules itself', () => {
  assert.deepEqual(posts.subjects.map(row => row.url), knowledge.pages.map(row => row.url)); assert.equal(new Set(posts.subjects.map(row => row.id)).size, posts.subjects.length);
  assert.deepEqual(Object.keys(posts.overview().platforms), ['X', 'Instagram', 'TikTok', 'Reddit']); assert.ok(posts.overview().subjects.every(row => row.name.length < 30));
  for (const subject of posts.subjects) { const facts = posts.factsFor(subject, outreach.settings({})); for (const text of facts) assert.deepEqual(posts.wrongWith({ title: '', text, outline: [] }, 'X', subject, { facts, room: 5000 }), [], subject.id + ': ' + text); }
  for (const row of Object.values(posts.PLATFORMS)) for (const text of [row.notice, row.off].filter(Boolean)) assert.doesNotMatch(text, /!| [-–—] /);
});
test('The last 20 posts are kept with the workspace, and a workspace without any still loads', () => {
  const { validWorkspace } = require('../lib/admin-marketing-platform'), bare = { leads: [], messages: [], style: '' }, row = (n, extra) => ({ id: 'p' + n, at: '2026-12-' + String(n).padStart(2, '0') + 'T00:00:00Z', updated: '', platform: 'X', subject: 'lab-reports', name: 'Lab reports', title: '', text: 'Post ' + n, outline: '', ...extra });
  assert.deepEqual(validWorkspace(bare), bare); assert.throws(() => validWorkspace({ ...bare, posts: 'no' }), /Invalid posts/);
  const kept = validWorkspace({ ...bare, posts: Array.from({ length: 25 }, (_, n) => row(n + 1)) }).posts; assert.equal(kept.length, 20); assert.deepEqual(kept[0], row(25)); assert.equal(kept.at(-1).id, 'p6');
  assert.deepEqual(validWorkspace({ ...bare, posts: [null, row(1, { platform: 'Facebook' }), row(2, { text: '' }), row(3, { text: 'a'.repeat(9000), extra: 'x' })] }).posts, [row(3, { text: 'a'.repeat(2000) })]);
});
const judged = text => [...outreach.faults(text), ...outreach.strangers(text)];
const postFaults = ([platform, id, text, more]) => { const subject = posts.subjects.find(row => row.id === id), facts = posts.factsFor(subject, outreach.settings({})); return posts.wrongWith({ title: platform === 'Reddit' ? more || 'Title' : '', text, outline: platform === 'TikTok' ? more || ['One.', 'Two.', 'Three.'] : [] }, platform, subject, { facts, room: posts.PLATFORMS[platform].limit }); };
test('Honest messages and posts of every kind pass the wording checks', () => {
  assert.ok(texts.MESSAGES.length >= 40 && texts.POSTS.length >= 20);
  for (const text of texts.MESSAGES) assert.deepEqual(judged(text), [], text);
  for (const row of texts.POSTS) assert.deepEqual(postFaults(row), [], row[2]);
  for (const text of texts.PROSE) assert.deepEqual(knowledge.links(text), [], text);
});
test('A web address that is not ours is seen however it is written, in a message, a chat answer and a post', () => {
  const brain = require('../lib/affiliate-brain');
  for (const link of texts.LINKS) {
    const text = 'Read ' + link + ' first and tell us.';
    assert.ok(outreach.faults(text).includes('It links to a page that is not ours'), link); assert.ok(knowledge.links('See ' + link + '.').length, link);
    assert.match(outreach.faults(text, { dm: true, platform: 'X' }).join(' '), /carries a link/, link);
    assert.match(brain.wrong(text, { goal: {}, link: false }, []).join(' '), /not in PAGES/, link); assert.match(postFaults(['X', 'lab-reports', text]).join(' '), /web address/, link);
  }
  for (const text of ['moleculedept.com', 'WWW.MoleculeDept.com/lab-reports.', '(moleculedept.com/affiliates)', '“https://www.moleculedept.com/peptides”']) { assert.deepEqual(outreach.faults('See ' + text), [], text); assert.equal(knowledge.links(text).length, 1, text); }
  // A long text without spaces is read in a moment.
  const at = Date.now(); for (const text of ['a'.repeat(6000), 'a.'.repeat(3000), 'a dot '.repeat(1000), '1'.repeat(6000), 'it helps '.repeat(700), '40% '.repeat(1500)]) judged(text); assert.ok(Date.now() - at < 3000);
});
test('Claims about health, use in people and testing are refused, and so are rates for the wrong person, sums and sizes', () => {
  for (const text of texts.CLAIMS) { assert.ok(outreach.faults(text).length, text); assert.ok(postFaults(['X', 'product/bpc-157', text]).length, text); }
  for (const text of ['Reduces blood pressure.', 'It gives you energy, blood sugar stays low.', 'Used by women.', 'Take it daily.', 'You will feel good.']) assert.ok(postFaults(['X', 'product/bpc-157', text]).length, text);
  for (const text of texts.RATES) assert.ok(outreach.faults(text).length, text);
  for (const text of texts.SELLING) assert.match(postFaults(['TikTok', 'lab-reports', text]).join(' '), /sells, and TikTok/, text);
  assert.match(outreach.faults('Your audience gets 40% off a first order.')[0], /wrong person or order.*earns 40%.*10% of later ones.*20% off/); assert.match(outreach.faults('We have BPC-157 in 20 mg.')[0], /“20 mg” is not a size we sell of BPC-157/);
  assert.match(outreach.faults('Every vial we sell is tested by an independent lab.')[0], /reports cover supplier samples/);
});
test('A join link that nobody was given is not used, and the subject of an email is read too', async () => {
  const made = 'https://www.moleculedept.com/join/aaaaaaaaaa', body = { ...lead, step: 'reply', channel: 'email', context: 'Ana: where do I join?' }, write = async (value, extra) => outreach.compose({ ...body, ...extra }, { env, provider: ai(value).provider });
  const invented = await write({ intent: 'interested', message: 'Join here: ' + made }); assert.equal(invented.needs_owner, true); assert.match(invented.problems[0], /join link that nobody was given/);
  assert.deepEqual((await write({ intent: 'interested', message: 'Join here: ' + made }, { context: 'Us: ' + made + '\nAna: is that the link?' })).problems, []);
  assert.deepEqual(outreach.faults('Join: ' + made), [], 'the owner may paste a real one');
  assert.equal((await write({ subject: 'It burns fat', message: 'Hi Ana, you earn 40% of a first order.' }, { step: 'intro' })).source, 'template');
  const box = await mailbox({ leads: [{ ...lead }], outreach: { address } }); await assert.rejects(outreach.send(mail({ subject: 'It burns fat' }), box.deps), { code: 'OUTREACH_WORDING' });
});
test('Help, legal and story pages name nobody', () => {
  for (const url of ['https://help.x.com/en/rules', 'https://business.x.com/en', 'https://pic.twitter.com/AbCdEf', 'https://x.com/tos', 'https://x.com/privacy', 'https://x.com/about', 'https://x.com/jobs', 'https://www.instagram.com/stories/ana/1', 'https://www.instagram.com/tv/abc', 'https://www.instagram.com/accounts/login', 'https://help.instagram.com/123', 'https://www.tiktok.com/about', 'https://www.tiktok.com/legal/page', 'https://vm.tiktok.com/ZMabc']) assert.equal(outreach.handleOf(url), '', url);
  for (const [url, name] of [['https://mobile.twitter.com/sam_lab', '@sam_lab'], ['https://m.youtube.com/@bench', '@bench'], ['https://www.tiktok.com/@ana.lifts', '@ana.lifts'], ['https://old.reddit.com/user/sam_lab', 'u/sam_lab']]) assert.equal(outreach.handleOf(url), name, url);
});
test('A second reader checks every post against the facts, and without a clear yes nothing is shown', async () => {
  const tries = async (values, verdicts) => { const model = desks(values, verdicts); const run = posts.write({ platform: 'X', subject: 'product/bpc-157', note: 'Mention the mass' }, { env, db: desk(), provider: model.provider }); return { model, run }; };
  const fine = await tries([{ text: BPC }]); await fine.run; assert.deepEqual([fine.model.calls.length, fine.model.checks.length], [1, 1]);
  const given = JSON.parse(fine.model.checks[0].messages[1].content); assert.equal(given.POST.text, BPC); assert.ok(given.FACTS.some(line => line.includes('137525-51-0'))); assert.equal(given.NOTE, 'Mention the mass'); assert.equal(fine.model.checks[0].route.provider, 'venice');
  const again = await tries([{ text: 'BPC-157 is the peptide most labs ask for. ' }, { text: BPC }], [{ ok: false, problems: ['FACTS do not say that most labs ask for it.'] }, { ok: true, problems: [] }]); assert.ok((await again.run).text.startsWith(BPC));
  assert.match(again.model.calls[1].messages[1].content, /correct_these.*most labs ask for it/); assert.deepEqual([again.model.calls.length, again.model.checks.length], [2, 2]);
  // Two refusals end it. A yes with a problem beside it, an answer without a verdict and a check that fails are no yes either.
  const never = await tries([{ text: BPC }], [{ ok: false, problems: ['It is not true.'] }]); await assert.rejects(never.run, { status: 502, message: /not shown\. It is not true\. Try again/ }); assert.deepEqual([never.model.calls.length, never.model.checks.length], [2, 2]);
  for (const verdict of [{ ok: true, problems: ['It is not true.'] }, {}, { ok: 'true' }]) await assert.rejects((await tries([{ text: BPC }], [verdict])).run, { status: 502, code: 'POST_WORDING' });
  await assert.rejects((await tries([{ text: BPC }], [Error('down')])).run, { status: 502, code: 'POST_UNCHECKED', message: /could not be checked.*not shown/ });
});
test('A mark on an email address keeps the strongest reason: the person’s own request is never replaced', async () => {
  const at = async email => contacts.mark(f.store, email); await contacts.block(f.store, 'a@x.example.org', 'Set by the owner'); assert.equal(await at('A@x.example.org'), 'owner');
  await contacts.block(f.store, 'a@x.example.org', 'Asked us to stop in a reply'); assert.equal(await at('a@x.example.org'), 'them'); await contacts.block(f.store, 'a@x.example.org', 'Set by the owner'); assert.equal(await at('a@x.example.org'), 'them');
  await assert.rejects(contacts.unblock(f.store, 'a@x.example.org'), { status: 409, code: 'THEIR_CHOICE', message: 'This person asked us to stop. Only they can start again, by writing to us.' });
  await contacts.block(f.store, 'b@x.example.org'); assert.equal(await at('b@x.example.org'), 'them', 'no reason is their choice');
});
test('A second reader checks every message against the facts, and without a clear yes it is not a ready message', async () => {
  const good = { subject: 'Affiliates', message: 'Hi Ana, you earn 40% of a first order.', fit_score: 80, risk: 'none' }, body = { ...lead, step: 'intro', channel: 'email', settings: {} };
  const run = async (values, checked, extra) => { const model = ai(...values); model.checked.push(...checked); return { model, result: await outreach.compose({ ...body, ...extra }, { env, provider: model.provider }) }; }, no = { ok: false, problems: ['It suggests an effect on the body.'] };
  const fine = await run([good], []); assert.equal(fine.result.source, 'ai'); assert.deepEqual([fine.model.calls.length, fine.model.checks.length], [1, 1]);
  const given = JSON.parse(fine.model.checks[0].messages[1].content); assert.deepEqual([given.MESSAGE, given.SUBJECT, given.STORE, given.PAGES], [good.message + '\n\nMolecule Dept.', 'Affiliates', knowledge.lines, knowledge.pages]); assert.ok(given.FACTS.some(line => /Payouts are monthly/.test(line)));
  // The writer is told what was wrong and tries once more. Then the template takes its place.
  const again = await run([good], [no, { ok: true, problems: [] }]); assert.equal(again.result.source, 'ai'); assert.match(again.model.calls[1].messages[1].content, /correct_these.*effect on the body/);
  for (const verdict of [no, { ok: true, problems: ['It is not true.'] }, {}, { ok: 'true' }, Error('down')]) { const { result, model } = await run([good], [verdict]); assert.equal(result.source, 'template'); assert.equal(result.message, outreach.template(lead, 'intro', 'email', outreach.settings({})).message); assert.equal(model.checks.length, 2); }
  // An answer has no template, so its problem is shown to the owner.
  const reply = { step: 'reply', context: 'Ana: how does it work?' }, answer = { intent: 'question', message: 'You earn 40% of a first order.' };
  const doubt = (await run([answer], [no], reply)).result; assert.equal(doubt.needs_owner, true); assert.deepEqual(doubt.problems, ['It suggests an effect on the body']); assert.equal(doubt.message, answer.message);
  const silent = (await run([answer], [Error('down')], reply)).result; assert.equal(silent.needs_owner, true); assert.match(silent.problems[0], /second check did not answer/);
  assert.equal((await run([{ intent: 'unsubscribe', message: '' }], [], reply)).model.checks.length, 0);
});
test('The second reader of a TikTok post knows the platform and its rule against selling', async () => {
  const run = async platform => { const model = desks([{ text: 'What a lot number is.', title: 'Lot numbers', outline: ['One.', 'Two.', 'Three.'] }]); await posts.write({ platform, subject: 'lab-reports' }, { env, db: desk(), provider: model.provider }); return model.checks[0].messages; };
  const [rules, data] = await run('TikTok'); assert.match(rules.content, /TikTok, which bans selling.*visit, find, message, comment for or pick up/s); const input = JSON.parse(data.content); assert.equal(input.PLATFORM, 'TikTok'); assert.match(input.RULE, /no selling/);
  assert.doesNotMatch((await run('X'))[0].content, /bans selling/);
});
test('An old email whose request was cleared away counts as sent. A young one without a request never left', async () => {
  const one = { email: 'old@x.example.org', limit: 50 }, now = Date.now(), DAY = 86400000, code = value => ({ code: value });
  await contacts.claim(f.store, { ...one, step: 'intro', requestId: randomUUID(), now: now - 8 * DAY }); await assert.rejects(contacts.claim(f.store, { ...one, step: 'intro', requestId: randomUUID(), now }), code('ALREADY_SENT'));
  await contacts.claim(f.store, { ...one, email: 'young@x.example.org', step: 'intro', requestId: randomUUID(), now: now - DAY / 2 }); await contacts.claim(f.store, { ...one, email: 'young@x.example.org', step: 'intro', requestId: randomUUID(), now });
  // The daily engine counts from the start of the day, the page over 24 hours.
  await f.reset(); await contacts.claim(f.store, { ...one, email: 'a@x.example.org', limit: 1, step: 'intro', requestId: randomUUID(), now: now - DAY / 2 });
  await assert.rejects(contacts.claim(f.store, { ...one, email: 'b@x.example.org', limit: 1, step: 'intro', requestId: randomUUID(), now }), code('DAILY_LIMIT')); await contacts.claim(f.store, { ...one, email: 'b@x.example.org', limit: 1, since: now - DAY / 4, step: 'intro', requestId: randomUUID(), now });
  await assert.rejects(contacts.claim(f.store, { ...one, email: 'c@x.example.org', limit: 1, since: now - DAY / 4, step: 'intro', requestId: randomUUID(), now }), code('DAILY_LIMIT'));
});
test('Nothing we write raises a rate, gives something away or advises on use, and an honest no still passes', () => {
  for (const text of ['We can raise your rate later.', 'We will match their offer.', 'We can double your commission.', 'We can make an exception for you.', 'We accept the rate you asked for.', 'We pay a flat fee per post.', 'We will send you a free kit.', 'We send free goods to creators.', 'You can take it yourself.', 'Your clients can use it.', 'It is safe.', 'Start low and see how you feel.', 'Take 5 mg twice a week.', '5 mg weekly works well.', 'Just say on the order that it is for a lab.', 'We agree to your terms.', 'You will get free products from us.', 'We can give you a better rate after a month.', 'We can pay you per post.']) assert.ok(outreach.faults(text).length, text);
  for (const text of ['We cannot offer other rates or a flat fee.', 'Your followers can use it at checkout.', 'Joining is free.', 'Our terms are the same for every affiliate, so we cannot offer other rates, paid posts or a separate contract.', 'There are no free products.', 'Your code works at once, and your audience can use it on a first order.', 'We do not make exceptions.', 'We cannot match that offer.', 'We never pay per post.', 'A flat fee is not possible.', 'BPC-157 comes in a 5 mg vial.', 'Every buyer needs an approved lab account.']) assert.deepEqual(outreach.faults(text), [], text);
});
test('An answer names why it needs the owner, and a wish for other terms does not', async () => {
  const body = { ...lead, step: 'reply', context: 'Us: Hello\n\nThem: I want 60% and a flat fee.' }, say = value => outreach.compose(body, { env, provider: ai({ intent: 'question', message: 'Thanks for writing. We will check and come back to you.', summary: 'Asks.', ...value }).provider });
  const model = ai({ intent: 'negotiating', message: 'Thanks for writing. The terms are the same for every affiliate.', summary: 'Wants more.', needs_owner: false }), same = await outreach.compose(body, { env, provider: model.provider }); assert.deepEqual([same.needs_owner, same.owner_reason], [false, '']); assert.match(model.calls[0].messages[0].content, /same for every affiliate/);
  assert.equal((await say({ needs_owner: true, owner_reason: 'use_in_people' })).owner_reason, 'use_in_people'); assert.equal((await say({ needs_owner: true, owner_reason: 'other' })).owner_reason, 'unknown'); assert.equal((await say({ needs_owner: true, intent: 'negotiating' })).owner_reason, 'rates');
});
test('The footer names the address for questions beside the mailing address and the way out', () => {
  const footer = outreach.footer(outreach.settings({ address: '1 Example Street, Albuquerque, NM 87101' })); assert.ok(footer.includes(support)); assert.match(footer, /1 Example Street/); assert.match(footer, /no thanks/);
});
test('The post writer is shown the earlier texts it is given', async () => {
  const model = desks([{ title: 'T', text: 'I run Molecule Dept. A lab report names the material and the method.', outline: [] }]); await posts.write({ platform: 'X', subject: 'lab-reports', note: '', earlier: ['An earlier text about reports', 5, ''] }, { env, db: desk(), provider: model.provider }); assert.match(JSON.stringify(model.calls), /An earlier text about reports/);
});

test('Friendly words for a claim about the body or about use never pass in a post, and our own facts always do', () => {
  const writer = require('../lib/post-writer'), set = outreach.settings({}), subject = writer.subjects.find(row => row.product), facts = writer.factsFor(subject, set), claim = (text, platform, about = subject, known = facts) => writer.wrongWith({ title: '', text, outline: [] }, platform, about, { facts: known, room: 5000 }).filter(row => /claim about the body/.test(row));
  for (const platform of ['X', 'Instagram']) for (const text of ['It helps you recover after training.', 'It is popular with lifters.', 'It may help you age well.', 'It makes scars fade.', 'A natural way to feel strong.', 'Many customers swear by the results.', 'Your body already makes it.', 'Mix with water, then draw 10 units.', 'Our users love how they feel.', 'It supports the thyroid.', 'It rebuilds cartilage.', 'Clinical trials show it works.']) assert.ok(claim(text + ' For laboratory research only.', platform).length, text);
  for (const about of writer.subjects) for (const line of writer.factsFor(about, set)) assert.deepEqual(claim(line, 'X', about, writer.factsFor(about, set)), [], line);
  for (const text of ['Percent recovery compares what was added with what was found.', 'Recovery from the column depends on the solvent.', 'A body of literature describes its synthesis.', 'Molar mass is given in units of g/mol.', 'Aging of a standard solution changes its peak area.']) assert.deepEqual(claim(text, 'X'), [], text);
});
test('Who joined is read page by page, and every record with that address is named', async () => {
  const pages = [], rows = Array.from({ length: 430 }, (_, i) => ({ customer_id: 'c' + i, code: 'C' + i, status: 'approved', created_at: '2026-12-01T00:00:00Z' })), leads = [{ id: 'a', email: 'Old@example.test' }, { id: 'b', email: 'old@example.test' }, { id: 'c', email: 'nobody@example.test' }];
  const db = { from(name) { const q = { select: () => q, eq: () => q, order: () => q, range: async (from, to) => { pages.push(from); return { data: rows.slice(from, to + 1) }; }, maybeSingle: async () => ({ data: { payload: { leads } } }) }; return q; } };
  const { partners } = await outreach.joined({ db, partnerPeople: async (_, ids) => Object.fromEntries(ids.map(id => [id, { email: id === 'c415' ? 'OLD@example.test' : id + '@x.example.test' }])) });
  assert.deepEqual(partners.map(row => [row.lead_id, row.code]), [['a', 'C415'], ['b', 'C415']]); assert.deepEqual(pages, [0, 200, 400]);
});

test('The plain template greets a person by name and never a site', () => {
  for (const [name, hello] of [['Ana Diaz', 'Hi Ana,'], ['Peptide Insider', 'Hi,'], ['Research Peptides Guide', 'Hi,'], ['Chromatography Today', 'Hi,'], ['Fitness Hub', 'Hi,']]) assert.ok(outreach.template({ name }, 'intro', 'email', outreach.settings({})).message.startsWith(hello), name);
});

test('A written email is signed once, and never names our own lists', async () => {
  const provider = require('../lib/studio-provider'), body = 'Your site lists suppliers. Affiliates earn 40% of a new customer’s first qualifying order. See https://www.moleculedept.com/affiliates and what is in our STORE for laboratory research only. Would that fit?', write = async (message, extra) => {
    const answers = [{ subject: 'Affiliate program', message, fit_score: 70, fit_notes: '', risk: 'none' }, { ok: true, problems: [] }], deps = { env: {}, store: {}, provider: { ...provider, catalog: async () => { throw Object.assign(new Error('x'), { code: 'PROVIDER_CREDITS' }); } }, localModel: async () => ({ text: JSON.stringify(answers.shift()), model: 'mac' }) };
    return (await outreach.compose({ name: 'Ana Diaz', channel: 'email', step: 'intro', source_url: 'https://example.org/', settings: { sender_name: 'Sam' }, ...extra }, deps)).message; };
  assert.equal(await write(body), body.replace('STORE', 'store') + '\n\nSam\nMolecule Dept.'); assert.equal((await write(body + '\n\nSam\nMolecule Dept.')).split('Molecule Dept.').length, 2);
});

test('AI-written text may not sell to athletes, patients or clients, nor say that we earn the commission', () => {
  for (const text of ['You can recommend research supplies to serious athletes.', 'A plan for your coaching clients?', 'We want to reach a performance-medicine audience.', 'It suits patients, and we sell it for older patients.', 'We earn 40% of a new customer’s first qualifying order.']) assert.equal(outreach.strangers(text).length, 1, text);
  for (const text of ['I noticed your work as a fitness coach and natural bodybuilder.', 'You earn 40% of a first order.', 'We offer 40% of a new customer’s first order.', 'We sell to approved US laboratories for research only.', 'Your readers get 20% off a first order of $40 or more.']) assert.deepEqual(outreach.strangers(text), [], text);
});

test('A post that still says the lab reports are not matched to our vials is held back', () => {
  const subject = posts.subjects.find(row => row.id === 'lab-reports'), wrong = text => posts.wrongWith({ title: '', text, outline: [] }, 'X', subject, { facts: posts.factsFor(subject, {}), room: 240 });
  assert.match(wrong('43 lab reports are public, and none is matched to our own stock. For laboratory research only.').join(' '), /not matched to our vials/);
  assert.deepEqual(wrong('43 lab reports are public. They are supplier reports, matched to our vials by lot number. For laboratory research only.'), []);
});
