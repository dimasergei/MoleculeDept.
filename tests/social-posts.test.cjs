'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const posts = require('../lib/social-posts');
const writer = require('../lib/post-writer');
const outreach = require('../lib/affiliate-outreach');
const platform = require('../lib/admin-marketing-platform');
const { assistantFixture, IG, MINUTE, HOUR, DAY } = require('./helpers/assistant-fixture.cjs');
const env = { INSTAGRAM_TOKEN_ENCRYPTION_KEY: 'ab'.repeat(32), OPENAI_API_KEY: 'synthetic-key' }, TOKEN = 'synthetic-login';
const NOON = Date.parse('2026-12-28T12:00:00-05:00');
const nyc = ms => new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);
let f;
test.before(async () => { f = await assistantFixture(); });
test.after(async () => { await f?.close(); });

// A small Instagram: it keeps what was prepared and what is public, and can be told to fail at any address.
async function setup({ outreach: set = {}, now = NOON, permissions = ['instagram_basic', 'instagram_content_publish'] } = {}) {
  const base = await f.reset({ outreach: set }), b = { now, permissions, calls: [], made: new Map(), out: [], stories: [], quota: { config: { quota_total: 100, quota_duration: 86400 }, quota_usage: 0 }, fail: {}, lose: {}, asked: [], condition: 'FINISHED', count: 0, store: f.store };
  await f.pg.exec('reset role'); await f.pg.query('update public.ap_marketing_ig_auth set ciphertext=$1,token_expires_at=null', [platform.encrypt(TOKEN, env)]); await f.pg.exec('set role service_role');
  const json = (value, status = 200) => ({ ok: status < 400, status, json: async () => value });
  b.fetch = async (url, options) => {
    assert.ok(url.startsWith('https://graph.facebook.com/v27.0/')); assert.equal(options.headers.Authorization, 'Bearer ' + TOKEN); assert.equal(url.includes(TOKEN), false);
    const where = url.slice('https://graph.facebook.com/v27.0/'.length), body = options.body && JSON.parse(options.body), isStory = body?.media_type === 'STORIES' || b.made.get(body?.creation_id || where.split('?')[0])?.media_type === 'STORIES',
      name = where === 'me/permissions' ? 'permissions' : where === IG + '/content_publishing_limit?fields=config,quota_usage' ? 'limit' : where === IG + '/media' ? isStory ? 'story_prepare' : 'prepare' : where === IG + '/media_publish' ? isStory ? 'story_publish' : 'publish' : isStory ? 'story_condition' : where.startsWith(IG + '/media?') ? 'list' : where.includes('status_code') ? 'condition' : where.includes('permalink') ? 'address' : '?';
    assert.notEqual(name, '?'); assert.equal(options.method, body ? 'POST' : 'GET'); b.calls.push(name); await b.during?.(name);
    const wrong = b.fail[name]; if (wrong) { if (wrong === 'down') throw new Error('socket'); return json({ error: wrong }, wrong.http || 400); }
    if (name === 'limit') return json({ data: [b.quota] });
    if (name === 'story_prepare') { assert.deepEqual(Object.keys(body).sort(), ['image_url', 'media_type']); const id = '80000' + ++b.count; b.made.set(id, body); return json({ id }); }
    if (name === 'story_condition') return json({ status_code: b.stories.some(row => row.from === where.split('?')[0]) ? 'PUBLISHED' : b.story_condition || 'FINISHED' });
    if (name === 'story_publish') { assert.ok(!b.stories.some(row => row.from === body.creation_id)); b.stories.push({ from: body.creation_id, at: b.now, image: b.made.get(body.creation_id).image_url }); if (b.lose.story_publish) throw new Error('socket'); return json({ id: '60000' + b.stories.length }); }
    if (name === 'permissions') return json({ data: b.permissions.map(permission => ({ permission, status: 'granted' })) });
    if (name === 'prepare') { const id = '90000' + ++b.count; b.made.set(id, body); return json({ id }); }
    if (name === 'condition') return json({ status_code: b.out.some(row => row.from === where.split('?')[0]) ? 'PUBLISHED' : b.condition });
    if (name === 'publish') { assert.ok(!b.out.some(row => row.from === body.creation_id)); const id = '70000' + (b.out.length + 1); b.out.push({ id, from: body.creation_id, caption: b.made.get(body.creation_id).caption, image: b.made.get(body.creation_id).image_url, permalink: 'https://www.instagram.com/p/' + id + '/', timestamp: new Date(b.now).toISOString() }); if (b.lose.publish) throw new Error('socket'); return json({ id }); }
    if (name === 'list') return json({ data: b.hide ? [] : b.out });
    return json({ permalink: b.out.find(row => row.id === where.split('?')[0]).permalink });
  };
  b.text = 'Fact'; b.writer = { write: async (body, deps) => { b.asked.push(body); assert.ok(deps.signal); if (b.text instanceof Error) throw b.text; return { text: b.text + ' ' + b.asked.length + '\n\n' + writer.invitation('affiliate') }; } };
  b.deps = { env, actor: f.actor, db: base.deps.db, store: b.store, fetchImpl: b.fetch, writer: b.writer, now: () => b.now };
  b.tick = () => posts.tick(b.deps); b.see = () => posts.overview(b.deps);
  b.read = async () => (await f.store.recordGet({ namespace: 'job', key: 'social-posts' }))?.value;
  b.put = async change => { const row = await f.store.recordGet({ namespace: 'job', key: 'social-posts' }); await f.store.recordPut({ namespace: 'job', key: 'social-posts', version: row?.version || null, value: { ...row?.value, ...change } }); };
  b.sql = async (text, values) => { await f.pg.exec('reset role'); await f.pg.query(text, values); await f.pg.exec('set role service_role'); };
  b.settings = change => b.sql("update public.ap_marketing_workspaces set payload=jsonb_set(payload,'{outreach}',payload->'outreach'||$1::jsonb)", [JSON.stringify(change)]);
  b.morning = () => { b.now = Date.parse(new Date(b.now + DAY).toISOString().slice(0, 10) + 'T08:00:00-05:00'); };
  // Minute after minute from the start of the hour the post is due, as the worker does.
  b.due = async () => { await b.tick(); b.now = Date.parse((await b.see()).next_at); };
  b.until = async (step, most = 20) => { for (let i = 0; i < most; i++) { const done = await b.tick(); if (done?.step === step) return done; b.now += MINUTE; } assert.fail('never came to ' + step + ': ' + JSON.stringify(await b.read())); };
  return b;
}

test('A whole post: it looks, writes, prepares, checks, publishes once, and says where it is', async () => {
  const b = await setup(); assert.deepEqual(await b.tick(), { step: 'look', found: 'ok' });
  const before = await b.see(); assert.deepEqual([before.on, before.possible, before.why, before.last], [true, true, '', null]);
  b.now = Date.parse(before.next_at) - MINUTE; if (b.now > NOON) assert.equal(await b.tick(), null); b.now = Date.parse(before.next_at);
  for (const step of ['written', 'prepared', 'ready', 'posted']) { assert.equal((await b.tick()).step, step); b.now += MINUTE; }
  assert.equal(b.out.length, 1); assert.deepEqual(b.asked[0].platform + b.asked[0].subject, 'Instagramaffiliates'); assert.ok(b.out[0].caption.endsWith(writer.invitation('affiliate')));
  assert.equal(b.out[0].image, 'https://www.moleculedept.com/assets/lab-store/cards/affiliates-earn.jpg'); assert.equal(b.made.get(b.out[0].from).alt_text, 'Card from Molecule Dept. about the affiliate program: what an affiliate earns on a first order');
  const after = await b.see(); assert.equal(after.last.url, b.out[0].permalink); assert.equal(after.last.text, b.out[0].caption); assert.ok(Date.parse(after.next_at) >= b.now + 2.9 * HOUR);
  for (let i = 0; i < 30; i++) { b.now += 20 * MINUTE; if (b.now < Date.parse(after.next_at)) assert.ok(/^story|undefined/.test((await b.tick())?.step)); } assert.equal(b.out.length, 1);
  const kept = await b.read(); assert.equal('status' in kept, false); assert.equal(JSON.stringify(kept).includes(TOKEN), false); assert.equal(kept.lease, null);
});
test('The real writer is asked in a way it accepts, and its checks decide', async () => {
  const b = await setup(), box = await f.reset(); await b.sql('update public.ap_marketing_ig_auth set ciphertext=$1,token_expires_at=null', [platform.encrypt(TOKEN, env)]);
  const good = 'Affiliates earn 40% of a new customer’s first qualifying order.'; let said = good;
  b.deps.provider = { ...box.deps.provider, streamTurn: async ({ messages: [system] }) => ({ assistant: { content: JSON.stringify(system.content.startsWith('You write social') ? { text: said } : { ok: true, problems: [] }) }, usage: {} }) }; b.deps.writer = undefined;
  await b.due(); assert.deepEqual(await b.tick(), { step: 'written', subject: 'affiliates' }); assert.equal((await b.read()).plan.text, good + '\n\n' + writer.invitation('affiliate'));
  await b.put({ plan: null }); said = 'It heals pain for good.'; assert.equal((await b.tick()).step, 'no_text'); assert.equal(b.calls.includes('prepare'), false);
});
test('The first week: every day has its posts, at varied hours between 9 and 21 in New York, also over both clock changes', async () => {
  for (const from of ['2027-03-10T03:00:00-05:00', '2026-11-04T03:00:00-05:00', '2026-10-29T03:00:00-04:00']) {
    const b = await setup({ now: Date.parse(from) }), times = [], days = [];
    for (let i = 0; i < 21; i++) {
      await b.due(); if (i) assert.equal(b.out.length, i); const start = b.now; await b.until('posted'); times.push(nyc(start)); days.push(new Date(b.now - 5 * HOUR).toISOString().slice(0, 10));
      assert.ok(nyc(start) >= '09:00' && nyc(start) <= '20:30', nyc(start));
    }
    assert.equal(new Set(days).size, 7); assert.ok(new Set(times).size > 4);
    const subjects = b.asked.map(row => row.subject); for (let i = 0; i + 3 <= subjects.length; i++) assert.ok(subjects.slice(i, i + 3).includes('affiliates'));
    assert.equal(new Set(subjects.filter(id => id !== 'affiliates')).size, subjects.filter(id => id !== 'affiliates').length);
    assert.equal(new Set(b.asked.filter(row => row.subject === 'affiliates').map(row => row.note)).size, subjects.filter(id => id === 'affiliates').length);
    assert.equal(b.out.some(row => /semaglutide|tirzepatide|retatrutide|water/.test(row.image)), false);
  }
});
test('A missed day is not made up, and a day that is over is left alone', async () => {
  const b = await setup(); await b.due(); await b.until('posted');
  b.now = NOON + 4 * DAY; await b.due(); await b.until('posted'); assert.equal(b.out.length, 2);
  b.now += DAY; const late = Date.parse('2027-01-02T21:00:00-05:00'); b.now = late; assert.equal(await b.tick(), null); assert.equal(b.out.length, 2);
  assert.ok(Date.parse((await b.see()).next_at) > late + 11 * HOUR);
});
test('A text left over from yesterday is used today, and an old one is written again', async () => {
  const b = await setup(); await b.due(); await b.until('prepared'); b.now += DAY; await b.due(); await b.until('posted'); assert.equal(b.asked.length, 1); assert.equal(b.count, 2); assert.equal(b.out.length, 1);
  b.morning(); await b.due(); await b.until('written'); b.now += 5 * DAY; await b.due(); await b.until('posted'); assert.equal(b.asked.length, 3);
});
test('Two ticks at once take one step, and a worker that lost its turn changes nothing', async () => {
  const b = await setup(); await b.due();
  for (const step of ['written', 'prepared', 'ready', 'posted']) { const done = await Promise.all([b.tick(), b.tick(), b.tick()]); assert.deepEqual(done.filter(Boolean).map(row => row.step), [step]); b.now += MINUTE; }
  assert.equal(b.out.length, 1); assert.equal(b.asked.length, 1); assert.equal(b.count, 1);
  // The first worker is held up before it publishes, and a second one takes over.
  const c = await setup(); await c.due(); await c.until('ready'); c.now += MINUTE;
  const put = f.store.recordPut; let held = 0; c.deps.store = { ...f.store, recordPut: async args => { if (args.value.plan?.started_at && !held++) { c.now += 4 * MINUTE; assert.equal((await posts.tick({ ...c.deps, store: f.store })).step, 'posted'); } return await put(args); } };
  assert.equal(await c.tick(), null); assert.equal(c.out.length, 1); assert.equal(c.calls.filter(name => name === 'publish').length, 1);
});
test('A crash at any save leads to exactly one post', async () => {
  let saves = 0; { const b = await setup(); await b.due(); b.deps.store = { ...f.store, recordPut: args => { saves++; return f.store.recordPut(args); } }; await b.until('posted'); }
  assert.ok(saves >= 9);
  for (const kept of [false, true]) for (let broken = 1; broken <= saves; broken++) {
    const b = await setup(); await b.due(); let count = 0;
    b.deps.store = { ...f.store, recordPut: async args => { if (++count === broken) { if (kept) await f.store.recordPut(args); throw new Error('crash'); } return await f.store.recordPut(args); } };
    for (let i = 0; i < 40; i++) { await b.tick(); b.now += MINUTE; }
    assert.equal(b.out.length, 1, 'save ' + broken); const value = await b.read(); assert.ok(['', b.out[0].permalink].includes(value.last.url)); assert.equal(value.failures, 0); assert.ok(!value.lease || Date.parse(value.lease.until) < b.now);
  }
});
test('After an unclear answer it looks at the account first and never publishes blindly', async () => {
  const b = await setup(); await b.due(); await b.until('ready'); b.now += MINUTE; b.lose.publish = true; await b.tick(); assert.equal(b.out.length, 1);
  b.now += 31 * MINUTE; b.calls.length = 0; assert.equal((await b.tick()).step, 'posted'); assert.deepEqual(b.calls, ['list']); assert.equal((await b.read()).last.url, b.out[0].permalink);
  // Not in the list, but Instagram says that it is out.
  const c = await setup(); await c.due(); await c.until('ready'); c.now += MINUTE; c.lose.publish = c.hide = true; await c.tick(); c.now += 31 * MINUTE; assert.equal((await c.tick()).step, 'posted'); assert.equal(c.out.length, 1); assert.equal((await c.see()).last.url, null);
  // It really did not go out: the same prepared post is sent again, and not a second one.
  const d = await setup(); await d.due(); await d.until('ready'); d.now += MINUTE; d.fail.publish = 'down'; await d.tick(); d.fail = {};
  const day = (await d.read()).plan.day; d.now += 31 * MINUTE; assert.equal((await d.tick()).step, 'waiting'); assert.equal((await d.read()).failures || 0, 0); assert.equal(d.out.length, 0);
  await d.until('posted', 45); assert.equal(d.count, 1); assert.equal(d.out.length, 1); assert.equal((await d.read()).last.day, day);
  // Instagram has forgotten the prepared post by the next day: the text is given up.
  const e = await setup(); await e.due(); await e.until('ready'); e.now += MINUTE; e.fail.publish = 'down'; await e.tick(); const old = (await e.read()).plan.text; e.now += DAY; e.fail = { condition: { code: 100, error_subcode: 33 } };
  assert.equal((await e.tick()).step, 'waiting'); assert.equal((await e.read()).plan, null); assert.equal((await e.read()).failures || 0, 0); e.fail = {}; e.now += HOUR; await e.due(); await e.until('posted'); assert.notEqual(e.out[0].caption, old); assert.equal(e.out.length, 1);
  // When the look itself fails, nothing is published.
  const g = await setup(); await g.due(); await g.until('ready'); g.now += MINUTE; g.fail = { publish: 'down', list: 'down' }; await g.tick(); for (let i = 0; i < 5; i++) { g.now += HOUR; await g.tick(); } assert.equal(g.calls.filter(name => name === 'publish').length, 1);
});
test('A missing permission is said in one sentence, remembered, and looked at again once a day', async () => {
  const b = await setup({ permissions: ['instagram_basic', 'instagram_manage_messages'] }); assert.deepEqual(await b.tick(), { step: 'look', found: 'permission' });
  const seen = await b.see(); assert.deepEqual([seen.on, seen.possible, seen.next_at], [true, false, null]); assert.match(seen.why, /instagram_content_publish.*Connect again/); assert.equal(seen.why.split(/[.!?](?:\s|$)/).filter(Boolean).length, 1);
  b.now = Date.parse('2026-12-28T06:00:00-05:00'); for (let i = 0; i < 60; i++) { b.now += 15 * MINUTE; assert.equal(await b.tick(), null); } assert.deepEqual(b.calls, ['permissions']);
  b.now += DAY; assert.equal((await b.tick()).step, 'look'); assert.equal(await b.tick(), null); assert.equal(b.calls.length, 2); assert.equal(b.asked.length, 0);
  // The owner allowed it and connected again: no need to wait for the next day.
  b.permissions.push('instagram_content_publish'); await b.sql("update public.ap_marketing_ig_auth set updated_at=now()+interval '1 second'"); assert.equal((await b.tick()).found, 'ok'); assert.equal((await b.see()).possible, true);
  // A login that does not list its permissions: the refusal of the first post says it, and is not a failure.
  for (const place of ['prepare', 'publish']) {
    const c = await setup({ permissions: [] }); c.fail[place] = { code: place === 'prepare' ? 10 : 200, message: 'Requires permission' }; await c.due(); await c.until('permission'); const calls = c.calls.length;
    for (let i = 0; i < 30; i++) { c.now += MINUTE; await c.tick(); } assert.equal(c.calls.length, calls); assert.match((await c.see()).why, /instagram_content_publish/); assert.equal((await c.read()).failures || 0, 0);
    c.fail = {}; c.now += DAY; await c.due(); await c.until('posted'); assert.equal(c.asked.length, 1); assert.equal(c.out.length, 1);
  }
});
test('A login that ended stops everything until the owner connects again', async () => {
  const b = await setup(); await b.sql("update public.ap_marketing_ig_auth set token_expires_at='2026-12-01'"); assert.equal(await b.tick(), null); assert.equal(b.calls.length, 0); assert.match((await b.see()).why, /signed us out/);
  const c = await setup(); await c.due(); c.fail.prepare = { code: 190, message: 'Session has expired' }; await c.until('login'); assert.match((await c.see()).why, /signed us out/); const calls = c.calls.length; for (let i = 0; i < 9; i++) { c.now += MINUTE; assert.equal(await c.tick(), null); } assert.equal(c.calls.length, calls); assert.equal((await c.read()).failures || 0, 0);
  const d = await setup(); await d.sql('delete from public.ap_marketing_ig_auth'); assert.equal(await d.tick(), null); assert.match((await d.see()).why, /not connected/);
});
test('Nobody there to answer means no post, also when the assistant is turned off in between', async () => {
  const b = await setup({ outreach: { autopilot: false } }); await b.tick(); b.now = Date.parse('2026-12-28T19:59:00-05:00'); assert.equal(await b.tick(), null); assert.equal(b.asked.length, 0); assert.match((await b.see()).why, /assistant is off/);
  const c = await setup(); await c.due(); await c.until('ready'); c.now += MINUTE; await c.settings({ autopilot: false }); assert.equal(await c.tick(), null); assert.equal(c.out.length, 0);
  // Another start word: the text that names the old one is written again.
  await c.settings({ autopilot: true, keywords: ['creator'] }); c.writer.write = async () => ({ text: 'New\n\n' + writer.invitation('creator') }); await c.until('posted'); assert.equal(c.out.length, 1); assert.match(c.out[0].caption, /“creator”/);
  const d = await setup(); await d.due(); await f.store.recordPut({ namespace: 'job', key: 'ig-assistant', version: null, value: { reconnect: true, error: 'x' } }); assert.equal(await d.tick(), null); assert.equal((await d.see()).possible, false);
});
test('The switch works at any moment, also just before publishing', async () => {
  const b = await setup(); await b.due(); assert.equal((await posts.change({ on: false }, b.deps)).on, false); assert.equal(await b.tick(), null); await assert.rejects(posts.change({ on: 'yes' }, b.deps), { status: 400 });
  assert.equal((await posts.change({ on: true }, b.deps)).possible, true); await b.until('ready'); b.now += MINUTE;
  b.deps.store = { ...f.store, recordPut: async args => { const row = await f.store.recordPut(args); if (args.value.plan?.started_at) await posts.change({ on: false }, { ...b.deps, store: f.store }); return row; } };
  assert.equal((await b.tick()).step, 'off'); assert.equal(b.out.length, 0); b.deps.store = f.store; await posts.change({ on: true }, b.deps); await b.until('posted'); assert.equal(b.out.length, 1);
});
test('A text that fails the check is never posted, and another page is tried', async () => {
  const b = await setup(); await b.due(); await b.until('posted'); b.morning(); await b.due(); b.text = Object.assign(new Error('no'), { code: 'POST_WORDING' });
  const start = b.asked.length; assert.equal((await b.tick()).step, 'no_text'); assert.equal(await b.tick(), null); assert.match((await b.see()).why, /passed our checks/);
  for (let i = 0; i < 2; i++) { b.now = Date.parse(new Date(b.now + 21 * MINUTE).toISOString()); await b.tick(); }
  const tried = b.asked.slice(start).map(row => row.subject); assert.equal(new Set(tried).size, tried.length); assert.equal(b.out.length, 1);
  b.text = 'Better'; b.now += DAY; await b.due(); await b.until('posted'); assert.equal(b.out.length, 2); assert.equal((await b.read()).failures, 0);
  // The same text, or one without the invitation, is not posted either.
  for (const text of [b.out[1].caption, 'No invitation here']) { await b.put({ plan: null }); b.morning(); await b.due(); b.writer.write = async () => ({ text }); assert.equal((await b.tick()).step, 'no_text'); } assert.equal(b.out.length, 2);
});
test('Three failures in a row stop it, it says so, and turning it on again starts over', async () => {
  const b = await setup(); await b.due(); b.fail.prepare = { code: 9004, message: 'The picture could not be fetched' };
  for (let i = 0; i < 400 && !(await b.read()).stopped_at; i++) { b.now += 30 * MINUTE; await b.tick(); }
  const value = await b.read(); assert.equal(value.failures, 3); const calls = b.calls.length; for (let i = 0; i < 5; i++) { b.now += DAY; assert.equal(await b.tick(), null); } assert.equal(b.calls.length, calls);
  const seen = await b.see(); assert.equal(seen.possible, false); assert.match(seen.why, /stopped.*9004.*Turn them on again/);
  b.fail = {}; b.now += MINUTE; assert.equal((await posts.change({ on: true }, b.deps)).possible, true); await b.due(); await b.until('posted'); assert.equal((await b.read()).failures, 0);
  // A silent Instagram only means waiting.
  for (const wrong of ['down', { http: 503 }]) { const d = await setup(); await d.due(); d.fail.prepare = wrong; await d.until('waiting'); assert.equal((await d.read()).failures || 0, 0); assert.ok((await d.see()).why); }
  const e = await setup(); await e.due(); e.condition = 'ERROR'; await e.until('failed'); assert.equal((await e.read()).plan.container, null);
  const g = await setup(); await g.due(); g.condition = 'IN_PROGRESS'; await g.until('failed', 30); assert.equal(g.out.length, 0);
});
test('An outage while publishing never stops the posts, however long it lasts', async () => {
  for (const wrong of ['down', { http: 503, code: 2 }, { code: -1, error_subcode: 2207001 }, { code: -2, error_subcode: 2207003 }]) {
    const b = await setup(); await b.due(); await b.until('ready'); b.now += MINUTE; b.fail.publish = wrong;
    for (let i = 0; i < 3 * 24 * 12; i++) { await b.tick(); b.now += 5 * MINUTE; }
    const value = await b.read(); assert.equal(value.failures || 0, 0); assert.ok(!value.stopped_at); assert.ok(b.calls.filter(name => name === 'publish').length > 6); assert.equal(b.out.length, 0); const seen = await b.see(); assert.equal(seen.possible, true); assert.ok(seen.why);
    b.fail = {}; for (let i = 0; i < 3 * 24 * 12; i++) { await b.tick(); b.now += 5 * MINUTE; } assert.ok(b.out.length >= 2); assert.equal(new Set(b.out.map(row => row.caption)).size, b.out.length); assert.equal((await b.see()).why, '');
  }
  // The same while the picture is handed over, and when Instagram loses the prepared post over it.
  for (const wrong of ['down', { code: -1, error_subcode: 2207001 }, { code: -2, error_subcode: 2207003 }]) {
    const b = await setup(); await b.due(); b.fail.prepare = wrong; await days(b, 3); const value = await b.read(); assert.equal(value.failures || 0, 0); assert.ok(!value.stopped_at); assert.ok(b.calls.filter(name => name === 'prepare').length > 6); assert.match((await b.see()).why, /did not answer/); b.fail = {}; await days(b, 2); assert.ok(b.out.length >= 1); assert.equal((await b.see()).why, '');
    const d = await setup(); d.fail.publish = wrong; d.during = name => { d.condition = name === 'list' ? 'ERROR' : name === 'prepare' ? 'FINISHED' : d.condition; }; await d.due(); await days(d, 4); assert.ok(d.calls.filter(name => name === 'publish').length >= 3); assert.equal((await d.read()).failures || 0, 0); assert.equal((await d.see()).possible, true);
  }
  // Another answer with -2 is about the picture itself, and counts.
  const e = await setup(); e.fail.prepare = { code: -2, error_subcode: 2207020 }; await e.due(); await e.until('failed'); assert.equal((await e.read()).failures, 1);
  // Three evenings, each with a short outage and nobody looking until the next day.
  const c = await setup(); for (let i = 0; i < 3; i++) { await c.due(); await c.until('ready'); c.now += MINUTE; c.fail.publish = 'down'; await c.tick(); c.fail = {}; c.morning(); await c.tick(); assert.equal((await c.read()).failures || 0, 0); } await c.due(); await c.until('posted');
});
test('A refused publish counts once, so the stop comes after three requests', async () => {
  for (const seen of ['FINISHED', 'ERROR']) {
    const b = await setup(); await b.due(); await b.until('ready'); b.now += MINUTE; b.fail.publish = { code: 9007, error_subcode: 2207027, message: 'Media ID is not available' };
    for (let i = 0; i < 8 * 24 * 12 && !(await b.read()).stopped_at; i++) { b.condition = b.calls.at(-1) === 'list' || b.calls.at(-1) === 'publish' ? seen : 'FINISHED'; await b.tick(); b.now += 5 * MINUTE; const { failures = 0 } = await b.read(); assert.equal(failures, b.calls.filter(name => name === 'publish').length); }
    assert.equal(b.calls.filter(name => name === 'publish').length, 3); assert.match((await b.see()).why, /stopped.*9007/); assert.equal(b.out.length, 0);
  }
});
test('An AI that does not answer is waited for, and is not called a text that failed', async () => {
  for (const code of ['PROVIDER_UNAVAILABLE', 'POST_UNCHECKED', undefined]) {
    const b = await setup(); b.text = Object.assign(new Error('x'), { code }); await b.due(); assert.equal((await b.tick()).step, 'waiting');
    for (let i = 0; i < 5 * 24 * 4; i++) { await b.tick(); b.now += 15 * MINUTE; }
    const value = await b.read(), seen = await b.see(); assert.equal(value.failures || 0, 0); assert.ok(!value.stopped_at); assert.equal(seen.possible, true); assert.match(seen.why, /The AI did not answer/); assert.equal(/checks/.test(seen.why), false);
    b.text = 'Back'; await b.due(); await b.until('posted', 45); assert.equal((await b.see()).why, '');
  }
  // Texts that really fail still stop it after three days.
  const c = await setup(); c.text = Object.assign(new Error('x'), { code: 'POST_WORDING' }); for (let i = 0; i < 5 * 24 * 4; i++) { await c.tick(); c.now += 15 * MINUTE; } assert.equal((await c.read()).failures, 3); assert.match((await c.see()).why, /stopped.*passed our checks/);
});
test('A saved login that cannot be read is said, and looked at once a day', async () => {
  const b = await setup(), good = platform.encrypt(TOKEN, env); await b.sql("update public.ap_marketing_ig_auth set ciphertext='v1:broken'"); assert.deepEqual(await b.tick(), { step: 'login' });
  let seen = await b.see(); assert.deepEqual([seen.on, seen.possible, seen.next_at], [true, false, null]); assert.match(seen.why, /can no longer be read.*Connect again/); assert.equal(await b.tick(), null); b.now += DAY; assert.deepEqual(await b.tick(), { step: 'login' }); assert.equal(b.calls.length, 0); assert.equal((await b.read()).lease, null);
  await b.sql("update public.ap_marketing_ig_auth set ciphertext=$1,updated_at=now()+interval '1 second'", [good]); assert.equal((await b.tick()).found, 'ok'); await b.due(); await b.until('posted');
  // The key is gone in the middle of a post. Connecting again would not help, so it says what would.
  const c = await setup(); await c.due(); await c.until('ready'); c.now += MINUTE; c.deps.env = { OPENAI_API_KEY: 'x' }; assert.deepEqual(await c.tick(), { step: 'login' }); assert.match((await c.see()).why, /INSTAGRAM_TOKEN_ENCRYPTION_KEY/); assert.equal(await c.tick(), null);
  c.deps.env = env; c.now += DAY; await c.due(); await c.until('posted'); assert.equal(c.out.length, 1);
});
test('The names of the medicines we hold back never reach a caption', async () => {
  const b = await setup(); await b.due(); await b.until('posted');
  for (const said of ['Reports cover SEMAGLUTIDE.', 'About Tirzepatide', 'Reta\u200btrutide', 'One retatrutide vial', 'Bac Water', 'Bacteriostatic water']) {
    await b.put({ plan: null, failures: 0 }); b.morning(); await b.due(); b.writer.write = async () => ({ text: said + ' ' + b.now + '\n\n' + writer.invitation('affiliate') }); assert.equal((await b.tick()).step, 'no_text', said);
  }
  assert.equal(b.out.length, 1);
  // One that was saved before is written again.
  const c = await setup(); await c.due(); await c.until('ready'); c.now += MINUTE; await c.put({ plan: { ...(await c.read()).plan, text: 'Semaglutide\n\n' + writer.invitation('affiliate') } }); await c.until('posted'); assert.equal(/semaglutide/i.test(c.out[0].caption), false);
});
test('A refusal for another permission is told in the words of Meta', async () => {
  const b = await setup(); b.fail.prepare = { code: 10, message: '(#10) needs pages_read_engagement ' + TOKEN }; await b.due(); await b.until('permission');
  const seen = await b.see(); assert.equal(seen.possible, false); assert.match(seen.why, /instagram_content_publish is granted.*pages_read_engagement.*Connect again/); assert.equal(/does not let us publish/.test(seen.why), false); assert.equal(JSON.stringify(await b.read()).includes(TOKEN), false);
  // The next morning the list looks fine again. The owner still reads what is wrong, until a post is out.
  b.morning(); assert.equal((await b.tick()).found, 'ok'); assert.match((await b.see()).why, /pages_read_engagement/); b.fail = {}; await b.due(); await b.until('posted'); assert.equal((await b.see()).why, '');
  const c = await setup({ permissions: [] }); c.fail.prepare = { code: 10, message: 'Not allowed' }; await c.due(); await c.until('permission'); assert.match((await c.see()).why, /add the permission instagram_content_publish.*Not allowed/);
});
test('Nobody is invited while the assistant cannot read its messages', async () => {
  const b = await setup(), note = async change => { const row = await f.store.recordGet({ namespace: 'job', key: 'ig-assistant' }); await f.store.recordPut({ namespace: 'job', key: 'ig-assistant', version: row?.version || null, value: { reconnect: false, ...change } }); };
  await b.due(); await b.until('ready'); b.now += MINUTE; await note({ error: 'HTTP 500', failures: 40, last_sync_at: new Date(b.now - 8 * DAY).toISOString() }); assert.equal(await b.tick(), null); assert.equal(b.out.length, 0);
  const seen = await b.see(); assert.deepEqual([seen.possible, seen.next_at], [false, null]); assert.match(seen.why, /not been able to read messages/);
  // One failed read a moment ago is nothing, and once it reads again the post goes out.
  await note({ error: 'HTTP 500', last_sync_at: new Date(b.now - HOUR).toISOString() }); assert.equal((await b.see()).possible, true); await b.until('posted'); assert.equal(b.out.length, 1);
});
// Minute after minute is slow, so a day is walked in steps of a few minutes, and every step is taken when it is due.
const days = async (b, count, each) => { const end = b.now + count * DAY; while (b.now < end) { const done = await b.tick(); await each?.(done); b.now += done ? MINUTE : 5 * MINUTE; } };
const day = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(ms);
test('Sixty days: three posts a day from the first day on, three hours apart, and nothing comes back too soon', async () => {
  const b = await setup({ now: Date.parse('2026-12-28T00:30:00-05:00') }); await days(b, 60);
  const out = b.out.map((row, i) => ({ ...row, at: Date.parse(row.timestamp), ask: b.asked[i], topic: b.asked[i].subject + (b.asked[i].subject === 'affiliates' ? b.asked[i].note.split('. ')[0] : '') })); assert.equal(b.asked.length, out.length);
  const per = {}; for (const row of out) per[day(row.at)] = (per[day(row.at)] || 0) + 1; const counts = Object.values(per); assert.deepEqual(counts, Array(60).fill(3));
  const near = (list, name, gap) => list.forEach((row, i) => { const last = list.slice(0, i).findLast(one => one[name] === row[name]); if (last) assert.ok(row.at - last.at >= gap, name + ' ' + row[name] + ' ' + (row.at - last.at) / DAY); });
  near(out, 'topic', 7 * DAY); near(out, 'image', 5 * DAY); out.slice(1).forEach((row, i) => assert.ok(row.at - out[i].at >= 3 * HOUR));
  for (const row of out) assert.ok(nyc(row.at) >= '09:00' && nyc(row.at) < '21:00', nyc(row.at)); assert.ok(new Set(out.map(row => nyc(row.at))).size > 100);
  out.forEach((row, i) => assert.equal(row.ask.subject === 'affiliates', i % 3 === 0)); assert.ok(new Set(out.map(row => row.image)).size > 80);
  assert.equal(out.some(row => /semaglutide|tirzepatide|retatrutide|water/.test(row.image)), false);
  // Every story shows a picture that went out as a post that day, once, and there are never more stories than posts.
  assert.ok(b.stories.length > out.length * .9 && b.stories.length <= out.length); for (const row of b.stories) assert.equal(out.filter(post => day(post.at) === day(row.at) && post.image === row.image && post.at < row.at).length, 1); assert.equal(new Set(b.stories.map(row => day(row.at) + row.image)).size, b.stories.length);
  const seen = await b.see(), kept = await b.read(); assert.equal(seen.per_day, 3); assert.equal(seen.why, ''); assert.ok(JSON.stringify(kept).length < 14000);
  // A long silence changes nothing: it goes on with as many.
  await posts.change({ on: false }, b.deps); b.now += 12 * DAY; assert.equal((await b.see()).per_day, 3); b.now += 3 * DAY; assert.equal((await b.see()).per_day, 3); await posts.change({ on: true }, b.deps);
  const before = b.out.length; await days(b, 9); const again = {}; for (const row of b.out.slice(before)) { const key = day(Date.parse(row.timestamp)); again[key] = (again[key] || 0) + 1; } assert.deepEqual(Object.values(again).slice(0, 8), Array(8).fill(3));
});
test('The overview counts the posts and stories of today', async () => {
  const b = await setup(); let seen = await b.see(); assert.deepEqual([seen.today, seen.per_day, seen.stories], [0, 3, { today: 0, on: true, why: '' }]);
  await b.put({ since: '2026-12-10', last: { day: '2026-12-27', at: '2026-12-27T15:00:00Z', text: 'x' } }); b.now = Date.parse('2026-12-28T08:00:00-05:00'); assert.equal((await b.see()).per_day, 3);
  await days(b, .6); seen = await b.see(); assert.equal(seen.today, 3); assert.equal(b.out.length, 3); assert.equal(seen.stories.today, b.stories.length); assert.equal(day(Date.parse(seen.next_at)), '2026-12-29');
});
test('Too little new material means fewer posts, and it says so', async () => {
  const b = await setup({ now: Date.parse('2026-12-28T08:00:00-05:00') }), at = new Date(b.now - 2 * DAY).toISOString(), free = '2026-12-29T12:00:00.000Z';
  const all = [...new Set(posts.cards.map(row => row.subject)), 'shipping-policy', 'refund-policy'].filter(id => id !== 'affiliates');
  // The affiliate program had the last post, and every other subject was used two days ago. One of them is free tomorrow.
  await b.put({ since: '2026-12-01', last: { day: '2026-12-27', at, text: 'x' }, history: [{ day: '2026-12-26', at, subject: 'affiliates', side: 'earn', picture: 'x' }, ...all.map((subject, i) => ({ day: '2026-12-26', at: i ? at : new Date(Date.parse(free) - 7 * DAY).toISOString(), subject, picture: 'y' + i }))] });
  const seen = await b.see(); assert.equal(seen.possible, true); assert.match(seen.why, /not enough new material for 3 posts a day.*fewer/); assert.ok(Date.parse(seen.next_at) >= Date.parse(free) && Date.parse(seen.next_at) < Date.parse(free) + DAY, seen.next_at);
  await days(b, .6); assert.equal(b.out.length, 0); assert.equal(b.asked.length, 0); b.now = Date.parse(seen.next_at); await b.until('posted'); assert.equal(b.asked[0].subject, all[0]);
});
test('A text that is nearly the same as one of the last sixty days is not posted', async () => {
  const one = 'BPC-157 is a synthetic peptide of 15 amino acids. Its CAS number is 137525-51-0. A CAS number names one substance and no other. For laboratory research only.', end = '\n\n' + writer.invitation('affiliate');
  const swapped = 'Semax is a synthetic peptide of seven amino acids. Its CAS number is 80714-61-0. A CAS number names one substance and no other. For laboratory research only.', other = 'How do you know that two suppliers mean the same material? Names vary, numbers do not. Look for the CAS number on both reports and compare them. For laboratory research only.';
  assert.equal(posts.alike(one + end, one), 1); assert.equal(posts.alike(one, one.toUpperCase().replaceAll('.', ' !')), 1); assert.ok(posts.alike(one, swapped) >= .5); assert.ok(posts.alike(one + end, other + end) < .3); assert.equal(posts.alike(one, 'Something short'), 0);
  const b = await setup(); b.writer.write = async body => { b.asked.push(body); return { text: b.said + end }; };
  b.said = one; await b.due(); await b.until('posted'); b.morning(); await b.due(); b.said = swapped; assert.equal((await b.tick()).step, 'no_text'); b.now += 21 * MINUTE; b.said = other; await b.until('posted'); assert.equal(b.out.length, 2);
  // After sixty days it may be said again.
  b.now += 70 * DAY; b.said = one; await b.due(); await b.until('posted'); assert.equal(b.out.length, 3);
  // The writer is shown what was said about the subject before. The worker's own record holds no old texts.
  const c = await setup(); await days(c, 25); const later = c.asked.filter((row, i) => c.asked.slice(0, i).some(one => one.subject === row.subject)); assert.ok(later.length > 10 && later.every(row => row.earlier.length && row.earlier.length <= 3 && !row.earlier.some(text => text.includes('Creators:')))); assert.equal((JSON.stringify(await c.read()).match(/Fact \d/g) || []).length <= 2, true);
});
// Texts as long as the writer may make them, no two alike.
const long = n => { let text = ''; for (let i = 0; text.length < 470; i++) text += (i ? ' ' : '') + createHash('sha256').update(n + ':' + i).digest('hex').replace(/\d/g, digit => 'ghijklmnop'[digit]).slice(0, 4 + i % 6); return text.slice(0, 464) + '.'; };
test('Texts of full length for 75 days: every day has its posts, and no record comes near its limit', async () => {
  const b = await setup({ now: Date.parse('2026-12-28T00:30:00-05:00') }); b.writer.write = async body => { b.asked.push(body); return { text: long(b.asked.length) + '\n\n' + writer.invitation('affiliate') }; };
  await days(b, 75, done => assert.equal(done?.error, undefined)); const per = {}; for (const row of b.out) per[day(Date.parse(row.timestamp))] = (per[day(Date.parse(row.timestamp))] || 0) + 1;
  assert.deepEqual(Object.values(per), Array(75).fill(3)); assert.equal(b.asked.length, b.out.length);
  const kept = await f.store.recordList({ namespace: 'job', prefix: 'social-posts-texts-', limit: 200 }); assert.ok(kept.length <= 4 && kept.every(row => Buffer.byteLength(JSON.stringify(row.value)) < 61000 && !('status' in row.value) && row.value.kind === 'social_post_texts')); assert.equal(kept.flatMap(row => row.value.rows).length, b.out.length);
});
test('A text is remembered over the end of three months, months out of reach go, and a full record drops its oldest', async () => {
  // On March 1 the last sixty days begin on December 31, so four months count.
  const b = await setup({ now: Date.parse('2027-03-01T08:00:00-05:00') }), end = '\n\n' + writer.invitation('affiliate'), put = (month, rows) => f.store.recordPut({ namespace: 'job', key: 'social-posts-texts-' + month, version: null, value: { kind: 'social_post_texts', rows } }), months = async () => (await f.store.recordList({ namespace: 'job', prefix: 'social-posts-texts-', limit: 200 })).map(row => row.key.slice(-7)).sort();
  await put('2026-11', [{ at: '2026-11-20T15:00:00Z', subject: 'kpv', text: long(1) }]); await put('2026-12', [{ at: '2026-12-31T20:00:00Z', subject: 'kpv', text: long(2) }]);
  b.writer.write = async () => ({ text: long(b.said) + end }); b.said = 2; await b.due(); assert.equal((await b.tick()).step, 'no_text'); b.now += 21 * MINUTE; b.said = 1; assert.equal((await b.tick()).step, 'written'); assert.deepEqual(await months(), ['2026-12', '2027-03']);
  const c = await setup(); await put('2026-12', Array.from({ length: 118 }, (_, i) => ({ at: '2026-12-27T15:00:00Z', subject: 'kpv', text: long(1000 + i) }))); c.writer.write = async () => ({ text: long(1) + end }); await c.due(); assert.equal((await c.tick()).step, 'written');
  const { rows } = (await f.store.recordGet({ namespace: 'job', key: 'social-posts-texts-2026-12' })).value; assert.ok(rows.length > 90 && rows.length < 119); assert.equal(rows[0].text, long(1)); assert.equal(rows[1].text, long(1000));
});
test('When a text cannot be saved the AI is not asked every few minutes, and the owner reads why', async () => {
  const b = await setup({ now: Date.parse('2026-12-28T08:00:00-05:00') }); b.deps.store = { ...f.store, recordPut: async args => { if (args.key.startsWith('social-posts-texts')) throw Object.assign(new Error('full'), { sqlCode: '23514' }); return await f.store.recordPut(args); } };
  await b.due(); assert.equal((await b.tick()).step, 'waiting'); const seen = await b.see(); assert.equal(seen.possible, true); assert.match(seen.why, /could not be saved/); assert.ok(Date.parse(seen.next_at) >= b.now + 30 * MINUTE);
  await days(b, 1); assert.ok(b.asked.length <= 26, String(b.asked.length)); assert.equal(b.out.length, 0); assert.equal((await b.read()).failures || 0, 0); b.deps.store = f.store; await days(b, 1); assert.ok(b.out.length >= 1); assert.equal((await b.see()).why, '');
});
test('Stories: a refusal leaves the posts alone, and is looked at again after a week', async () => {
  for (const [place, wrong] of [['story_prepare', { code: 10, message: 'no' }], ['story_publish', { code: 100 }]]) {
    const b = await setup({ now: Date.parse('2026-12-28T08:00:00-05:00') }); b.fail[place] = wrong; await days(b, 1); assert.equal(b.out.length, 3); assert.equal(b.stories.length, 0);
    let seen = await b.see(); assert.equal(seen.possible, true); assert.equal(seen.why, ''); assert.equal(seen.stories.on, false); assert.match(seen.stories.why, /only posts.*2027-01-04/); assert.equal((await b.read()).failures, 0);
    const asked = b.calls.filter(name => name === place).length; assert.equal(asked, 1); await days(b, 5); assert.equal(b.calls.filter(name => name === place).length, 1); assert.equal(b.out.length, 18); b.fail = {}; await days(b, 3); assert.ok(b.stories.length >= 1); assert.equal((await b.see()).stories.on, true);
  }
  // One picture that cannot be taken costs one story. An unclear answer never leads to a second one.
  const c = await setup({ now: Date.parse('2026-12-28T08:00:00-05:00') }); c.fail.story_prepare = { code: 9004 }; for (let i = 0; i < 99 && !c.calls.includes('story_prepare'); i++) await days(c, .01); c.fail = {}; await days(c, 1); assert.ok(c.stories.length >= 1); assert.ok(c.stories.length < c.out.length);
  const d = await setup({ now: Date.parse('2026-12-28T06:00:00-05:00') }); await d.until('posted', 900); d.lose.story_publish = true; await days(d, .9); assert.equal(d.calls.filter(name => name === 'story_publish').length, d.out.length); assert.equal(new Set(d.stories.map(row => row.image)).size, d.stories.length);
  // It goes with the switch and with the assistant, as the posts do.
  const e = await setup({ now: Date.parse('2026-12-28T06:00:00-05:00') }); await e.until('posted', 900); await e.settings({ autopilot: false }); await days(e, .9); assert.equal(e.calls.includes('story_prepare'), false);
});
test('Three stories in a row that Instagram cannot use turn stories off for a week, and one that goes out starts the count over', async () => {
  const b = await setup({ now: Date.parse('2026-12-28T08:00:00-05:00') }); b.story_condition = 'ERROR'; let off = 0; const asked = () => b.calls.filter(name => name === 'story_prepare').length;
  while (!off) { const done = await b.tick(); if (done?.step === 'stories_off') off = b.now; b.now += done ? MINUTE : 5 * MINUTE; assert.ok(b.now < NOON + 5 * DAY); }
  assert.equal(asked(), 3); let seen = await b.see(); assert.equal(seen.possible, true); assert.equal(seen.stories.on, false); assert.ok(seen.stories.why.includes(day(off + 7 * DAY)));
  const out = b.out.length; await days(b, 6); assert.equal(asked(), 3); assert.ok(b.out.length > out + 5); assert.equal((await b.read()).failures, 0);
  b.story_condition = 'FINISHED'; await days(b, 3); assert.ok(b.stories.length); seen = await b.see(); assert.deepEqual([seen.stories.on, seen.stories.why], [true, '']);
  // Two lost, one out, two lost: never three in a row.
  const c = await setup({ now: Date.parse('2026-12-28T08:00:00-05:00') }); for (const state of ['ERROR', 'ERROR', 'FINISHED', 'ERROR', 'ERROR']) { c.story_condition = state; await c.until(state === 'ERROR' ? 'no_story' : 'story', 5 * 1440); } assert.equal((await c.see()).stories.on, true); assert.equal((await c.read()).stories_lost, 2);
  // Our own half of the limit, or a lost answer, is no refusal of Instagram.
  const d = await setup({ now: Date.parse('2026-12-28T08:00:00-05:00') }); d.fail.story_publish = 'down'; await days(d, 6); assert.ok(d.calls.filter(name => name === 'story_publish').length > 3); assert.equal((await d.see()).stories.on, true);
});
test('A story is published once, also when two workers come at once or one stops at any save', async () => {
  const start = async () => { const b = await setup({ now: Date.parse('2026-12-28T06:00:00-05:00') }); await b.until('posted', 900); b.now = Date.parse((await b.read()).story.due); return b; };
  { const b = await start(); for (const step of ['story_prepared', 'story_ready', 'story']) { const done = await Promise.all([b.tick(), b.tick()]); assert.deepEqual(done.filter(Boolean).map(row => row.step), [step]); b.now += MINUTE; } assert.equal(b.stories.length, 1); assert.equal((await b.see()).stories.today, 1); }
  for (const kept of [false, true]) for (let broken = 1; broken <= 7; broken++) {
    const b = await start(); let count = 0; b.deps.store = { ...f.store, recordPut: async args => { if (++count === broken) { if (kept) await f.store.recordPut(args); throw new Error('crash'); } return await f.store.recordPut(args); } };
    for (let i = 0; i < 90; i++) { await b.tick(); b.now += MINUTE; } assert.ok(b.stories.length <= 1); assert.ok(b.calls.filter(name => name === 'story_publish').length <= 1, kept + ' ' + broken); assert.equal(b.out.length, 1); assert.equal((await b.read()).failures, 0);
  }
});
test('It reads what the account may still publish, and stays under half of it', async () => {
  const b = await setup(); b.quota = { config: { quota_total: 50 }, quota_usage: 24 }; await b.due(); await b.until('waiting'); assert.equal(b.calls.includes('publish'), false); assert.match((await b.see()).why, /half of what Instagram allows/); assert.equal((await b.read()).failures || 0, 0);
  b.quota.quota_usage = 23; b.morning(); await b.due(); await b.until('posted'); assert.equal(b.calls[b.calls.indexOf('publish') - 1], 'limit'); assert.equal(b.asked.length, 1);
  // When it cannot be read, our own numbers are enough. When reading it brings a login or a limit to light, that counts.
  for (const wrong of ['down', { code: 100 }, { code: 10 }, { http: 503 }]) { const c = await setup(); c.fail.limit = wrong; await c.due(); await c.until('posted'); assert.equal(c.out.length, 1); }
  for (const strange of [undefined, {}, { quota_usage: 3 }, { config: { quota_total: 'x' }, quota_usage: 'y' }]) { const c = await setup(); c.quota = strange; await c.due(); await c.until('posted'); }
  const d = await setup(); d.fail.limit = { code: 80002 }; await d.due(); await d.until('paused'); const e = await setup(); e.fail.limit = { code: 190 }; await e.due(); await e.until('login'); assert.equal(e.out.length + d.out.length, 0);
});
test('A limit, a spam or a policy answer pauses everything for 48 hours, wherever it comes', async () => {
  const answers = [[{ code: 4 }, 'rate'], [{ code: 17 }, 'rate'], [{ code: 32 }, 'rate'], [{ code: 341 }, 'rate'], [{ code: 613 }, 'rate'], [{ code: 80002 }, 'rate'], [{ code: 9, error_subcode: 2207042 }, 'rate'], [{ code: 4, error_subcode: 2207051 }, 'spam'], [{ code: 368 }, 'spam'], [{ code: 25, error_subcode: 2207050 }, 'restricted'], [{ http: 429 }, 'rate']];
  for (const [wrong, kind] of answers) for (const place of ['prepare', 'publish']) {
    const b = await setup(); b.fail[place] = wrong; await b.due(); assert.equal((await b.until('paused')).kind, kind); const calls = b.calls.length, paused = b.now, seen = await b.see();
    assert.deepEqual([seen.possible, /48 hours/.test(seen.why), seen.why.includes('its code is ' + (wrong.code || wrong.http) + ')')], [true, true, true], seen.why); assert.ok(Date.parse(seen.next_at) >= paused + 48 * HOUR); assert.equal((await b.read()).failures, kind === 'rate' ? 0 : 1);
    // Turning it off and on does not shorten it.
    await posts.change({ on: false }, b.deps); await posts.change({ on: true }, b.deps); await days(b, 1.99); assert.equal(b.calls.length, calls); b.fail = {}; b.now += HOUR; await days(b, 2); assert.ok(b.out.length >= 1); assert.equal((await b.see()).why, ''); assert.equal((await b.read()).failures, 0);
  }
  // The pause names its end while it lasts. A minute after it, nobody reads of another two days.
  const g = await setup(); g.fail.prepare = { code: 4 }; await g.due(); await g.until('paused'); const until = g.now + 48 * HOUR; g.now = until - MINUTE; assert.ok((await g.see()).why.includes('until ' + day(until) + ' at ' + nyc(until) + ' New York time')); g.now = until + MINUTE; const over = await g.see(); assert.equal(over.why, ''); assert.equal(over.possible, true); assert.ok(over.next_at);
  // Too many calls never stops it for good. Spam answers do at the third in a row.
  const c = await setup(); c.fail.prepare = { code: 4 }; await days(c, 12); assert.ok(!(await c.read()).stopped_at); assert.ok(c.calls.filter(name => name === 'prepare').length <= 6);
  const d = await setup(); d.fail.prepare = { code: 368 }; await days(d, 14); assert.equal(d.calls.filter(name => name === 'prepare').length, 3); const seen = await d.see(); assert.equal(seen.possible, false); assert.match(seen.why, /stopped.*spam.*Turn them on again/); assert.equal(/by ourselves/.test(seen.why), false);
  // A story that brings the answer pauses the posts as well.
  const e = await setup({ now: Date.parse('2026-12-28T06:00:00-05:00') }); await e.until('posted', 900); e.fail.story_prepare = { code: 4, error_subcode: 2207051 }; await e.until('paused', 200); const calls = e.calls.length; await days(e, 1.9); assert.equal(e.calls.length, calls); assert.equal(e.out.length, 1);
});
test('When a card is not on the site yet, the post gets a vial, and no failure is counted', async () => {
  for (const place of ['prepare', 'condition']) {
    const b = await setup(); await b.due(); await b.until('written'); assert.match((await b.read()).plan.picture, /^cards\//); if (place === 'prepare') b.fail.prepare = { code: 9004, error_subcode: 2207052 }; else b.condition = 'ERROR';
    await b.until('other_picture'); b.fail = {}; b.condition = 'FINISHED'; await b.until('posted'); assert.match(b.out[0].image, /\/square\//); assert.match(b.made.get(b.out[0].from).alt_text, /closed vial of [A-Z]/); assert.equal((await b.read()).failures, 0); assert.equal(b.asked.length, 1);
    // No card for a day, and then again.
    b.morning(); b.morning(); await days(b, 4); assert.ok(b.out.some(row => row.image.includes('/cards/')));
  }
  // Without any card there are the vials alone: fewer posts, and none of them twice in five days.
  const c = await setup(); await c.put({ no_cards: '2099-01-01' }); await days(c, 40); const at = c.out.map(row => ({ image: row.image, at: Date.parse(row.timestamp) })); at.forEach((row, i) => { const last = at.slice(0, i).findLast(one => one.image === row.image); if (last) assert.ok(row.at - last.at >= 5 * DAY); }); assert.ok(at.length > 60); assert.ok(at.every(row => row.image.includes('/square/')));
});
test('Nothing it does can harm the worker, and the overview never throws', async () => {
  const broken = { recordGet: async () => { throw new Error('down'); } }; assert.deepEqual(await posts.tick({ store: broken, db: {}, env }), { error: 'POSTS_UNAVAILABLE' });
  const seen = await posts.overview({ store: broken, db: {}, env }); assert.equal(seen.possible, false); assert.ok(seen.why); assert.equal((await posts.tick({})).error, 'POSTS_UNAVAILABLE'); assert.equal((await posts.overview({})).possible, false);
});
test('It speaks the same version as the rest, and every picture it can choose is one the shop makes', () => {
  const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8'); assert.equal(/IG_VERSION='(v[\d.]+)'/.exec(read('lib/admin-marketing-platform.js'))[1], /facebook\.com\/(v[\d.]+)\//.exec(read('lib/social-posts.js'))[1]);
  assert.match(read('scripts/lab-store/images.cjs'), /'square', product\.id \+ '\.jpg'/); assert.match(read('scripts/lab-store/social-cards.cjs'), /assets\/lab-store\/cards/);
  for (const row of writer.subjects) assert.deepEqual(outreach.faults(row.name), []);
});
