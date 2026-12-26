#!/usr/bin/env node
'use strict';

// Drives hosted Studio as the signed-in owner, from a browser profile kept only for this purpose.
//
//   node scripts/studio-hosted.cjs login                 open a window, wait until the owner has signed in
//   node scripts/studio-hosted.cjs status                say whether the saved profile is still signed in
//   node scripts/studio-hosted.cjs devices               list the paired computers as Studio sees them
//   node scripts/studio-hosted.cjs run "<request>"       start one Work task and follow it to its end
//   node scripts/studio-hosted.cjs show <run id>         print what a run did
//
// Options for run: --approve approve|run|deny|none (what to answer when a step asks the owner; default none;
//   "run" approves that kind of step for the rest of the task), --model <id> (default free/auto/all, the Free pool,
//   which needs no provider credits; any other id is a credit-funded model), --budget <usd> (the limit for a
//   credit-funded model, default 1), --timeout <minutes> (default 12), --json (print one JSON object instead of
//   text), --headed (show the window).
//
// A task can also be started with no browser and no sign-in, straight through the database: see
// scripts/studio-hosted-task.sql. That route cannot answer an approval; this one can.
//
// The owner signs in once, by hand, in the window `login` opens. Nothing here reads a password, a cookie
// value or a token from anywhere else on the computer, and none of them is ever printed. The profile is
// separate from the Companion's browser profile on purpose: the Companion's browser is driven by Work
// tasks, and an owner session must not be within their reach.

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const DEFAULT_SITE = 'https://www.moleculedept.com';
const DEFAULT_PROFILE = path.join(os.homedir(), '.pure-studio', 'owner-profile');
const DEFAULT_MODEL = 'free/auto/all';
const STUDIO_PAGE = '/admin-studio.html';
const SESSION_ENDPOINT = '/api/customer-config?admin_auth=session';
const API = '/api/customer-config?studio=';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'stopped']);
const CONTINUABLE = new Set([undefined, null, '', 'execution_window', 'SLICE_LIMIT', 'REQUEST_TIMEOUT', 'STORAGE_UNAVAILABLE']);
const APPROVE_CHOICES = new Set(['approve', 'run', 'deny', 'none']);
const SECRET_SHAPED = /\b(?:sk|pk|rk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{16,}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;

function fail(message, code = 1) {
  const error = new Error(message);
  error.exitCode = code;
  throw error;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function redact(text) {
  return String(text).replace(SECRET_SHAPED, '[redacted]');
}

function parseArgs(argv) {
  const options = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (!value.startsWith('--')) { options._.push(value); continue; }
    const name = value.slice(2);
    if (['headed', 'json'].includes(name)) { options[name] = true; continue; }
    if (index + 1 >= argv.length) fail(`--${name} needs a value.`);
    options[name] = argv[index + 1];
    index += 1;
  }
  return options;
}

function siteOrigin(value) {
  let url;
  try { url = new URL(value || process.env.STUDIO_SITE || DEFAULT_SITE); } catch { fail('The site must be a full https address.'); }
  if (url.protocol !== 'https:') fail('The site must be a full https address.');
  return url.origin;
}

function minutes(value, fallback, name) {
  const number = value === undefined ? fallback : Number(value);
  if (!Number.isFinite(number) || number <= 0 || number > 24 * 60) fail(`--${name} is a number of minutes, at most 1440.`);
  return number;
}

function loadPlaywright() {
  const home = os.homedir();
  const candidates = [
    process.env.STUDIO_PLAYWRIGHT_DIR,
    'playwright',
    path.join(__dirname, '..', 'companion', 'node_modules', 'playwright'),
    path.join(home, 'Downloads', 'pure-studio-companion', 'node_modules', 'playwright'),
    path.join(home, 'Studio', 'pure-studio-companion', 'node_modules', 'playwright'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try { return require(candidate); } catch { /* try the next place */ }
  }
  return fail('Playwright was not found. Run `npm ci` in the Companion folder, or set STUDIO_PLAYWRIGHT_DIR to a folder that holds it.');
}

async function openProfile(options, headed) {
  const { chromium } = loadPlaywright();
  const profile = path.resolve(options.profile || process.env.STUDIO_OWNER_PROFILE || DEFAULT_PROFILE);
  await fs.mkdir(profile, { recursive: true, mode: 0o700 });
  await fs.chmod(profile, 0o700);
  let context;
  try {
    // Always the full browser (`channel: 'chromium'`), visible or hidden. Playwright's default hidden browser is a
    // different program with a different cookie key: it cannot read what the visible one saved, and it deletes
    // every cookie it cannot read, which signs the profile out.
    context = await chromium.launchPersistentContext(profile, { headless: !headed, channel: 'chromium', viewport: { width: 1280, height: 860 } });
  } catch (error) {
    const text = String(error && error.message || error);
    if (/ProcessSingleton|SingletonLock|profile is already in use|user data directory is already in use/i.test(text)) {
      fail('The owner profile is open in another window. Close that window (or wait for the other command to end) and try again.', 3);
    }
    throw error;
  }
  const page = context.pages()[0] || await context.newPage();
  return { context, page, profile };
}

// Asks the site, from inside the page, who is signed in. The answer's token stays in the page.
async function readSession(page) {
  return page.evaluate(async endpoint => {
    const response = await fetch(endpoint, { credentials: 'same-origin', cache: 'no-store' });
    const value = await response.json().catch(() => ({}));
    return {
      http: response.status,
      authenticated: value && value.authenticated === true && typeof value.csrf_token === 'string',
      role: value && typeof value.role === 'string' ? value.role : '',
      expires_at: value && typeof value.expires_at === 'string' ? value.expires_at : '',
    };
  }, SESSION_ENDPOINT);
}

function isOwner(session) {
  return Boolean(session && session.authenticated && session.role === 'ADMIN');
}

async function gotoStudio(page, site) {
  await page.goto(site + STUDIO_PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
}

async function commandLogin(options) {
  const site = siteOrigin(options.site);
  const wait = minutes(options.wait, 30, 'wait');
  const { context, page } = await openProfile(options, true);
  let closed = false;
  context.on('close', () => { closed = true; });
  try {
    await gotoStudio(page, site);
    console.log(`A browser window is open at ${site}${STUDIO_PAGE}. Sign in there as the owner. Waiting up to ${wait} minutes.`);
    const deadline = Date.now() + wait * 60000;
    while (Date.now() < deadline) {
      if (closed) fail('The window was closed before the owner signed in.', 2);
      let session = null;
      const live = context.pages().find(candidate => !candidate.isClosed() && candidate.url().startsWith(site));
      if (live) { try { session = await readSession(live); } catch { session = null; } }
      if (isOwner(session)) {
        console.log(`Signed in as the owner. The session lasts until ${session.expires_at || 'its normal end'}.`);
        return;
      }
      if (session && session.authenticated && session.role !== 'ADMIN') {
        console.log('That account is not the owner account. Sign out in the window and sign in as the owner.');
      }
      await sleep(3000);
    }
    fail(`Nobody signed in within ${wait} minutes.`, 4);
  } finally {
    if (!closed) await context.close().catch(() => {});
  }
}

async function withOwner(options, work) {
  const site = siteOrigin(options.site);
  const { context, page } = await openProfile(options, Boolean(options.headed));
  try {
    await gotoStudio(page, site);
    const session = await readSession(page);
    if (!isOwner(session)) fail('The owner profile is not signed in. Run: node scripts/studio-hosted.cjs login', 5);
    return await work({ page, site, session });
  } finally {
    await context.close().catch(() => {});
  }
}

// One call to the Studio API, made by the page itself so the browser attaches the owner's session.
// The request verification token is read and used inside the page and never returned. `body` undefined
// means a GET.
async function api(page, action, body) {
  const result = await page.evaluate(async ({ url, sessionEndpoint, payload }) => {
    const sessionResponse = await fetch(sessionEndpoint, { credentials: 'same-origin', cache: 'no-store' });
    const session = await sessionResponse.json().catch(() => ({}));
    if (!session || session.authenticated !== true) return { status: 401, data: { error: 'Not signed in.' } };
    const response = await fetch(url, payload === null
      ? { credentials: 'same-origin', cache: 'no-store' }
      : { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'x-pure-admin-csrf': session.csrf_token }, body: JSON.stringify(payload) });
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 2000) }; }
    return { status: response.status, data };
  }, { url: API + action, sessionEndpoint: SESSION_ENDPOINT, payload: body === undefined ? null : body });
  return result;
}

async function apiOk(page, action, body) {
  const result = await api(page, action, body);
  if (result.status !== 200) {
    const data = result.data || {};
    fail(`Studio refused ${action.split('&')[0]} (${result.status}${data.code ? ' ' + data.code : ''}): ${redact(data.message || data.error || data.raw || 'no message')}`);
  }
  return result.data;
}

// run_start and run_continue answer with an event stream that lasts one execution slice. The page reads
// it to its end and hands back only what is needed here: the run id and how far the events went. What
// happened is read afterwards from run_events, which is the stored record.
async function slice(page, action, body) {
  return page.evaluate(async ({ url, sessionEndpoint, payload }) => {
    const sessionResponse = await fetch(sessionEndpoint, { credentials: 'same-origin', cache: 'no-store' });
    const session = await sessionResponse.json().catch(() => ({}));
    if (!session || session.authenticated !== true) return { status: 401, error: { message: 'Not signed in.' } };
    const response = await fetch(url, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'x-pure-admin-csrf': session.csrf_token }, body: JSON.stringify(payload) });
    if (!String(response.headers.get('content-type') || '').includes('text/event-stream')) {
      const text = await response.text();
      let data;
      try { data = JSON.parse(text); } catch { data = { message: text.slice(0, 2000) }; }
      return { status: response.status, error: data };
    }
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let buffer = '', runId = null, lastSeq = 0, frames = 0, unavailable = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let cut;
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        if (/^event: resume_unavailable$/m.test(frame)) unavailable = true;
        const data = frame.split('\n').filter(line => line.startsWith('data: ')).map(line => line.slice(6)).join('\n');
        if (!data) continue;
        try {
          const event = JSON.parse(data);
          frames += 1;
          if (typeof event.run_id === 'string') runId = event.run_id;
          if (Number.isSafeInteger(event.seq) && event.seq > lastSeq) lastSeq = event.seq;
        } catch { /* a frame that is not JSON carries nothing needed here */ }
      }
    }
    return { status: response.status, run_id: runId, last_seq: lastSeq, frames, resume_unavailable: unavailable };
  }, { url: API + action, sessionEndpoint: SESSION_ENDPOINT, payload: body });
}

async function readEvents(page, runId, events) {
  let run = null;
  for (let pageNumber = 0; pageNumber < 200; pageNumber += 1) {
    const after = events.length ? events[events.length - 1].seq : 0;
    const data = await apiOk(page, `run_events&id=${runId}&after_seq=${after}`);
    run = data.run;
    const fresh = (data.events || []).filter(event => Number.isSafeInteger(event.seq) && event.seq > after);
    events.push(...fresh);
    if (fresh.length < 100) break;
  }
  return run;
}

// The approval the run is waiting on now: the last approval request that no later decision answered.
function pendingApproval(events) {
  let pending = null;
  for (const event of events) {
    if (event.type === 'waiting' && event.payload?.reason === 'approval_required' && event.payload.approval?.step_key) pending = { seq: event.seq, ...event.payload.approval };
    else if (event.type === 'tool_approval' && pending && event.payload?.step_key === pending.step_key) pending = null;
    else if (['tool_result', 'run_completed', 'run_failed', 'run_cancelled'].includes(event.type)) pending = null;
  }
  return pending;
}

function lastWaitReason(events) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index].type === 'waiting') return events[index].payload?.reason;
    if (['tool_result', 'tool_started', 'tool_approval', 'progress', 'text_delta'].includes(events[index].type)) return undefined;
  }
  return undefined;
}

function parsedContent(content) {
  if (typeof content !== 'string') return content;
  try { return JSON.parse(content); } catch { return content; }
}

// What a run did, in the order it happened, from its stored events.
function summarize(run, events) {
  const summary = { run_id: run?.id || null, thread_id: run?.thread_id || null, status: run?.status || null, model: run?.selected_model || null,
    spent_usd: run?.spent_usd ?? null, approvals: [], tools: [], failure: null, output_text: '' };
  const started = new Map();
  for (const event of events) {
    const payload = event.payload || {};
    if (event.type === 'tool_started') started.set(payload.step_id, { step_id: payload.step_id, name: payload.name, activity: payload.activity });
    else if (event.type === 'tool_result') {
      summary.tools.push({ ...(started.get(payload.step_id) || { step_id: payload.step_id, name: payload.name, activity: payload.activity }),
        error: payload.error || null, truncated: payload.truncated === true, content: parsedContent(payload.content) });
    } else if (event.type === 'waiting' && payload.reason === 'approval_required' && payload.approval) {
      summary.approvals.push({ seq: event.seq, step_key: payload.approval.step_key, name: payload.approval.name, kind: payload.approval.kind || null,
        args: payload.approval.args, review: payload.approval.review || null, expires_at: payload.approval.expires_at || null, decision: null });
    } else if (event.type === 'tool_approval') {
      const asked = [...summary.approvals].reverse().find(row => row.step_key === payload.step_key && row.decision === null);
      const decision = { decision: payload.decision, automatic: payload.automatic === true, ...(payload.grant ? { grant: payload.grant } : {}) };
      if (asked) Object.assign(asked, decision); else summary.approvals.push({ seq: event.seq, step_key: payload.step_key, name: payload.name, kind: null, ...decision });
    } else if (event.type === 'run_completed') summary.output_text = String(payload.output_text || '');
    else if (event.type === 'run_failed' || event.type === 'run_cancelled') summary.failure = { type: event.type, code: payload.code || null, message: payload.message || null };
  }
  return summary;
}

function printSummary(summary, log = console.log) {
  log(`Run ${summary.run_id}: ${summary.status}${summary.model ? ' · model ' + summary.model : ''}${summary.spent_usd != null ? ' · spent $' + summary.spent_usd : ''}`);
  for (const approval of summary.approvals) {
    log(`\nApproval asked for ${approval.name}${approval.kind ? ' (' + approval.kind + ')' : ''}: ${approval.decision ? approval.decision + (approval.grant ? ', granted for the ' + approval.grant : '') + (approval.automatic ? ' (automatic)' : '') : 'not answered'}`);
    if (approval.review) log(redact(JSON.stringify(approval.review, null, 2)));
  }
  for (const tool of summary.tools) {
    log(`\nStep ${tool.name}${tool.error ? ' — reported an error: ' + (tool.error.code || '') + ' ' + (tool.error.message || '') : ''}`);
    log(redact(typeof tool.content === 'string' ? tool.content : JSON.stringify(tool.content, null, 2)));
  }
  if (summary.failure) log(`\n${summary.failure.type}: ${summary.failure.code || ''} ${summary.failure.message || ''}`);
  if (summary.output_text) log(`\nAnswer:\n${redact(summary.output_text)}`);
}

async function answerApproval(page, runId, pending, choice) {
  const body = { run_id: runId, request_id: randomUUID(), step_key: pending.step_key, decision: choice === 'deny' ? 'deny' : 'approve', ...(choice === 'run' ? { grant: 'run' } : {}) };
  return apiOk(page, 'run_approve', body);
}

// Follows a run the way the page does: read the stored events, answer an approval if told to, and ask
// for another slice whenever the run is ready for one.
async function follow(page, runId, options) {
  const events = [], deadline = Date.now() + options.timeoutMs, answered = new Set();
  let run = null, continuedAt = 0, idleSince = Date.now();
  for (;;) {
    run = await readEvents(page, runId, events);
    if (TERMINAL.has(run.status)) break;
    if (Date.now() > deadline) { options.note(`Stopped following after ${Math.round(options.timeoutMs / 60000)} minutes; the run is ${run.status}.`); break; }
    const pending = run.status === 'waiting' ? pendingApproval(events) : null;
    if (pending && options.approve !== 'none' && !answered.has(pending.step_key)) {
      answered.add(pending.step_key);
      options.note(`Answering the approval for ${pending.name}: ${options.approve}.`);
      await answerApproval(page, runId, pending, options.approve);
      const result = await slice(page, 'run_continue', { run_id: runId, request_id: randomUUID(), after_seq: events.length ? events[events.length - 1].seq : 0 });
      if (result.status !== 200) fail(`Studio refused to continue the run (${result.status}): ${redact(result.error?.message || result.error?.error || '')}`);
      idleSince = Date.now();
      continue;
    }
    if (pending) {
      // Nobody answers. The page asks for a slice when the card's time is up, and so does this.
      const expires = Date.parse(pending.expires_at || '');
      if (Number.isFinite(expires) && Date.now() > expires + 1500 && Date.now() - continuedAt > 15000) {
        continuedAt = Date.now();
        options.note('The approval was not answered in time; asking Studio to carry on.');
        await slice(page, 'run_continue', { run_id: runId, request_id: randomUUID(), after_seq: events.length ? events[events.length - 1].seq : 0 });
        continue;
      }
      await sleep(2000);
      continue;
    }
    const reason = lastWaitReason(events);
    const ready = run.status === 'queued' && (CONTINUABLE.has(reason) || Date.now() - idleSince > 8000);
    if (ready && Date.now() - continuedAt > 1000) {
      continuedAt = Date.now();
      const result = await slice(page, 'run_continue', { run_id: runId, request_id: randomUUID(), after_seq: events.length ? events[events.length - 1].seq : 0 });
      if (result.status !== 200 && result.status !== 409) fail(`Studio refused to continue the run (${result.status}): ${redact(result.error?.message || result.error?.error || '')}`);
      if (result.resume_unavailable) { options.note('Studio says this run cannot be resumed.'); run = await readEvents(page, runId, events); break; }
      idleSince = Date.now();
      continue;
    }
    await sleep(2000);
  }
  return { run, events };
}

// The routing Studio expects for a model id: a Free model costs nothing and takes no limit, any other model is paid
// from the provider's credits up to `budget` dollars.
function routingFor(model, budget) {
  const id = String(model || DEFAULT_MODEL).trim();
  if (id.startsWith('free/')) return { mode: 'fixed_free', model_id: id, allow_paid: false };
  if (!Number.isFinite(budget) || budget <= 0 || budget > 25) fail('--budget is an amount in US dollars, at most 25.');
  return { mode: 'fixed_paid', model_id: id, allow_paid: true, budget_usd: budget };
}

async function commandRun(options) {
  const text = options._[1];
  if (typeof text !== 'string' || !text.trim()) fail('Give the request in quotes: node scripts/studio-hosted.cjs run "…"');
  const approve = options.approve || 'none';
  if (!APPROVE_CHOICES.has(approve)) fail('--approve is one of: approve, run, deny, none.');
  const routing = routingFor(options.model, options.budget === undefined ? 1 : Number(options.budget));
  const timeoutMs = minutes(options.timeout, 12, 'timeout') * 60000;
  const note = message => { if (!options.json) console.log(message); };
  const summary = await withOwner(options, async ({ page }) => {
    const title = ('Hosted check: ' + text.trim().replace(/\s+/g, ' ')).slice(0, 110);
    const { thread } = await apiOk(page, 'thread_save', { thread_id: null, version: null, title, focus: 'general', model: '', context: '' });
    if (!thread || !UUID.test(thread.id || '')) fail('Studio did not return a conversation.');
    note(`Conversation ${thread.id}. Starting the task in Work mode with ${routing.model_id}.`);
    const first = await slice(page, 'run_start', { request_id: randomUUID(), thread_id: thread.id, thread_version: thread.version, mode: 'work',
      message: { text: text.trim(), attachment_ids: [] }, routing, enabled_connection_ids: [] });
    if (first.status !== 200 || !UUID.test(first.run_id || '')) fail(`Studio did not start the task (${first.status}${first.error?.code ? ' ' + first.error.code : ''}): ${redact(first.error?.message || first.error?.error || 'no run id in the stream')}`);
    note(`Run ${first.run_id} started.`);
    const { run, events } = await follow(page, first.run_id, { approve, timeoutMs, note });
    return summarize(run, events);
  });
  if (options.json) console.log(JSON.stringify(summary, null, 2)); else printSummary(summary);
  process.exitCode = summary.status === 'completed' ? 0 : 6;
}

async function commandShow(options) {
  const runId = String(options._[1] || '').toLowerCase();
  if (!UUID.test(runId)) fail('Give a run id: node scripts/studio-hosted.cjs show <run id>');
  const summary = await withOwner(options, async ({ page }) => {
    const events = [];
    const run = await readEvents(page, runId, events);
    const detail = await apiOk(page, `run&id=${runId}&after_seq=${events.length ? events[events.length - 1].seq : 0}`);
    const result = summarize(run, events);
    if (!result.output_text && detail.run?.output_text) result.output_text = detail.run.output_text;
    return result;
  });
  if (options.json) console.log(JSON.stringify(summary, null, 2)); else printSummary(summary);
}

async function commandDevices(options) {
  const devices = await withOwner(options, async ({ page }) => (await apiOk(page, 'devices')).devices || []);
  if (options.json) { console.log(JSON.stringify(devices, null, 2)); return; }
  for (const device of devices) {
    console.log(`${device.name} · ${device.state} · ${(device.capabilities || []).join(', ')}${device.harness_protocol ? ' · code tools level ' + device.harness_protocol : ''} · ${device.id}`);
  }
  if (!devices.length) console.log('No computer is paired.');
}

async function commandStatus(options) {
  const site = siteOrigin(options.site);
  const { context, page } = await openProfile(options, Boolean(options.headed));
  try {
    await gotoStudio(page, site);
    const session = await readSession(page);
    if (isOwner(session)) console.log(`Signed in as the owner. The session lasts until ${session.expires_at || 'its normal end'}.`);
    else console.log('Not signed in. Run: node scripts/studio-hosted.cjs login');
    process.exitCode = isOwner(session) ? 0 : 5;
  } finally {
    await context.close().catch(() => {});
  }
}

module.exports = { parseArgs, siteOrigin, redact, isOwner, routingFor, pendingApproval, lastWaitReason, summarize, parsedContent, UUID, DEFAULT_SITE, DEFAULT_PROFILE, DEFAULT_MODEL };

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const command = options._[0];
  if (command === 'login') return commandLogin(options);
  if (command === 'status') return commandStatus(options);
  if (command === 'devices') return commandDevices(options);
  if (command === 'run') return commandRun(options);
  if (command === 'show') return commandShow(options);
  console.log('Usage: node scripts/studio-hosted.cjs login | status | devices | run "<request>" [--approve approve|run|deny|none] [--model <id>] [--budget <usd>] [--timeout <minutes>] [--json] | show <run id> [--json]\n       Common options: --site https://… --profile <folder> --headed');
  process.exitCode = command ? 1 : 0;
}

if (require.main === module) {
  main().catch(error => {
    console.error(redact(error && error.message || error));
    process.exitCode = error && error.exitCode || 1;
  });
}
