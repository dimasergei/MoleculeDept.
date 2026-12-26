#!/usr/bin/env node
'use strict';

// Studio CLI: `node cli/studio.js "task"` runs one task and exits; with no task on a terminal it opens
// an interactive prompt. Everything that touches the outside world comes in through `deps`, so the
// tests drive main() with a fake fetch, a temp home directory and in-memory streams.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');

const companion = path.join(__dirname, '..', 'companion');
const harnessUtil = require(path.join(companion, 'harness-util.cjs'));
const { HarnessError, loadConfig, createRedactor, createLogger } = harnessUtil;
const { createPermissions, createHooks } = require(path.join(companion, 'harness-permissions.cjs'));
const { createLocalTransport, createSshTransport, resolveSshKey } = require(path.join(companion, 'harness-transport.cjs'));
const { createCheckpointer } = require(path.join(companion, 'harness-tools-exec.cjs'));
const { createChain, selfTest } = require(path.join(companion, 'harness-providers.cjs'));
const { createMcpClient } = require(path.join(companion, 'harness-mcp.cjs'));
const { createRegistry } = require(path.join(companion, 'harness-tools.cjs'));
const { createAgent } = require(path.join(companion, 'harness-loop.cjs'));
const { createSessionStore, runSlashCommand } = require(path.join(companion, 'harness-session.cjs'));

const EXIT_OK = 0;
const EXIT_FAILED = 1;
const EXIT_USAGE = 2;
const EXIT_SELFTEST = 3;
const EXIT_INTERRUPTED = 130;

const USAGE = [
  'Usage: node cli/studio.js [options] ["task"]',
  '',
  'With a task: run it once and exit. Without a task on a terminal: interactive prompt (/help inside).',
  '',
  'Options:',
  '  --resume <id|latest>        continue a saved session',
  '  --target local|vps          where file and shell tools act (default local)',
  '  --cwd <dir>                 working directory; with --target vps a directory on the server,',
  '                              which must be an absolute path such as /srv/app',
  '  --model <provider/model>    override STUDIO_MODEL_MAIN',
  '  --permission auto|ask|plan  override STUDIO_PERMISSION_MODE',
  '  --max-turns <n>             override STUDIO_MAX_TURNS',
  '  --max-spend <usd>           override STUDIO_MAX_SPEND',
  '  --trust-project             trust this directory from now on (recorded in ~/.studio/trusted.json):',
  '                              apply its own hooks, MCP servers, provider overrides, ssh host and',
  '                              allow patterns, which are otherwise ignored with a warning',
  '  --selftest                  only check that each configured model can call tools, then exit',
  '  --no-selftest               skip the startup self-test',
  '  --json                      one-shot: print the final result as one JSON object on stdout',
  '  --help                      show this text',
  '',
  'Configuration is read from ~/.studio/.env, ./.env and the environment. See docs/studio-cli.md.',
].join('\n');

// ---------------------------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------------------------

const VALUE_FLAGS = {
  '--resume': 'resume',
  '--target': 'target',
  '--cwd': 'cwd',
  '--model': 'model',
  '--permission': 'permission',
  '--max-turns': 'maxTurns',
  '--max-spend': 'maxSpend',
};
const BOOLEAN_FLAGS = {
  '--selftest': ['selftest', true],
  '--no-selftest': ['selftest', false],
  '--json': ['json', true],
  '--trust-project': ['trustProject', true],
  '--help': ['help', true],
  '-h': ['help', true],
};

function parseArgs(argv) {
  const options = { selftest: undefined, json: false, help: false };
  const words = [];
  const list = Array.isArray(argv) ? argv.map(String) : [];
  for (let index = 0; index < list.length; index += 1) {
    const word = list[index];
    if (word === '--') {
      words.push(...list.slice(index + 1));
      break;
    }
    const equals = word.startsWith('--') ? word.indexOf('=') : -1;
    const flag = equals === -1 ? word : word.slice(0, equals);
    if (VALUE_FLAGS[flag]) {
      const value = equals === -1 ? list[index + 1] : word.slice(equals + 1);
      if (value === undefined || value === '') return { error: `${flag} needs a value.` };
      if (equals === -1) index += 1;
      options[VALUE_FLAGS[flag]] = value;
    } else if (BOOLEAN_FLAGS[flag] && equals === -1) {
      options[BOOLEAN_FLAGS[flag][0]] = BOOLEAN_FLAGS[flag][1];
    } else if (word.startsWith('-') && word.length > 1) {
      return { error: `Unknown option ${flag}.` };
    } else {
      words.push(word);
    }
  }
  if (options.target !== undefined && !['local', 'vps'].includes(options.target)) {
    return { error: '--target must be local or vps.' };
  }
  if (options.permission !== undefined && !['auto', 'ask', 'plan'].includes(options.permission)) {
    return { error: '--permission must be auto, ask or plan.' };
  }
  if (options.maxTurns !== undefined && !/^[1-9]\d*$/.test(options.maxTurns)) {
    return { error: '--max-turns must be a positive whole number.' };
  }
  if (options.maxSpend !== undefined && !/^\d+(\.\d+)?$/.test(options.maxSpend)) {
    return { error: '--max-spend must be a number of US dollars, for example 2.50.' };
  }
  return { options, task: words.join(' ').trim() };
}

// ---------------------------------------------------------------------------------------------
// Runtime assembly
// ---------------------------------------------------------------------------------------------

// Flags are applied as environment overrides so they go through exactly the same validation as the
// variables they replace.
function envWithFlags(env, options) {
  const merged = { ...env };
  if (options.model) merged.STUDIO_MODEL_MAIN = options.model;
  if (options.permission) merged.STUDIO_PERMISSION_MODE = options.permission;
  if (options.maxTurns) merged.STUDIO_MAX_TURNS = String(options.maxTurns);
  if (options.maxSpend) merged.STUDIO_MAX_SPEND = String(options.maxSpend);
  return merged;
}

function distinctSpecs(specs) {
  const seen = new Set();
  return specs.filter((spec) => {
    if (!spec || seen.has(spec.id)) return false;
    seen.add(spec.id);
    return true;
  });
}

function resolveWorkingDirectory(options, baseCwd) {
  const cwd = path.resolve(baseCwd, options.cwd || '.');
  let stats = null;
  try {
    stats = fs.statSync(cwd);
  } catch (error) {
    stats = null;
  }
  if (!stats || !stats.isDirectory()) throw new HarnessError('BAD_CWD', `--cwd ${cwd} is not a directory.`);
  return cwd;
}

// With --target vps, --cwd is a directory on the server. This process cannot know the server's home
// directory, so "app" or "~/app" has no meaning here; only an absolute path does. Returns '' when no
// directory was given (the session then starts in the ssh login directory).
function resolveServerDirectory(options) {
  const cwd = options.cwd === undefined || options.cwd === null ? '' : String(options.cwd).trim();
  if (cwd === '') return '';
  if (!cwd.startsWith('/')) {
    throw new HarnessError(
      'BAD_CWD',
      `--cwd ${JSON.stringify(cwd)} cannot be used with --target vps: the server directory must be absolute, ` +
      'for example --cwd /srv/app. A relative or ~/ path cannot be resolved from this machine.'
    );
  }
  return cwd;
}

// Where a tool call that needs approval will act, for the approval question: the machine and the directory.
// `session` is { target, host, cwd } of this run; `request` is what the permission layer passes to the prompt.
function describeWhere(request, session) {
  const toolName = request && request.tool ? String(request.tool.name || '') : '';
  // ssh_exec always runs on the configured server, in its login directory, whatever the session target.
  if (toolName === 'ssh_exec') return { target: `ssh ${session.host}`, cwd: '~ (ssh login directory)' };
  const target = session.target === 'vps' ? `ssh ${session.host}` : 'local';
  const base = session.cwd || (session.target === 'vps' ? '~ (ssh login directory)' : '');
  const asked = request && typeof request.cwd === 'string' ? request.cwd : '';
  if (asked === '') return { target, cwd: base };
  if (asked.startsWith('/') || asked.startsWith('~') || !session.cwd) return { target, cwd: asked };
  return { target, cwd: path.posix.join(session.cwd, asked) };
}

async function buildRuntime(options = {}, deps = {}) {
  const baseEnv = deps.env || process.env;
  const homeDir = deps.homeDir || os.homedir();
  const now = deps.now || Date.now;
  const baseCwd = deps.cwd || process.cwd();
  const target = options.target || 'local';
  // With --target vps the --cwd flag names a directory on the server; configuration is still local.
  const serverCwd = target === 'vps' ? resolveServerDirectory(options) : '';
  const localCwd = target === 'vps' ? baseCwd : resolveWorkingDirectory(options, baseCwd);
  const sessionCwd = target === 'vps' ? serverCwd : localCwd;
  const env = envWithFlags(baseEnv, options);

  // Trust is recorded before the configuration is read, so this very run already applies the project's
  // own hooks, MCP servers, provider overrides, ssh host and allow patterns.
  const notices = [];
  if (options.trustProject) {
    const recorded = harnessUtil.trustProject({ cwd: localCwd, homeDir });
    notices.push(
      `${recorded.directory} is ${recorded.added ? 'now' : 'already'} a trusted project (${recorded.file}): ` +
      'its own hooks, MCP servers, provider overrides, ssh host and allow patterns are applied.'
    );
  }

  const config = loadConfig({ cwd: localCwd, env, homeDir });
  if (!config.models.main) {
    throw new HarnessError(
      'NO_MODEL',
      'No model is configured. Set STUDIO_MODEL_MAIN=<provider>/<model> (and the provider API key) in ~/.studio/.env.'
    );
  }
  // Includes everything loadConfig left out of an untrusted project's own configuration.
  const warnings = Array.isArray(config.warnings) ? config.warnings.slice() : [];
  const redactor = createRedactor({ secrets: config.envSecrets });

  const store = createSessionStore({ dir: path.join(config.home, 'sessions'), now, redact: redactor });
  let resumed = null;
  if (options.resume) {
    resumed = options.resume === 'latest' ? store.latest() : store.load(options.resume);
    if (!resumed) throw new HarnessError('NO_SESSION', 'There is no saved session to resume.');
  }
  const runtime = {
    config,
    redactor,
    store,
    warnings,
    notices,
    target,
    session: resumed || store.create({ cwd: sessionCwd, target, model: config.models.main.id }),
  };
  const logger = createLogger({ dir: path.join(config.home, 'logs'), sessionId: runtime.session.id, redact: redactor, now });

  let sshKey = null;
  let transport;
  if (target === 'vps') {
    sshKey = resolveSshKey({ env: { VPS_SSH_KEY: config.ssh.key }, homeDir });
    transport = createSshTransport({ host: config.ssh.host, keyPath: sshKey.keyPath, cwd: serverCwd, env: baseEnv, spawnImpl: deps.spawnImpl });
  } else {
    transport = createLocalTransport({ cwd: localCwd, env: baseEnv, spawnImpl: deps.spawnImpl });
  }
  const checkpoint = createCheckpointer({ transport, sessionId: runtime.session.id, homeDir, now });

  let mcp = null;
  if (Object.keys(config.mcpServers || {}).length > 0) {
    mcp = createMcpClient({ servers: config.mcpServers, spawnImpl: deps.spawnImpl, fetchImpl: deps.fetchImpl, logger, env: baseEnv });
    const outcome = await mcp.connect();
    for (const failure of outcome.failed) warnings.push(`MCP server "${failure.name}" is unavailable: ${redactor(String(failure.error))}`);
  }

  const providerDeps = { fetchImpl: deps.fetchImpl, sleep: deps.sleep, now: deps.now };
  function chainStartingWith(first) {
    return createChain(distinctSpecs([first, config.models.main, ...config.fallbacks]), providerDeps);
  }

  const interactive = typeof deps.prompt === 'function' || options.interactive === true;
  // Every approval question is told where the call will act, so the user never approves a command
  // believing it runs on this machine when it runs on the server (or the other way round).
  const askUser = deps.prompt || options.prompt;
  const whereSession = { target, host: config.ssh.host, cwd: sessionCwd };
  const permissions = createPermissions({
    mode: config.permissionMode,
    allow: config.allow,
    prompt: typeof askUser === 'function' ? (request) => askUser({ ...request, where: describeWhere(request, whereSession) }) : undefined,
    interactive,
  });
  const hooks = createHooks({ hooks: config.hooks, spawnImpl: deps.spawnImpl, cwd: localCwd, env: baseEnv });

  function saveSession() {
    const session = runtime.session;
    session.messages = runtime.agent.messages;
    session.todos = runtime.agent.todos;
    session.usage = runtime.agent.usage;
    session.cost_usd = runtime.agent.cost;
    const spec = runtime.agent.chain.current();
    if (spec) session.model = spec.id;
    try {
      store.save(session);
    } catch (error) {
      // A full disk must not end the conversation; say so once and keep going.
      if (!runtime.saveFailed) logger.log('notice', { message: `Could not save the session: ${error.message}` });
      runtime.saveFailed = true;
    }
  }

  const agent = createAgent({
    config,
    chain: chainStartingWith(config.models.main),
    subagentChain: chainStartingWith(config.models.subagent || config.models.main),
    compactChain: chainStartingWith(config.models.compact || config.models.main),
    registryFor: (ctx) => createRegistry(ctx),
    permissions,
    hooks,
    logger,
    redactor,
    transport,
    checkpoint,
    mcp,
    cwd: sessionCwd,
    target,
    deps: { env: baseEnv, fetchImpl: deps.fetchImpl, spawnImpl: deps.spawnImpl, homeDir, now, sleep: deps.sleep },
    onEvent: (event) => {
      if (typeof options.onEvent === 'function') options.onEvent(event);
      // Saving after every turn means a crash or a closed terminal loses at most the turn in flight.
      if (event.type === 'turn' && !event.subagent) saveSession();
    },
  });
  if (resumed) {
    agent.restore(resumed.messages, { todos: resumed.todos, usage: resumed.usage, cost_usd: resumed.cost_usd });
  }

  // Re-reads the configuration with a different main model, so provider presets, keys and per-model
  // metadata are resolved exactly as they are at startup.
  function setModel(id) {
    const next = loadConfig({ cwd: localCwd, env: { ...env, STUDIO_MODEL_MAIN: String(id) }, homeDir });
    config.models.main = next.models.main;
    if (!config.all.some((spec) => spec.id === next.models.main.id)) config.all.push(next.models.main);
    agent.setChain(chainStartingWith(next.models.main));
    logger.log('model_change', { model: next.models.main.id });
    return next.models.main.id;
  }

  async function runSelfTest() {
    const specs = distinctSpecs([config.models.main, config.models.subagent, config.models.compact, ...config.fallbacks, ...config.all]);
    const results = await Promise.all(specs.map((spec) => selfTest(spec, providerDeps)));
    for (const result of results) logger.log('selftest', result);
    return results;
  }

  function resume(session) {
    runtime.session = session;
    agent.restore(session.messages, { todos: session.todos, usage: session.usage, cost_usd: session.cost_usd });
    logger.log('resume', { resumed: session.id });
  }

  async function close() {
    try {
      if (mcp) await mcp.close();
    } catch (error) {
      // Shutting down regardless.
    }
    try {
      await transport.close();
    } catch (error) {
      // Shutting down regardless.
    }
    if (sshKey) sshKey.cleanup();
  }

  return Object.assign(runtime, {
    agent,
    logger,
    transport,
    checkpoint,
    permissions,
    hooks,
    mcp,
    saveSession,
    setModel,
    selfTest: runSelfTest,
    resume,
    close,
  });
}

// ---------------------------------------------------------------------------------------------
// Terminal output and input
// ---------------------------------------------------------------------------------------------

function money(value) {
  return `$${(Number(value) || 0).toFixed(4)}`;
}

function compactArgs(args) {
  let text;
  try {
    text = JSON.stringify(args);
  } catch (error) {
    text = '';
  }
  if (!text || text === '{}') return '';
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

// " (N cached, M cache-written)" for a usage line; '' when the provider cache was not involved.
function cacheNote(event) {
  const parts = [];
  if (event.cached_tokens > 0) parts.push(`${event.cached_tokens} cached`);
  if (event.cache_write_tokens > 0) parts.push(`${event.cache_write_tokens} cache-written`);
  return parts.length > 0 ? ` (${parts.join(', ')})` : '';
}

// Model text goes to stdout; everything else (tool activity, usage, notices) goes to stderr, so
// `studio "task" > answer.txt` captures only the answer.
function createPrinter({ stdout, stderr, json }) {
  let midLine = false;

  function activity(line) {
    if (midLine) {
      stdout.write('\n');
      midLine = false;
    }
    stderr.write(`${line}\n`);
  }

  function onEvent(event) {
    const indent = event.subagent ? `  [${event.subagent}] ` : '';
    switch (event.type) {
      case 'text':
        // A subagent's prose is returned to the parent as a summary, not shown as the answer.
        if (event.subagent || json || !event.delta) return;
        stdout.write(event.delta);
        midLine = !event.delta.endsWith('\n');
        return;
      case 'tool_start':
        activity(`${indent}> ${event.name} ${compactArgs(event.args)}`.trimEnd());
        return;
      case 'tool_end':
        activity(`${indent}  ${event.is_error ? `failed: ${event.summary}` : 'ok'} (${event.ms} ms)`);
        return;
      case 'usage':
        activity(`${indent}[turn ${event.turn}: ${event.model}, ${event.input_tokens} in${cacheNote(event)} / ${event.output_tokens} out, ${money(event.cost_usd)}, total ${money(event.total_cost_usd)}]`);
        return;
      case 'compaction':
        activity(`${indent}[context compacted (${event.method}): about ${event.before} -> ${event.after} tokens]`);
        return;
      case 'fallback':
        activity(`${indent}[model fallback: ${event.from} -> ${event.to}: ${event.reason}]`);
        return;
      case 'notice':
        activity(`${indent}note: ${event.message}`);
        return;
      default:
    }
  }

  function endLine() {
    if (midLine) stdout.write('\n');
    midLine = false;
  }

  return { onEvent, activity, endLine };
}

// One readline interface shared by the prompt and the permission questions. Lines are queued, because
// readline drops a line that arrives while nobody is asking.
// On a terminal readline takes Ctrl+C for itself (the process gets no SIGINT) and, with nobody listening,
// answers it by closing; `onInterrupt` is what makes Ctrl+C reach the mode that is running.
function createLineReader({ input, output, terminal, onInterrupt }) {
  const rl = readline.createInterface({ input, output: terminal ? output : undefined, terminal: Boolean(terminal) });
  if (typeof onInterrupt === 'function') rl.on('SIGINT', onInterrupt);
  const lines = [];
  const waiters = [];
  let closed = false;
  rl.on('line', (line) => {
    const waiter = waiters.shift();
    if (waiter) waiter(line);
    else lines.push(line);
  });
  rl.on('close', () => {
    closed = true;
    while (waiters.length > 0) waiters.shift()(null);
  });

  // `fresh` discards type-ahead: an approval must be typed after the question was shown.
  function next(promptText, { fresh = false } = {}) {
    if (fresh) lines.length = 0;
    if (lines.length > 0) return Promise.resolve(lines.shift());
    if (closed) return Promise.resolve(null);
    if (terminal) {
      rl.setPrompt(promptText || '');
      rl.prompt();
    }
    return new Promise((resolve) => waiters.push(resolve));
  }

  // Answers every question still waiting with null. Without this, a question abandoned by Ctrl+C would
  // swallow the next line the user types.
  function cancel() {
    while (waiters.length > 0) waiters.shift()(null);
  }

  return { next, cancel, close: () => rl.close() };
}

// Shows what is about to happen and where: the tool, the machine it acts on (local or the ssh host), the
// directory, and then the command or the diff.
function createApprovalPrompt({ reader, printer }) {
  return async function approve({ tool, summary, diff, command, where }) {
    printer.activity('');
    printer.activity(`Permission needed: ${tool.name}`);
    if (where && where.target) printer.activity(`  target: ${where.target}`);
    if (where && where.cwd) printer.activity(`  cwd:    ${where.cwd}`);
    if (command) printer.activity(`  $ ${command}`);
    if (summary) printer.activity(`  ${summary}`);
    if (diff) printer.activity(diff.trimEnd());
    printer.activity('Allow? [y]es / [n]o / [a]lways for this session');
    // null means the question was cancelled (Ctrl+C) or stdin closed: that is a "no", never an "always".
    const answer = String((await reader().next('allow? ', { fresh: true })) || '').trim().toLowerCase();
    if (answer === 'a' || answer === 'always') return 'always';
    if (answer === 'y' || answer === 'yes') return 'allow';
    return 'deny';
  };
}

function readAll(stream) {
  return new Promise((resolve) => {
    let text = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => { text += chunk; });
    stream.on('end', () => resolve(text));
    stream.on('error', () => resolve(text));
  });
}

// ---------------------------------------------------------------------------------------------
// Modes
// ---------------------------------------------------------------------------------------------

async function printSelfTest(runtime, stderr) {
  const results = await runtime.selfTest();
  for (const result of results) {
    stderr.write(`selftest ${result.id}: ${result.ok ? 'pass' : 'FAIL'} (${result.ms} ms) ${runtime.redactor(String(result.detail || ''))}\n`);
  }
  return results;
}

function exitCodeFor(result) {
  if (result.stopped === 'done') return EXIT_OK;
  return result.stopped === 'interrupted' ? EXIT_INTERRUPTED : EXIT_FAILED;
}

async function runOnce(runtime, task, io) {
  const controller = new AbortController();
  let interrupts = 0;
  const onSigint = () => {
    interrupts += 1;
    // The first Ctrl+C stops the run cleanly; a second one means "now".
    if (interrupts > 1) io.exit(EXIT_INTERRUPTED);
    controller.abort();
    io.cancelQuestions();
  };
  io.signals.on('SIGINT', onSigint);
  // Once an approval question has opened the line reader, Ctrl+C arrives through it instead.
  io.onInterrupt = onSigint;
  let result;
  try {
    result = await runtime.agent.run(task, { signal: controller.signal });
  } finally {
    io.signals.removeListener('SIGINT', onSigint);
    io.onInterrupt = null;
  }
  runtime.saveSession();
  io.printer.endLine();
  if (io.json) {
    io.stdout.write(`${JSON.stringify({ ...result, session: runtime.session.id })}\n`);
  }
  if (result.stopped !== 'done') io.stderr.write(`stopped (${result.stopped}): ${result.detail}\n`);
  io.stderr.write(`[session ${runtime.session.id}: ${result.turns} model calls, ${money(runtime.agent.cost)}]\n`);
  return exitCodeFor(result);
}

async function repl(runtime, io) {
  const reader = io.reader();
  const spec = runtime.agent.chain.current();
  io.stderr.write(
    `studio: model ${spec ? spec.id : 'none'}, mode ${runtime.permissions.mode}, target ${runtime.target}, ` +
    `session ${runtime.session.id}. Type /help for commands.\n`
  );
  let controller = null;
  let idleInterrupts = 0;
  const onSigint = () => {
    if (controller) {
      controller.abort();
      // An approval question that is still open belongs to the run that was just stopped.
      io.cancelQuestions();
      return;
    }
    idleInterrupts += 1;
    if (idleInterrupts >= 2) reader.close();
    else io.stderr.write('(press Ctrl+C again to exit)\n');
  };
  io.onInterrupt = onSigint;
  io.signals.on('SIGINT', onSigint);
  const commandEnv = {
    agent: runtime.agent,
    config: runtime.config,
    store: runtime.store,
    permissions: runtime.permissions,
    checkpoint: runtime.checkpoint,
    setModel: runtime.setModel,
    selfTest: runtime.selfTest,
    resume: runtime.resume,
    get session() {
      return runtime.session;
    },
  };
  try {
    for (;;) {
      const line = await reader.next('> ');
      if (line === null) break;
      if (line.trim() === '') continue;
      idleInterrupts = 0;
      const command = await runSlashCommand(line, commandEnv);
      if (command.handled) {
        if (command.output) io.stdout.write(`${runtime.redactor(command.output)}\n`);
        if (command.exit) break;
        runtime.saveSession();
        continue;
      }
      controller = new AbortController();
      const result = await runtime.agent.run(line, { signal: controller.signal });
      controller = null;
      io.printer.endLine();
      if (result.stopped !== 'done') io.stderr.write(`stopped (${result.stopped}): ${result.detail}\n`);
      runtime.saveSession();
    }
  } finally {
    io.signals.removeListener('SIGINT', onSigint);
    io.onInterrupt = null;
  }
  return EXIT_OK;
}

// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------

async function main(argv, deps = {}) {
  const stdout = deps.stdout || process.stdout;
  const stderr = deps.stderr || process.stderr;
  const stdin = deps.stdin || process.stdin;
  const getuid = deps.getuid || (typeof process.getuid === 'function' ? () => process.getuid() : () => -1);

  // An agent that runs model-chosen commands must never hold root. There is deliberately no override.
  if (getuid() === 0) {
    stderr.write('studio: refusing to run as root. Run it as an ordinary user.\n');
    return EXIT_FAILED;
  }

  const parsed = parseArgs(argv);
  if (parsed.error) {
    stderr.write(`studio: ${parsed.error}\n\n${USAGE}\n`);
    return EXIT_USAGE;
  }
  const { options } = parsed;
  if (options.help) {
    stdout.write(`${USAGE}\n`);
    return EXIT_OK;
  }

  const isTTY = deps.isTTY !== undefined ? Boolean(deps.isTTY) : Boolean(stdin.isTTY && stdout.isTTY);
  let task = parsed.task;
  const selfTestOnly = options.selftest === true && !task;
  if (!task && !isTTY && !selfTestOnly) {
    task = (await readAll(stdin)).trim();
    if (!task) {
      stderr.write(`studio: no task given.\n\n${USAGE}\n`);
      return EXIT_USAGE;
    }
  }

  const printer = createPrinter({ stdout, stderr, json: options.json });
  let lineReader = null;
  const io = {
    stdout,
    stderr,
    printer,
    json: options.json,
    signals: deps.signals || process,
    exit: deps.exit || ((code) => process.exit(code)),
    // The Ctrl+C handler of the mode that is running (one-shot or prompt); set by that mode.
    onInterrupt: null,
    // Created on first use: a one-shot run that never asks for approval must not hold stdin open.
    reader: () => {
      if (!lineReader) {
        lineReader = createLineReader({
          input: stdin,
          output: stdout,
          terminal: stdin.isTTY === true,
          onInterrupt: () => {
            if (typeof io.onInterrupt === 'function') io.onInterrupt();
          },
        });
      }
      return lineReader;
    },
    cancelQuestions: () => {
      if (lineReader) lineReader.cancel();
    },
  };

  let runtime;
  try {
    runtime = await buildRuntime(
      {
        ...options,
        onEvent: printer.onEvent,
        interactive: isTTY,
        prompt: createApprovalPrompt({ reader: io.reader, printer }),
      },
      deps
    );
  } catch (error) {
    stderr.write(`studio: ${(error && error.message) || String(error)}\n`);
    return EXIT_USAGE;
  }

  try {
    // Printed before anything runs, so the user sees what was left out of an untrusted project's
    // configuration (and what --trust-project switched on) before the first tool call.
    for (const notice of runtime.notices) stderr.write(`studio: ${notice}\n`);
    for (const warning of runtime.warnings) stderr.write(`warning: ${warning}\n`);
    if (options.selftest !== false) {
      const results = await printSelfTest(runtime, stderr);
      if (selfTestOnly) return results.every((result) => result.ok) ? EXIT_OK : EXIT_SELFTEST;
      const mainId = runtime.config.models.main.id;
      const mainResult = results.find((result) => result.id === mainId);
      if (mainResult && !mainResult.ok) {
        if (task) {
          stderr.write(
            `studio: the main model ${mainId} failed its tool-calling self-test, so the task was not started. ` +
            'Check the model name and API key, or pass --no-selftest to try anyway.\n'
          );
          return EXIT_SELFTEST;
        }
        stderr.write(`warning: the main model ${mainId} failed its self-test; switch with /model <provider>/<model>.\n`);
      }
    }
    if (task) return await runOnce(runtime, task, io);
    return await repl(runtime, io);
  } catch (error) {
    stderr.write(`studio: ${runtime.redactor((error && error.message) || String(error))}\n`);
    return EXIT_FAILED;
  } finally {
    if (lineReader) lineReader.close();
    await runtime.close();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
      // Idle keep-alive sockets would hold the process open for seconds; leave once stdout has drained.
      process.stdout.write('', () => process.exit(code));
    },
    (error) => {
      process.stderr.write(`studio: ${(error && error.message) || String(error)}\n`);
      process.exitCode = EXIT_FAILED;
    }
  );
}

module.exports = { main, buildRuntime, parseArgs, describeWhere, USAGE };
