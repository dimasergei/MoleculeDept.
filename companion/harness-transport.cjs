'use strict';

// Transports for the Studio harness: one interface for "run a command / touch a file",
// implemented once against the local machine and once against a host reached over ssh.
// Every process boundary goes through an injectable spawnImpl so tests never run real ssh.

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const childProcess = require('node:child_process');

const { HarnessError } = require('./harness-util.cjs');

const DEFAULT_TIMEOUT_MS = 120000;
const DEFAULT_CAP = 20000;
const DEFAULT_RAW_MAX_BYTES = 8 * 1024 * 1024;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_DIR_ENTRIES = 1000;
const BACKGROUND_BUFFER_CHARS = 200000;
const POLL_LIMIT = 20000;
const SKIPPED_DIRS = new Set(['.git', 'node_modules']);
// How long we wait for 'close' after killing before giving up on the child's pipes.
const KILL_GRACE_MS = 1000;

/** Wrap a value as ONE single-quoted shell argument (the only quoting that needs no escapes but `'`). */
function quote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

/**
 * The exact ssh argv the contract pins down; the remote command is always the last, single argument.
 * OpenSSH keeps reading options after the host name, so "--" comes before the host: without it a
 * command such as "-oProxyCommand=..." would run on THIS machine instead of on the server.
 */
function buildSshArgv({ host, keyPath, command }) {
  const target = String(host === undefined || host === null ? '' : host);
  if (target === '' || target.startsWith('-')) {
    throw new HarnessError('BAD_SSH_HOST', `Invalid ssh host ${JSON.stringify(target)}: it must look like user@host and must not start with "-".`);
  }
  return [
    '-i', keyPath,
    '-o', 'BatchMode=yes',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ConnectTimeout=15',
    '--',
    target,
    command,
  ];
}

function expandHome(value, homeDir) {
  if (value === '~') return homeDir;
  if (value.startsWith('~/')) return path.join(homeDir, value.slice(2));
  return value;
}

/** Stands in for the key file in a plan of an ssh command when VPS_SSH_KEY holds the key itself. */
const KEY_CONTENT_LABEL = '(temporary file with the key from VPS_SSH_KEY)';

/**
 * VPS_SSH_KEY is either a path or the key itself (CI secrets hold the content).
 * Key content is written to a private temp file because ssh only accepts a file.
 * That file gets a new name on every call, so a caller that only plans a command passes
 * `write: false`: nothing is written then, and the key file is named by a fixed label instead.
 */
function resolveSshKey({ env = process.env, homeDir = os.homedir(), write = true } = {}) {
  const value = String((env && env.VPS_SSH_KEY) || '').trim();
  if (!value) {
    return { keyPath: path.join(homeDir, '.ssh', 'studio'), cleanup() {} };
  }
  if (!value.includes('PRIVATE KEY')) {
    return { keyPath: expandHome(value, homeDir), cleanup() {} };
  }
  if (!write) {
    return { keyPath: KEY_CONTENT_LABEL, cleanup() {} };
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-key-'));
  const keyPath = path.join(dir, 'id');
  // Secrets stored on one line carry literal "\n"; ssh also insists on a trailing newline.
  const content = value.replace(/\\n/g, '\n').replace(/\r/g, '').replace(/\n*$/, '\n');
  fs.writeFileSync(keyPath, content, { mode: 0o600 });
  fs.chmodSync(keyPath, 0o600);
  return {
    keyPath,
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/**
 * Kill the child's whole process group so `sh -c "a | b &"` leaves nothing behind.
 * Only real ChildProcess objects get the group kill: a fake child in a test may carry a made-up
 * pid, and signalling `-pid` for it could hit an unrelated real process group.
 */
function killProcessGroup(child) {
  const isReal = child instanceof childProcess.ChildProcess;
  if (isReal && typeof child.pid === 'number' && child.pid > 1) {
    try {
      process.kill(-child.pid, 'SIGKILL');
      return true;
    } catch (_) {
      // Not a group leader (or already gone): fall through to the direct kill.
    }
  }
  try {
    return child.kill('SIGKILL') !== false;
  } catch (_) {
    return false;
  }
}

/** Collects stream chunks up to a byte limit and remembers how much it had to drop. */
function createCollector(limitBytes) {
  const chunks = [];
  let kept = 0;
  let dropped = 0;
  return {
    push(chunk) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      const room = limitBytes - kept;
      if (room <= 0) {
        dropped += buffer.length;
        return;
      }
      const part = buffer.length > room ? buffer.subarray(0, room) : buffer;
      chunks.push(part);
      kept += part.length;
      dropped += buffer.length - part.length;
    },
    buffer() {
      return Buffer.concat(chunks);
    },
    dropped() {
      return dropped;
    },
  };
}

/** Cap stdout first, then give stderr whatever room is left (same policy as shell.py). */
function capStreams(stdout, stderr, cap, droppedOut, droppedErr) {
  let truncated = false;
  let outText = stdout;
  if (stdout.length > cap || droppedOut > 0) {
    const kept = stdout.slice(0, cap);
    const lost = stdout.length - kept.length + droppedOut;
    outText = `${kept}\n...[truncated ${lost} chars]`;
    truncated = true;
  }
  const room = Math.max(0, cap - Math.min(stdout.length, cap));
  let errText = stderr;
  if (stderr.length > room || droppedErr > 0) {
    const kept = stderr.slice(0, room);
    const lost = stderr.length - kept.length + droppedErr;
    errText = `${kept}${kept ? '\n' : ''}...[truncated ${lost} chars]`;
    truncated = true;
  }
  return { stdout: outText, stderr: errText, truncated };
}

/**
 * Run one process to completion with a timeout, an abort signal and bounded output.
 * Resolves (never rejects) with { exit_code, stdout, stderr, timed_out, interrupted, truncated }.
 */
function runProcess(file, argv, options = {}) {
  const {
    cwd,
    env,
    stdin,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    signal,
    cap = DEFAULT_CAP,
    spawnImpl = childProcess.spawn,
    raw = false,
    maxBytes = DEFAULT_RAW_MAX_BYTES,
  } = options;

  return new Promise((resolve) => {
    if (signal && signal.aborted) {
      resolve({
        exit_code: 130, stdout: raw ? Buffer.alloc(0) : '', stderr: '',
        timed_out: false, interrupted: true, truncated: false,
      });
      return;
    }

    const stdoutCollector = createCollector(raw ? maxBytes : Math.max(cap * 4, 65536));
    const stderrCollector = createCollector(Math.max(cap * 4, 65536));
    let timedOut = false;
    let interrupted = false;
    let finished = false;
    let timeoutTimer = null;
    let graceTimer = null;
    let child = null;

    function finish(code, spawnError) {
      if (finished) return;
      finished = true;
      clearTimeout(timeoutTimer);
      clearTimeout(graceTimer);
      if (signal) signal.removeEventListener('abort', onAbort);

      let exitCode = code;
      if (timedOut) exitCode = 124;
      else if (interrupted) exitCode = 130;

      let stderrText = stderrCollector.buffer().toString('utf8');
      if (spawnError) stderrText += `${stderrText ? '\n' : ''}${spawnError.message}`;

      if (raw) {
        resolve({
          exit_code: exitCode,
          stdout: stdoutCollector.buffer(),
          stderr: capStreams('', stderrText, cap, 0, stderrCollector.dropped()).stderr,
          timed_out: timedOut,
          interrupted,
          truncated: stdoutCollector.dropped() > 0,
        });
        return;
      }
      const capped = capStreams(
        stdoutCollector.buffer().toString('utf8'), stderrText, cap,
        stdoutCollector.dropped(), stderrCollector.dropped(),
      );
      resolve({
        exit_code: exitCode,
        stdout: capped.stdout,
        stderr: capped.stderr,
        timed_out: timedOut,
        interrupted,
        truncated: capped.truncated,
      });
    }

    function stop() {
      if (child) killProcessGroup(child);
      // A grandchild that escaped the group can hold the pipes open forever; do not hang on it.
      graceTimer = setTimeout(() => finish(137), KILL_GRACE_MS);
    }

    function onAbort() {
      if (finished || interrupted || timedOut) return;
      interrupted = true;
      stop();
    }

    try {
      child = spawnImpl(file, argv, {
        cwd,
        env,
        detached: true, // own process group, so the whole tree can be killed at once
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      finish(127, error);
      return;
    }

    if (child.stdout) child.stdout.on('data', (chunk) => stdoutCollector.push(chunk));
    if (child.stderr) child.stderr.on('data', (chunk) => stderrCollector.push(chunk));
    child.on('error', (error) => finish(127, error));
    child.on('close', (code, killSignal) => {
      if (typeof code === 'number') finish(code);
      else finish(killSignal ? 128 + (os.constants.signals[killSignal] || 9) : 1);
    });

    if (child.stdin) {
      // The child may exit before reading its input; EPIPE is not our caller's problem.
      if (typeof child.stdin.on === 'function') child.stdin.on('error', () => {});
      if (stdin === undefined || stdin === null) child.stdin.end();
      else child.stdin.end(stdin);
    }

    if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      timeoutTimer = setTimeout(() => {
        if (finished || interrupted) return;
        timedOut = true;
        stop();
      }, timeoutMs);
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function errorCodeOf(error) {
  return error && typeof error.code === 'string' ? error.code : 'EIO';
}

function notRegularFile(file) {
  return new HarnessError('NOT_A_FILE', `${file} is not a regular file (it is a pipe, device or socket), so it cannot be read as a file.`);
}

function typeOfStats(stats) {
  if (stats.isFile()) return 'file';
  if (stats.isDirectory()) return 'dir';
  return 'other';
}

function compareNames(a, b) {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Sort entries by name and enforce the 1000-entry limit, flagging the array when cut. */
function finishListing(entries) {
  entries.sort((a, b) => compareNames(a.name, b.name));
  const limited = entries.slice(0, MAX_DIR_ENTRIES);
  limited.truncated = entries.length > MAX_DIR_ENTRIES;
  return limited;
}

/** Byte length of what a write will put on disk. */
function byteLengthOf(data) {
  return Buffer.isBuffer(data) ? data.length : Buffer.byteLength(String(data), 'utf8');
}

/**
 * Where a write to `file` must land: the file a symlink points at, not the link itself.
 * Only the last path component is followed here; the kernel follows the directories.
 * A link to a file that does not exist yet resolves to that missing path, so it can be created.
 */
async function followFinalSymlinks(file) {
  let current = file;
  for (let hops = 0; hops < 40; hops += 1) {
    let stats;
    try {
      stats = await fsp.lstat(current);
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return current;
      throw error;
    }
    if (!stats.isSymbolicLink()) return current;
    // A relative link is relative to the REAL directory holding it, not to the path we came by.
    const directory = await fsp.realpath(path.dirname(current));
    current = path.resolve(directory, await fsp.readlink(current));
  }
  throw Object.assign(new Error(`too many levels of symbolic links at ${file}`), { code: 'ELOOP' });
}

function unknownJob(id) {
  return new HarnessError('NO_SUCH_JOB', `No background command with id "${id}". Use shell_start first; ids look like "bg-1".`);
}

// ---------------------------------------------------------------------------------------------
// Local transport
// ---------------------------------------------------------------------------------------------

function createLocalTransport({ cwd, env = process.env, spawnImpl = childProcess.spawn } = {}) {
  const baseCwd = path.resolve(cwd || process.cwd());
  const jobs = new Map();
  let nextJob = 0;

  function resolve(target) {
    return path.resolve(baseCwd, String(target === undefined || target === null || target === '' ? '.' : target));
  }

  function exec(command, options = {}) {
    return runProcess('sh', ['-c', command], {
      cwd: options.cwd ? resolve(options.cwd) : baseCwd,
      env,
      stdin: options.stdin,
      timeoutMs: options.timeoutMs,
      signal: options.signal,
      cap: options.cap,
      spawnImpl,
    });
  }

  async function stat(target) {
    try {
      const stats = await fsp.stat(resolve(target));
      return { type: typeOfStats(stats), size: stats.size, mtimeMs: stats.mtimeMs };
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
      throw new HarnessError(errorCodeOf(error), `Cannot stat ${target}: ${error.message}`);
    }
  }

  /**
   * Read a regular file. The type is checked on the OPEN file, and the open never blocks, so a
   * FIFO, device or socket is refused instead of hanging the caller or reading without end.
   */
  async function readFile(target, options = {}) {
    const file = resolve(target);
    let handle;
    try {
      handle = await fsp.open(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
        throw new HarnessError('ENOENT', `No such file: ${file}. Check the path with list_dir or glob.`);
      }
      if (error.code === 'EISDIR') throw new HarnessError('EISDIR', `${file} is a directory. Use list_dir to see its entries.`);
      if (error.code === 'ENXIO' || error.code === 'EOPNOTSUPP') throw notRegularFile(file);
      throw new HarnessError(errorCodeOf(error), `Cannot read ${file}: ${error.message}`);
    }
    try {
      const stats = await handle.stat();
      if (stats.isDirectory()) throw new HarnessError('EISDIR', `${file} is a directory. Use list_dir to see its entries.`);
      if (!stats.isFile()) throw notRegularFile(file);
      if (stats.size > MAX_FILE_BYTES) {
        throw new HarnessError('ETOOBIG', `${file} is ${stats.size} bytes, over the 20 MiB limit. Use shell tools (head, grep) to inspect it.`);
      }
      return await handle.readFile({ signal: options.signal });
    } catch (error) {
      if (error instanceof HarnessError) throw error;
      if (error.name === 'AbortError') throw new HarnessError('ABORTED', `Interrupted while reading ${file}.`);
      throw new HarnessError(errorCodeOf(error), `Cannot read ${file}: ${error.message}`);
    } finally {
      await handle.close().catch(() => {});
    }
  }

  /**
   * Replace a file's content.
   * - A symlink is followed: the file it points at is rewritten and the link stays a link.
   * - The new content is written beside the target and renamed over it, so readers never see half a file.
   * - A file with several hard links is rewritten in place instead, because a rename would leave
   *   the other names pointing at the old content.
   * - The existing mode is kept. `options.private` is for copies of user files (checkpoints):
   *   directories 0700 and the file 0600.
   */
  async function writeFile(target, text, options = {}) {
    const named = resolve(target);
    const data = text === undefined || text === null ? '' : text;
    let file = named;
    let temp = null;
    try {
      file = await followFinalSymlinks(named);
      const directory = path.dirname(file);
      await fsp.mkdir(directory, options.private ? { recursive: true, mode: 0o700 } : { recursive: true });
      if (options.private) await fsp.chmod(directory, 0o700);

      let existing = null;
      try {
        existing = await fsp.stat(file);
      } catch (_) {
        existing = null;
      }
      if (existing && existing.isDirectory()) {
        throw Object.assign(new Error('it is a directory'), { code: 'EISDIR' });
      }
      let mode;
      if (options.private) mode = 0o600;
      else if (existing) mode = existing.mode & 0o777; // keep e.g. the executable bit of a script

      if (existing && existing.isFile() && existing.nlink > 1) {
        await fsp.writeFile(file, data);
        if (options.private) await fsp.chmod(file, mode);
        return;
      }

      temp = `${file}.studio-tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
      await fsp.writeFile(temp, data, mode === undefined ? { flag: 'wx' } : { flag: 'wx', mode });
      // The mode given at creation is reduced by the umask; set it exactly.
      if (mode !== undefined) await fsp.chmod(temp, mode);
      await fsp.rename(temp, file);
    } catch (error) {
      if (temp) await fsp.rm(temp, { force: true }).catch(() => {});
      throw new HarnessError(errorCodeOf(error), `Cannot write ${file}: ${error.message}`);
    }
  }

  async function listDir(target) {
    const dir = resolve(target);
    let dirents;
    try {
      dirents = await fsp.readdir(dir, { withFileTypes: true });
    } catch (error) {
      const hint = error.code === 'ENOTDIR' ? `${dir} is a file, not a directory.` : `Cannot list ${dir}: ${error.message}`;
      throw new HarnessError(errorCodeOf(error), hint);
    }
    const entries = [];
    for (const dirent of dirents) {
      let type = 'other';
      let size = 0;
      try {
        const stats = await fsp.stat(path.join(dir, dirent.name));
        type = typeOfStats(stats);
        size = stats.size;
      } catch (_) {
        // Broken symlink or a file removed mid-listing: still show the name.
      }
      entries.push({ name: dirent.name, type, size });
    }
    return finishListing(entries);
  }

  async function walk(root, { maxFiles = 20000, signal } = {}) {
    const start = resolve(root);
    const files = [];
    let truncated = false;
    const pending = [''];
    while (pending.length > 0 && !truncated) {
      if (signal && signal.aborted) throw new HarnessError('ABORTED', 'Interrupted while walking the directory tree.');
      const relativeDir = pending.pop();
      let dirents;
      try {
        dirents = await fsp.readdir(path.join(start, relativeDir), { withFileTypes: true });
      } catch (error) {
        if (relativeDir === '') {
          throw new HarnessError(errorCodeOf(error), `Cannot walk ${start}: ${error.message}`);
        }
        continue; // unreadable subdirectory: skip it rather than fail the whole walk
      }
      for (const dirent of dirents) {
        const relative = relativeDir ? `${relativeDir}/${dirent.name}` : dirent.name;
        if (dirent.isDirectory()) {
          if (!SKIPPED_DIRS.has(dirent.name)) pending.push(relative);
          continue;
        }
        let isFile = dirent.isFile();
        if (dirent.isSymbolicLink()) {
          // Follow links to files, never to directories (cycles, and trees outside the root).
          try {
            isFile = (await fsp.stat(path.join(start, relative))).isFile();
          } catch (_) {
            isFile = false;
          }
        }
        if (!isFile) continue;
        if (files.length >= maxFiles) {
          truncated = true;
          break;
        }
        files.push(relative);
      }
    }
    files.sort(compareNames);
    files.truncated = truncated;
    return files;
  }

  function start(command, options = {}) {
    const id = `bg-${++nextJob}`;
    const job = {
      id, command, started: Date.now(), running: true, exit_code: null,
      buffer: '', dropped: 0, child: null,
    };
    function append(chunk) {
      job.buffer += chunk.toString('utf8');
      const excess = job.buffer.length - BACKGROUND_BUFFER_CHARS;
      if (excess > 0) {
        // Ring buffer: keep the newest output, remember how much scrolled away.
        job.buffer = job.buffer.slice(excess);
        job.dropped += excess;
      }
    }
    function settle(code) {
      if (!job.running) return;
      job.running = false;
      job.exit_code = code;
    }
    try {
      job.child = spawnImpl('sh', ['-c', command], {
        cwd: options.cwd ? resolve(options.cwd) : baseCwd,
        env,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      throw new HarnessError('SPAWN_FAILED', `Could not start the command: ${error.message}`);
    }
    if (job.child.stdout) job.child.stdout.on('data', append);
    if (job.child.stderr) job.child.stderr.on('data', append);
    job.child.on('error', (error) => {
      append(`${error.message}\n`);
      settle(127);
    });
    job.child.on('close', (code, killSignal) => {
      settle(typeof code === 'number' ? code : 128 + (os.constants.signals[killSignal] || 9));
    });
    jobs.set(id, job);
    return Promise.resolve({ id });
  }

  function poll(id, { offset = 0, limit = POLL_LIMIT } = {}) {
    const job = jobs.get(id);
    if (!job) return Promise.reject(unknownJob(id));
    const from = Math.max(0, Number(offset) || 0);
    // Offsets count from the start of the job's output, even after old output scrolled away.
    const begin = Math.max(0, from - job.dropped);
    const output = job.buffer.slice(begin, begin + limit);
    return Promise.resolve({
      running: job.running,
      exit_code: job.exit_code,
      output,
      next_offset: job.dropped + begin + output.length,
      truncated: from < job.dropped,
    });
  }

  function kill(id) {
    const job = jobs.get(id);
    if (!job || !job.running) return Promise.resolve({ killed: false });
    return Promise.resolve({ killed: killProcessGroup(job.child) });
  }

  function list() {
    return [...jobs.values()].map((job) => ({
      id: job.id, command: job.command, running: job.running, started: job.started,
    }));
  }

  function close() {
    // Background commands must not outlive the session that started them.
    for (const job of jobs.values()) {
      if (job.running) killProcessGroup(job.child);
    }
  }

  return {
    kind: 'local',
    cwd: baseCwd,
    label: `local:${baseCwd}`,
    exec, readFile, writeFile, stat, listDir, walk, resolve, start, poll, kill, list, close,
  };
}

// ---------------------------------------------------------------------------------------------
// SSH transport
// ---------------------------------------------------------------------------------------------

/** Where background job logs live on the server. "$HOME" is expanded by the REMOTE shell. */
const REMOTE_BG_DIR = '"$HOME/.studio/bg"';

/** A file in the remote background directory, as one double-quoted shell word. `name` is generated here. */
function remoteBgFile(name) {
  return `"$HOME/.studio/bg/${name}"`;
}

/** Run a multi-line script with the remote `sh`, whatever the account's login shell is. */
function remoteScript(lines) {
  return `sh -c ${quote(lines.join('\n'))}`;
}

/** Script lines that stop with a recognisable message unless "$d" is a directory. */
const REQUIRE_DIRECTORY = [
  'if [ ! -d "$d" ]; then',
  '  if [ -e "$d" ]; then echo "$d: Not a directory" >&2; else echo "$d: No such file or directory" >&2; fi',
  '  exit 1',
  'fi',
];

/**
 * Script lines that point "$f" at the file a symlink leads to, following the last path component
 * by hand: `readlink -f` cannot resolve a link to a file that does not exist yet on every system.
 * Each $(... && echo x) keeps a name that ends in a newline from being cut by the substitution.
 */
const FOLLOW_SYMLINKS = [
  'hops=0',
  'while [ -L "$f" ]; do',
  '  hops=$((hops + 1))',
  '  [ "$hops" -le 40 ] || { echo "$f: Too many levels of symbolic links" >&2; exit 1; }',
  '  l=$(readlink -- "$f" && echo x) || { echo "$f: cannot read the symbolic link" >&2; exit 1; }',
  '  l=${l%?x}',
  '  case "$l" in',
  '    /*) f=$l ;;',
  '    *)',
  '      case "$f" in */*) p=${f%/*} ;; *) p=. ;; esac',
  '      [ -n "$p" ] || p=/',
  '      p=$(cd -P -- "$p" && pwd -P && echo x) || { echo "$f: cannot resolve the symbolic link" >&2; exit 1; }',
  '      p=${p%?x}',
  '      f=${p%/}/$l ;;',
  '  esac',
  'done',
];

function createSshTransport({ host, keyPath, cwd, env, spawnImpl = childProcess.spawn } = {}) {
  if (!host) throw new HarnessError('NO_SSH_HOST', 'No ssh host configured. Set STUDIO_SSH_HOST.');
  if (cwd && !String(cwd).startsWith('/')) {
    // A relative or "~/" directory cannot be resolved here: this process does not know the remote home.
    throw new HarnessError('BAD_CWD', `The working directory on the server must be an absolute path such as /srv/app (got ${JSON.stringify(String(cwd))}).`);
  }
  const baseCwd = cwd ? path.posix.normalize(String(cwd)) : '';
  const jobs = new Map();

  /**
   * Every remote path comes out of here starting with "/" or with a plain name character, so no
   * remote tool (find, stat, cat, mv, grep) can read it as an option or as a find operator.
   */
  function resolve(target) {
    const value = String(target === undefined || target === null || target === '' ? '.' : target);
    if (value.startsWith('/')) return path.posix.normalize(value);
    if (baseCwd) return path.posix.resolve(baseCwd, value);
    // Without a configured cwd the remote shell starts in $HOME, which we cannot know here:
    // leave relative paths relative so the remote side resolves them.
    const relative = path.posix.normalize(value);
    return /^[A-Za-z0-9_.]/.test(relative) ? relative : `./${relative}`;
  }

  /** Every remote call funnels through here so the argv shape is identical everywhere. */
  function runRemote(command, options = {}) {
    return runProcess('ssh', buildSshArgv({ host, keyPath, command }), { ...options, env, spawnImpl });
  }

  function withCwd(command, dir) {
    return dir ? `cd ${quote(dir)} && ${command}` : command;
  }

  function exec(command, options = {}) {
    const dir = options.cwd ? resolve(options.cwd) : baseCwd;
    return runRemote(withCwd(command, dir), {
      stdin: options.stdin,
      timeoutMs: options.timeoutMs,
      signal: options.signal,
      cap: options.cap,
    });
  }

  /** Turn a failed fixed command into the HarnessError the caller documented. */
  function remoteFailure(result, target, action) {
    const detail = String(result.stderr || '').trim();
    if (result.timed_out) return new HarnessError('ETIMEDOUT', `Timed out trying to ${action} ${target} over ssh.`);
    if (result.interrupted) return new HarnessError('ABORTED', `Interrupted while trying to ${action} ${target}.`);
    if (result.exit_code === 255) return new HarnessError('SSH_FAILED', `ssh to ${host} failed: ${detail || 'connection error'}`);
    if (/No such file or directory/i.test(detail)) {
      return new HarnessError('ENOENT', `No such file: ${target}. Check the path with list_dir or glob.`);
    }
    if (/Is a directory/i.test(detail)) {
      return new HarnessError('EISDIR', `${target} is a directory. Use list_dir to see its entries.`);
    }
    if (/Not a directory/i.test(detail)) return new HarnessError('ENOTDIR', `${target} is not a directory.`);
    if (/Not a regular file/i.test(detail)) return notRegularFile(target);
    if (/Permission denied/i.test(detail)) return new HarnessError('EACCES', `Permission denied: cannot ${action} ${target}.`);
    return new HarnessError('EIO', `Could not ${action} ${target}: ${detail || `exit code ${result.exit_code}`}`);
  }

  /** Read a regular file; a pipe or device is refused remotely instead of blocking `cat`. */
  async function readFile(target, options = {}) {
    const file = resolve(target);
    const command = remoteScript([
      `f=${quote(file)}`,
      'if [ -d "$f" ]; then echo "$f: Is a directory" >&2; exit 1; fi',
      'if [ -e "$f" ] && [ ! -f "$f" ]; then echo "$f: Not a regular file" >&2; exit 1; fi',
      'exec cat -- "$f"',
    ]);
    const result = await runRemote(command, { raw: true, maxBytes: MAX_FILE_BYTES + 1, signal: options.signal });
    if (result.exit_code !== 0) throw remoteFailure(result, file, 'read');
    if (result.truncated || result.stdout.length > MAX_FILE_BYTES) {
      throw new HarnessError('ETOOBIG', `${file} is over the 20 MiB limit. Use shell tools (head, grep) to inspect it.`);
    }
    return result.stdout;
  }

  /**
   * The remote half of writeFile, with the same guarantees as the local transport:
   * symlinks are followed, mode and owner are kept (cp -p), the upload is checked byte for byte
   * before it replaces anything, hard-linked files are rewritten in place, and a failed step
   * removes the temp file and leaves the original untouched.
   */
  function writeScript(file, bytes, isPrivate) {
    const temp = `.studio-tmp-${crypto.randomBytes(4).toString('hex')}`;
    const lines = [];
    if (isPrivate) lines.push('umask 077');
    lines.push(
      `f=${quote(file)}`,
      't=',
      'fail() { [ -z "$t" ] || rm -f -- "$t"; exit 1; }',
      ...FOLLOW_SYMLINKS,
      'if [ -d "$f" ]; then echo "$f: Is a directory" >&2; exit 1; fi',
      'case "$f" in */*) d=${f%/*} ;; *) d=. ;; esac',
      '[ -n "$d" ] || d=/',
      'mkdir -p -- "$d" || exit 1',
    );
    // No "--" for chmod (BSD chmod takes it for a file name); "$d" and "$t" never start with "-".
    if (isPrivate) lines.push('chmod 700 "$d" || exit 1');
    lines.push(
      `t="$f"${quote(temp)}`,
      'if [ -f "$f" ]; then cp -p -- "$f" "$t" || fail; fi',
      'cat > "$t" || fail',
    );
    if (isPrivate) lines.push('chmod 600 "$t" || fail');
    lines.push(
      'n=$(wc -c < "$t") || fail',
      `if [ "$((n))" -ne ${bytes} ]; then echo "short write: $((n)) of ${bytes} bytes arrived; the file was left unchanged" >&2; fail; fi`,
      'links=1',
      'if [ -f "$f" ]; then links=$(ls -ld -- "$f" | awk \'{ print $2 }\'); fi',
      'case "$links" in \'\'|*[!0-9]*) links=1 ;; esac',
      'if [ "$links" -gt 1 ]; then',
      '  cat -- "$t" > "$f" || fail',
      '  rm -f -- "$t"',
      'else',
      '  mv -f -- "$t" "$f" || fail',
      'fi',
    );
    return remoteScript(lines);
  }

  async function writeFile(target, text, options = {}) {
    const file = resolve(target);
    const data = text === undefined || text === null ? '' : text;
    const command = writeScript(file, byteLengthOf(data), Boolean(options.private));
    const result = await runRemote(command, { stdin: data });
    if (result.exit_code !== 0) throw remoteFailure(result, file, 'write');
  }

  async function stat(target) {
    const file = resolve(target);
    // -L follows symlinks, matching what the local transport reports.
    const result = await runRemote(`stat -L -c '%F\t%s\t%Y' -- ${quote(file)}`);
    if (result.exit_code !== 0) {
      const failure = remoteFailure(result, file, 'stat');
      if (failure.code === 'ENOENT' || failure.code === 'ENOTDIR') return null;
      throw failure;
    }
    const [kind, size, seconds] = result.stdout.trim().split('\t');
    let type = 'other';
    if (/^regular/.test(kind)) type = 'file';
    else if (kind === 'directory') type = 'dir';
    return { type, size: Number(size) || 0, mtimeMs: (Number(seconds) || 0) * 1000 };
  }

  async function listDir(target) {
    const dir = resolve(target);
    // -H: a symlinked directory named on the command line is listed, like the local transport does.
    const command = remoteScript([
      `d=${quote(dir)}`,
      ...REQUIRE_DIRECTORY,
      "exec find -H \"$d\" -mindepth 1 -maxdepth 1 -printf '%y\\t%s\\t%f\\n'",
    ]);
    const result = await runRemote(command, { cap: 2000000 });
    if (result.exit_code !== 0) throw remoteFailure(result, dir, 'list');
    const entries = [];
    for (const line of result.stdout.split('\n')) {
      const parts = line.split('\t');
      if (parts.length < 3) continue;
      const kind = parts[0];
      let type = 'other';
      if (kind === 'f') type = 'file';
      else if (kind === 'd') type = 'dir';
      entries.push({ name: parts.slice(2).join('\t'), type, size: Number(parts[1]) || 0 });
    }
    return finishListing(entries);
  }

  async function walk(root, { maxFiles = 20000, signal } = {}) {
    const start = resolve(root);
    const limit = Math.max(1, Math.floor(Number(maxFiles)) || 20000);
    // The directory is checked BEFORE the pipeline: `find | head` reports head's status, which
    // would turn a missing directory into an empty, apparently complete listing.
    // find does not follow symlinks below the start (-H only follows the start itself), so
    // symlinked directories are skipped for free.
    const command = remoteScript([
      `d=${quote(start)}`,
      ...REQUIRE_DIRECTORY,
      `find -H "$d" \\( -name .git -o -name node_modules \\) -prune -o -type f -printf '%P\\n' | head -n ${limit + 1}`,
    ]);
    const result = await runRemote(command, { cap: 8000000, signal });
    if (result.interrupted) throw new HarnessError('ABORTED', 'Interrupted while walking the directory tree.');
    if (result.exit_code !== 0 && !result.stdout) throw remoteFailure(result, start, 'walk');
    const lines = result.stdout.split('\n');
    // After a timeout the last line may be half a path.
    if (result.timed_out && !result.stdout.endsWith('\n')) lines.pop();
    const files = lines.filter((line) => line !== '' && !line.startsWith('...[truncated'));
    const truncated = files.length > limit || result.truncated || result.timed_out;
    const limited = files.slice(0, limit).sort(compareNames);
    limited.truncated = Boolean(truncated);
    return limited;
  }

  /**
   * Start a background command. Its log and exit code live in ~/.studio/bg on the server
   * (0700, created here), under an id nobody else can guess.
   * The `cd` happens INSIDE the nohup'd script: `cd dir && nohup ... &` would background the
   * whole and-list in a subshell that keeps the ssh session's output open until the job ends.
   */
  async function start(command, options = {}) {
    const id = `bg-${Date.now().toString(36)}-${crypto.randomBytes(8).toString('hex')}`;
    const log = remoteBgFile(`${id}.log`);
    const exitFile = remoteBgFile(`${id}.exit`);
    const dir = options.cwd ? resolve(options.cwd) : baseCwd;
    const job = [];
    if (dir) job.push(`cd ${quote(dir)} || { echo 1 > ${exitFile}; exit 1; }`);
    // The subshell makes an `exit` inside the command still reach the line that records the code.
    job.push(`(\n${command}\n)`, `echo $? > ${exitFile}`);
    const remote = remoteScript([
      `(umask 077 && mkdir -p -- ${REMOTE_BG_DIR} && chmod 700 ${REMOTE_BG_DIR} && : > ${log}) || exit 1`,
      `nohup sh -c ${quote(job.join('\n'))} >> ${log} 2>&1 < /dev/null &`,
      'echo $!',
    ]);
    const result = await runRemote(remote, { timeoutMs: 30000 });
    const pid = Number(String(result.stdout).trim().split('\n').pop());
    if (result.exit_code !== 0 || !Number.isInteger(pid) || pid <= 0) {
      throw new HarnessError('SPAWN_FAILED', `Could not start the command over ssh: ${String(result.stderr).trim() || `exit code ${result.exit_code}`}`);
    }
    jobs.set(id, { id, command, pid, log, exitFile, started: Date.now(), running: true, exit_code: null });
    return { id };
  }

  async function poll(id, { offset = 0, limit = POLL_LIMIT } = {}) {
    const job = jobs.get(id);
    if (!job) throw unknownJob(id);
    const from = Math.max(0, Math.floor(Number(offset)) || 0);
    const count = Math.max(1, Math.floor(Number(limit)) || POLL_LIMIT);
    // One round trip: liveness, recorded exit code, then the log from the byte offset onwards.
    const command = [
      `if kill -0 ${job.pid} 2>/dev/null; then echo running; else echo done; fi`,
      `cat ${job.exitFile} 2>/dev/null || echo`,
      `tail -c +${from + 1} ${job.log} 2>/dev/null | head -c ${count}`,
    ].join('; ');
    const result = await runRemote(command, { raw: true, timeoutMs: 30000 });
    if (result.exit_code === 255 || result.timed_out) throw remoteFailure(result, `the output of ${id}`, 'poll');

    const firstBreak = result.stdout.indexOf(0x0a);
    const secondBreak = firstBreak < 0 ? -1 : result.stdout.indexOf(0x0a, firstBreak + 1);
    if (secondBreak < 0) throw new HarnessError('EIO', `Unexpected reply while polling ${id}.`);
    const state = result.stdout.subarray(0, firstBreak).toString('utf8').trim();
    const exitText = result.stdout.subarray(firstBreak + 1, secondBreak).toString('utf8').trim();
    const body = result.stdout.subarray(secondBreak + 1);

    job.running = state === 'running';
    job.exit_code = !job.running && /^\d+$/.test(exitText) ? Number(exitText) : null;
    return {
      running: job.running,
      exit_code: job.exit_code,
      output: body.toString('utf8'),
      next_offset: from + body.length, // remote offsets are bytes because tail -c counts bytes
      truncated: false,
    };
  }

  async function kill(id) {
    const job = jobs.get(id);
    if (!job) return { killed: false };
    // Walk the tree bottom-up: the nohup'd shell shares its process group with the ssh session,
    // so there is no group to signal. Only the numeric pid we recorded is interpolated.
    const command = [
      'kill_tree() { for c in $(pgrep -P "$1" 2>/dev/null); do kill_tree "$c"; done; kill "$1" 2>/dev/null; }',
      `if kill -0 ${job.pid} 2>/dev/null; then kill_tree ${job.pid}; echo killed; else echo gone; fi`,
    ].join('; ');
    const result = await runRemote(command, { timeoutMs: 30000 });
    const killed = /(^|\n)killed\s*$/.test(String(result.stdout));
    if (killed || /(^|\n)gone\s*$/.test(String(result.stdout))) job.running = false;
    return { killed };
  }

  function list() {
    return [...jobs.values()].map((job) => ({
      id: job.id, command: job.command, running: job.running, started: job.started,
    }));
  }

  function close() {
    // Remote jobs were started with nohup precisely so they survive the session; nothing to release.
    jobs.clear();
  }

  return {
    kind: 'ssh',
    cwd: baseCwd,
    label: `ssh:${host}${baseCwd ? `:${baseCwd}` : ''}`,
    exec, readFile, writeFile, stat, listDir, walk, resolve, start, poll, kill, list, close,
  };
}

module.exports = {
  quote,
  buildSshArgv,
  resolveSshKey,
  runProcess,
  killProcessGroup,
  createLocalTransport,
  createSshTransport,
};
