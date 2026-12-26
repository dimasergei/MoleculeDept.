'use strict';
// The assistant's real tables in a disposable PostgreSQL, a scripted AI and a fake Instagram.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./studio-storage-fixture.cjs');
const { supabase } = require('./pg-supabase.cjs');
const provider = require('../../lib/studio-provider');
const engine = require('../../lib/marketing-ai-engine');
const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, IG = '1111111', THEM = '2222222';
const ago = ms => new Date(Date.now() - ms).toISOString();
const model = { ...provider.normalizeModel({ id: 'fixture', type: 'text', model_spec: { name: 'fixture', availableContextTokens: 131072, maxCompletionTokens: 8192, capabilities: { supportsReasoning: true }, pricing: { input: { usd: 1, diem: 1 }, output: { usd: 2, diem: 2 } } } }), provider: 'venice' };
const read = extra => ({ intent: 'question', about_program: true, questions: ['What do you pay?'], answers: [], summary: 'Asks about pay.', ...extra });
async function assistantFixture() {
  const f = await fixture(); await f.pg.exec('reset role');
  // These four tables were made in the dashboard before migrations were kept, so only their shape is copied here.
  await f.pg.exec(`create table public.ap_marketing_ig_messages(id bigint generated always as identity primary key,provider_message_id text not null unique,ig_user_id text not null,participant_id text not null,direction text not null,body text not null default '',message_at timestamptz not null,created_at timestamptz not null default now(),attachments jsonb not null default '[]');
    create table public.ap_marketing_ig_auth(ig_user_id text primary key,username text not null,ciphertext text not null,token_expires_at timestamptz,webhook_subscribed boolean not null default false,connected_at timestamptz not null default now(),updated_at timestamptz not null default now());
    create table public.ap_marketing_workspaces(workspace_id text primary key default 'main',revision bigint not null default 0,payload jsonb not null,updated_at timestamptz not null default now());
    grant all on public.ap_marketing_ig_messages,public.ap_marketing_ig_auth,public.ap_marketing_workspaces to service_role;`);
  await f.pg.exec(fs.readFileSync(path.join(__dirname, '../../supabase/migrations/20261225190000_instagram_assistant.sql'), 'utf8'));
  const client = supabase(f.pg), db = { rpc: f.db.rpc, from: client.from, storage: f.db.storage };
  async function reset({ outreach = {}, leads = [], messages = [], style = 'Short.' } = {}) {
    await f.reset(); await f.pg.exec('reset role;truncate public.ap_marketing_ig_messages,public.ap_marketing_ig_auth,public.ap_marketing_workspaces,public.ap_marketing_dm_people,public.ap_marketing_dm_events,public.ap_marketing_ig_comments');
    await f.pg.query('insert into public.ap_marketing_ig_auth(ig_user_id,username,ciphertext,token_expires_at,webhook_subscribed) values($1,$2,$3,$4,true)', [IG, 'dept', 'x', ago(-40 * DAY)]);
    await f.pg.query('insert into public.ap_marketing_workspaces(payload) values($1)', [JSON.stringify({ leads, messages, style, outreach: { autopilot: true, nudges: [3, 20], followups: [3, 6], ...outreach } })]);
    await f.pg.exec('set role service_role');
    const box = { sent: [], files: [], privately: [], syncs: 0, reads: 0, writes: 0, checks: 0, emails: [], reading: read(), message: 'You earn 40% of a first order. Who follows you, and what do you post about?', extra: {}, verdict: { ok: true, problems: [] }, profiles: { [THEM]: { username: 'ana.lifts', name: 'Ana' } }, prompts: [] };
    let count = 0;
    box.put = (direction, body, age = 0, { who = THEM, context = {}, id } = {}) => f.pg.query('insert into public.ap_marketing_ig_messages(provider_message_id,ig_user_id,participant_id,direction,body,context,message_at) values($1,$2,$3,$4,$5,$6,$7)', [id || 'm' + ++count, IG, who, direction, body, JSON.stringify(context), ago(age)]);
    box.they = (body, age = 3 * MINUTE, more) => box.put('incoming', body, age, more);
    box.owner = (body, age = 0, more) => box.put('outgoing', body, age, more);
    // Move everything back in time, as if we had waited.
    box.wait = async ms => { const s = ms / 1000 + ' seconds'; await f.pg.query('update public.ap_marketing_ig_messages set message_at=message_at-$1::interval', [s]); await f.pg.query('update public.ap_marketing_dm_people set retry_at=retry_at-$1::interval,claimed_until=claimed_until-$1::interval,resumed_at=resumed_at-$1::interval,created_at=created_at-$1::interval', [s]); };
    box.person = async (who = THEM) => (await f.pg.query('select * from public.ap_marketing_dm_people where participant_id=$1', [who])).rows[0];
    box.events = async (who = THEM) => (await f.pg.query('select kind from public.ap_marketing_dm_events where participant_id=$1 order by id', [who])).rows.map(row => row.kind);
    const pick = async (value, input) => { const result = typeof value === 'function' ? await value(input) : value; if (result instanceof Error) throw result; return result; };
    box.deps = { env: { OPENAI_API_KEY: 'synthetic-key', ORDER_CONFIRMATION_FROM: 'orders@moleculedept.com', STORE_ALERT_EMAIL: 'owner@example.test' }, actor: f.actor, store: f.store, db, sendEmail: async message => { box.emails.push(message); return { id: 'e' }; },
      provider: { ...provider, catalog: async () => [model], streamTurn: async ({ messages: [system, user] }) => {
        const input = JSON.parse(user.content); box.prompts.push({ system: system.content, input }); let value;
        if (system.content.startsWith('You read')) { box.reads++; value = await pick(box.reading, input); }
        else if (system.content.startsWith('You write')) { box.writes++; value = { message: await pick(box.message, input), cannot_answer: [], file_id: '', ...box.extra }; }
        else { box.checks++; value = await pick(box.verdict, input); }
        return { assistant: { content: JSON.stringify(value) }, usage: {} };
      } },
      platform: { syncInbox: async (...args) => { box.syncs++; box.since = args[3]?.since; await box.onSync?.(); return { participant_profiles: box.profiles }; },
        sendReply: async (_db, body) => { if (box.refuse) throw box.refuse; box.sent.push(body); const mid = 'out' + box.sent.length; await box.put('outgoing', body.message, 0, { who: body.recipient_id, context: { by: body.by }, id: mid }); return { sent: true, message_id: mid }; },
        sendFile: async (_db, body) => { box.files.push(body); return { sent: true, message_id: 'f1' }; },
        privateReply: async (_db, body) => { if (box.refuse) throw box.refuse; box.privately.push(body); await box.put('outgoing', body.message, 0, { who: body.participant_id, context: { by: 'assistant' } }); return { sent: true, message_id: 'p1', participant_id: body.participant_id }; } } };
    // A Gmail mailbox that may only be read here. Each email is [from, text, age, thread]. An email of ours starts with “us”.
    box.gmail = async (...mails) => {
      const key = randomUUID(), string = { type: 'string' }, tool = (name, names) => ({ name, read_only: true, input_schema: { type: 'object', properties: names, required: [], additionalProperties: false } }), threads = new Map(); box.queries = [];
      await f.store.recordPut({ namespace: 'connection', key, value: { name: 'Mailbox', endpoint: 'https://gmailmcp.googleapis.com/mcp/v1', state: 'connected', cost_kind: 'free', allow_writes: true } }); await verified(f.store, key);
      mails.forEach(([from, text, age = MINUTE, id = 't1'], i) => { const own = from === 'us', list = threads.get(id) || []; threads.set(id, [...list, { id: 'g' + i, sender: own ? 'store@example.test' : 'Ana <' + from + '>', subject: 'Hi', plaintextBody: text, snippet: text.slice(0, 200), date: ago(age), labelIds: [own ? 'SENT' : 'INBOX'] }]); });
      box.deps.connections = { toolList: async () => ({ tools: [tool('search_threads', { query: string, pageSize: { type: 'integer' }, view: string, pageToken: string }), tool('get_thread', { threadId: string, messageFormat: string })] }), invoke: async (_key, name, args) => {
        if (box.offline) throw Object.assign(Error('Offline'), { status: 502 }); if (box.asks) return { provider_confirmation: { forms: [] }, provider_continuation: {} };
        if (name === 'get_thread') return { content: { structuredContent: { thread: { id: args.threadId, messages: threads.get(args.threadId) } } } };
        box.queries.push(args.query); const from = /from:(\S+)/.exec(args.query)[1], after = Number(/after:(\d+)/.exec(args.query)?.[1] || 0) * 1000;
        return { content: { structuredContent: { threads: [...threads].filter(([, list]) => list.some(row => row.sender.includes(from) && Date.parse(row.date) >= after)).map(([id, messages]) => ({ id, messages })) } } }; } };
    };
    return box;
  }
  return { ...f, db, reset, close: () => f.pg.close() };
}
// Say that this connection is the outreach mailbox and that its address was read, as the engine itself keeps it.
async function verified(store, key, address = engine.MAILBOX) {
  const row = await store.recordGet({ namespace: 'connection', key }), old = await store.recordGet({ namespace: 'job', key: engine.MAILBOX_KEY });
  await store.recordPut({ namespace: 'job', key: engine.MAILBOX_KEY, version: old?.version || null, value: { kind: 'outreach_mailbox', id: key, asked: '', seen: { ...old?.value.seen, [key]: { print: engine.signIn(row), address, why: '', at: new Date().toISOString() } } } });
}
module.exports = { verified, assistantFixture, read, ago, MINUTE, HOUR, DAY, IG, THEM };
