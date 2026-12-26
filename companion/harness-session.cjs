'use strict';

// Session persistence (one JSON file per conversation) and the slash commands of the interactive prompt.
// Slash commands only talk to the objects handed to them in `env`, so they can be tested without a terminal.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { HarnessError } = require('./harness-util.cjs');

const SESSION_ID_RE = /^\d{8}-\d{6}-[0-9a-f]{4}$/;
const PERMISSION_MODES = ['auto', 'ask', 'plan'];

// ---------------------------------------------------------------------------------------------
// Session store
// ---------------------------------------------------------------------------------------------

function pad(number, width = 2) {
  return String(number).padStart(width, '0');
}

function sessionId(timeMs) {
  const date = new Date(timeMs);
  const day = `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`;
  const clock = `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
  return `${day}-${clock}-${crypto.randomBytes(2).toString('hex')}`;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Redacts message text but leaves image payloads alone: base64 is not text, and a pattern that happened
// to match inside it would corrupt the image.
function redactMessage(message, redact) {
  if (!isPlainObject(message)) return message;
  const copy = { ...message };
  if (typeof copy.content === 'string') {
    copy.content = redact(copy.content);
  } else if (Array.isArray(copy.content)) {
    copy.content = copy.content.map((part) => (
      isPlainObject(part) && part.type === 'text' ? { ...part, text: redact(String(part.text || '')) } : part
    ));
  }
  if (Array.isArray(copy.tool_calls)) {
    copy.tool_calls = copy.tool_calls.map((call) => (
      isPlainObject(call) ? { ...call, arguments: redact(String(call.arguments == null ? '' : call.arguments)) } : call
    ));
  }
  return copy;
}

function firstUserText(messages) {
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!isPlainObject(message) || message.role !== 'user') continue;
    if (typeof message.content === 'string') return message.content;
    const part = Array.isArray(message.content) ? message.content.find((item) => item && item.type === 'text') : null;
    if (part) return String(part.text || '');
  }
  return '';
}

function createSessionStore({ dir, now = Date.now, redact } = {}) {
  if (!dir) throw new HarnessError('NO_SESSION_DIR', 'createSessionStore needs a directory.');
  const scrub = typeof redact === 'function' ? redact : (text) => text;

  function fileFor(id) {
    if (typeof id !== 'string' || !SESSION_ID_RE.test(id)) {
      throw new HarnessError('BAD_SESSION_ID', 'A session id looks like 20260131-235959-ab12.');
    }
    return path.join(dir, `${id}.json`);
  }

  function ensureDir() {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  function create(meta = {}) {
    const stamp = new Date(now()).toISOString();
    let id = sessionId(now());
    // Two sessions started in the same second could draw the same 4 hex digits.
    while (fs.existsSync(path.join(dir, `${id}.json`))) id = sessionId(now());
    return {
      id,
      created: stamp,
      updated: stamp,
      cwd: meta.cwd || '',
      target: meta.target || 'local',
      model: meta.model || '',
      messages: [],
      todos: [],
      usage: { input_tokens: 0, output_tokens: 0, cached_tokens: 0, cache_write_tokens: 0, turns: 0 },
      cost_usd: 0,
    };
  }

  // Written to a temp file and renamed, so a crash mid-write never leaves half a session behind.
  function save(session) {
    const file = fileFor(session && session.id);
    session.updated = new Date(now()).toISOString();
    const record = {
      id: session.id,
      created: session.created,
      updated: session.updated,
      cwd: session.cwd || '',
      target: session.target || 'local',
      model: session.model || '',
      messages: (Array.isArray(session.messages) ? session.messages : []).map((message) => redactMessage(message, scrub)),
      todos: Array.isArray(session.todos) ? session.todos : [],
      usage: isPlainObject(session.usage) ? session.usage : {},
      cost_usd: Number(session.cost_usd) || 0,
    };
    ensureDir();
    const temp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(record, null, 1)}\n`, { mode: 0o600 });
    fs.renameSync(temp, file);
    return file;
  }

  function load(id) {
    const file = fileFor(id);
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (error) {
      throw new HarnessError('NO_SESSION', `There is no saved session with id ${id}. Use /resume to list sessions.`);
    }
    let record;
    try {
      record = JSON.parse(text);
    } catch (error) {
      throw new HarnessError('BAD_SESSION', `The session file for ${id} is not valid JSON.`);
    }
    if (!isPlainObject(record) || !Array.isArray(record.messages)) {
      throw new HarnessError('BAD_SESSION', `The session file for ${id} has no message list.`);
    }
    return {
      id,
      created: record.created || '',
      updated: record.updated || '',
      cwd: record.cwd || '',
      target: record.target || 'local',
      model: record.model || '',
      messages: record.messages,
      todos: Array.isArray(record.todos) ? record.todos : [],
      usage: isPlainObject(record.usage) ? record.usage : {},
      cost_usd: Number(record.cost_usd) || 0,
    };
  }

  // Summaries, newest first. Unreadable files are skipped: one corrupt session must not hide the others.
  function list() {
    let names;
    try {
      names = fs.readdirSync(dir);
    } catch (error) {
      return [];
    }
    const sessions = [];
    for (const name of names) {
      const id = name.endsWith('.json') ? name.slice(0, -5) : '';
      if (!SESSION_ID_RE.test(id)) continue;
      try {
        const session = load(id);
        sessions.push({
          id,
          created: session.created,
          updated: session.updated,
          cwd: session.cwd,
          target: session.target,
          model: session.model,
          messages: session.messages.length,
          cost_usd: session.cost_usd,
          title: firstUserText(session.messages).replace(/\s+/g, ' ').slice(0, 80),
        });
      } catch (error) {
        // Skipped.
      }
    }
    sessions.sort((a, b) => String(b.updated).localeCompare(String(a.updated)) || b.id.localeCompare(a.id));
    return sessions;
  }

  function latest() {
    const newest = list()[0];
    return newest ? load(newest.id) : null;
  }

  return { dir, create, save, load, list, latest };
}

// ---------------------------------------------------------------------------------------------
// Slash commands
// ---------------------------------------------------------------------------------------------

const HELP_TEXT = [
  'Commands:',
  '  /help               show this list',
  '  /compact            summarise the conversation to free context',
  '  /clear              forget the conversation (spend so far is kept)',
  '  /model [id]         show the model, or switch to <provider>/<model>',
  '  /cost               show tokens and spend for this session',
  '  /resume [id]        list saved sessions, or continue one',
  '  /mode [auto|ask|plan]  show or change the permission mode',
  '  /todos              show the agent\'s task list',
  '  /rollback [id]      undo the file changes of the last turn (or back to checkpoint <id>)',
  '  /selftest           check that each configured model can call tools',
  '  /exit               leave',
].join('\n');

function money(value) {
  return `$${(Number(value) || 0).toFixed(4)}`;
}

function done(output, extra = {}) {
  return { handled: true, output, ...extra };
}

function currentModelId(env) {
  const chain = env.agent && env.agent.chain;
  const spec = chain && typeof chain.current === 'function' ? chain.current() : null;
  return (spec && spec.id) || (env.session && env.session.model) || 'none';
}

async function compactCommand(env) {
  const outcome = await env.agent.compact({ force: true });
  if (outcome.method === 'none') return done('Nothing to compact yet.');
  return done(`Compacted (${outcome.method}): about ${outcome.before} -> ${outcome.after} tokens.`);
}

function clearCommand(env) {
  env.agent.clear();
  return done('Conversation cleared.');
}

async function modelCommand(env, argument) {
  if (!argument) {
    const configured = env.config && Array.isArray(env.config.all) ? env.config.all.map((spec) => spec.id) : [];
    const lines = [`Model: ${currentModelId(env)}`];
    if (configured.length > 0) lines.push(`Configured: ${configured.join(', ')}`);
    lines.push('Switch with /model <provider>/<model>.');
    return done(lines.join('\n'));
  }
  if (typeof env.setModel !== 'function') return done('Switching models is not available here.');
  const id = await env.setModel(argument);
  return done(`Model set to ${id || argument}.`);
}

function costCommand(env) {
  const usage = env.agent.usage;
  const cap = env.config && Number.isFinite(env.config.maxSpendUsd) ? ` of ${money(env.config.maxSpendUsd)} allowed` : '';
  return done([
    `Spend: ${money(env.agent.cost)}${cap}`,
    `Tokens: ${usage.input_tokens} in (${usage.cached_tokens} read from cache, ${Number(usage.cache_write_tokens) || 0} written to cache), ` +
    `${usage.output_tokens} out, ${usage.turns} model calls`,
  ].join('\n'));
}

async function resumeCommand(env, argument) {
  if (!env.store) return done('No session store is available.');
  if (!argument) {
    const sessions = env.store.list().slice(0, 10);
    if (sessions.length === 0) return done('No saved sessions.');
    const lines = sessions.map((session) => `  ${session.id}  ${money(session.cost_usd)}  ${session.title || '(empty)'}`);
    return done(['Saved sessions (newest first). Continue one with /resume <id>:', ...lines].join('\n'));
  }
  const session = argument === 'latest' ? env.store.latest() : env.store.load(argument);
  if (!session) return done('No saved sessions.');
  // The CLI swaps its own session and logger; without it, restoring the agent is all there is to do.
  if (typeof env.resume === 'function') await env.resume(session);
  else env.agent.restore(session.messages, { todos: session.todos, usage: session.usage, cost_usd: session.cost_usd });
  return done(`Resumed ${session.id} (${session.messages.length} messages, ${money(session.cost_usd)} spent).`);
}

function modeCommand(env, argument) {
  if (!env.permissions) return done('Permission modes are not available here.');
  if (!argument) return done(`Permission mode: ${env.permissions.mode}. Change with /mode auto|ask|plan.`);
  if (!PERMISSION_MODES.includes(argument)) return done(`Unknown mode "${argument}". Use auto, ask or plan.`);
  env.permissions.setMode(argument);
  return done(`Permission mode: ${argument}.`);
}

function todosCommand(env) {
  const todos = Array.isArray(env.agent.todos) ? env.agent.todos : [];
  if (todos.length === 0) return done('No todos.');
  const marks = { pending: '[ ]', in_progress: '[~]', completed: '[x]' };
  return done(todos.map((todo) => `${marks[todo.status] || '[ ]'} ${todo.content}`).join('\n'));
}

async function rollbackCommand(env, argument) {
  if (!env.checkpoint || typeof env.checkpoint.rollback !== 'function') return done('Checkpoints are not available here.');
  const outcome = await env.checkpoint.rollback(argument ? argument : undefined);
  // The files on disk no longer match what the read cache remembers.
  if (env.agent && env.agent.fileCache) env.agent.fileCache.reset();
  const lines = [`Rolled back to before checkpoint ${outcome.id}.`];
  if (outcome.restored.length > 0) lines.push(`Restored: ${outcome.restored.join(', ')}`);
  if (outcome.deleted.length > 0) lines.push(`Deleted: ${outcome.deleted.join(', ')}`);
  return done(lines.join('\n'));
}

async function selftestCommand(env) {
  if (typeof env.selfTest !== 'function') return done('The self-test is not available here.');
  const results = await env.selfTest();
  if (!Array.isArray(results) || results.length === 0) return done('No models are configured.');
  return done(results.map((result) => `${result.ok ? 'ok    ' : 'FAILED'} ${result.id} (${result.ms} ms) ${result.detail}`).join('\n'));
}

// Handles one line typed at the prompt. Lines that do not start with "/" are not commands
// ({ handled:false }) and go to the model. Never throws: a failing command reports its error as output.
async function runSlashCommand(line, env = {}) {
  const text = String(line == null ? '' : line).trim();
  if (!text.startsWith('/')) return { handled: false, output: '' };
  const space = text.search(/\s/);
  const command = (space === -1 ? text : text.slice(0, space)).toLowerCase();
  const argument = space === -1 ? '' : text.slice(space + 1).trim();
  try {
    switch (command) {
      case '/help': return done(HELP_TEXT);
      case '/compact': return await compactCommand(env);
      case '/clear': return clearCommand(env);
      case '/model': return await modelCommand(env, argument);
      case '/cost': return costCommand(env);
      case '/resume': return await resumeCommand(env, argument);
      case '/mode': return modeCommand(env, argument);
      case '/todos': return todosCommand(env);
      case '/rollback': return await rollbackCommand(env, argument);
      case '/selftest': return await selftestCommand(env);
      case '/exit':
      case '/quit': return done('', { exit: true });
      default: return done(`Unknown command ${command}. Type /help for the list.`);
    }
  } catch (error) {
    return done(`${command} failed: ${(error && error.message) || String(error)}`);
  }
}

module.exports = { createSessionStore, runSlashCommand, HELP_TEXT, SESSION_ID_RE };
