'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const childProcess = require('node:child_process');

const transportModule = require('../companion/harness-transport.cjs');
const {
  quote, buildSshArgv, resolveSshKey, runProcess, createLocalTransport, createSshTransport,
} = transportModule;

/**
 * A stand-in for child_process.spawn: records every call and lets the test script the reply.
 * The handler runs once the caller has closed stdin, like a real command reading its input.
 */
function fakeSpawn(handler) {
  const calls = [];
  function spawnImpl(file, argv, options) {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.killed = false;
    const call = { file, argv, options, stdin: null, child };
    calls.push(call);
    child.kill = () => {
      child.killed = true;
      setImmediate(() => child.emit('close', null, 'SIGKILL'));
      return true;
    };
    child.stdin = {
      on() {},
      end(data) {
        call.stdin = data === undefined ? null : data;
        setImmediate(async () => {
          const reply = (await handler(call)) || {};
          if (reply.stdout) child.stdout.emit('data', Buffer.from(reply.stdout));
          if (reply.stderr) child.stderr.emit('data', Buffer.from(reply.stderr));
          if (reply.hang) return; // printed what it had, then stalled
          child.emit('close', reply.code === undefined ? 0 : reply.code, null);
        });
      },
    };
    return child;
  }
  spawnImpl.calls = calls;
  return spawnImpl;
}

async function tempDir(t) {
  const dir = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'studio-transport-')));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  return dir;
}

function sshPrefix(host = 'synthetic@host.invalid', keyPath = '/keys/synthetic') {
  return ['-i', keyPath, '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15', '--', host];
}

/** True when the local `sh` can run `probe`: some remote commands need GNU find or GNU stat. */
function shellCan(probe) {
  return childProcess.spawnSync('sh', ['-c', probe], { stdio: 'ignore' }).status === 0;
}
const HAS_GNU_FIND = shellCan("find . -maxdepth 0 -printf '%y' >/dev/null");
const HAS_GNU_STAT = shellCan("stat -L -c '%F' . >/dev/null");
const NEEDS_GNU_FIND = HAS_GNU_FIND ? false : 'the local find has no -printf (GNU findutils); the server does';
const NEEDS_GNU_STAT = HAS_GNU_STAT ? false : 'the local stat has no -c (GNU coreutils); the server does';

/**
 * An ssh transport whose "server" is this machine: the ssh argv prefix is checked and dropped and
 * the remote command string is executed by a real local shell. This is what exercises the quoting
 * and the behaviour of the generated commands; a fake spawn can only compare strings.
 * The shell starts in `home` (as an ssh login does) with HOME pointing there.
 */
function localShellSsh({ home, cwd = '', shell = 'sh', tamperStdin } = {}) {
  const commands = [];
  function spawnImpl(file, argv, options) {
    assert.equal(file, 'ssh');
    assert.deepEqual(argv.slice(0, -1), sshPrefix());
    commands.push(argv.at(-1));
    const child = childProcess.spawn(shell, ['-c', argv.at(-1)], { ...options, cwd: home, env: { ...process.env, HOME: home } });
    if (tamperStdin) {
      const end = child.stdin.end.bind(child.stdin);
      child.stdin.end = (data) => end(tamperStdin(data));
    }
    return child;
  }
  const transport = createSshTransport({ host: 'synthetic@host.invalid', keyPath: '/keys/synthetic', cwd, spawnImpl });
  return { transport, commands };
}

async function modeOf(file) {
  return (await fsp.stat(file)).mode & 0o777;
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (_) {
    return false;
  }
}

async function waitFor(predicate, ms = 1500) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
}

// ---- quoting and argv ----

test('quote wraps a value in single quotes and escapes embedded single quotes', () => {
  assert.equal(quote('plain'), "'plain'");
  assert.equal(quote("it's"), "'it'\\''s'");
  assert.equal(quote('$(rm -rf /); `x` "y"'), '\'$(rm -rf /); `x` "y"\'');
  assert.equal(quote(''), "''");
});

test('buildSshArgv returns exactly the argv the contract specifies, with "--" before the host', () => {
  assert.deepEqual(
    buildSshArgv({ host: 'root@example.invalid', keyPath: '/k/id', command: 'uptime && ls' }),
    ['-i', '/k/id', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15',
      '--', 'root@example.invalid', 'uptime && ls'],
  );
});

test('buildSshArgv refuses a host that ssh would read as an option', () => {
  for (const host of ['-oProxyCommand=id', '-J evil', '', undefined]) {
    assert.throws(() => buildSshArgv({ host, keyPath: '/k/id', command: 'uptime' }), { code: 'BAD_SSH_HOST' }, String(host));
  }
});

test('ssh itself parses a command that starts with "-" as a command, not as an option (ssh -G)', (t) => {
  // `ssh -G` only prints the configuration ssh would use; it never connects.
  const parse = (argv) => childProcess.spawnSync('ssh', ['-G', '-F', '/dev/null', ...argv], { encoding: 'utf8' });
  const injected = '-oProxyCommand=sh -c "id > /tmp/studio-synthetic-pwned"';
  const argv = buildSshArgv({ host: 'root@192.0.2.1', keyPath: '/k/id', command: injected });
  const parsed = parse(argv);
  if (parsed.error) return t.skip('no ssh client on this machine');
  assert.equal(parsed.status, 0, parsed.stderr);
  assert.match(parsed.stdout, /^hostname 192\.0\.2\.1$/m);
  assert.match(parsed.stdout, /^user root$/m);
  assert.doesNotMatch(parsed.stdout, /^proxycommand /m);

  const tunnel = parse(buildSshArgv({ host: 'root@192.0.2.1', keyPath: '/k/id', command: '-fND1080' }));
  assert.doesNotMatch(tunnel.stdout, /^dynamicforward /m);
  assert.match(tunnel.stdout, /^forkafterauthentication no$/m);

  // The same argv without the "--" is the defect: ssh takes the command as its own option.
  const withoutTerminator = parse(argv.filter((word) => word !== '--'));
  assert.match(withoutTerminator.stdout, /^proxycommand sh -c "id > \/tmp\/studio-synthetic-pwned"$/m);
});

// ---- ssh key resolution ----

test('resolveSshKey falls back to ~/.ssh/studio when VPS_SSH_KEY is unset', () => {
  const key = resolveSshKey({ env: {}, homeDir: '/home/synthetic' });
  assert.equal(key.keyPath, '/home/synthetic/.ssh/studio');
  key.cleanup();
});

test('resolveSshKey treats a plain value as a path and expands a leading tilde', () => {
  assert.equal(resolveSshKey({ env: { VPS_SSH_KEY: '~/keys/vps' }, homeDir: '/home/synthetic' }).keyPath, '/home/synthetic/keys/vps');
  assert.equal(resolveSshKey({ env: { VPS_SSH_KEY: '/abs/key' }, homeDir: '/home/synthetic' }).keyPath, '/abs/key');
});

test('resolveSshKey writes key content to a 0600 temp file and cleanup removes it', () => {
  const content = '-----BEGIN OPENSSH PRIVATE KEY-----\\nsynthetic-key-body\\n-----END OPENSSH PRIVATE KEY-----';
  const key = resolveSshKey({ env: { VPS_SSH_KEY: content }, homeDir: '/home/synthetic' });
  try {
    const written = fs.readFileSync(key.keyPath, 'utf8');
    assert.equal(written, '-----BEGIN OPENSSH PRIVATE KEY-----\nsynthetic-key-body\n-----END OPENSSH PRIVATE KEY-----\n');
    assert.equal(fs.statSync(key.keyPath).mode & 0o777, 0o600);
  } finally {
    key.cleanup();
  }
  assert.equal(fs.existsSync(key.keyPath), false);
  assert.equal(fs.existsSync(path.dirname(key.keyPath)), false);
});

// ---- runProcess ----

test('runProcess returns exit code, stdout and stderr of a real command', async () => {
  const result = await runProcess('sh', ['-c', 'echo hi; echo oops >&2; exit 3']);
  assert.equal(result.exit_code, 3);
  assert.equal(result.stdout, 'hi\n');
  assert.equal(result.stderr, 'oops\n');
  assert.equal(result.timed_out, false);
  assert.equal(result.interrupted, false);
});

test('runProcess feeds stdin and honours cwd and env', async (t) => {
  const dir = await tempDir(t);
  const result = await runProcess('sh', ['-c', 'cat; pwd; echo "$STUDIO_SYNTHETIC"'], {
    cwd: dir, env: { PATH: process.env.PATH, STUDIO_SYNTHETIC: 'synthetic-value' }, stdin: 'from stdin\n',
  });
  assert.equal(result.stdout, `from stdin\n${dir}\nsynthetic-value\n`);
});

test('runProcess spawns the child detached so it owns a process group', async () => {
  const spawnImpl = fakeSpawn(() => ({ stdout: 'ok' }));
  await runProcess('ssh', ['a'], { spawnImpl });
  assert.equal(spawnImpl.calls[0].options.detached, true);
});

test('runProcess caps combined output at 20000 chars by default, stdout first', async () => {
  const result = await runProcess('sh', ['-c', "head -c 30000 /dev/zero | tr '\\0' a; echo err-text >&2"]);
  assert.equal(result.stdout.slice(0, 20000), 'a'.repeat(20000));
  assert.equal(result.stdout.slice(20000), '\n...[truncated 10000 chars]');
  // stdout used the whole budget, so stderr is reduced to its truncation note.
  assert.match(result.stderr, /^\.\.\.\[truncated 9 chars\]$/);
  assert.equal(result.truncated, true);
});

test('runProcess gives stderr the room stdout left under the cap', async () => {
  const spawnImpl = fakeSpawn(() => ({ stdout: 'x'.repeat(60), stderr: 'e'.repeat(100) }));
  const result = await runProcess('cmd', [], { spawnImpl, cap: 100 });
  assert.equal(result.stdout, 'x'.repeat(60));
  assert.equal(result.stderr, `${'e'.repeat(40)}\n...[truncated 60 chars]`);
});

test('runProcess does not truncate output that fits the cap', async () => {
  const spawnImpl = fakeSpawn(() => ({ stdout: 'x'.repeat(50), stderr: 'e'.repeat(50) }));
  const result = await runProcess('cmd', [], { spawnImpl, cap: 100 });
  assert.equal(result.stdout.length, 50);
  assert.equal(result.stderr.length, 50);
  assert.equal(result.truncated, false);
});

test('runProcess defaults to a 120 second timeout', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const spawnImpl = fakeSpawn(() => ({ hang: true }));
  let settled = null;
  const pending = runProcess('ssh', ['x'], { spawnImpl }).then((result) => {
    settled = result;
  });
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(119999);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, null);
  assert.equal(spawnImpl.calls[0].child.killed, false);
  t.mock.timers.tick(1);
  await pending;
  assert.equal(settled.timed_out, true);
  assert.equal(settled.exit_code, 124);
  assert.equal(spawnImpl.calls[0].child.killed, true);
});

test('runProcess kills the whole process group on timeout', async () => {
  const started = Date.now();
  // The background sleep is a grandchild: only a group kill reaches it.
  const result = await runProcess('sh', ['-c', 'sleep 5 & echo $!; wait'], { timeoutMs: 150 });
  assert.equal(result.timed_out, true);
  assert.equal(result.exit_code, 124);
  assert.equal(result.interrupted, false);
  assert.ok(Date.now() - started < 2000, 'returned long before the sleep would have ended');
  const grandchild = Number(result.stdout.trim());
  assert.ok(Number.isInteger(grandchild) && grandchild > 1);
  assert.equal(await waitFor(() => !isAlive(grandchild)), true, 'grandchild was killed with the group');
});

test('runProcess kills the process group when the signal aborts', async () => {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 60);
  const started = Date.now();
  const result = await runProcess('sh', ['-c', 'sleep 5 & echo $!; wait'], { signal: controller.signal });
  assert.equal(result.interrupted, true);
  assert.equal(result.timed_out, false);
  assert.equal(result.exit_code, 130);
  assert.ok(Date.now() - started < 2000);
  assert.equal(await waitFor(() => !isAlive(Number(result.stdout.trim()))), true);
});

test('runProcess does not spawn anything when the signal is already aborted', async () => {
  const spawnImpl = fakeSpawn(() => ({}));
  const controller = new AbortController();
  controller.abort();
  const result = await runProcess('ssh', [], { spawnImpl, signal: controller.signal });
  assert.equal(result.interrupted, true);
  assert.equal(spawnImpl.calls.length, 0);
});

test('runProcess falls back to child.kill for a child that is not a real process', async () => {
  const spawnImpl = fakeSpawn(() => ({ hang: true }));
  const result = await runProcess('ssh', [], { spawnImpl, timeoutMs: 20 });
  assert.equal(result.timed_out, true);
  assert.equal(spawnImpl.calls[0].child.killed, true);
});

test('runProcess reports a command that cannot be spawned as exit code 127', async () => {
  const result = await runProcess('/nonexistent/studio-synthetic-binary', []);
  assert.equal(result.exit_code, 127);
  assert.match(result.stderr, /ENOENT/);
});

test('runProcess raw mode returns stdout as a Buffer capped by maxBytes', async () => {
  const bytes = Buffer.from([0, 1, 2, 255, 254]);
  const spawnImpl = fakeSpawn(() => ({ stdout: bytes }));
  const whole = await runProcess('cat', [], { spawnImpl, raw: true });
  assert.ok(Buffer.isBuffer(whole.stdout));
  assert.deepEqual([...whole.stdout], [0, 1, 2, 255, 254]);
  assert.equal(whole.truncated, false);
  const cut = await runProcess('cat', [], { spawnImpl, raw: true, maxBytes: 3 });
  assert.deepEqual([...cut.stdout], [0, 1, 2]);
  assert.equal(cut.truncated, true);
});

// ---- local transport ----

test('local transport reports its kind, cwd and label and resolves paths against cwd', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  assert.equal(transport.kind, 'local');
  assert.equal(transport.cwd, dir);
  assert.equal(transport.label, `local:${dir}`);
  assert.equal(transport.resolve('a/b.txt'), path.join(dir, 'a/b.txt'));
  assert.equal(transport.resolve('/abs/x'), '/abs/x');
  assert.equal(transport.resolve(), dir);
});

test('local exec runs in the transport cwd or in a cwd given per call', async (t) => {
  const dir = await tempDir(t);
  await fsp.mkdir(path.join(dir, 'sub'));
  const transport = createLocalTransport({ cwd: dir });
  assert.equal((await transport.exec('pwd')).stdout.trim(), dir);
  assert.equal((await transport.exec('pwd', { cwd: 'sub' })).stdout.trim(), path.join(dir, 'sub'));
  const piped = await transport.exec('cat', { stdin: 'piped' });
  assert.equal(piped.stdout, 'piped');
  const slow = await transport.exec('sleep 5', { timeoutMs: 80 });
  assert.equal(slow.timed_out, true);
  assert.equal(slow.exit_code, 124);
});

test('local readFile returns a Buffer and fails with ENOENT, EISDIR and ETOOBIG', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  await fsp.writeFile(path.join(dir, 'a.txt'), 'hello');
  const buffer = await transport.readFile('a.txt');
  assert.ok(Buffer.isBuffer(buffer));
  assert.equal(buffer.toString(), 'hello');
  await assert.rejects(transport.readFile('missing.txt'), { code: 'ENOENT' });
  await assert.rejects(transport.readFile('.'), { code: 'EISDIR' });
  // A sparse file is over the limit without writing 20 MiB to disk.
  await fsp.truncate(path.join(dir, 'a.txt'), 20 * 1024 * 1024 + 1);
  await assert.rejects(transport.readFile('a.txt'), { code: 'ETOOBIG' });
});

test('local readFile refuses a FIFO at once instead of waiting for a writer', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  childProcess.execFileSync('mkfifo', [path.join(dir, 'pipe')]);
  const started = Date.now();
  await assert.rejects(transport.readFile('pipe'), { code: 'NOT_A_FILE' });
  await assert.rejects(transport.readFile('/dev/zero'), { code: 'NOT_A_FILE' });
  assert.ok(Date.now() - started < 1000, 'neither read blocked');
});

test('local writeFile creates parent directories, replaces atomically and leaves no temp file', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  const file = path.join(dir, 'deep/er/file.txt');
  await transport.writeFile('deep/er/file.txt', 'one');
  const first = await fsp.stat(file);
  await transport.writeFile('deep/er/file.txt', 'two');
  assert.equal(await fsp.readFile(file, 'utf8'), 'two');
  assert.deepEqual(await fsp.readdir(path.join(dir, 'deep/er')), ['file.txt']);
  // Atomic means a NEW file is renamed over the old one; writing into the old file would keep its inode.
  assert.notEqual((await fsp.stat(file)).ino, first.ino);

  // A reader racing many rewrites only ever sees one complete version, never an empty or half-written file.
  const versions = ['a'.repeat(400000), 'b'.repeat(400000)];
  await transport.writeFile('deep/er/file.txt', versions[0]);
  let writing = true;
  const seen = new Set();
  const reader = (async () => {
    while (writing) seen.add(await fsp.readFile(file, 'utf8'));
  })();
  for (let i = 1; i <= 40; i += 1) await transport.writeFile('deep/er/file.txt', versions[i % 2]);
  writing = false;
  await reader;
  for (const content of seen) assert.ok(versions.includes(content), `reader saw a partial file of ${content.length} chars`);
  assert.deepEqual(await fsp.readdir(path.join(dir, 'deep/er')), ['file.txt']);
});

test('local writeFile through a symlink rewrites the target and keeps the link', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  await fsp.mkdir(path.join(dir, 'real'));
  await fsp.writeFile(path.join(dir, 'real/t.sh'), 'echo hi\n', { mode: 0o755 });
  await fsp.chmod(path.join(dir, 'real/t.sh'), 0o755);
  await fsp.symlink('real/t.sh', path.join(dir, 'link.sh')); // relative, like stow and sites-enabled
  await fsp.symlink(path.join(dir, 'link.sh'), path.join(dir, 'link-to-link.sh'));

  await transport.writeFile('link.sh', 'echo yo\n');
  assert.equal((await fsp.lstat(path.join(dir, 'link.sh'))).isSymbolicLink(), true);
  assert.equal(await fsp.readFile(path.join(dir, 'real/t.sh'), 'utf8'), 'echo yo\n');
  assert.equal(await modeOf(path.join(dir, 'real/t.sh')), 0o755);

  await transport.writeFile('link-to-link.sh', 'echo two hops\n');
  assert.equal((await fsp.lstat(path.join(dir, 'link-to-link.sh'))).isSymbolicLink(), true);
  assert.equal((await fsp.lstat(path.join(dir, 'link.sh'))).isSymbolicLink(), true);
  assert.equal(await fsp.readFile(path.join(dir, 'real/t.sh'), 'utf8'), 'echo two hops\n');

  // A link to a file that does not exist yet creates that file; the link is not replaced.
  await fsp.symlink('real/new.txt', path.join(dir, 'dangling'));
  await transport.writeFile('dangling', 'made');
  assert.equal((await fsp.lstat(path.join(dir, 'dangling'))).isSymbolicLink(), true);
  assert.equal(await fsp.readFile(path.join(dir, 'real/new.txt'), 'utf8'), 'made');

  await fsp.symlink('loop-b', path.join(dir, 'loop-a'));
  await fsp.symlink('loop-a', path.join(dir, 'loop-b'));
  await assert.rejects(transport.writeFile('loop-a', 'x'), { code: 'ELOOP' });
  assert.deepEqual((await fsp.readdir(dir)).filter((name) => name.includes('studio-tmp')), []);
});

test('local writeFile keeps hard links together', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  await fsp.writeFile(path.join(dir, 'h1'), 'old');
  await fsp.link(path.join(dir, 'h1'), path.join(dir, 'h2'));
  await transport.writeFile('h1', 'new for both names');
  assert.equal(await fsp.readFile(path.join(dir, 'h2'), 'utf8'), 'new for both names');
  assert.equal((await fsp.stat(path.join(dir, 'h1'))).ino, (await fsp.stat(path.join(dir, 'h2'))).ino);
});

test('local writeFile with private: true makes the directory 0700 and the file 0600', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  await transport.writeFile('store/s1/1/0.blob', 'SECRET=synthetic', { private: true });
  assert.equal(await modeOf(path.join(dir, 'store/s1/1/0.blob')), 0o600);
  for (const sub of ['store', 'store/s1', 'store/s1/1']) assert.equal(await modeOf(path.join(dir, sub)), 0o700, sub);
  await transport.writeFile('store/s1/1/0.blob', 'again', { private: true });
  assert.equal(await modeOf(path.join(dir, 'store/s1/1/0.blob')), 0o600);
});

test('local writeFile keeps the mode of the file it replaces', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  await fsp.writeFile(path.join(dir, 'run.sh'), '#!/bin/sh\n', { mode: 0o755 });
  await fsp.chmod(path.join(dir, 'run.sh'), 0o755);
  await transport.writeFile('run.sh', '#!/bin/sh\necho hi\n');
  assert.equal((await fsp.stat(path.join(dir, 'run.sh'))).mode & 0o777, 0o755);
});

test('local writeFile fails with a HarnessError when the target is a directory', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  await fsp.mkdir(path.join(dir, 'folder'));
  await assert.rejects(transport.writeFile('folder', 'x'), (error) => typeof error.code === 'string' && error.name !== 'TypeError');
  assert.deepEqual(await fsp.readdir(dir), ['folder']);
});

test('local stat describes files and directories and returns null for missing paths', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  await fsp.writeFile(path.join(dir, 'a.txt'), '12345');
  const file = await transport.stat('a.txt');
  assert.equal(file.type, 'file');
  assert.equal(file.size, 5);
  assert.equal(typeof file.mtimeMs, 'number');
  assert.equal((await transport.stat('.')).type, 'dir');
  assert.equal(await transport.stat('nope'), null);
  assert.equal(await transport.stat('a.txt/child'), null);
});

test('local listDir returns sorted entries with type and size', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  await fsp.writeFile(path.join(dir, 'b.txt'), 'bb');
  await fsp.writeFile(path.join(dir, 'a.txt'), 'a');
  await fsp.mkdir(path.join(dir, 'c-dir'));
  const entries = await transport.listDir('.');
  assert.deepEqual(entries.map((entry) => [entry.name, entry.type]), [['a.txt', 'file'], ['b.txt', 'file'], ['c-dir', 'dir']]);
  assert.equal(entries[1].size, 2);
  assert.equal(entries.truncated, false);
  await assert.rejects(transport.listDir('missing'), { code: 'ENOENT' });
  await assert.rejects(transport.listDir('a.txt'), { code: 'ENOTDIR' });
});

test('local listDir stops at 1000 entries and flags the array as truncated', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  await Promise.all(Array.from({ length: 1003 }, (_, i) => fsp.writeFile(path.join(dir, `f${String(i).padStart(4, '0')}`), '')));
  const entries = await transport.listDir('.');
  assert.equal(entries.length, 1000);
  assert.equal(entries.truncated, true);
  assert.equal(entries[0].name, 'f0000');
});

test('local walk returns relative file paths and skips .git, node_modules and symlinked directories', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  await fsp.mkdir(path.join(dir, 'src/deep'), { recursive: true });
  await fsp.mkdir(path.join(dir, '.git'));
  await fsp.mkdir(path.join(dir, 'src/node_modules/pkg'), { recursive: true });
  await fsp.writeFile(path.join(dir, 'top.txt'), '');
  await fsp.writeFile(path.join(dir, 'src/a.js'), '');
  await fsp.writeFile(path.join(dir, 'src/deep/b.js'), '');
  await fsp.writeFile(path.join(dir, '.git/config'), '');
  await fsp.writeFile(path.join(dir, 'src/node_modules/pkg/index.js'), '');
  await fsp.symlink(path.join(dir, 'src'), path.join(dir, 'linked-dir'));
  await fsp.symlink(path.join(dir, 'top.txt'), path.join(dir, 'linked-file.txt'));
  const files = await transport.walk('.');
  assert.deepEqual([...files], ['linked-file.txt', 'src/a.js', 'src/deep/b.js', 'top.txt']);
  assert.equal(files.truncated, false);
});

test('local walk honours maxFiles and an aborted signal', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  for (const name of ['a', 'b', 'c']) await fsp.writeFile(path.join(dir, name), '');
  const limited = await transport.walk('.', { maxFiles: 2 });
  assert.equal(limited.length, 2);
  assert.equal(limited.truncated, true);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(transport.walk('.', { signal: controller.signal }), { code: 'ABORTED' });
  await assert.rejects(transport.walk('missing'), { code: 'ENOENT' });
});

test('local background commands can be started, polled incrementally and listed', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  t.after(() => transport.close());
  const { id } = await transport.start('echo first; echo second >&2; exit 4');
  assert.match(id, /^bg-\d+$/);
  assert.equal(await waitFor(async () => !(await transport.poll(id)).running), true);
  const all = await transport.poll(id);
  assert.equal(all.exit_code, 4);
  assert.match(all.output, /first/);
  assert.match(all.output, /second/);
  assert.equal(all.next_offset, all.output.length);
  assert.equal(all.truncated, false);
  const rest = await transport.poll(id, { offset: 6 });
  assert.equal(rest.output, all.output.slice(6));
  const listed = transport.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, id);
  assert.equal(listed[0].command, 'echo first; echo second >&2; exit 4');
  assert.equal(listed[0].running, false);
  assert.equal(typeof listed[0].started, 'number');
});

test('local background output is a 200k ring buffer that reports lost output', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  t.after(() => transport.close());
  const { id } = await transport.start("head -c 250000 /dev/zero | tr '\\0' z");
  assert.equal(await waitFor(async () => !(await transport.poll(id)).running), true);
  const fromStart = await transport.poll(id, { offset: 0, limit: 1000000 });
  assert.equal(fromStart.truncated, true);
  assert.equal(fromStart.output.length, 200000);
  assert.equal(fromStart.next_offset, 250000);
  const tail = await transport.poll(id, { offset: 249990 });
  assert.equal(tail.output, 'z'.repeat(10));
  assert.equal(tail.truncated, false);
});

test('local kill stops a running background command and its children', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  t.after(() => transport.close());
  const { id } = await transport.start('sleep 5 & echo $!; wait');
  assert.equal(await waitFor(async () => /\d+/.test((await transport.poll(id)).output)), true);
  const grandchild = Number((await transport.poll(id)).output.trim());
  assert.equal((await transport.poll(id)).running, true);
  assert.deepEqual(await transport.kill(id), { killed: true });
  assert.equal(await waitFor(async () => !(await transport.poll(id)).running), true);
  assert.equal(await waitFor(() => !isAlive(grandchild)), true);
  assert.deepEqual(await transport.kill(id), { killed: false });
  assert.deepEqual(await transport.kill('bg-999'), { killed: false });
  await assert.rejects(transport.poll('bg-999'), { code: 'NO_SUCH_JOB' });
});

test('local close kills background commands that are still running', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  const { id } = await transport.start('sleep 5');
  transport.close();
  assert.equal(await waitFor(async () => !(await transport.poll(id)).running), true);
});

// ---- ssh transport (fake spawn only) ----

function sshTransport(handler, options = {}) {
  const spawnImpl = fakeSpawn(handler);
  const transport = createSshTransport({
    host: 'synthetic@host.invalid', keyPath: '/keys/synthetic', cwd: '/srv/app', spawnImpl, ...options,
  });
  return { transport, spawnImpl };
}

test('ssh transport reports its kind and label and resolves against the remote cwd', () => {
  const { transport } = sshTransport(() => ({}));
  assert.equal(transport.kind, 'ssh');
  assert.equal(transport.cwd, '/srv/app');
  assert.equal(transport.label, 'ssh:synthetic@host.invalid:/srv/app');
  assert.equal(transport.resolve('a/../b.txt'), '/srv/app/b.txt');
  assert.equal(transport.resolve('/etc/hosts'), '/etc/hosts');
  const { transport: homeless } = sshTransport(() => ({}), { cwd: undefined });
  assert.equal(homeless.resolve('notes.txt'), 'notes.txt');
});

test('ssh resolve never returns a path a remote tool could read as an option or a find operator', () => {
  const { transport: homeless } = sshTransport(() => ({}), { cwd: '' });
  assert.equal(homeless.resolve('-delete'), './-delete');
  assert.equal(homeless.resolve('--help'), './--help');
  assert.equal(homeless.resolve('!'), './!');
  assert.equal(homeless.resolve('('), './(');
  assert.equal(homeless.resolve('sub/../-rf'), './-rf');
  assert.equal(homeless.resolve('.hidden/x'), '.hidden/x');
  assert.equal(homeless.resolve(), '.');
  const { transport } = sshTransport(() => ({}));
  assert.equal(transport.resolve('-delete'), '/srv/app/-delete');
});

test('ssh transport insists on an absolute remote cwd instead of resolving it against the local one', () => {
  for (const cwd of ['app', './app', '~/app', '~']) {
    assert.throws(
      () => createSshTransport({ host: 'synthetic@host.invalid', keyPath: '/k', cwd }),
      (error) => error.code === 'BAD_CWD' && error.message.includes(JSON.stringify(cwd)),
      cwd,
    );
  }
  const tidy = createSshTransport({ host: 'synthetic@host.invalid', keyPath: '/k', cwd: '/srv//app/' });
  assert.equal(tidy.resolve('x.txt'), '/srv/app/x.txt');
});

test('createSshTransport refuses to exist without a host', () => {
  assert.throws(() => createSshTransport({ keyPath: '/k' }), { code: 'NO_SSH_HOST' });
});

test('ssh exec spawns ssh with the exact argv and prefixes cd when a cwd is set', async () => {
  const { transport, spawnImpl } = sshTransport(() => ({ stdout: 'out', stderr: 'err', code: 7 }));
  const result = await transport.exec('ls -la');
  assert.equal(spawnImpl.calls[0].file, 'ssh');
  assert.deepEqual(spawnImpl.calls[0].argv, [...sshPrefix(), "cd '/srv/app' && ls -la"]);
  assert.deepEqual(
    { exit_code: result.exit_code, stdout: result.stdout, stderr: result.stderr, timed_out: result.timed_out, interrupted: result.interrupted },
    { exit_code: 7, stdout: 'out', stderr: 'err', timed_out: false, interrupted: false },
  );
  await transport.exec('pwd', { cwd: "it's here", stdin: 'data' });
  assert.equal(spawnImpl.calls[1].argv.at(-1), "cd '/srv/app/it'\\''s here' && pwd");
  assert.equal(spawnImpl.calls[1].stdin, 'data');
});

test('ssh exec sends the bare command when no cwd is configured', async () => {
  const { transport, spawnImpl } = sshTransport(() => ({}), { cwd: '' });
  await transport.exec('uptime');
  assert.deepEqual(spawnImpl.calls[0].argv, [...sshPrefix(), 'uptime']);
});

test('ssh readFile runs cat with the quoted path and returns raw bytes', async () => {
  const { transport, spawnImpl } = sshTransport(() => ({ stdout: Buffer.from([0x89, 0x50, 0x00, 0xff]) }));
  const buffer = await transport.readFile("dir/it's.bin");
  assert.deepEqual([...buffer], [0x89, 0x50, 0x00, 0xff]);
  // The path travels as one quoted word inside a script that refuses anything but a regular file.
  const command = spawnImpl.calls[0].argv.at(-1);
  assert.ok(command.startsWith('sh -c '), command);
  assert.ok(command.includes(quote("f='/srv/app/dir/it'\\''s.bin'").slice(1, -1)), command);
  assert.ok(command.includes('exec cat -- "$f"'), command);
  assert.deepEqual(spawnImpl.calls[0].argv.slice(0, -1), sshPrefix());
});

test('ssh readFile maps remote failures to ENOENT, EISDIR, ETOOBIG and SSH_FAILED', async () => {
  const missing = sshTransport(() => ({ stderr: 'cat: /srv/app/x: No such file or directory\n', code: 1 }));
  await assert.rejects(missing.transport.readFile('x'), { code: 'ENOENT' });
  const directory = sshTransport(() => ({ stderr: 'cat: /srv/app: Is a directory\n', code: 1 }));
  await assert.rejects(directory.transport.readFile('.'), { code: 'EISDIR' });
  const special = sshTransport(() => ({ stderr: '/srv/app/pipe: Not a regular file\n', code: 1 }));
  await assert.rejects(special.transport.readFile('pipe'), { code: 'NOT_A_FILE' });
  const huge = sshTransport(() => ({ stdout: Buffer.alloc(20 * 1024 * 1024 + 2) }));
  await assert.rejects(huge.transport.readFile('big'), { code: 'ETOOBIG' });
  const down = sshTransport(() => ({ stderr: 'ssh: connect to host host.invalid port 22: Connection refused\n', code: 255 }));
  await assert.rejects(down.transport.readFile('x'), { code: 'SSH_FAILED' });
});

test('ssh writeFile pipes the text on stdin to one remote script', async () => {
  const { transport, spawnImpl } = sshTransport(() => ({}));
  await transport.writeFile('conf/app.env', 'KEY=synthetic-value\n');
  assert.equal(spawnImpl.calls.length, 1);
  assert.equal(spawnImpl.calls[0].stdin, 'KEY=synthetic-value\n');
  assert.deepEqual(spawnImpl.calls[0].argv.slice(0, -1), sshPrefix());
  const command = spawnImpl.calls[0].argv.at(-1);
  assert.ok(command.startsWith('sh -c '), command);
  assert.ok(command.includes('/srv/app/conf/app.env'), command);
  // The byte count of the upload is part of the script, so a cut-off upload cannot replace the file.
  assert.ok(command.includes('-ne 20 ]'), command);
});

test('ssh writeFile throws when the remote command fails', async () => {
  const { transport } = sshTransport(() => ({ stderr: 'mkdir: cannot create directory: Permission denied\n', code: 1 }));
  await assert.rejects(transport.writeFile('/root/x', 'x'), { code: 'EACCES' });
});

test('ssh stat parses the remote stat output and returns null for a missing path', async () => {
  const file = sshTransport(() => ({ stdout: 'regular file\t42\t1700000000\n' }));
  assert.deepEqual(await file.transport.stat('a.txt'), { type: 'file', size: 42, mtimeMs: 1700000000000 });
  assert.equal(file.spawnImpl.calls[0].argv.at(-1), "stat -L -c '%F\t%s\t%Y' -- '/srv/app/a.txt'");
  const empty = sshTransport(() => ({ stdout: 'regular empty file\t0\t1700000001\n' }));
  assert.equal((await empty.transport.stat('e')).type, 'file');
  const dir = sshTransport(() => ({ stdout: 'directory\t4096\t1700000002\n' }));
  assert.equal((await dir.transport.stat('.')).type, 'dir');
  const socket = sshTransport(() => ({ stdout: 'socket\t0\t1700000003\n' }));
  assert.equal((await socket.transport.stat('s')).type, 'other');
  const missing = sshTransport(() => ({ stderr: "stat: cannot statx '/srv/app/x': No such file or directory\n", code: 1 }));
  assert.equal(await missing.transport.stat('x'), null);
  const down = sshTransport(() => ({ stderr: 'Connection timed out', code: 255 }));
  await assert.rejects(down.transport.stat('x'), { code: 'SSH_FAILED' });
});

test('ssh listDir parses find output into sorted entries', async () => {
  const { transport, spawnImpl } = sshTransport(() => ({ stdout: 'f\t12\tzeta.txt\nd\t4096\talpha\nl\t9\tlink\n' }));
  const entries = await transport.listDir('.');
  assert.deepEqual([...entries], [
    { name: 'alpha', type: 'dir', size: 4096 },
    { name: 'link', type: 'other', size: 9 },
    { name: 'zeta.txt', type: 'file', size: 12 },
  ]);
  assert.equal(entries.truncated, false);
  const command = spawnImpl.calls[0].argv.at(-1);
  assert.ok(command.includes("d='\\''/srv/app'\\''"), command);
  // -H lists a directory reached through a symlink; the start point is a quoted variable, never a bare word.
  assert.ok(command.includes('exec find -H "$d" -mindepth 1 -maxdepth 1 -printf'), command);
  const missing = sshTransport(() => ({ stderr: "find: '/srv/app/x': No such file or directory\n", code: 1 }));
  await assert.rejects(missing.transport.listDir('x'), { code: 'ENOENT' });
  const notDir = sshTransport(() => ({ stderr: '/srv/app/a.txt: Not a directory\n', code: 1 }));
  await assert.rejects(notDir.transport.listDir('a.txt'), { code: 'ENOTDIR' });
});

test('ssh listDir and walk never hand find a start point that looks like an expression', async () => {
  const { transport, spawnImpl } = sshTransport(() => ({ stderr: './-delete: No such file or directory\n', code: 1 }), { cwd: '' });
  await assert.rejects(transport.listDir('-delete'), { code: 'ENOENT' });
  await assert.rejects(transport.walk('-delete'), { code: 'ENOENT' });
  for (const call of spawnImpl.calls) {
    const command = call.argv.at(-1);
    assert.ok(command.includes("d='\\''./-delete'\\''"), command);
    assert.doesNotMatch(command, /find (-H )?'?-delete/);
  }
});

test('ssh listDir flags more than 1000 entries as truncated', async () => {
  const lines = Array.from({ length: 1002 }, (_, i) => `f\t1\tn${String(i).padStart(4, '0')}`).join('\n');
  const { transport } = sshTransport(() => ({ stdout: `${lines}\n` }));
  const entries = await transport.listDir('.');
  assert.equal(entries.length, 1000);
  assert.equal(entries.truncated, true);
});

test('ssh walk prunes .git and node_modules remotely and returns sorted relative paths', async () => {
  const { transport, spawnImpl } = sshTransport(() => ({ stdout: 'src/b.js\nREADME.md\nsrc/a.js\n' }));
  const files = await transport.walk('.', { maxFiles: 50 });
  assert.deepEqual([...files], ['README.md', 'src/a.js', 'src/b.js']);
  assert.equal(files.truncated, false);
  const command = spawnImpl.calls[0].argv.at(-1);
  assert.ok(command.includes("d='\\''/srv/app'\\''"), command);
  assert.ok(
    command.includes("find -H \"$d\" \\( -name .git -o -name node_modules \\) -prune -o -type f -printf '\\''%P\\n'\\'' | head -n 51"),
    command,
  );
  const many = sshTransport(() => ({ stdout: 'a\nb\nc\n' }));
  const limited = await many.transport.walk('.', { maxFiles: 2 });
  assert.deepEqual([...limited], ['a', 'b']);
  assert.equal(limited.truncated, true);
});

test('ssh walk reports a listing cut short by the timeout as truncated, and an empty one as ETIMEDOUT', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  const partial = sshTransport(() => ({ stdout: 'a.js\nb.js\nhalf-a-na', hang: true }));
  const walking = partial.transport.walk('.');
  await settle();
  t.mock.timers.tick(120000);
  const files = await walking;
  assert.deepEqual([...files], ['a.js', 'b.js']); // the cut-off last line is dropped
  assert.equal(files.truncated, true);

  const silent = sshTransport(() => ({ hang: true }));
  const stuck = assert.rejects(silent.transport.walk('.'), { code: 'ETIMEDOUT' });
  await settle();
  t.mock.timers.tick(120000);
  await stuck;
});

test('ssh background commands use nohup, a private log file, tail and kill -0', async () => {
  const replies = [
    { stdout: '4242\n' },
    { stdout: 'running\n\nhello ' },
    { stdout: 'done\n3\nworld\n' },
    { stdout: 'gone\n' },
  ];
  const { transport, spawnImpl } = sshTransport(() => replies.shift());

  const { id } = await transport.start("npm run dev -- --name 'x'");
  // 64 random bits: the log name cannot be guessed or pre-created by another account on the server.
  assert.match(id, /^bg-[a-z0-9]+-[0-9a-f]{16}$/);
  const startCommand = spawnImpl.calls[0].argv.at(-1);
  // The cd is INSIDE the nohup'd script. "cd dir && nohup ... &" in front of it is the shape that
  // keeps the ssh session open under bash until the job ends.
  assert.ok(!startCommand.startsWith('cd '), startCommand);
  assert.ok(startCommand.includes('nohup sh -c '), startCommand);
  assert.ok(startCommand.includes(`"$HOME/.studio/bg/${id}.log"`), startCommand);
  assert.ok(!startCommand.includes('/tmp/'), startCommand);
  assert.ok(startCommand.includes('npm run dev -- --name '), startCommand);
  assert.deepEqual(transport.list().map((job) => [job.id, job.running]), [[id, true]]);

  const first = await transport.poll(id);
  assert.deepEqual(first, { running: true, exit_code: null, output: 'hello ', next_offset: 6, truncated: false });
  const firstCommand = spawnImpl.calls[1].argv.at(-1);
  assert.ok(firstCommand.includes('kill -0 4242'), firstCommand);
  assert.ok(firstCommand.includes(`tail -c +1 "$HOME/.studio/bg/${id}.log"`), firstCommand);

  const second = await transport.poll(id, { offset: first.next_offset });
  assert.deepEqual(second, { running: false, exit_code: 3, output: 'world\n', next_offset: 12, truncated: false });
  assert.ok(spawnImpl.calls[2].argv.at(-1).includes(`tail -c +7 "$HOME/.studio/bg/${id}.log"`));
  assert.equal(transport.list()[0].running, false);

  assert.deepEqual(await transport.kill(id), { killed: false });
  assert.ok(spawnImpl.calls[3].argv.at(-1).includes('kill -0 4242'));
  assert.deepEqual(await transport.kill('bg-unknown'), { killed: false });
  await assert.rejects(transport.poll('bg-unknown'), { code: 'NO_SUCH_JOB' });
});

test('ssh kill reports killed when the remote process was still alive', async () => {
  const replies = [{ stdout: '777\n' }, { stdout: 'killed\n' }];
  const { transport } = sshTransport(() => replies.shift());
  const { id } = await transport.start('sleep 600');
  assert.deepEqual(await transport.kill(id), { killed: true });
  assert.equal(transport.list()[0].running, false);
});

test('ssh start fails loudly when the remote shell does not report a pid', async () => {
  const { transport } = sshTransport(() => ({ stderr: 'Permission denied (publickey).\n', code: 255 }));
  await assert.rejects(transport.start('sleep 1'), { code: 'SPAWN_FAILED' });
});

// ---- ssh transport, generated commands executed by a real local shell ----

// One name with everything a shell could trip over: spaces, both quotes, a dollar, a newline, a leading dash.
const AWKWARD = '-we ird \'q" $HOME\n-x.sh';

test('ssh writeFile and readFile survive awkward names when the commands run in a real shell', async (t) => {
  const home = await tempDir(t);
  for (const cwd of [home, '']) {
    const { transport } = localShellSsh({ home, cwd });
    const content = 'line one\n$(touch pwned) `touch pwned` \'"\\ \u00e9\n';
    await transport.writeFile(AWKWARD, content);
    await transport.writeFile(`sub dir/-${AWKWARD}`, content);
    assert.equal(await fsp.readFile(path.join(home, AWKWARD), 'utf8'), content);
    assert.equal((await transport.readFile(AWKWARD)).toString('utf8'), content);
    assert.equal((await transport.readFile(`sub dir/-${AWKWARD}`)).toString('utf8'), content);
    assert.deepEqual((await fsp.readdir(home)).sort(), [AWKWARD, 'sub dir'].sort(), 'nothing else was created, no temp file is left');
    await fsp.rm(path.join(home, AWKWARD));
    await fsp.rm(path.join(home, 'sub dir'), { recursive: true });
  }
});

test('ssh writeFile keeps the mode of the file it replaces and sends binary content byte for byte', async (t) => {
  const home = await tempDir(t);
  const { transport } = localShellSsh({ home, cwd: home });
  for (const [name, mode] of [['run.sh', 0o755], ['secret.env', 0o600]]) {
    await fsp.writeFile(path.join(home, name), 'old\n');
    await fsp.chmod(path.join(home, name), mode);
    await transport.writeFile(name, 'new\n');
    assert.equal(await fsp.readFile(path.join(home, name), 'utf8'), 'new\n');
    assert.equal(await modeOf(path.join(home, name)), mode, name);
  }
  const bytes = Buffer.from([0, 1, 2, 0x0a, 0xff, 0xfe, 0x27, 0x22]);
  await transport.writeFile('blob.bin', bytes);
  assert.deepEqual([...await fsp.readFile(path.join(home, 'blob.bin'))], [...bytes]);
  await transport.writeFile('empty.txt', '');
  assert.equal((await fsp.stat(path.join(home, 'empty.txt'))).size, 0);
});

test('ssh writeFile leaves the original alone when the upload arrives short', async (t) => {
  const home = await tempDir(t);
  // The connection "drops" after three bytes: the remote cat sees a normal end of input.
  const { transport } = localShellSsh({ home, cwd: home, tamperStdin: (data) => String(data).slice(0, 3) });
  await fsp.writeFile(path.join(home, 'app.conf'), 'the complete original\n');
  await assert.rejects(
    transport.writeFile('app.conf', 'a replacement that never fully arrives\n'),
    (error) => error.code === 'EIO' && /short write: 3 of 39 bytes/.test(error.message),
  );
  assert.equal(await fsp.readFile(path.join(home, 'app.conf'), 'utf8'), 'the complete original\n');
  assert.deepEqual(await fsp.readdir(home), ['app.conf'], 'the temp file was removed');
});

test('ssh writeFile through a symlink rewrites the target, keeps the link and keeps hard links together', async (t) => {
  const home = await tempDir(t);
  const { transport } = localShellSsh({ home, cwd: home });
  await fsp.mkdir(path.join(home, 'sites available'));
  await fsp.writeFile(path.join(home, 'sites available/app.conf'), 'old');
  await fsp.chmod(path.join(home, 'sites available/app.conf'), 0o640);
  await fsp.mkdir(path.join(home, 'enabled'));
  await fsp.symlink('../sites available/app.conf', path.join(home, 'enabled/app.conf'));

  await transport.writeFile('enabled/app.conf', 'new');
  assert.equal((await fsp.lstat(path.join(home, 'enabled/app.conf'))).isSymbolicLink(), true);
  assert.equal(await fsp.readFile(path.join(home, 'sites available/app.conf'), 'utf8'), 'new');
  assert.equal(await modeOf(path.join(home, 'sites available/app.conf')), 0o640);
  assert.deepEqual(await fsp.readdir(path.join(home, 'enabled')), ['app.conf']);

  await fsp.symlink('../sites available/later.conf', path.join(home, 'enabled/later.conf'));
  await transport.writeFile('enabled/later.conf', 'made through a dangling link');
  assert.equal((await fsp.lstat(path.join(home, 'enabled/later.conf'))).isSymbolicLink(), true);
  assert.equal(await fsp.readFile(path.join(home, 'sites available/later.conf'), 'utf8'), 'made through a dangling link');

  await fsp.writeFile(path.join(home, 'h1'), 'old');
  await fsp.link(path.join(home, 'h1'), path.join(home, 'h2'));
  await transport.writeFile('h1', 'both names');
  assert.equal(await fsp.readFile(path.join(home, 'h2'), 'utf8'), 'both names');

  await assert.rejects(transport.writeFile('enabled', 'x'), { code: 'EISDIR' });
  assert.deepEqual((await fsp.readdir(home)).filter((name) => name.includes('studio-tmp')), []);
});

test('ssh writeFile with private: true creates 0700 directories and a 0600 file', async (t) => {
  const home = await tempDir(t);
  const { transport } = localShellSsh({ home, cwd: home });
  const blob = path.join(home, '.studio/checkpoints/s1/1/0.blob');
  await transport.writeFile(blob, 'DB_PASSWORD=synthetic', { private: true });
  assert.equal(await fsp.readFile(blob, 'utf8'), 'DB_PASSWORD=synthetic');
  assert.equal(await modeOf(blob), 0o600);
  for (const sub of ['.studio', '.studio/checkpoints', '.studio/checkpoints/s1', '.studio/checkpoints/s1/1']) {
    assert.equal(await modeOf(path.join(home, sub)), 0o700, sub);
  }
});

test('ssh readFile reports a directory, a missing file and a FIFO without hanging', async (t) => {
  const home = await tempDir(t);
  const { transport } = localShellSsh({ home, cwd: home });
  await fsp.mkdir(path.join(home, 'folder'));
  childProcess.execFileSync('mkfifo', [path.join(home, 'pipe')]);
  const started = Date.now();
  await assert.rejects(transport.readFile('folder'), { code: 'EISDIR' });
  await assert.rejects(transport.readFile('missing.txt'), { code: 'ENOENT' });
  await assert.rejects(transport.readFile('pipe'), { code: 'NOT_A_FILE' });
  assert.ok(Date.now() - started < 3000, 'the FIFO was refused, not read');
});

test('ssh listDir and walk on "-delete" delete nothing and report the missing directory', async (t) => {
  const home = await tempDir(t);
  const { transport } = localShellSsh({ home, cwd: '' }); // no --cwd: paths stay relative to the login directory
  await fsp.writeFile(path.join(home, 'keep.txt'), 'x');
  await fsp.mkdir(path.join(home, 'empty-dir'));
  await assert.rejects(transport.listDir('-delete'), { code: 'ENOENT' });
  await assert.rejects(transport.walk('-delete'), { code: 'ENOENT' });
  await assert.rejects(transport.listDir('keep.txt'), { code: 'ENOTDIR' });
  assert.deepEqual((await fsp.readdir(home)).sort(), ['empty-dir', 'keep.txt']);
});

test('ssh listDir and walk list a real tree, also through a symlinked start directory', { skip: NEEDS_GNU_FIND }, async (t) => {
  const home = await tempDir(t);
  const release = path.join(home, 'releases/1 2');
  await fsp.mkdir(path.join(release, 'src/node_modules/pkg'), { recursive: true });
  await fsp.mkdir(path.join(release, '.git'));
  await fsp.mkdir(path.join(release, '-dash dir'));
  await fsp.writeFile(path.join(release, 'top.txt'), '12345');
  await fsp.writeFile(path.join(release, 'src/a b.js'), '');
  await fsp.writeFile(path.join(release, '-dash dir/-x'), '');
  await fsp.writeFile(path.join(release, '.git/config'), '');
  await fsp.writeFile(path.join(release, 'src/node_modules/pkg/index.js'), '');
  await fsp.symlink(release, path.join(home, 'current')); // like /var/www/current -> releases/123

  for (const cwd of [release, path.join(home, 'current')]) {
    const { transport } = localShellSsh({ home, cwd });
    const entries = await transport.listDir('.');
    assert.deepEqual(entries.map((entry) => [entry.name, entry.type]), [['-dash dir', 'dir'], ['.git', 'dir'], ['src', 'dir'], ['top.txt', 'file']], cwd);
    assert.equal(entries.find((entry) => entry.name === 'top.txt').size, 5);
    assert.deepEqual([...await transport.walk('.')], ['-dash dir/-x', 'src/a b.js', 'top.txt'], cwd);
    assert.deepEqual([...await transport.walk('-dash dir')], ['-x']);
    const limited = await transport.walk('.', { maxFiles: 1 });
    assert.equal(limited.length, 1);
    assert.equal(limited.truncated, true);
    // `find | head` exits 0 for a missing directory; the walk must still fail like the local one does.
    await assert.rejects(transport.walk('nonexistent'), { code: 'ENOENT' });
  }
});

test('ssh stat describes awkward paths in a real shell', { skip: NEEDS_GNU_STAT }, async (t) => {
  const home = await tempDir(t);
  const { transport } = localShellSsh({ home, cwd: '' });
  await fsp.writeFile(path.join(home, AWKWARD), '1234');
  assert.deepEqual({ ...(await transport.stat(AWKWARD)), mtimeMs: 0 }, { type: 'file', size: 4, mtimeMs: 0 });
  assert.equal((await transport.stat('.')).type, 'dir');
  assert.equal(await transport.stat('-missing'), null);
});

for (const shell of ['sh', 'bash']) {
  test(`ssh start with a cwd returns at once under ${shell} and the job is tracked, polled and killed`, async (t) => {
    if (childProcess.spawnSync(shell, ['-c', 'exit 0']).status !== 0) return t.skip(`no ${shell} on this machine`);
    const home = await tempDir(t);
    const work = path.join(home, "work dir's");
    await fsp.mkdir(work);
    const { transport } = localShellSsh({ home, cwd: work, shell });

    const started = Date.now();
    const { id } = await transport.start("echo 'it'\\''s up'; pwd; sleep 30");
    // The old "cd dir && nohup ... &" shape only returned when the job ended (here: after 30 s).
    assert.ok(Date.now() - started < 5000, `start took ${Date.now() - started} ms`);
    t.after(() => transport.kill(id));

    assert.equal(await waitFor(async () => (await transport.poll(id)).output.includes(work), 5000), true);
    const running = await transport.poll(id);
    assert.equal(running.running, true);
    assert.equal(running.output, `it's up\n${work}\n`);
    assert.equal((await transport.poll(id, { offset: 8 })).output, `${work}\n`);

    // Log and exit code live in a private directory in the account's home, not in /tmp.
    const bg = path.join(home, '.studio/bg');
    assert.equal(await modeOf(bg), 0o700);
    assert.equal(await modeOf(path.join(bg, `${id}.log`)), 0o600);

    assert.deepEqual(await transport.kill(id), { killed: true });
    assert.equal(await waitFor(async () => !(await transport.poll(id)).running, 5000), true);

    const quick = await transport.start('echo done; exit 7');
    assert.equal(await waitFor(async () => (await transport.poll(quick.id)).exit_code === 7, 5000), true);
    const missing = await transport.start('echo never', { cwd: 'no such dir' });
    assert.equal(await waitFor(async () => (await transport.poll(missing.id)).exit_code === 1, 5000), true);
    assert.doesNotMatch((await transport.poll(missing.id)).output, /never/);
  });
}
