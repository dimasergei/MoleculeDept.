'use strict';

// Command tools for the Studio harness: ssh_exec, shell (foreground and background), git,
// checkpoints (undo for file writes) and test/lint discovery.

const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');

const { HarnessError } = require('./harness-util.cjs');
const { quote, buildSshArgv, resolveSshKey, runProcess } = require('./harness-transport.cjs');

const SSH_TIMEOUT_MS = 120000;
const SHELL_MAX_TIMEOUT_MS = 600000;
const PROJECT_TIMEOUT_MS = 600000;
const OUTPUT_CAP = 20000;
const PROTECTED_BRANCHES = new Set(['main', 'master']);

function requireCommand(value, tool) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new HarnessError('BAD_ARGS', `${tool} needs a non-empty string "command".`);
  }
  return value;
}

function clampTimeout(value, fallback, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.min(Math.floor(number), max);
}

// ---------------------------------------------------------------------------------------------
// ssh_exec
// ---------------------------------------------------------------------------------------------

/**
 * Everything ssh_exec settles before it connects: the checks on the command and the host, the key
 * and the argv. sshExec runs what this returns and sshExecPlan shows it, so the two cannot differ.
 * With `write: false` a key given as content is not written to disk (see resolveSshKey).
 * The caller must call `key.cleanup()` when it is done.
 */
function sshInvocation({ command, config, deps = {} }, { write = true } = {}) {
  requireCommand(command, 'ssh_exec');
  // ssh reads a word that starts with "-" as one of ITS options, which would act on this machine.
  // buildSshArgv ends option parsing with "--"; refusing these outright keeps the intent obvious.
  if (command.trimStart().startsWith('-')) {
    throw new HarnessError('BAD_ARGS', 'ssh_exec "command" must not start with "-": it would be read as an ssh option, not as a command for the server.');
  }
  const ssh = (config && config.ssh) || {};
  if (!ssh.host) {
    throw new HarnessError('NO_SSH_HOST', 'No ssh host is configured. Set STUDIO_SSH_HOST (for example user@host).');
  }
  if (String(ssh.host).startsWith('-')) {
    throw new HarnessError('BAD_SSH_HOST', 'STUDIO_SSH_HOST must look like user@host and must not start with "-".');
  }
  const env = deps.env || process.env;
  const key = resolveSshKey({
    env: { VPS_SSH_KEY: ssh.key || env.VPS_SSH_KEY },
    homeDir: deps.homeDir || os.homedir(),
    write,
  });
  try {
    return { ssh, env, key, argv: buildSshArgv({ host: ssh.host, keyPath: key.keyPath, command }) };
  } catch (error) {
    key.cleanup(); // a key written from env content must not linger on disk
    throw error;
  }
}

/**
 * Run one command on the configured VPS. Exported so companion.cjs shares the exact argv,
 * timeout and output cap with the tool the model calls.
 */
async function sshExec({ command, timeoutMs, signal, config, deps = {} }) {
  const { ssh, env, key, argv } = sshInvocation({ command, config, deps });
  try {
    const result = await runProcess('ssh', argv, {
      env,
      timeoutMs: clampTimeout(timeoutMs, clampTimeout(ssh.timeoutMs, SSH_TIMEOUT_MS, SSH_TIMEOUT_MS), SSH_TIMEOUT_MS),
      signal,
      cap: OUTPUT_CAP,
      spawnImpl: deps.spawnImpl,
    });
    return {
      exit_code: result.exit_code,
      stdout: result.stdout,
      stderr: result.stderr,
      timed_out: result.timed_out,
    };
  } finally {
    key.cleanup(); // a key written from env content must not linger on disk
  }
}

/**
 * What sshExec would start, with nothing started and nothing written: one command as an argv whose
 * first word is the program. The paired companion shows this to the owner before the command runs,
 * and compares it again just before running. Every refusal sshExec makes is made here, in the same words.
 */
function sshExecPlan({ command, config, deps = {} }) {
  const { argv } = sshInvocation({ command, config, deps }, { write: false });
  return { commands: [{ argv: ['ssh', ...argv] }] };
}

// ---------------------------------------------------------------------------------------------
// Checkpoints
// ---------------------------------------------------------------------------------------------

/** A session id becomes one directory name: nothing in it may climb out of the checkpoint root. */
function checkpointDirName(sessionId) {
  const name = String(sessionId || 'session').replace(/[^A-Za-z0-9._-]/g, '_');
  return name === '.' || name === '..' ? 'session' : name;
}

/**
 * Remembers what files looked like before the agent wrote to them, one checkpoint per turn,
 * so a turn's writes can be undone without git. The index lives in memory for the session.
 *
 * The copies are raw file contents (an edited .env is copied in clear), so they are stored
 * privately: directories 0700 and files 0600, under ~/.studio/checkpoints of the account that
 * owns the files. That is the local home for a local session and the SERVER account's home for
 * an ssh session; a shared directory such as /tmp is never used.
 */
function createCheckpointer({ transport, sessionId, dir, homeDir, limit, remove, nextId, now = Date.now } = {}) {
  const sessionName = checkpointDirName(sessionId);

  /**
   * Delete a file, or a directory with everything in it. A caller on a machine without a POSIX shell
   * (the paired companion on Windows) passes its own `remove`; otherwise the transport's shell does it.
   */
  async function removePath(target, { recursive = false } = {}) {
    if (typeof remove === 'function') return remove(target, { recursive });
    const result = await transport.exec(`rm ${recursive ? '-rf' : '-f'} -- ${quote(target)}`, { timeoutMs: 30000 });
    if (result.exit_code !== 0) throw new Error(String(result.stderr).trim() || `rm exited with code ${result.exit_code}`);
    return undefined;
  }
  /** The stored copies of one checkpoint are of no use once it is gone. Failing to delete them never stops the caller. */
  async function dropCopies(checkpoint) {
    if (![...checkpoint.files.values()].some((entry) => entry.blob)) return;
    try {
      await removePath(`${await sessionDirectory()}/${checkpoint.id}`, { recursive: true });
    } catch {
      // The copy stays on disk until the session's directory is removed.
    }
  }
  const checkpoints = [];
  let counter = 0;
  let opened = false;
  let current = null;
  let rootLookup = null;

  /**
   * Ids count up from 1. A process that outlives its sessions (the paired companion) hands them out itself
   * through `nextId`, so that an id is never given to two different checkpoints.
   */
  function takeId() {
    if (typeof nextId === 'function') return nextId();
    counter += 1;
    return counter;
  }

  async function findRoot() {
    if (dir) return dir;
    if (transport.kind !== 'ssh') return path.join(homeDir || os.homedir(), '.studio', 'checkpoints');
    // Only the server knows its home directory.
    const result = await transport.exec('printf %s "$HOME"', { timeoutMs: 30000 });
    const home = String(result.stdout || '');
    if (result.exit_code !== 0 || !home.startsWith('/') || home.includes('\n')) {
      throw new HarnessError('CHECKPOINT_FAILED', `Could not find the home directory on the server for checkpoints: ${String(result.stderr || '').trim() || `exit code ${result.exit_code}`}. Nothing was written.`);
    }
    return `${home.replace(/\/+$/, '')}/.studio/checkpoints`;
  }

  /** The directory holding this session's checkpoints; looked up once, retried after a failure. */
  function sessionDirectory() {
    if (!rootLookup) {
      rootLookup = findRoot().then((root) => `${root}/${sessionName}`);
      rootLookup.catch(() => { rootLookup = null; });
    }
    return rootLookup;
  }

  function beginTurn() {
    // The next write opens a fresh checkpoint; turns that write nothing leave no checkpoint.
    current = null;
  }

  async function before(target) {
    const file = transport.resolve(target);
    if (!current) {
      // Cut before the new one is added, never after: the write this checkpoint is for may still fail,
      // and a write that did not happen must not cost an older checkpoint. written() cuts after it.
      await dropOldest();
      current = { id: takeId(), created: now(), files: new Map() };
      checkpoints.push(current);
      opened = true;
    }
    // Only the FIRST state seen in a turn is the one to go back to.
    if (current.files.has(file)) return;
    const info = await transport.stat(file);
    if (!info) {
      current.files.set(file, { existed: false, blob: null });
      return;
    }
    if (info.type !== 'file') return; // directories are never overwritten by the file tools
    const blob = `${await sessionDirectory()}/${current.id}/${current.files.size}.blob`;
    const content = await transport.readFile(file);
    await transport.writeFile(blob, content, { private: true });
    // `was` is what the file held when the copy was taken; changed() compares it with what the last write left.
    current.files.set(file, { existed: true, blob, was: createHash('sha256').update(content).digest('hex') });
  }

  /**
   * A long-lived process (the paired companion) sets `limit`: only that many checkpoints are kept, and
   * the copies of older ones are deleted. Failing to delete a copy never stops a write.
   */
  async function dropOldest() {
    if (!Number.isSafeInteger(limit) || limit < 1) return;
    while (checkpoints.length > limit) await dropCopies(checkpoints.shift());
  }

  /** The id of the checkpoint opened since the last beginTurn(), or null when nothing was written yet. */
  function currentId() {
    return current ? current.id : null;
  }

  /**
   * The write the open checkpoint was taken for has happened. `sha256` is what it left in `target`, so a
   * later rollback can tell whether something else changed the file since. Only now is the list cut to
   * its limit.
   */
  async function written(target, sha256) {
    if (current && typeof target === 'string' && typeof sha256 === 'string') {
      const entry = current.files.get(transport.resolve(target));
      if (entry) entry.left = sha256;
    }
    await dropOldest();
  }

  /**
   * For a rollback to `id` (the newest checkpoint when omitted): each file it would put back, with the
   * sha256 this session's last write left in it, or null when that was not recorded.
   */
  function left(id) {
    const files = new Map();
    let index = checkpoints.length - 1;
    if (id !== undefined && id !== null) index = checkpoints.findIndex((checkpoint) => checkpoint.id === Number(id));
    if (index < 0) return files;
    // Oldest first, so the newest write of a file is the one that stays.
    for (const checkpoint of checkpoints.slice(index)) {
      for (const [file, entry] of checkpoint.files) files.set(file, entry.left || null);
    }
    return files;
  }

  /**
   * For a rollback to `id` (the newest checkpoint when omitted): the files that something else changed
   * BETWEEN two of this session's own writes. What one write left is then not what the next copy found,
   * and going back past both would erase that change. A file that was missing in between is not listed.
   */
  function changedBetween(id) {
    const changed = new Set();
    let index = checkpoints.length - 1;
    if (id !== undefined && id !== null) index = checkpoints.findIndex((checkpoint) => checkpoint.id === Number(id));
    if (index < 0) return [];
    const last = new Map();
    for (const checkpoint of checkpoints.slice(index)) {
      for (const [file, entry] of checkpoint.files) {
        const before = last.get(file);
        if (typeof before === 'string' && typeof entry.was === 'string' && before !== entry.was) changed.add(file);
        last.set(file, entry.left || null);
      }
    }
    return [...changed];
  }

  /**
   * Forget the checkpoint opened since the last beginTurn(): the write it was taken for did not happen,
   * so there is nothing to go back to. Without this, a later rollback would "undo" a write that never was.
   */
  async function discard() {
    if (!current) return;
    const index = checkpoints.indexOf(current);
    const dropped = current;
    current = null;
    if (index >= 0) checkpoints.splice(index, 1);
    await dropCopies(dropped);
  }

  function list() {
    return checkpoints.map((checkpoint) => ({
      id: checkpoint.id,
      created: checkpoint.created,
      files: [...checkpoint.files].map(([file, entry]) => ({ path: file, existed: entry.existed })),
    }));
  }

  /** Put every file of one checkpoint back; `outcome` records the final fate of each path. */
  async function restoreOne(checkpoint, outcome) {
    for (const [file, entry] of checkpoint.files) {
      if (entry.existed) {
        await transport.writeFile(file, await transport.readFile(entry.blob));
        outcome.set(file, 'restored');
      } else {
        try {
          await removePath(file);
        } catch (error) {
          throw new HarnessError('ROLLBACK_FAILED', `Could not remove ${file}: ${String((error && error.message) || error).trim()}`);
        }
        outcome.set(file, 'deleted');
      }
    }
  }

  async function rollback(id) {
    if (checkpoints.length === 0) {
      throw new HarnessError('NO_CHECKPOINT', 'There is nothing to roll back: no files have been written in this session.');
    }
    let index = checkpoints.length - 1;
    if (id !== undefined && id !== null) {
      index = checkpoints.findIndex((checkpoint) => checkpoint.id === Number(id));
      if (index < 0) {
        const known = checkpoints.map((checkpoint) => checkpoint.id).join(', ');
        throw new HarnessError('NO_CHECKPOINT', `No checkpoint with id ${id}. Available ids: ${known}.`);
      }
    }
    // Going back to an older checkpoint means undoing every newer one first, newest to oldest;
    // the oldest checkpoint touched is applied last, so its state is the one that sticks.
    const outcome = new Map();
    const targetId = checkpoints[index].id;
    const pathsWith = (state) => [...outcome].filter(([, value]) => value === state).map(([file]) => file);
    try {
      while (checkpoints.length > index) {
        await restoreOne(checkpoints[checkpoints.length - 1], outcome);
        await dropCopies(checkpoints.pop());
      }
    } catch (error) {
      current = null;
      // Some files may already be back in their old state: the caller has to hear about those too.
      const done = [...pathsWith('restored').map((file) => `${file} (restored)`), ...pathsWith('deleted').map((file) => `${file} (removed)`)];
      if (done.length === 0) throw error;
      throw new HarnessError((error && error.code) || 'ROLLBACK_FAILED',
        `${String((error && error.message) || error).trim()} The rollback stopped there. Already put back before that: ${done.join(', ')}.`);
    }
    current = null;
    return { id: targetId, restored: pathsWith('restored'), deleted: pathsWith('deleted') };
  }

  /** Delete this session's stored copies. Call it when the session ends: they are of no use afterwards. */
  async function dispose() {
    const hadBlobs = opened;
    checkpoints.length = 0;
    current = null;
    if (!hadBlobs) return;
    const directory = await sessionDirectory();
    try {
      await removePath(directory, { recursive: true });
    } catch (error) {
      throw new HarnessError('CHECKPOINT_FAILED', `Could not remove ${directory}: ${String((error && error.message) || error).trim()}`);
    }
  }

  return { before, beginTurn, currentId, discard, written, left, changedBetween, list, rollback, dispose };
}

// ---------------------------------------------------------------------------------------------
// Test / lint discovery
// ---------------------------------------------------------------------------------------------

async function readProjectFile(transport, name) {
  try {
    return (await transport.readFile(transport.resolve(name))).toString('utf8');
  } catch (_) {
    return null;
  }
}

/** Look at the project's own manifests so the agent runs the commands the project defines. */
async function detectProjectCommands(transport) {
  const found = { test: [], lint: [] };
  let names;
  try {
    names = new Set((await transport.listDir(transport.resolve('.'))).map((entry) => entry.name));
  } catch (_) {
    return found;
  }

  if (names.has('package.json')) {
    let scripts = {};
    try {
      scripts = JSON.parse(await readProjectFile(transport, 'package.json')).scripts || {};
    } catch (_) {
      scripts = {};
    }
    // `npm init` writes a placeholder test script that only prints an error; that is not a test suite.
    if (typeof scripts.test === 'string' && !/no test specified/i.test(scripts.test)) {
      found.test.push({ name: 'npm-test', command: 'npm test' });
    }
    for (const script of ['lint', 'typecheck', 'check']) {
      if (typeof scripts[script] === 'string') {
        found.lint.push({ name: `npm-${script}`, command: `npm run ${script}` });
      }
    }
  }

  if (names.has('Makefile')) {
    const makefile = (await readProjectFile(transport, 'Makefile')) || '';
    if (/^test\s*:/m.test(makefile)) found.test.push({ name: 'make-test', command: 'make test' });
    if (/^lint\s*:/m.test(makefile)) found.lint.push({ name: 'make-lint', command: 'make lint' });
  }

  if (names.has('pyproject.toml') || names.has('pytest.ini')) {
    const pyproject = names.has('pyproject.toml') ? (await readProjectFile(transport, 'pyproject.toml')) || '' : '';
    found.test.push({ name: 'pytest', command: 'pytest' });
    if (/ruff/.test(pyproject) || names.has('ruff.toml')) {
      found.lint.push({ name: 'ruff', command: 'ruff check .' });
    }
  }

  if (names.has('Cargo.toml')) {
    found.test.push({ name: 'cargo-test', command: 'cargo test' });
    found.lint.push({ name: 'cargo-clippy', command: 'cargo clippy' });
  }

  if (names.has('go.mod')) {
    found.test.push({ name: 'go-test', command: 'go test ./...' });
    found.lint.push({ name: 'go-vet', command: 'go vet ./...' });
  }

  return found;
}

function normaliseExtraArgs(args, tool) {
  if (args === undefined || args === null) return [];
  const list = Array.isArray(args) ? args : [args];
  if (list.some((item) => typeof item !== 'string')) {
    throw new HarnessError('BAD_ARGS', `${tool} "args" must be an array of strings.`);
  }
  return list;
}

/** Append extra arguments as quoted words; npm scripts only receive them after a `--`. */
function appendArgs(command, extra) {
  if (extra.length === 0) return command;
  const separator = command.startsWith('npm ') ? ' --' : '';
  return `${command}${separator} ${extra.map(quote).join(' ')}`;
}

// ---------------------------------------------------------------------------------------------
// git helpers
// ---------------------------------------------------------------------------------------------

/** Refs, remotes and branch names from the model must not be able to act as options. */
function requireSafeName(value, label) {
  if (typeof value !== 'string' || value === '' || value.startsWith('-') || /[\s\0]/.test(value)) {
    throw new HarnessError('BAD_ARGS', `Invalid ${label} ${JSON.stringify(value)}: it must be a non-empty name that does not start with "-" or contain whitespace.`);
  }
  return value;
}

function pushTarget(args) {
  const remote = args.remote === undefined ? 'origin' : requireSafeName(args.remote, 'remote');
  const branch = args.branch === undefined ? null : requireSafeName(args.branch, 'branch');
  if (branch && branch.startsWith('+')) {
    throw new HarnessError('FORCE_REFUSED', 'Force pushes are refused: a "+" refspec overwrites remote history. Push the branch normally.');
  }
  if (branch && branch.includes(':')) {
    throw new HarnessError('BAD_ARGS', 'Refspecs with ":" are not accepted. Pass the plain branch name; it is pushed to the same name on the remote.');
  }
  return { remote, branch };
}

/** What the allowlist and the approval prompt see: the request as the model wrote it. */
function pushCommand(remote, branch, setUpstream) {
  return `git push${setUpstream ? ' -u' : ''} ${quote(remote)} ${branch ? quote(branch) : 'HEAD'}`;
}

function shortBranchName(branch) {
  return String(branch).replace(/^refs\/heads\//, '');
}

function refuseProtectedBranch(name) {
  return new HarnessError('PROTECTED_BRANCH', `Refusing to push to "${name}". Push a feature branch instead (git_branch with checkout: true) and open a pull request.`);
}

/**
 * One git command that changes something, in the two forms it is needed: the argv a plan shows, and
 * the shell line the tool runs. Both are built here from the same words, so a plan cannot show one
 * command while the tool runs another. `own` are git's words; `given` come from the model and are quoted.
 */
function gitStep(own, given = []) {
  return {
    argv: ['git', ...own, ...given],
    line: [...own, ...given.map(quote)].join(' '),
  };
}

// ---------------------------------------------------------------------------------------------
// Tool factory
// ---------------------------------------------------------------------------------------------

function tools(ctx) {
  const transport = ctx.transport;
  const config = ctx.config || {};

  function signalOf(call) {
    return call && call.signal ? call.signal : undefined;
  }

  // ---- ssh_exec / shell ----

  function sshExecTool(args, call) {
    return sshExec({
      command: args.command,
      timeoutMs: args.timeout_ms,
      signal: signalOf(call),
      config,
      deps: ctx.deps || {},
    });
  }

  async function shellTool(args, call) {
    requireCommand(args.command, 'shell');
    const result = await transport.exec(args.command, {
      timeoutMs: clampTimeout(args.timeout_ms, SSH_TIMEOUT_MS, SHELL_MAX_TIMEOUT_MS),
      signal: signalOf(call),
      cap: OUTPUT_CAP,
      cwd: args.cwd || undefined,
    });
    return {
      exit_code: result.exit_code,
      stdout: result.stdout,
      stderr: result.stderr,
      timed_out: result.timed_out,
      interrupted: result.interrupted,
    };
  }

  async function shellStartTool(args) {
    requireCommand(args.command, 'shell_start');
    const started = await transport.start(args.command, { cwd: args.cwd || undefined });
    return { id: started.id };
  }

  async function shellPollTool(args) {
    const state = await transport.poll(String(args.id), { offset: Number(args.offset) || 0 });
    const result = {
      running: state.running,
      exit_code: state.exit_code,
      output: state.output,
      next_offset: state.next_offset,
    };
    // Only mention lost output when it happened, so the usual shape stays the documented one.
    if (state.truncated) result.note = 'Older output scrolled out of the buffer before this offset.';
    return result;
  }

  async function shellKillTool(args) {
    const result = await transport.kill(String(args.id));
    return { killed: Boolean(result.killed) };
  }

  // ---- git ----

  /**
   * Run a fixed git command line; every model-supplied word in it is already quoted by the caller.
   * `options.lookOnly` is for a plan: `git status` normally saves the index it refreshed, and a plan
   * must leave even that file as it was and must not hold the index lock against the owner.
   */
  async function git(commandLine, call, options = {}) {
    const result = await transport.exec(`git ${options.lookOnly ? '--no-optional-locks ' : ''}${commandLine}`, {
      signal: signalOf(call),
      cap: options.cap || OUTPUT_CAP,
      timeoutMs: options.timeoutMs || SSH_TIMEOUT_MS,
    });
    if (result.interrupted) throw new HarnessError('ABORTED', 'Interrupted.');
    if (result.timed_out) throw new HarnessError('ETIMEDOUT', `git ${commandLine.split(' ')[0]} timed out.`);
    if (result.exit_code !== 0 && !options.allowFailure) {
      const detail = String(result.stderr || result.stdout).trim();
      const hint = /not a git repository/i.test(detail) ? ' The working directory is not inside a git repository.' : '';
      throw new HarnessError('GIT_FAILED', `git ${commandLine.split(' ')[0]} failed (exit ${result.exit_code}): ${detail}${hint}`);
    }
    return result;
  }

  async function currentBranch(call) {
    // symbolic-ref also works before the first commit, where rev-parse HEAD fails.
    const result = await git('symbolic-ref --quiet --short HEAD', call, { allowFailure: true });
    return result.exit_code === 0 ? result.stdout.trim() : null;
  }

  /**
   * The lines of a listing. When the output was capped, its last line is the cap marker and the line
   * before it may be cut in the middle: neither is a real entry, so both are left out.
   */
  function wholeLines(result) {
    const lines = String(result.stdout).split('\n').filter((line) => line !== '');
    // `truncated` is also set when only stderr was capped; the marker says whether stdout was.
    const marked = lines.length > 0 && /^\.\.\.\[truncated \d+ chars\]$/.test(lines[lines.length - 1].trim());
    if (!result.truncated || !marked) return { lines, truncated: false };
    lines.pop();
    lines.pop();
    return { lines, truncated: true };
  }

  async function gitStatusTool(_args, call) {
    const { lines, truncated } = wholeLines(await git('status --porcelain=v1 --branch', call));
    const header = lines[0] && lines[0].startsWith('## ') ? lines.shift().slice(3) : '';
    const files = lines.map((line) => ({ status: line.slice(0, 2), path: line.slice(3) }));
    return {
      branch: header.replace(/^No commits yet on /, '').split('...')[0] || null,
      tracking: header,
      clean: files.length === 0,
      files,
      ...(truncated ? { truncated: true, note: 'There are more changed files than fit in one result. Use git_diff with a path, or a narrower git status command, to see the rest.' } : {}),
    };
  }

  async function gitDiffTool(args, call) {
    const parts = ['diff', '--no-color'];
    if (args.staged) parts.push('--staged');
    if (args.ref !== undefined) parts.push(quote(requireSafeName(args.ref, 'ref')));
    // "--" guarantees the path can never be read as an option or a revision.
    if (args.path !== undefined) parts.push('--', quote(String(args.path)));
    const result = await git(parts.join(' '), call, { cap: 60000 });
    return { diff: result.stdout, empty: result.stdout.trim() === '', truncated: Boolean(result.truncated) };
  }

  async function listBranches(call) {
    const { lines, truncated } = wholeLines(await git("branch --list --no-color --format='%(refname:short)'", call));
    return {
      current: await currentBranch(call),
      branches: lines.map((line) => line.trim()).filter(Boolean),
      ...(truncated ? { truncated: true, note: 'There are more branches than fit in one result.' } : {}),
    };
  }

  async function gitBranchTool(args, call) {
    if (args.name === undefined || args.name === null || args.name === '') return listBranches(call);
    const name = requireSafeName(args.name, 'branch name');
    const exists = (await git(`rev-parse --verify --quiet ${quote(`refs/heads/${name}`)}`, call, { allowFailure: true })).exit_code === 0;
    if (args.checkout) {
      // "--" keeps a branch name that looks like a path from being ambiguous.
      await git(exists ? `checkout ${quote(name)} --` : `checkout -b ${quote(name)}`, call);
      return { branch: name, created: !exists, checked_out: true };
    }
    if (exists) {
      throw new HarnessError('BRANCH_EXISTS', `Branch "${name}" already exists. Pass checkout: true to switch to it, or choose another name.`);
    }
    await git(`branch ${quote(name)}`, call);
    return { branch: name, created: true, checked_out: false };
  }

  function gitBranchPreview(args) {
    if (!args.name) return Promise.resolve({ summary: 'List git branches', diff: '' });
    const action = args.checkout ? 'Create or switch to' : 'Create';
    return Promise.resolve({ summary: `${action} git branch ${args.name}`, diff: '' });
  }

  function commitPaths(args) {
    if (args.paths === undefined || args.paths === null) return [];
    if (!Array.isArray(args.paths) || args.paths.some((item) => typeof item !== 'string' || item === '')) {
      throw new HarnessError('BAD_ARGS', 'git_commit "paths" must be an array of non-empty path strings.');
    }
    return args.paths;
  }

  /**
   * The commands git_commit runs that change something, in order: the staging that was asked for,
   * then the commit. Worked out from the arguments alone; git is not asked anything here.
   */
  function commitSteps(args) {
    if (typeof args.message !== 'string' || args.message.trim() === '') {
      throw new HarnessError('BAD_ARGS', 'git_commit needs a non-empty "message".');
    }
    const paths = commitPaths(args);
    const steps = [];
    if (args.all) steps.push(gitStep(['add', '-A']));
    else if (paths.length > 0) steps.push(gitStep(['add', '--'], paths));
    steps.push(gitStep(['commit', '-m'], [args.message]));
    return steps;
  }

  function nothingToCommit() {
    return new HarnessError('NOTHING_TO_COMMIT', 'Nothing is staged, so there is nothing to commit. Pass "paths" with the files to add, or all: true to stage every change.');
  }

  async function gitCommitTool(args, call) {
    const steps = commitSteps(args);
    const commit = steps.pop();
    for (const staging of steps) await git(staging.line, call);

    const staged = await git('diff --cached --quiet', call, { allowFailure: true });
    if (staged.exit_code === 0) throw nothingToCommit();
    const committed = await git(commit.line, call);
    const head = await git('rev-parse HEAD', call);
    return {
      commit: head.stdout.trim(),
      branch: await currentBranch(call),
      summary: committed.stdout.trim().split('\n').slice(0, 5).join('\n'),
    };
  }

  /**
   * What git_commit would run and what there is to commit, with nothing changed. The tool stages
   * first (`git add`); a plan must not, so it lists the commands and reads the status instead.
   * "Nothing to commit" is therefore reported only when it is certain without staging: when the
   * commit would take what is already staged and nothing is, or when every change would be staged
   * and there is none. With "paths" it cannot be known here, and the tool itself still checks.
   * Returns { commands: [{ argv }], status } where status is the output of `git status --short`.
   */
  async function gitCommitPlan(args, call) {
    const steps = commitSteps(args);
    const status = (await git('status --short', call, { lookOnly: true })).stdout;
    if (args.all) {
      // A setting can hide untracked files from the short status, and `git add -A` stages them all
      // the same. So an empty status is asked about once more with untracked files always listed.
      if (status.trim() === '') {
        const everything = await git('status --porcelain=v1 --untracked-files=normal', call, { lookOnly: true });
        if (everything.stdout.trim() === '') throw nothingToCommit();
      }
    } else if (steps.length === 1) {
      const staged = await git('diff --cached --quiet', call, { allowFailure: true, lookOnly: true });
      if (staged.exit_code === 0) throw nothingToCommit();
    }
    return { commands: steps.map((step) => ({ argv: step.argv })), status };
  }

  async function gitCommitPreview(args) {
    try {
      const status = await git('status --short', undefined);
      let scope = 'staged changes';
      if (args.all) scope = 'all changes';
      else if (Array.isArray(args.paths) && args.paths.length > 0) scope = args.paths.join(', ');
      return {
        summary: `Commit ${scope}: ${String(args.message || '').split('\n')[0]}`,
        diff: status.stdout,
      };
    } catch (error) {
      return { summary: `git_commit will fail: ${error.message}`, diff: '' };
    }
  }

  /**
   * The local branch a push request really names, as a short name.
   * "HEAD", "@" and "heads/main" are all other spellings of a branch, so git resolves the name
   * and the caller checks the RESULT; anything that is not a local branch is refused.
   */
  async function resolvePushBranch(requested, call) {
    if (!requested) {
      const current = await currentBranch(call);
      if (!current) {
        throw new HarnessError('GIT_FAILED', 'HEAD is detached, so there is no branch to push. Check out a branch or pass "branch".');
      }
      return current;
    }
    const prefix = 'refs/heads/';
    const symbolic = await git(`rev-parse --verify --quiet --symbolic-full-name ${quote(requested)}`, call, { allowFailure: true });
    const resolved = symbolic.exit_code === 0 ? symbolic.stdout.trim() : '';
    if (resolved.startsWith(prefix)) return resolved.slice(prefix.length);
    // A tag or remote-tracking ref of the same name wins git's lookup; the local branch is what was asked for.
    const local = `${prefix}${shortBranchName(requested)}`;
    const exists = await git(`rev-parse --verify --quiet ${quote(local)}`, call, { allowFailure: true });
    if (exists.exit_code === 0) return local.slice(prefix.length);
    throw new HarnessError('GIT_FAILED', `git push failed: "${requested}" does not name a local branch. Pass the name of an existing local branch (see git_branch).`);
  }

  /** Only remotes the owner configured are pushed to: a URL from the model could send the repository anywhere. */
  async function requireConfiguredRemote(remote, call) {
    const listed = await git('remote', call);
    const remotes = listed.stdout.split('\n').map((line) => line.trim()).filter(Boolean);
    if (remotes.includes(remote)) return;
    const known = remotes.length > 0 ? remotes.join(', ') : 'none';
    if (/[/:@\\]/.test(remote) || remote.startsWith('.')) {
      throw new HarnessError('REMOTE_REFUSED', `git_push only pushes to a configured remote name, not to a URL or path (${JSON.stringify(remote)}). Configured remotes: ${known}.`);
    }
    throw new HarnessError('GIT_FAILED', `git push failed: "${remote}" is not a configured remote. Configured remotes: ${known}.`);
  }

  /**
   * Everything git_push settles before it pushes: every refusal, the branch the request really
   * names, the remote, and the one push command. The tool runs `step` and the plan shows it.
   */
  async function resolvePush(args, call) {
    const target = pushTarget(args);
    // Refuse the obvious spelling before touching git, then again on what git says the name means.
    if (target.branch && PROTECTED_BRANCHES.has(shortBranchName(target.branch)) && !config.allowPushMain) {
      throw refuseProtectedBranch(shortBranchName(target.branch));
    }
    const branch = await resolvePushBranch(target.branch, call);
    if (PROTECTED_BRANCHES.has(branch) && !config.allowPushMain) throw refuseProtectedBranch(branch);
    await requireConfiguredRemote(target.remote, call);

    // An explicit refspec: exactly this local branch goes to the branch of the same name.
    const refspec = `refs/heads/${branch}:refs/heads/${branch}`;
    return {
      remote: target.remote,
      branch,
      step: gitStep(args.set_upstream ? ['push', '-u'] : ['push'], [target.remote, refspec]),
    };
  }

  async function gitPushTool(args, call) {
    const { remote, branch, step } = await resolvePush(args, call);
    const result = await git(step.line, call, { timeoutMs: SSH_TIMEOUT_MS });
    return {
      remote,
      branch,
      // git reports push progress on stderr even when it succeeds.
      output: `${result.stdout}${result.stderr}`.trim(),
    };
  }

  /**
   * What git_push would run and what it would send, with nothing pushed: the one command, the
   * resolved branch, and the commit that branch points at now with its subject.
   * Returns { commands: [{ argv }], remote, branch, commit, subject }.
   */
  async function gitPushPlan(args, call) {
    const { remote, branch, step } = await resolvePush(args, call);
    // Plumbing, so no setting of the owner's (a pager, signature display, a log format) changes the answer.
    const tip = await git(`for-each-ref ${quote('--format=%(objectname) %(contents:subject)')} ${quote(`refs/heads/${branch}`)}`, call, { lookOnly: true });
    const line = tip.stdout.split('\n')[0];
    const commit = line.split(' ')[0];
    if (!/^[0-9a-f]{40,64}$/.test(commit)) {
      throw new HarnessError('GIT_FAILED', `git push failed: branch "${branch}" has no commits yet, so there is nothing to push.`);
    }
    return { commands: [{ argv: step.argv }], remote, branch, commit, subject: line.slice(commit.length + 1) };
  }

  function gitPushCommandOf(args) {
    try {
      const target = pushTarget(args || {});
      return pushCommand(target.remote, target.branch, args && args.set_upstream);
    } catch (_) {
      return 'git push'; // run() rejects these arguments with the real explanation
    }
  }

  // ---- checkpoints ----

  function requireCheckpointer() {
    if (!ctx.checkpoint) {
      throw new HarnessError('NO_CHECKPOINT', 'Checkpoints are not enabled for this session.');
    }
    return ctx.checkpoint;
  }

  async function checkpointListTool() {
    return { checkpoints: await requireCheckpointer().list() };
  }

  async function checkpointRollbackTool(args) {
    const result = await requireCheckpointer().rollback(args.id);
    // The model's cached reads of these files are now stale.
    if (ctx.fileCache) {
      for (const file of [...result.restored, ...result.deleted]) ctx.fileCache.invalidate(file);
    }
    return result;
  }

  async function checkpointRollbackPreview(args) {
    try {
      const all = await requireCheckpointer().list();
      const from = args.id === undefined || args.id === null
        ? all.slice(-1)
        : all.filter((checkpoint) => checkpoint.id >= Number(args.id));
      const lines = [];
      for (const checkpoint of from) {
        for (const file of checkpoint.files) lines.push(`${file.existed ? 'restore' : 'delete '} ${file.path}`);
      }
      return { summary: `Roll back ${from.length} checkpoint(s)`, diff: [...new Set(lines)].join('\n') };
    } catch (error) {
      return { summary: `checkpoint_rollback will fail: ${error.message}`, diff: '' };
    }
  }

  // ---- run_tests / run_lint ----

  function projectTool(group, toolName) {
    const noun = group === 'test' ? 'test' : 'lint';
    return async function runProjectCommand(args, call) {
      const extra = normaliseExtraArgs(args.args, toolName);
      const available = (await detectProjectCommands(transport))[group];
      if (available.length === 0) {
        throw new HarnessError(
          group === 'test' ? 'NO_TEST_COMMAND' : 'NO_LINT_COMMAND',
          `No ${noun} command was detected in ${transport.cwd || 'the working directory'} (looked at package.json scripts, Makefile, pyproject.toml/pytest.ini, Cargo.toml, go.mod). Available names: none. Run the project's ${noun} command with the shell tool instead.`,
        );
      }
      let chosen = available[0];
      if (args.name !== undefined && args.name !== null && args.name !== '') {
        chosen = available.find((entry) => entry.name === args.name);
        if (!chosen) {
          throw new HarnessError('UNKNOWN_NAME', `No ${noun} command named "${args.name}". Available names: ${available.map((entry) => entry.name).join(', ')}.`);
        }
      }
      const command = appendArgs(chosen.command, extra);
      const result = await transport.exec(command, {
        timeoutMs: PROJECT_TIMEOUT_MS,
        signal: signalOf(call),
        cap: OUTPUT_CAP,
      });
      return {
        name: chosen.name,
        command,
        passed: result.exit_code === 0,
        exit_code: result.exit_code,
        stdout: result.stdout,
        stderr: result.stderr,
        timed_out: result.timed_out,
        interrupted: result.interrupted,
      };
    };
  }

  /** The real command is only known after detection (async), so the allowlist sees a stable pseudo-command. */
  function projectCommandOf(toolName) {
    return function commandOf(args) {
      const words = [toolName];
      if (args && args.name) words.push(String(args.name));
      const extra = args && args.args !== undefined && args.args !== null
        ? (Array.isArray(args.args) ? args.args : [args.args])
        : [];
      return words.concat(extra.map((item) => quote(String(item)))).join(' ');
    };
  }

  const projectSchema = (noun) => ({
    type: 'object',
    properties: {
      name: { type: 'string', description: `Which detected ${noun} command to run. Omit to run the first one.` },
      args: { type: 'array', items: { type: 'string' }, description: 'Extra arguments, passed as separate quoted words.' },
    },
    required: [],
  });

  return [
    {
      name: 'ssh_exec',
      description: 'Run a shell command on the Studio VPS over ssh (always the VPS, whatever the session target). Timeout defaults to and is capped at 120000 ms; output is capped at 20000 chars.',
      input_schema: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command to run on the VPS.' },
          timeout_ms: { type: 'integer', description: 'Timeout in milliseconds (max 120000).' },
        },
        required: ['command'],
      },
      read_only: false,
      kind: 'exec',
      run: sshExecTool,
      commandOf: (args) => String((args && args.command) || ''),
    },
    {
      name: 'shell',
      description: 'Run a shell command in the session working directory and wait for it. exit_code 124 means it timed out. Use shell_start for servers and other long-running commands.',
      input_schema: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command (run with sh -c).' },
          timeout_ms: { type: 'integer', description: 'Timeout in milliseconds (default 120000, max 600000).' },
          cwd: { type: 'string', description: 'Directory to run in. Defaults to the working directory.' },
        },
        required: ['command'],
      },
      read_only: false,
      kind: 'exec',
      run: shellTool,
      commandOf: (args) => String((args && args.command) || ''),
    },
    {
      name: 'shell_start',
      description: 'Start a long-running command in the background and return its id. Read its output with shell_poll and stop it with shell_kill.',
      input_schema: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command to start.' },
          cwd: { type: 'string', description: 'Directory to run in. Defaults to the working directory.' },
        },
        required: ['command'],
      },
      read_only: false,
      kind: 'exec',
      run: shellStartTool,
      commandOf: (args) => String((args && args.command) || ''),
    },
    {
      name: 'shell_poll',
      description: 'Read new output from a background command. Pass the next_offset from the previous poll as offset to get only what is new.',
      input_schema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Id returned by shell_start.' },
          offset: { type: 'integer', description: 'Output offset to read from (default 0).' },
        },
        required: ['id'],
      },
      read_only: true,
      kind: 'read',
      run: shellPollTool,
    },
    {
      name: 'shell_kill',
      description: 'Stop a background command started with shell_start.',
      input_schema: {
        type: 'object',
        properties: { id: { type: 'string', description: 'Id returned by shell_start.' } },
        required: ['id'],
      },
      read_only: false,
      kind: 'exec',
      run: shellKillTool,
      commandOf: (args) => `shell_kill ${String((args && args.id) || '')}`,
    },
    {
      name: 'git_status',
      description: 'Show the current branch and the changed, staged and untracked files.',
      input_schema: { type: 'object', properties: {}, required: [] },
      read_only: true,
      kind: 'read',
      run: gitStatusTool,
    },
    {
      name: 'git_diff',
      description: 'Show a git diff of the working tree, of staged changes (staged: true), or against a ref.',
      input_schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Limit the diff to this file or directory.' },
          staged: { type: 'boolean', description: 'Diff staged changes instead of the working tree.' },
          ref: { type: 'string', description: 'Commit, branch or range to diff against, e.g. "HEAD~1" or "main...HEAD".' },
        },
        required: [],
      },
      read_only: true,
      kind: 'read',
      run: gitDiffTool,
    },
    {
      name: 'git_branch',
      description: 'Without name: list branches. With name: create the branch; with checkout: true create it if needed and switch to it.',
      input_schema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Branch to create or switch to.' },
          checkout: { type: 'boolean', description: 'Switch to the branch (creating it when it does not exist).' },
        },
        required: [],
      },
      read_only: false,
      kind: 'write',
      run: gitBranchTool,
      preview: gitBranchPreview,
    },
    {
      name: 'git_commit',
      description: 'Commit changes. Stage specific files with paths, everything with all: true, or commit what is already staged.',
      input_schema: {
        type: 'object',
        properties: {
          message: { type: 'string', description: 'Commit message.' },
          paths: { type: 'array', items: { type: 'string' }, description: 'Files to stage before committing.' },
          all: { type: 'boolean', description: 'Stage every change (git add -A) before committing.' },
        },
        required: ['message'],
      },
      read_only: false,
      kind: 'write',
      run: gitCommitTool,
      preview: gitCommitPreview,
      // Not for the model: the paired companion builds the owner's approval card from it.
      plan: gitCommitPlan,
    },
    {
      name: 'git_push',
      description: 'Push a local branch (default: the current one) to a configured remote (default: origin). Never force-pushes, refuses main/master under any spelling (HEAD, @, heads/main) and refuses URLs as the remote.',
      input_schema: {
        type: 'object',
        properties: {
          remote: { type: 'string', description: 'Name of a configured remote (default origin). URLs are refused.' },
          branch: { type: 'string', description: 'Branch to push (default: current branch).' },
          set_upstream: { type: 'boolean', description: 'Set the upstream (-u) so later pushes need no arguments.' },
        },
        required: [],
      },
      read_only: false,
      kind: 'exec',
      run: gitPushTool,
      commandOf: gitPushCommandOf,
      // Not for the model: the paired companion builds the owner's approval card from it.
      plan: gitPushPlan,
    },
    {
      name: 'checkpoint_list',
      description: 'List the checkpoints taken before file writes in this session (one per turn that wrote files).',
      input_schema: { type: 'object', properties: {}, required: [] },
      read_only: true,
      kind: 'read',
      run: checkpointListTool,
    },
    {
      name: 'checkpoint_rollback',
      description: 'Undo file writes: restore files to how they were before the latest checkpoint (or before checkpoint id, undoing everything after it too). Files created since then are deleted.',
      input_schema: {
        type: 'object',
        properties: { id: { type: 'integer', description: 'Checkpoint id from checkpoint_list. Defaults to the latest.' } },
        required: [],
      },
      read_only: false,
      kind: 'write',
      run: checkpointRollbackTool,
      preview: checkpointRollbackPreview,
    },
    {
      name: 'run_tests',
      description: 'Run the project test command detected from package.json, Makefile, pyproject/pytest.ini, Cargo.toml or go.mod. Timeout 10 minutes.',
      input_schema: projectSchema('test'),
      read_only: false,
      kind: 'exec',
      run: projectTool('test', 'run_tests'),
      commandOf: projectCommandOf('run_tests'),
    },
    {
      name: 'run_lint',
      description: 'Run the project lint/typecheck command detected from package.json, Makefile, pyproject, Cargo.toml or go.mod. Timeout 10 minutes.',
      input_schema: projectSchema('lint'),
      read_only: false,
      kind: 'exec',
      run: projectTool('lint', 'run_lint'),
      commandOf: projectCommandOf('run_lint'),
    },
  ];
}

module.exports = { tools, sshExec, sshExecPlan, createCheckpointer, detectProjectCommands };
