'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { execFileSync, spawn } = require('node:child_process');

const { createLocalTransport, createSshTransport } = require('../companion/harness-transport.cjs');
const execTools = require('../companion/harness-tools-exec.cjs');

const { sshExec, createCheckpointer, detectProjectCommands } = execTools;

/** Fake child_process.spawn: records argv and replies once stdin is closed. */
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
          if (reply.hang) return;
          if (reply.stdout) child.stdout.emit('data', Buffer.from(reply.stdout));
          if (reply.stderr) child.stderr.emit('data', Buffer.from(reply.stderr));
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
  const dir = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'studio-exec-tools-')));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  return dir;
}

// Keep the developer's own git configuration (signing, hooks, templates) out of the tests.
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };

function gitIn(dir, ...args) {
  return execFileSync('git', args, { cwd: dir, env: GIT_ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function toolsFor(ctx) {
  return Object.fromEntries(execTools.tools(ctx).map((tool) => [tool.name, tool]));
}

async function localSetup(t, extra = {}) {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir, env: GIT_ENV });
  t.after(() => transport.close());
  const ctx = { transport, config: { ssh: {} }, deps: {}, ...extra };
  return { dir, transport, ctx, tools: toolsFor(ctx) };
}

async function repoSetup(t, extra = {}) {
  const context = await localSetup(t, extra);
  gitIn(context.dir, 'init', '-q', '-b', 'main');
  gitIn(context.dir, 'config', 'user.name', 'Synthetic Tester');
  gitIn(context.dir, 'config', 'user.email', 'synthetic@example.invalid');
  await fsp.writeFile(path.join(context.dir, 'README.md'), 'hello\n');
  gitIn(context.dir, 'add', '-A');
  gitIn(context.dir, 'commit', '-q', '-m', 'initial');
  return context;
}

const SSH_CONFIG = { ssh: { host: 'synthetic@host.invalid', key: '/keys/synthetic', timeoutMs: 120000 } };

function sshArgv(command, keyPath = '/keys/synthetic') {
  return ['-i', keyPath, '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15',
    '--', 'synthetic@host.invalid', command];
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (_) {
    return false;
  }
}

async function modeOf(file) {
  return (await fsp.stat(file)).mode & 0o777;
}

async function waitFor(predicate, ms = 1500) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
}

// ---- tool definitions ----

test('exec tools expose the contract names, kinds, previews and commandOf', async (t) => {
  const { tools } = await localSetup(t);
  assert.deepEqual(Object.keys(tools).sort(), [
    'checkpoint_list', 'checkpoint_rollback', 'git_branch', 'git_commit', 'git_diff', 'git_push', 'git_status',
    'run_lint', 'run_tests', 'shell', 'shell_kill', 'shell_poll', 'shell_start', 'ssh_exec',
  ]);
  for (const name of ['ssh_exec', 'shell', 'shell_start', 'shell_kill', 'git_push', 'run_tests', 'run_lint']) {
    assert.equal(tools[name].kind, 'exec', name);
    assert.equal(tools[name].read_only, false, name);
    assert.equal(typeof tools[name].commandOf, 'function', name);
  }
  for (const name of ['shell_poll', 'git_status', 'git_diff', 'checkpoint_list']) {
    assert.equal(tools[name].read_only, true, name);
  }
  for (const name of ['git_branch', 'git_commit', 'checkpoint_rollback']) {
    assert.equal(tools[name].kind, 'write', name);
    assert.equal(typeof tools[name].preview, 'function', name);
  }
  assert.equal(tools.shell.commandOf({ command: 'ls -la' }), 'ls -la');
  assert.equal(tools.ssh_exec.commandOf({ command: 'uptime' }), 'uptime');
  assert.equal(tools.git_push.commandOf({}), "git push 'origin' HEAD");
  assert.equal(tools.git_push.commandOf({ remote: 'up', branch: 'feat/x', set_upstream: true }), "git push -u 'up' 'feat/x'");
  assert.equal(tools.run_tests.commandOf({ name: 'npm-test', args: ['a b'] }), "run_tests npm-test 'a b'");
});

// ---- ssh_exec ----

test('sshExec spawns ssh with the exact contract argv and returns exactly four fields', async () => {
  const spawnImpl = fakeSpawn(() => ({ stdout: 'up 3 days\n', stderr: 'warn\n', code: 5 }));
  const result = await sshExec({ command: "systemctl status 'studio'", config: SSH_CONFIG, deps: { spawnImpl, env: {}, homeDir: '/home/synthetic' } });
  assert.equal(spawnImpl.calls.length, 1);
  assert.equal(spawnImpl.calls[0].file, 'ssh');
  assert.deepEqual(spawnImpl.calls[0].argv, sshArgv("systemctl status 'studio'"));
  assert.deepEqual(result, { exit_code: 5, stdout: 'up 3 days\n', stderr: 'warn\n', timed_out: false });
});

test('ssh_exec always goes over ssh even when the session transport is local', async (t) => {
  const spawnImpl = fakeSpawn(() => ({ stdout: 'remote\n' }));
  const { tools } = await localSetup(t, { config: SSH_CONFIG, deps: { spawnImpl, env: {}, homeDir: '/home/synthetic' } });
  const result = await tools.ssh_exec.run({ command: 'hostname' }, {});
  assert.deepEqual(result, { exit_code: 0, stdout: 'remote\n', stderr: '', timed_out: false });
  assert.deepEqual(spawnImpl.calls[0].argv, sshArgv('hostname'));
});

test('sshExec defaults to a 120 second timeout and reports exit code 124', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const spawnImpl = fakeSpawn(() => ({ hang: true }));
  let settled = null;
  const pending = sshExec({ command: 'sleep 999', config: { ssh: { host: 'synthetic@host.invalid', key: '/keys/synthetic' } }, deps: { spawnImpl, env: {} } })
    .then((result) => { settled = result; });
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(119999);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, null);
  t.mock.timers.tick(1);
  await pending;
  assert.deepEqual(settled, { exit_code: 124, stdout: '', stderr: '', timed_out: true });
  assert.equal(spawnImpl.calls[0].child.killed, true);
});

test('sshExec never waits longer than 120 seconds even when asked to', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const spawnImpl = fakeSpawn(() => ({ hang: true }));
  const pending = sshExec({ command: 'sleep 999', timeoutMs: 900000, config: SSH_CONFIG, deps: { spawnImpl, env: {} } });
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(120000);
  assert.equal((await pending).timed_out, true);
});

test('sshExec honours a shorter timeout_ms', async () => {
  const spawnImpl = fakeSpawn(() => ({ hang: true }));
  const started = Date.now();
  const result = await sshExec({ command: 'sleep 999', timeoutMs: 30, config: SSH_CONFIG, deps: { spawnImpl, env: {} } });
  assert.equal(result.timed_out, true);
  assert.equal(result.exit_code, 124);
  assert.ok(Date.now() - started < 1000);
});

test('sshExec caps output at 20000 chars', async () => {
  const spawnImpl = fakeSpawn(() => ({ stdout: 'o'.repeat(25000), stderr: 'e'.repeat(10) }));
  const result = await sshExec({ command: 'cat big', config: SSH_CONFIG, deps: { spawnImpl, env: {} } });
  assert.equal(result.stdout, `${'o'.repeat(20000)}\n...[truncated 5000 chars]`);
  assert.equal(result.stderr, '...[truncated 10 chars]');
});

test('sshExec writes key content to a temp file for the call and removes it afterwards', async () => {
  let keyDuringCall = null;
  const spawnImpl = fakeSpawn((call) => {
    const keyPath = call.argv[1];
    keyDuringCall = { keyPath, content: fs.readFileSync(keyPath, 'utf8'), mode: fs.statSync(keyPath).mode & 0o777 };
    return { stdout: 'ok' };
  });
  const key = '-----BEGIN OPENSSH PRIVATE KEY-----\\nsynthetic-body\\n-----END OPENSSH PRIVATE KEY-----';
  const result = await sshExec({
    command: 'true',
    config: { ssh: { host: 'synthetic@host.invalid', key } },
    deps: { spawnImpl, env: {} },
  });
  assert.equal(result.stdout, 'ok');
  assert.equal(keyDuringCall.content, '-----BEGIN OPENSSH PRIVATE KEY-----\nsynthetic-body\n-----END OPENSSH PRIVATE KEY-----\n');
  assert.equal(keyDuringCall.mode, 0o600);
  assert.equal(fs.existsSync(keyDuringCall.keyPath), false);
});

test('sshExec falls back to VPS_SSH_KEY from the injected env and to ~/.ssh/studio', async () => {
  const spawnImpl = fakeSpawn(() => ({}));
  await sshExec({ command: 'true', config: { ssh: { host: 'synthetic@host.invalid' } }, deps: { spawnImpl, env: { VPS_SSH_KEY: '~/alt-key' }, homeDir: '/home/synthetic' } });
  await sshExec({ command: 'true', config: { ssh: { host: 'synthetic@host.invalid' } }, deps: { spawnImpl, env: {}, homeDir: '/home/synthetic' } });
  assert.equal(spawnImpl.calls[0].argv[1], '/home/synthetic/alt-key');
  assert.equal(spawnImpl.calls[1].argv[1], '/home/synthetic/.ssh/studio');
});

test('sshExec rejects an empty command and a missing host without spawning', async () => {
  const spawnImpl = fakeSpawn(() => ({}));
  await assert.rejects(sshExec({ command: '  ', config: SSH_CONFIG, deps: { spawnImpl } }), { code: 'BAD_ARGS' });
  await assert.rejects(sshExec({ command: 'ls', config: { ssh: {} }, deps: { spawnImpl } }), { code: 'NO_SSH_HOST' });
  assert.equal(spawnImpl.calls.length, 0);
});

test('sshExec refuses a command or host that ssh would read as one of its own options', async () => {
  const spawnImpl = fakeSpawn(() => ({}));
  const deps = { spawnImpl, env: {}, homeDir: '/home/synthetic' };
  for (const command of ['-oProxyCommand=sh -c "id > /tmp/studio-synthetic-pwned"', '-fND1080', '  -J evil', '\t-l root']) {
    await assert.rejects(sshExec({ command, config: SSH_CONFIG, deps }), { code: 'BAD_ARGS' }, command);
  }
  await assert.rejects(
    sshExec({ command: 'uptime', config: { ssh: { host: '-oProxyCommand=id', key: '/keys/synthetic' } }, deps }),
    { code: 'BAD_SSH_HOST' },
  );
  assert.equal(spawnImpl.calls.length, 0);
  // A dash later in the command is an ordinary argument for the server.
  await sshExec({ command: 'ls -la', config: SSH_CONFIG, deps });
  assert.deepEqual(spawnImpl.calls[0].argv, sshArgv('ls -la'));
  assert.equal(spawnImpl.calls[0].argv.at(-3), '--');
});

test('sshExec reports interruption through the abort signal', async () => {
  const spawnImpl = fakeSpawn(() => ({ hang: true }));
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 20);
  const result = await sshExec({ command: 'sleep 999', signal: controller.signal, config: SSH_CONFIG, deps: { spawnImpl, env: {} } });
  assert.equal(result.exit_code, 130);
  assert.equal(spawnImpl.calls[0].child.killed, true);
});

// ---- shell ----

test('shell runs a command in the transport cwd and returns the five result fields', async (t) => {
  const { dir, tools } = await localSetup(t);
  const result = await tools.shell.run({ command: 'pwd; echo warn >&2; exit 2' }, {});
  assert.deepEqual(result, { exit_code: 2, stdout: `${dir}\n`, stderr: 'warn\n', timed_out: false, interrupted: false });
});

test('shell honours cwd and timeout_ms, killing the process group on timeout', async (t) => {
  const { dir, tools } = await localSetup(t);
  await fsp.mkdir(path.join(dir, 'sub'));
  assert.equal((await tools.shell.run({ command: 'pwd', cwd: 'sub' }, {})).stdout.trim(), path.join(dir, 'sub'));
  const started = Date.now();
  // The sleep is a grandchild of the shell: killing only the direct child would leave it running.
  const slow = await tools.shell.run({ command: 'sleep 30 & echo $!; wait', timeout_ms: 150 }, {});
  assert.equal(slow.timed_out, true);
  assert.equal(slow.exit_code, 124);
  assert.ok(Date.now() - started < 2000);
  const grandchild = Number(slow.stdout.trim());
  assert.ok(Number.isInteger(grandchild) && grandchild > 1, slow.stdout);
  assert.equal(await waitFor(() => !isAlive(grandchild)), true, 'the whole process group was killed');
});

test('shell is interrupted by the call signal and rejects an empty command', async (t) => {
  const { tools } = await localSetup(t);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 50);
  const result = await tools.shell.run({ command: 'sleep 5' }, { signal: controller.signal });
  assert.equal(result.interrupted, true);
  await assert.rejects(tools.shell.run({ command: '' }, {}), { code: 'BAD_ARGS' });
});

test('shell passes the default 120 second timeout and the 20000 cap to the transport', async () => {
  const seen = [];
  const transport = {
    kind: 'ssh',
    cwd: '/srv/app',
    exec: async (command, options) => {
      seen.push({ command, options });
      return { exit_code: 0, stdout: '', stderr: '', timed_out: false, interrupted: false };
    },
  };
  const tools = toolsFor({ transport, config: {} });
  await tools.shell.run({ command: 'ls' }, {});
  await tools.shell.run({ command: 'ls', timeout_ms: 99999999 }, {});
  assert.equal(seen[0].options.timeoutMs, 120000);
  assert.equal(seen[0].options.cap, 20000);
  assert.equal(seen[1].options.timeoutMs, 600000);
});

test('shell_start, shell_poll and shell_kill manage a background command', async (t) => {
  const { tools } = await localSetup(t);
  const quick = await tools.shell_start.run({ command: 'echo ready' }, {});
  assert.deepEqual(Object.keys(quick), ['id']);
  assert.equal(await waitFor(async () => !(await tools.shell_poll.run({ id: quick.id }, {})).running), true);
  const polled = await tools.shell_poll.run({ id: quick.id }, {});
  assert.deepEqual(polled, { running: false, exit_code: 0, output: 'ready\n', next_offset: 6 });
  assert.equal((await tools.shell_poll.run({ id: quick.id, offset: 6 }, {})).output, '');

  const slow = await tools.shell_start.run({ command: 'sleep 5' }, {});
  assert.equal((await tools.shell_poll.run({ id: slow.id }, {})).running, true);
  assert.deepEqual(await tools.shell_kill.run({ id: slow.id }, {}), { killed: true });
  assert.equal(await waitFor(async () => !(await tools.shell_poll.run({ id: slow.id }, {})).running), true);
  assert.deepEqual(await tools.shell_kill.run({ id: 'bg-404' }, {}), { killed: false });
  await assert.rejects(tools.shell_poll.run({ id: 'bg-404' }, {}), { code: 'NO_SUCH_JOB' });
  await assert.rejects(tools.shell_start.run({ command: '' }, {}), { code: 'BAD_ARGS' });
});

// ---- git ----

test('git_status reports the branch and changed files of a real repository', async (t) => {
  const { dir, tools } = await repoSetup(t);
  assert.deepEqual(await tools.git_status.run({}, {}), { branch: 'main', tracking: 'main', clean: true, files: [] });
  await fsp.writeFile(path.join(dir, 'README.md'), 'changed\n');
  await fsp.writeFile(path.join(dir, 'new file.txt'), 'x\n');
  const status = await tools.git_status.run({}, {});
  assert.equal(status.clean, false);
  assert.deepEqual(status.files, [{ status: ' M', path: 'README.md' }, { status: '??', path: '"new file.txt"' }]);
});

test('git tools fail with GIT_FAILED outside a repository', async (t) => {
  const { tools } = await localSetup(t);
  await assert.rejects(tools.git_status.run({}, {}), (error) => error.code === 'GIT_FAILED' && /not .*git repository/i.test(error.message));
});

test('git_diff shows working tree, staged, path-limited and ref diffs', async (t) => {
  const { dir, tools } = await repoSetup(t);
  assert.deepEqual(await tools.git_diff.run({}, {}), { diff: '', empty: true, truncated: false });
  await fsp.writeFile(path.join(dir, 'README.md'), 'hello world\n');
  await fsp.writeFile(path.join(dir, 'other.txt'), 'other\n');
  gitIn(dir, 'add', 'other.txt');

  const working = await tools.git_diff.run({}, {});
  assert.match(working.diff, /^-hello$/m);
  assert.match(working.diff, /^\+hello world$/m);
  assert.doesNotMatch(working.diff, /other\.txt/);

  const staged = await tools.git_diff.run({ staged: true }, {});
  assert.match(staged.diff, /other\.txt/);
  assert.doesNotMatch(staged.diff, /README/);

  assert.equal((await tools.git_diff.run({ path: 'other.txt' }, {})).empty, true);
  assert.match((await tools.git_diff.run({ ref: 'HEAD', path: 'other.txt' }, {})).diff, /\+other/);
});

test('git_diff never lets model text act as an option or a shell command', async (t) => {
  const { dir, tools } = await repoSetup(t);
  await assert.rejects(tools.git_diff.run({ ref: '--output=pwned.txt' }, {}), { code: 'BAD_ARGS' });
  await assert.rejects(tools.git_diff.run({ ref: 'HEAD; touch pwned.txt' }, {}), { code: 'BAD_ARGS' });
  const sneaky = await tools.git_diff.run({ path: '$(touch pwned.txt); `touch pwned.txt`' }, {});
  assert.equal(sneaky.empty, true);
  const optionLike = await tools.git_diff.run({ path: '--output=pwned.txt' }, {});
  assert.equal(optionLike.empty, true);
  assert.equal(fs.existsSync(path.join(dir, 'pwned.txt')), false);
});

test('git_branch lists branches, creates a branch and checks one out', async (t) => {
  const { dir, tools } = await repoSetup(t);
  assert.deepEqual(await tools.git_branch.run({}, {}), { current: 'main', branches: ['main'] });

  assert.deepEqual(await tools.git_branch.run({ name: 'feature/one' }, {}), { branch: 'feature/one', created: true, checked_out: false });
  assert.equal(gitIn(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'main');

  assert.deepEqual(await tools.git_branch.run({ name: 'feature/two', checkout: true }, {}), { branch: 'feature/two', created: true, checked_out: true });
  assert.equal(gitIn(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'feature/two');

  assert.deepEqual(await tools.git_branch.run({ name: 'feature/one', checkout: true }, {}), { branch: 'feature/one', created: false, checked_out: true });
  assert.deepEqual(await tools.git_branch.run({}, {}), { current: 'feature/one', branches: ['feature/one', 'feature/two', 'main'] });
});

test('git_branch rejects existing and unsafe names', async (t) => {
  const { dir, tools } = await repoSetup(t);
  await assert.rejects(tools.git_branch.run({ name: 'main' }, {}), { code: 'BRANCH_EXISTS' });
  await assert.rejects(tools.git_branch.run({ name: '-D main' }, {}), { code: 'BAD_ARGS' });
  await assert.rejects(tools.git_branch.run({ name: '--force', checkout: true }, {}), { code: 'BAD_ARGS' });
  await assert.rejects(tools.git_branch.run({ name: 'bad..name' }, {}), { code: 'GIT_FAILED' });
  await tools.git_branch.run({ name: 'x;touch${IFS}pwned' }, {}).catch(() => {});
  assert.equal(fs.existsSync(path.join(dir, 'pwned')), false);
  assert.match((await tools.git_branch.preview({ name: 'topic', checkout: true })).summary, /topic/);
});

test('git_commit stages the given paths and commits with a safely quoted message', async (t) => {
  const { dir, tools } = await repoSetup(t);
  await fsp.writeFile(path.join(dir, 'a.txt'), 'a\n');
  await fsp.writeFile(path.join(dir, 'b file.txt'), 'b\n');
  const message = "fix: it's \"quoted\" $(touch pwned) `touch pwned`\n\nbody line";
  const result = await tools.git_commit.run({ message, paths: ['a.txt'] }, {});
  assert.match(result.commit, /^[0-9a-f]{40}$/);
  assert.equal(result.branch, 'main');
  assert.equal(gitIn(dir, 'log', '-1', '--format=%B').trim(), message);
  assert.equal(gitIn(dir, 'show', '--name-only', '--format=', 'HEAD').trim(), 'a.txt');
  assert.equal(gitIn(dir, 'status', '--porcelain').trim(), '?? "b file.txt"');
  assert.equal(fs.existsSync(path.join(dir, 'pwned')), false);
});

test('git_commit with all stages everything, and commits what is already staged otherwise', async (t) => {
  const { dir, tools } = await repoSetup(t);
  await fsp.writeFile(path.join(dir, 'README.md'), 'edited\n');
  await fsp.writeFile(path.join(dir, 'new.txt'), 'n\n');
  await tools.git_commit.run({ message: 'everything', all: true }, {});
  assert.equal(gitIn(dir, 'status', '--porcelain').trim(), '');
  assert.deepEqual(gitIn(dir, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort(), ['README.md', 'new.txt']);

  await fsp.writeFile(path.join(dir, 'staged.txt'), 's\n');
  await fsp.writeFile(path.join(dir, 'unstaged.txt'), 'u\n');
  gitIn(dir, 'add', 'staged.txt');
  await tools.git_commit.run({ message: 'only staged' }, {});
  assert.equal(gitIn(dir, 'show', '--name-only', '--format=', 'HEAD').trim(), 'staged.txt');
});

test('git_commit fails with NOTHING_TO_COMMIT and BAD_ARGS instead of creating empty commits', async (t) => {
  const { dir, tools } = await repoSetup(t);
  const before = gitIn(dir, 'rev-parse', 'HEAD');
  await assert.rejects(tools.git_commit.run({ message: 'nothing' }, {}), { code: 'NOTHING_TO_COMMIT' });
  await assert.rejects(tools.git_commit.run({ message: 'nothing', all: true }, {}), { code: 'NOTHING_TO_COMMIT' });
  await assert.rejects(tools.git_commit.run({ message: '  ' }, {}), { code: 'BAD_ARGS' });
  await assert.rejects(tools.git_commit.run({ message: 'x', paths: 'a.txt' }, {}), { code: 'BAD_ARGS' });
  await assert.rejects(tools.git_commit.run({ message: 'x', paths: ['missing.txt'] }, {}), { code: 'GIT_FAILED' });
  assert.equal(gitIn(dir, 'rev-parse', 'HEAD'), before);
});

test('git_commit preview summarises the commit without changing the repository', async (t) => {
  const { dir, tools } = await repoSetup(t);
  await fsp.writeFile(path.join(dir, 'a.txt'), 'a\n');
  const preview = await tools.git_commit.preview({ message: 'add a\n\nmore', all: true });
  assert.match(preview.summary, /add a$/);
  assert.match(preview.diff, /\?\? a\.txt/);
  assert.equal(gitIn(dir, 'status', '--porcelain').trim(), '?? a.txt');
});

async function withRemote(t, extra) {
  const context = await repoSetup(t, extra);
  const remote = await tempDir(t);
  gitIn(remote, 'init', '-q', '--bare', '-b', 'main');
  gitIn(context.dir, 'remote', 'add', 'origin', remote);
  return { ...context, remote };
}

test('git_push pushes the current feature branch to a local bare remote', async (t) => {
  const { dir, remote, tools } = await withRemote(t);
  gitIn(dir, 'checkout', '-q', '-b', 'feature/push');
  const result = await tools.git_push.run({ set_upstream: true }, {});
  assert.equal(result.remote, 'origin');
  assert.equal(result.branch, 'feature/push');
  assert.equal(gitIn(remote, 'rev-parse', 'refs/heads/feature/push'), gitIn(dir, 'rev-parse', 'HEAD'));
  assert.equal(gitIn(dir, 'rev-parse', '--abbrev-ref', 'feature/push@{upstream}').trim(), 'origin/feature/push');
});

test('git_push refuses main and master with PROTECTED_BRANCH unless allowPushMain is set', async (t) => {
  const { remote, tools } = await withRemote(t);
  await assert.rejects(tools.git_push.run({}, {}), (error) => error.code === 'PROTECTED_BRANCH' && /main/.test(error.message));
  await assert.rejects(tools.git_push.run({ branch: 'master' }, {}), { code: 'PROTECTED_BRANCH' });
  await assert.rejects(tools.git_push.run({ branch: 'refs/heads/main' }, {}), { code: 'PROTECTED_BRANCH' });
  assert.equal(gitIn(remote, 'for-each-ref').trim(), '');
});

test('git_push refuses every other spelling of a protected branch', async (t) => {
  const { dir, remote, tools } = await withRemote(t);
  gitIn(dir, 'checkout', '-q', '-b', 'side');
  gitIn(dir, 'checkout', '-q', 'main');
  // On main: HEAD, @ and heads/main all mean main; @{-1} would not, and is checked below.
  for (const branch of ['HEAD', '@', 'heads/main', 'refs/heads/main', 'main']) {
    await assert.rejects(
      tools.git_push.run({ branch }, {}),
      (error) => error.code === 'PROTECTED_BRANCH' && /"main"/.test(error.message),
      branch,
    );
  }
  assert.equal(gitIn(remote, 'for-each-ref').trim(), '', 'nothing reached the remote');

  // A tag that shadows nothing protected is still not a branch.
  gitIn(dir, 'tag', 'v1');
  await assert.rejects(tools.git_push.run({ branch: 'v1' }, {}), { code: 'GIT_FAILED' });
  await assert.rejects(tools.git_push.run({ branch: 'main~0' }, {}), { code: 'GIT_FAILED' });
  await assert.rejects(tools.git_push.run({ branch: 'no-such-branch' }, {}), { code: 'GIT_FAILED' });
  assert.equal(gitIn(remote, 'for-each-ref').trim(), '');
});

test('git_push resolves an alias and pushes exactly that branch to the same name', async (t) => {
  const { dir, remote, tools } = await withRemote(t);
  gitIn(dir, 'checkout', '-q', '-b', 'feature/alias');
  await fsp.writeFile(path.join(dir, 'more.txt'), 'more\n');
  gitIn(dir, 'add', '-A');
  gitIn(dir, 'commit', '-q', '-m', 'more');
  for (const branch of ['HEAD', '@', 'heads/feature/alias']) {
    const result = await tools.git_push.run({ branch }, {});
    assert.equal(result.branch, 'feature/alias', branch);
  }
  assert.equal(gitIn(remote, 'for-each-ref', '--format=%(refname)').trim(), 'refs/heads/feature/alias');
  assert.equal(gitIn(remote, 'rev-parse', 'refs/heads/feature/alias'), gitIn(dir, 'rev-parse', 'HEAD'));

  // A tag named like the branch must not be what gets pushed.
  gitIn(dir, 'checkout', '-q', '-b', 'dual');
  gitIn(dir, 'tag', 'dual', 'main');
  assert.equal((await tools.git_push.run({ branch: 'dual' }, {})).branch, 'dual');
  assert.equal(gitIn(remote, 'rev-parse', 'refs/heads/dual'), gitIn(dir, 'rev-parse', 'refs/heads/dual'));
  assert.equal(gitIn(remote, 'for-each-ref', '--format=%(refname)', 'refs/tags').trim(), '');
});

test('git_push only pushes to a configured remote name, never to a URL or path', async (t) => {
  const { dir, remote, tools } = await withRemote(t);
  const elsewhere = await tempDir(t);
  gitIn(elsewhere, 'init', '-q', '--bare', '-b', 'main');
  gitIn(dir, 'checkout', '-q', '-b', 'topic');
  for (const target of [elsewhere, `file://${elsewhere}`, 'https://evil.example/x.git', 'git@evil.example:x.git', '../elsewhere', '.']) {
    await assert.rejects(
      tools.git_push.run({ remote: target, branch: 'topic' }, {}),
      (error) => error.code === 'REMOTE_REFUSED' && /Configured remotes: origin/.test(error.message),
      target,
    );
  }
  assert.equal(gitIn(elsewhere, 'for-each-ref').trim(), '', 'the repository was not sent anywhere');
  assert.equal(gitIn(remote, 'for-each-ref').trim(), '');

  gitIn(dir, 'remote', 'add', 'backup', elsewhere);
  assert.equal((await tools.git_push.run({ remote: 'backup', branch: 'topic' }, {})).remote, 'backup');
  assert.equal(gitIn(elsewhere, 'rev-parse', 'refs/heads/topic'), gitIn(dir, 'rev-parse', 'HEAD'));
});

test('git_push to main works when the config allows it', async (t) => {
  const { dir, remote, tools } = await withRemote(t, { config: { allowPushMain: true } });
  const result = await tools.git_push.run({}, {});
  assert.equal(result.branch, 'main');
  assert.equal(gitIn(remote, 'rev-parse', 'refs/heads/main'), gitIn(dir, 'rev-parse', 'HEAD'));
});

test('git_push refuses force pushes, refspecs and option-like arguments', async (t) => {
  const { dir, remote, tools } = await withRemote(t, { config: { allowPushMain: true } });
  gitIn(dir, 'checkout', '-q', '-b', 'topic');
  await assert.rejects(tools.git_push.run({ branch: '+topic' }, {}), { code: 'FORCE_REFUSED' });
  await assert.rejects(tools.git_push.run({ branch: '--force' }, {}), { code: 'BAD_ARGS' });
  await assert.rejects(tools.git_push.run({ remote: '--force' }, {}), { code: 'BAD_ARGS' });
  await assert.rejects(tools.git_push.run({ remote: '-f', branch: 'topic' }, {}), { code: 'BAD_ARGS' });
  await assert.rejects(tools.git_push.run({ branch: 'topic:main' }, {}), { code: 'BAD_ARGS' });
  assert.equal(gitIn(remote, 'for-each-ref').trim(), '');
  assert.equal(tools.git_push.commandOf({ branch: '--force' }), 'git push');
  assert.equal('force' in tools.git_push.input_schema.properties, false);
});

test('git_push reports GIT_FAILED when the remote does not exist', async (t) => {
  const { dir, tools } = await repoSetup(t);
  gitIn(dir, 'checkout', '-q', '-b', 'topic');
  await assert.rejects(tools.git_push.run({ remote: 'nowhere' }, {}), { code: 'GIT_FAILED' });
});

// ---- checkpoints ----

async function checkpointSetup(t) {
  const dir = await tempDir(t);
  const store = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  const checkpoint = createCheckpointer({ transport, sessionId: 'synthetic-session', dir: store });
  const invalidated = [];
  const ctx = { transport, config: {}, checkpoint, fileCache: { invalidate: (file) => invalidated.push(file) } };
  return { dir, store, transport, checkpoint, tools: toolsFor(ctx), invalidated };
}

test('checkpoint rollback restores edited files and deletes files that did not exist before', async (t) => {
  const { dir, store, transport, checkpoint } = await checkpointSetup(t);
  const existing = path.join(dir, 'existing.txt');
  const created = path.join(dir, 'made/new.txt');
  await fsp.writeFile(existing, 'original\n');

  checkpoint.beginTurn();
  await checkpoint.before('existing.txt');
  await transport.writeFile('existing.txt', 'edited\n');
  await checkpoint.before('made/new.txt');
  await transport.writeFile('made/new.txt', 'brand new\n');

  assert.deepEqual(checkpoint.list().map((entry) => [entry.id, entry.files]), [
    [1, [{ path: existing, existed: true }, { path: created, existed: false }]],
  ]);
  assert.equal(typeof checkpoint.list()[0].created, 'number');
  // The snapshot is stored under <dir>/<sessionId>/<n>/.
  assert.deepEqual(await fsp.readdir(path.join(store, 'synthetic-session', '1')), ['0.blob']);

  const result = await checkpoint.rollback();
  assert.deepEqual(result, { id: 1, restored: [existing], deleted: [created] });
  assert.equal(await fsp.readFile(existing, 'utf8'), 'original\n');
  assert.equal(fs.existsSync(created), false);
  assert.deepEqual(checkpoint.list(), []);
});

test('checkpoint snapshots a file once per turn, keeping the state from before the turn', async (t) => {
  const { dir, transport, checkpoint } = await checkpointSetup(t);
  const file = path.join(dir, 'a.txt');
  await fsp.writeFile(file, 'v0');
  checkpoint.beginTurn();
  await checkpoint.before(file);
  await transport.writeFile(file, 'v1');
  await checkpoint.before(file);
  await transport.writeFile(file, 'v2');
  assert.equal(checkpoint.list().length, 1);
  assert.equal(checkpoint.list()[0].files.length, 1);
  await checkpoint.rollback();
  assert.equal(await fsp.readFile(file, 'utf8'), 'v0');
});

test('checkpoints are per turn: the default rollback undoes only the latest turn', async (t) => {
  const { dir, transport, checkpoint } = await checkpointSetup(t);
  const file = path.join(dir, 'a.txt');
  await fsp.writeFile(file, 'v0');
  checkpoint.beginTurn();
  await checkpoint.before(file);
  await transport.writeFile(file, 'v1');
  checkpoint.beginTurn();
  checkpoint.beginTurn(); // a turn without writes leaves no checkpoint
  await checkpoint.before(file);
  await transport.writeFile(file, 'v2');
  assert.deepEqual(checkpoint.list().map((entry) => entry.id), [1, 2]);

  assert.equal((await checkpoint.rollback()).id, 2);
  assert.equal(await fsp.readFile(file, 'utf8'), 'v1');
  assert.equal((await checkpoint.rollback()).id, 1);
  assert.equal(await fsp.readFile(file, 'utf8'), 'v0');
  await assert.rejects(checkpoint.rollback(), { code: 'NO_CHECKPOINT' });
});

test('rolling back to an older checkpoint id also undoes every later turn', async (t) => {
  const { dir, transport, checkpoint } = await checkpointSetup(t);
  const kept = path.join(dir, 'kept.txt');
  const later = path.join(dir, 'later.txt');
  await fsp.writeFile(kept, 'v0');
  checkpoint.beginTurn();
  await checkpoint.before(kept);
  await transport.writeFile(kept, 'v1');
  checkpoint.beginTurn();
  await checkpoint.before(kept);
  await transport.writeFile(kept, 'v2');
  await checkpoint.before(later);
  await transport.writeFile(later, 'new');

  await assert.rejects(checkpoint.rollback(99), (error) => error.code === 'NO_CHECKPOINT' && /1, 2/.test(error.message));
  const result = await checkpoint.rollback(1);
  assert.deepEqual(result, { id: 1, restored: [kept], deleted: [later] });
  assert.equal(await fsp.readFile(kept, 'utf8'), 'v0');
  assert.equal(fs.existsSync(later), false);
  assert.deepEqual(checkpoint.list(), []);
});

test('checkpoint rollback restores binary content byte for byte', async (t) => {
  const { dir, transport, checkpoint } = await checkpointSetup(t);
  const file = path.join(dir, 'data.bin');
  const bytes = Buffer.from([0, 255, 128, 10, 13, 0, 7]);
  await fsp.writeFile(file, bytes);
  await checkpoint.before(file);
  await transport.writeFile(file, 'overwritten with text');
  await checkpoint.rollback();
  assert.deepEqual([...(await fsp.readFile(file))], [...bytes]);
});

test('checkpoint_list and checkpoint_rollback tools drive the checkpointer and invalidate the cache', async (t) => {
  const { dir, transport, checkpoint, tools, invalidated } = await checkpointSetup(t);
  const file = path.join(dir, 'a.txt');
  const fresh = path.join(dir, 'fresh.txt');
  await fsp.writeFile(file, 'before');
  await checkpoint.before(file);
  await transport.writeFile(file, 'after');
  await checkpoint.before(fresh);
  await transport.writeFile(fresh, 'new');

  const listed = await tools.checkpoint_list.run({}, {});
  assert.equal(listed.checkpoints.length, 1);
  assert.equal(listed.checkpoints[0].id, 1);

  const preview = await tools.checkpoint_rollback.preview({});
  assert.match(preview.summary, /1 checkpoint/);
  assert.match(preview.diff, /restore .*a\.txt/);
  assert.match(preview.diff, /delete {2}.*fresh\.txt/);
  assert.equal(await fsp.readFile(file, 'utf8'), 'after');

  const result = await tools.checkpoint_rollback.run({}, {});
  assert.deepEqual(result, { id: 1, restored: [file], deleted: [fresh] });
  assert.equal(await fsp.readFile(file, 'utf8'), 'before');
  assert.equal(fs.existsSync(fresh), false);
  assert.deepEqual(invalidated.sort(), [file, fresh].sort());
  await assert.rejects(tools.checkpoint_rollback.run({}, {}), { code: 'NO_CHECKPOINT' });
});

test('checkpoint tools fail with NO_CHECKPOINT when the session has no checkpointer', async (t) => {
  const { tools } = await localSetup(t);
  await assert.rejects(tools.checkpoint_list.run({}, {}), { code: 'NO_CHECKPOINT' });
  await assert.rejects(tools.checkpoint_rollback.run({}, {}), { code: 'NO_CHECKPOINT' });
});

// Expectation corrected: the server default used to be the shared /tmp/studio-checkpoints, which is the defect.
test('createCheckpointer stores under ~/.studio/checkpoints, locally and in the server account over ssh', async (t) => {
  const home = await tempDir(t);
  const work = await tempDir(t);
  const local = createCheckpointer({ transport: createLocalTransport({ cwd: work }), sessionId: 's1', homeDir: home });
  await fsp.writeFile(path.join(work, 'a.txt'), 'x');
  await local.before('a.txt');
  assert.deepEqual(await fsp.readdir(path.join(home, '.studio', 'checkpoints', 's1', '1')), ['0.blob']);

  const written = [];
  const asked = [];
  const remote = createCheckpointer({
    sessionId: 's2',
    transport: {
      kind: 'ssh',
      resolve: (value) => value,
      stat: async () => ({ type: 'file', size: 1, mtimeMs: 0 }),
      readFile: async () => Buffer.from('remote'),
      writeFile: async (file, _content, options) => { written.push([file, options]); },
      exec: async (command) => { asked.push(command); return { exit_code: 0, stdout: '/home/deploy', stderr: '' }; },
    },
  });
  await remote.before('/srv/app/a.txt');
  await remote.before('/srv/app/b.txt');
  assert.deepEqual(written, [
    ['/home/deploy/.studio/checkpoints/s2/1/0.blob', { private: true }],
    ['/home/deploy/.studio/checkpoints/s2/1/1.blob', { private: true }],
  ]);
  assert.deepEqual(asked, ['printf %s "$HOME"'], 'the server home is looked up once');
});

test('checkpoint copies of a private file are private: 0700 directories and 0600 blobs', async (t) => {
  const home = await tempDir(t);
  const work = await tempDir(t);
  await fsp.writeFile(path.join(work, '.env'), 'DB_PASSWORD=synthetic-hunter2\n', { mode: 0o600 });
  const checkpoint = createCheckpointer({ transport: createLocalTransport({ cwd: work }), sessionId: 's1', homeDir: home });
  await checkpoint.before('.env');
  const root = path.join(home, '.studio', 'checkpoints');
  assert.equal(await fsp.readFile(path.join(root, 's1/1/0.blob'), 'utf8'), 'DB_PASSWORD=synthetic-hunter2\n');
  assert.equal(await modeOf(path.join(root, 's1/1/0.blob')), 0o600);
  for (const dir of [path.join(home, '.studio'), root, path.join(root, 's1'), path.join(root, 's1/1')]) {
    assert.equal(await modeOf(dir), 0o700, dir);
  }
});

test('checkpoints over ssh live in the server home, private, and roll back through the real commands', async (t) => {
  const home = await tempDir(t);
  const work = path.join(home, 'srv app');
  await fsp.mkdir(work);
  // The "server" is a local shell: the ssh argv prefix is dropped and the command string is executed.
  const spawnImpl = (file, argv, options) => spawn('sh', ['-c', argv.at(-1)], { ...options, cwd: home, env: { ...process.env, HOME: home } });
  const transport = createSshTransport({ host: 'synthetic@host.invalid', keyPath: '/keys/synthetic', cwd: work, spawnImpl });
  // Reading the type of a file needs GNU stat on the server; this test supplies the answer instead.
  transport.stat = async (target) => fsp.stat(transport.resolve(target)).then((s) => ({ type: s.isFile() ? 'file' : 'dir', size: s.size, mtimeMs: s.mtimeMs }), () => null);

  await fsp.writeFile(path.join(work, '.env'), 'TOKEN=synthetic-before\n', { mode: 0o600 });
  await fsp.chmod(path.join(work, '.env'), 0o600);
  const checkpoint = createCheckpointer({ transport, sessionId: '../escape attempt' });
  await checkpoint.before('.env');
  await transport.writeFile('.env', 'TOKEN=synthetic-after\n');

  const root = path.join(home, '.studio/checkpoints');
  assert.deepEqual(await fsp.readdir(root), ['.._escape_attempt'], 'the session id cannot climb out of the checkpoint root');
  const blob = path.join(root, '.._escape_attempt/1/0.blob');
  assert.equal(await fsp.readFile(blob, 'utf8'), 'TOKEN=synthetic-before\n');
  assert.equal(await modeOf(blob), 0o600);
  for (const dir of [root, path.dirname(path.dirname(blob)), path.dirname(blob)]) assert.equal(await modeOf(dir), 0o700, dir);

  await checkpoint.rollback();
  assert.equal(await fsp.readFile(path.join(work, '.env'), 'utf8'), 'TOKEN=synthetic-before\n');
  assert.equal(await modeOf(path.join(work, '.env')), 0o600, 'the restored file keeps its mode');

  await checkpoint.before('.env');
  await checkpoint.dispose();
  assert.deepEqual(await fsp.readdir(root), [], 'dispose removes the stored copies');
  assert.deepEqual(checkpoint.list(), []);
});

test('createCheckpointer refuses to guess a directory when the server home cannot be found', async () => {
  const written = [];
  const checkpoint = createCheckpointer({
    sessionId: 's3',
    transport: {
      kind: 'ssh',
      resolve: (value) => value,
      stat: async () => ({ type: 'file', size: 1, mtimeMs: 0 }),
      readFile: async () => Buffer.from('remote'),
      writeFile: async (file) => { written.push(file); },
      exec: async () => ({ exit_code: 255, stdout: '', stderr: 'Connection refused' }),
    },
  });
  await assert.rejects(checkpoint.before('/srv/app/a.txt'), { code: 'CHECKPOINT_FAILED' });
  assert.deepEqual(written, []);
});

// ---- test / lint detection ----

test('detectProjectCommands reads package.json scripts and ignores the npm placeholder test', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  assert.deepEqual(await detectProjectCommands(transport), { test: [], lint: [] });

  await fsp.writeFile(path.join(dir, 'package.json'), JSON.stringify({
    scripts: { test: 'node --test', lint: 'eslint .', typecheck: 'tsc --noEmit', check: 'node check.js', build: 'x' },
  }));
  assert.deepEqual(await detectProjectCommands(transport), {
    test: [{ name: 'npm-test', command: 'npm test' }],
    lint: [
      { name: 'npm-lint', command: 'npm run lint' },
      { name: 'npm-typecheck', command: 'npm run typecheck' },
      { name: 'npm-check', command: 'npm run check' },
    ],
  });

  await fsp.writeFile(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
  assert.deepEqual(await detectProjectCommands(transport), { test: [], lint: [] });
  await fsp.writeFile(path.join(dir, 'package.json'), '{ not json');
  assert.deepEqual(await detectProjectCommands(transport), { test: [], lint: [] });
});

test('detectProjectCommands recognises Makefile, Python, Cargo and Go projects', async (t) => {
  const dir = await tempDir(t);
  const transport = createLocalTransport({ cwd: dir });
  await fsp.writeFile(path.join(dir, 'Makefile'), 'build:\n\tcc x.c\ntest: build\n\t./run\nlint:\n\t./lint\n');
  await fsp.writeFile(path.join(dir, 'pyproject.toml'), '[tool.ruff]\nline-length = 100\n');
  await fsp.writeFile(path.join(dir, 'Cargo.toml'), '[package]\nname = "synthetic"\n');
  await fsp.writeFile(path.join(dir, 'go.mod'), 'module synthetic\n');
  assert.deepEqual(await detectProjectCommands(transport), {
    test: [
      { name: 'make-test', command: 'make test' },
      { name: 'pytest', command: 'pytest' },
      { name: 'cargo-test', command: 'cargo test' },
      { name: 'go-test', command: 'go test ./...' },
    ],
    lint: [
      { name: 'make-lint', command: 'make lint' },
      { name: 'ruff', command: 'ruff check .' },
      { name: 'cargo-clippy', command: 'cargo clippy' },
      { name: 'go-vet', command: 'go vet ./...' },
    ],
  });
});

test('detectProjectCommands finds pytest from pytest.ini alone', async (t) => {
  const dir = await tempDir(t);
  await fsp.writeFile(path.join(dir, 'pytest.ini'), '[pytest]\n');
  assert.deepEqual(await detectProjectCommands(createLocalTransport({ cwd: dir })), {
    test: [{ name: 'pytest', command: 'pytest' }],
    lint: [],
  });
});

/** Real detection over a temp dir, but exec is recorded instead of running npm or make. */
async function projectSetup(t, files, reply = {}) {
  const dir = await tempDir(t);
  for (const [name, content] of Object.entries(files)) await fsp.writeFile(path.join(dir, name), content);
  const local = createLocalTransport({ cwd: dir });
  const executed = [];
  const transport = {
    ...local,
    exec: async (command, options) => {
      executed.push({ command, options });
      return { exit_code: 0, stdout: 'ran\n', stderr: '', timed_out: false, interrupted: false, ...reply };
    },
  };
  return { executed, tools: toolsFor({ transport, config: {} }) };
}

test('run_tests runs the first detected command with a 600 second timeout', async (t) => {
  const { executed, tools } = await projectSetup(t, { 'package.json': JSON.stringify({ scripts: { test: 'node --test' } }), 'go.mod': 'module x\n' });
  const result = await tools.run_tests.run({}, {});
  assert.deepEqual(result, {
    name: 'npm-test', command: 'npm test', passed: true, exit_code: 0, stdout: 'ran\n', stderr: '', timed_out: false, interrupted: false,
  });
  assert.equal(executed[0].command, 'npm test');
  assert.equal(executed[0].options.timeoutMs, 600000);
});

test('run_tests selects a command by name and appends shell-quoted args', async (t) => {
  const { executed, tools } = await projectSetup(
    t,
    { 'package.json': JSON.stringify({ scripts: { test: 'node --test' } }), 'go.mod': 'module x\n' },
    { exit_code: 1 },
  );
  const go = await tools.run_tests.run({ name: 'go-test', args: ['-run', "Test It's; rm -rf /"] }, {});
  assert.equal(go.command, "go test ./... '-run' 'Test It'\\''s; rm -rf /'");
  assert.equal(go.passed, false);
  await tools.run_tests.run({ name: 'npm-test', args: ['tests/a.test.cjs'] }, {});
  assert.deepEqual(executed.map((entry) => entry.command), [
    "go test ./... '-run' 'Test It'\\''s; rm -rf /'",
    "npm test -- 'tests/a.test.cjs'",
  ]);
});

test('run_tests and run_lint list the available names when the name is unknown or nothing is detected', async (t) => {
  const { executed, tools } = await projectSetup(t, { 'Cargo.toml': '[package]\n' });
  await assert.rejects(tools.run_tests.run({ name: 'jest' }, {}), (error) => error.code === 'UNKNOWN_NAME' && /cargo-test/.test(error.message));
  await assert.rejects(tools.run_lint.run({ name: 'eslint' }, {}), (error) => error.code === 'UNKNOWN_NAME' && /cargo-clippy/.test(error.message));
  await assert.rejects(tools.run_tests.run({ args: [1] }, {}), { code: 'BAD_ARGS' });

  const bare = await projectSetup(t, {});
  await assert.rejects(bare.tools.run_tests.run({}, {}), (error) => error.code === 'NO_TEST_COMMAND' && /Available names: none/.test(error.message));
  await assert.rejects(bare.tools.run_lint.run({}, {}), (error) => error.code === 'NO_LINT_COMMAND' && /package\.json/.test(error.message));
  assert.equal(executed.length + bare.executed.length, 0);
});

test('run_lint runs the detected lint command', async (t) => {
  const { executed, tools } = await projectSetup(t, { 'package.json': JSON.stringify({ scripts: { lint: 'eslint .', typecheck: 'tsc' } }) });
  const first = await tools.run_lint.run({}, {});
  assert.equal(first.name, 'npm-lint');
  const typed = await tools.run_lint.run({ name: 'npm-typecheck', args: ['--pretty'] }, {});
  assert.equal(typed.command, "npm run typecheck -- '--pretty'");
  assert.equal(executed[1].options.timeoutMs, 600000);
});
