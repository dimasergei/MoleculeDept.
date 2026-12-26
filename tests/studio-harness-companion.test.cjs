'use strict';

// The Studio harness operations as the paired companion runs them (ssh_exec, edit_file, grep_files,
// glob_files, read_lines) and as the Studio server queues them. No real ssh and no network: the
// spawn is a fake, and the server runs against the in-memory storage fixture.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const companion = require('../companion/companion.cjs');

const NOT_ENABLED = 'SSH to the server is not enabled on this computer. Run: node companion.cjs ssh-enable';

async function workspace(t, capabilities = ['files']) {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'studio-harness-companion-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'work');
  const outside = path.join(directory, 'outside');
  const home = path.join(directory, 'home');
  for (const dir of [root, outside, home]) await fs.mkdir(dir);
  // deps.homeDir keeps the test away from the real ~/.studio settings.
  const deps = { env: { PATH: process.env.PATH }, homeDir: home };
  return { directory, root, outside, home, deps, config: { roots: [root], capabilities } };
}

/** A stand-in for child_process.spawn that records its call and plays back a scripted process. */
function fakeSpawn({ stdout = '', stderr = '', code = 0, hang = false } = {}) {
  const calls = [];
  function spawnImpl(file, argv, options) {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = { on() {}, end() {} };
    child.killed = false;
    child.kill = () => { child.killed = true; setImmediate(() => child.emit('close', null, 'SIGKILL')); return true; };
    calls.push({ file, argv, options, child });
    if (!hang) {
      setImmediate(() => {
        if (stdout) child.stdout.emit('data', Buffer.from(stdout));
        if (stderr) child.stderr.emit('data', Buffer.from(stderr));
        child.emit('close', code, null);
      });
    }
    return child;
  }
  return { spawnImpl, calls };
}

// ---------------------------------------------------------------------------------------------
// ssh_exec
// ---------------------------------------------------------------------------------------------

test('ssh_exec is refused when the computer was paired without command access', async (t) => {
  const { config, deps } = await workspace(t, ['files']);
  const fake = fakeSpawn();
  await assert.rejects(
    companion.execute({ ...config, ssh: true }, 'ssh_exec', { command: 'uptime' }, undefined, undefined, { ...deps, spawnImpl: fake.spawnImpl }),
    /Commands are not enabled/,
  );
  assert.equal(fake.calls.length, 0);
});

test('ssh_exec is refused until ssh-enable has been confirmed on this computer', async (t) => {
  const { config, deps } = await workspace(t, ['files', 'shell']);
  const fake = fakeSpawn();
  // Only the exact local flag counts; a truthy value written by something else does not.
  for (const ssh of [undefined, false, 'true', 1, {}]) {
    await assert.rejects(
      companion.execute({ ...config, ssh }, 'ssh_exec', { command: 'uptime' }, undefined, undefined, { ...deps, spawnImpl: fake.spawnImpl }),
      { message: NOT_ENABLED },
    );
  }
  assert.equal(fake.calls.length, 0);
});

test('ssh_exec with both permissions runs ssh with the exact argv and returns the four result fields', async (t) => {
  const { config, deps, home } = await workspace(t, ['files', 'shell']);
  const fake = fakeSpawn({ stdout: 'up 3 days\n', stderr: 'warning\n', code: 3 });
  const env = { ...deps.env, STUDIO_SSH_HOST: 'deploy@synthetic.example' };
  const command = 'cd /srv && echo "it\'s $HOME" | wc -c';

  const { result, artifacts } = await companion.execute(
    { ...config, ssh: true }, 'ssh_exec', { command, timeout_ms: 5000 }, new AbortController().signal, undefined,
    { ...deps, env, spawnImpl: fake.spawnImpl },
  );

  assert.equal(artifacts, undefined);
  assert.deepEqual(result, { exit_code: 3, stdout: 'up 3 days\n', stderr: 'warning\n', timed_out: false });
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].file, 'ssh');
  assert.deepEqual(fake.calls[0].argv, [
    '-i', path.join(home, '.ssh', 'studio'),
    '-o', 'BatchMode=yes',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ConnectTimeout=15',
    '--', // ends ssh's own options: nothing after it can be read as one
    'deploy@synthetic.example',
    command,
  ]);
});

test('ssh_exec refuses a command that ssh would take as one of its own options', async (t) => {
  const { config, deps } = await workspace(t, ['files', 'shell']);
  const fake = fakeSpawn();
  const env = { ...deps.env, STUDIO_SSH_HOST: 'deploy@synthetic.example' };
  for (const command of ['-oProxyCommand=sh -c "id > /tmp/studio-synthetic-pwned"', '-fND1080', '   -J evil']) {
    await assert.rejects(
      companion.execute({ ...config, ssh: true }, 'ssh_exec', { command }, undefined, undefined, { ...deps, env, spawnImpl: fake.spawnImpl }),
      /must not start with "-"/,
      command,
    );
  }
  assert.equal(fake.calls.length, 0, 'ssh was never started');
});

/** The size Studio measures before it accepts a result. */
const resultBytes = result => Buffer.byteLength(JSON.stringify(result));

test('ssh_exec output is shortened to fit the result limit in bytes, not characters', async (t) => {
  const { config, deps } = await workspace(t, ['files', 'shell']);
  const env = { ...deps.env, STUDIO_SSH_HOST: 'deploy@synthetic.example' };
  const run = async (reply) => (await companion.execute({ ...config, ssh: true }, 'ssh_exec', { command: 'cat log' }, undefined, undefined, { ...deps, env, spawnImpl: fakeSpawn(reply).spawnImpl })).result;

  // 30,000 CJK characters pass the 20,000-character cap and are still 60,000 bytes of JSON.
  const cjk = await run({ stdout: '\u65e5'.repeat(30000) });
  assert.ok(resultBytes(cjk) <= 40000, resultBytes(cjk) + ' bytes');
  assert.equal(cjk.truncated, true);
  assert.match(cjk.note, /shortened/);
  assert.ok(cjk.stdout.startsWith('\u65e5'.repeat(5000)), 'as much output as fits is kept');
  assert.equal(cjk.exit_code, 0);

  // Control characters cost six bytes each once serialised.
  const control = await run({ stdout: '\u001b'.repeat(19000), stderr: '\u0001'.repeat(19000), code: 2 });
  assert.ok(resultBytes(control) <= 40000, resultBytes(control) + ' bytes');
  assert.equal(control.exit_code, 2);
  assert.ok(control.stdout.length > 3000 && control.stderr.length > 1000, 'both streams keep a share');

  const small = await run({ stdout: 'ok\n' });
  assert.deepEqual(small, { exit_code: 0, stdout: 'ok\n', stderr: '', timed_out: false });
});

test('ssh_exec reads the host and key from ~/.studio/.env and redacts secrets from the output', async (t) => {
  const { config, deps, home } = await workspace(t, ['shell']);
  await fs.mkdir(path.join(home, '.studio'));
  await fs.writeFile(path.join(home, '.studio', '.env'), [
    'STUDIO_SSH_HOST=ops@files.synthetic.example',
    'VPS_SSH_KEY=~/keys/synthetic_ed25519',
    'VENICE_API_KEY=synthetic-venice-key-0000000001',
  ].join('\n'));
  const fake = fakeSpawn({ stdout: 'key is synthetic-venice-key-0000000001\nDB_PASSWORD=synthetic-db-password-42\n' });

  const { result } = await companion.execute({ ...config, ssh: true }, 'ssh_exec', { command: 'env' }, undefined, undefined, { ...deps, spawnImpl: fake.spawnImpl });

  assert.equal(fake.calls[0].argv[1], path.join(home, 'keys', 'synthetic_ed25519'));
  assert.equal(fake.calls[0].argv.at(-2), 'ops@files.synthetic.example');
  assert.equal(result.stdout, 'key is [redacted]\nDB_PASSWORD=[redacted]\n');
  // Keys from the settings file are for this program, not for the ssh process.
  assert.equal(fake.calls[0].options.env.VENICE_API_KEY, undefined);
});

test('ssh_exec reports a timeout, kills the process and rejects malformed commands', async (t) => {
  const { config, deps } = await workspace(t, ['shell']);
  const fake = fakeSpawn({ hang: true });
  const enabled = { ...config, ssh: true };

  const { result } = await companion.execute(enabled, 'ssh_exec', { command: 'sleep 600', timeout_ms: 40 }, undefined, undefined, { ...deps, spawnImpl: fake.spawnImpl });
  assert.equal(result.timed_out, true);
  assert.equal(result.exit_code, 124);
  assert.equal(fake.calls[0].child.killed, true);

  for (const command of [undefined, '', '   ', 7, ['uptime'], 'x'.repeat(16001)]) {
    await assert.rejects(companion.execute(enabled, 'ssh_exec', { command }, undefined, undefined, { ...deps, spawnImpl: fake.spawnImpl }), /Provide a command/);
  }
  assert.equal(fake.calls.length, 1);
});

test('ssh_exec stopped by the owner is reported as cancelled, not as a result', async (t) => {
  const { config, deps } = await workspace(t, ['shell']);
  const fake = fakeSpawn({ hang: true });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 30);
  await assert.rejects(
    companion.execute({ ...config, ssh: true }, 'ssh_exec', { command: 'sleep 600' }, controller.signal, undefined, { ...deps, spawnImpl: fake.spawnImpl }),
    /Task cancelled/,
  );
  assert.equal(fake.calls[0].child.killed, true);
});

// ---------------------------------------------------------------------------------------------
// edit_file
// ---------------------------------------------------------------------------------------------

test('edit_file replaces exact text inside the work folder and returns a diff', async (t) => {
  const { config, deps, root } = await workspace(t);
  const file = path.join(root, 'app.js');
  await fs.writeFile(file, 'const a = 1;\nconst b = 2;\nconst c = 3;\n');

  const { result } = await companion.execute(config, 'edit_file', {
    path: 'app.js',
    edits: [{ old_string: 'const b = 2;', new_string: 'const b = 20;' }, { old_string: 'const', new_string: 'let', replace_all: true }],
  }, undefined, undefined, deps);

  assert.equal(await fs.readFile(file, 'utf8'), 'let a = 1;\nlet b = 20;\nlet c = 3;\n');
  assert.equal(result.path, file);
  assert.equal(result.edits_applied, 2);
  assert.equal(result.replacements, 4);
  assert.match(result.diff, /-const b = 2;\n/);
  assert.match(result.diff, /\+let b = 20;\n/);
  assert.deepEqual(await fs.readdir(root), ['app.js']); // no temp file left behind
});

test('edit_file refuses every path that leaves the paired work folders', async (t) => {
  const { config, deps, root, outside } = await workspace(t);
  const secret = path.join(outside, 'secret.txt');
  await fs.writeFile(secret, 'outside text\n');
  await fs.symlink(outside, path.join(root, 'external'), 'dir');
  await fs.symlink(secret, path.join(root, 'linked.txt'));
  const edits = [{ old_string: 'outside', new_string: 'changed' }];

  for (const target of ['../outside/secret.txt', secret, 'external/secret.txt', 'linked.txt']) {
    await assert.rejects(companion.execute(config, 'edit_file', { path: target, edits }, undefined, undefined, deps), /outside the paired work folders/, target);
  }
  assert.equal(await fs.readFile(secret, 'utf8'), 'outside text\n');
});

test('edit_file refuses an ambiguous or missing match and leaves the file untouched', async (t) => {
  const { config, deps, root } = await workspace(t);
  const file = path.join(root, 'list.txt');
  const original = 'item\nitem\nother\n';
  await fs.writeFile(file, original);
  const run = edits => companion.execute(config, 'edit_file', { path: 'list.txt', edits }, undefined, undefined, deps);

  await assert.rejects(run([{ old_string: 'item', new_string: 'thing' }]), /matches 2 times \(lines 1, 2\)[\s\S]*Nothing was written/);
  // All-or-nothing: a valid first edit is not written when a later one fails.
  await assert.rejects(run([{ old_string: 'other', new_string: 'another' }, { old_string: 'absent', new_string: 'x' }]), /Edit 1: old_string was not found/);
  await assert.rejects(run([{ old_string: 'other', new_string: 'other' }]), /identical/);
  await assert.rejects(run([]), /non-empty array/);
  await assert.rejects(run('item'), /non-empty array/);
  await assert.rejects(companion.execute(config, 'edit_file', { edits: [{ old_string: 'item', new_string: 'x' }] }, undefined, undefined, deps), /Provide a file path/);
  assert.equal(await fs.readFile(file, 'utf8'), original);
});

test('the code tools need file access', async (t) => {
  const { config, deps, root } = await workspace(t, ['shell']);
  await fs.writeFile(path.join(root, 'a.txt'), 'text\n');
  for (const [operation, args] of [
    ['edit_file', { path: 'a.txt', edits: [{ old_string: 'text', new_string: 'x' }] }],
    ['grep_files', { pattern: 'text' }],
    ['glob_files', { pattern: '*.txt' }],
    ['read_lines', { path: 'a.txt' }],
  ]) {
    await assert.rejects(companion.execute(config, operation, args, undefined, undefined, deps), /File access is not enabled/, operation);
  }
  assert.equal(await fs.readFile(path.join(root, 'a.txt'), 'utf8'), 'text\n');
});

// ---------------------------------------------------------------------------------------------
// grep_files, glob_files, read_lines
// ---------------------------------------------------------------------------------------------

async function project(t) {
  const space = await workspace(t);
  const { root, outside } = space;
  await fs.mkdir(path.join(root, 'src', 'deep'), { recursive: true });
  await fs.mkdir(path.join(root, 'node_modules', 'pkg'), { recursive: true });
  await fs.writeFile(path.join(root, 'src', 'alpha.js'), 'const needle = 1;\nconst other = 2;\nNEEDLE again\n');
  await fs.writeFile(path.join(root, 'src', 'deep', 'beta.ts'), 'export const needle = true;\n');
  await fs.writeFile(path.join(root, 'notes.md'), '# Notes\nno match here\n');
  await fs.writeFile(path.join(root, 'node_modules', 'pkg', 'index.js'), 'needle in a dependency\n');
  await fs.writeFile(path.join(outside, 'private.js'), 'needle outside the work folder\n');
  return space;
}

test('grep_files finds lines by regular expression with paths that can be passed straight back', async (t) => {
  const { config, deps } = await project(t);
  const grep = args => companion.execute(config, 'grep_files', args, undefined, undefined, deps).then(out => out.result);

  const all = await grep({ pattern: 'needle\\s*=' });
  assert.deepEqual(all.matches, [
    { file: 'src/alpha.js', line: 1, text: 'const needle = 1;' },
    { file: 'src/deep/beta.ts', line: 1, text: 'export const needle = true;' },
  ]);
  assert.equal(all.files_matched, 2);
  assert.equal(all.truncated, false);

  const filtered = await grep({ pattern: 'needle', glob: '*.js', ignore_case: true, context: 1 });
  assert.deepEqual(filtered.matches.map(match => [match.file, match.line]), [['src/alpha.js', 1], ['src/alpha.js', 3]]);
  assert.deepEqual(filtered.matches[0].after, ['const other = 2;']);

  const narrowed = await grep({ pattern: 'needle', path: 'src/deep' });
  assert.deepEqual(narrowed.matches.map(match => match.file), ['src/deep/beta.ts']);
  assert.equal((await grep({ pattern: 'needle', max_results: 1 })).truncated, true);

  // The returned path works as the path of another operation.
  const read = await companion.execute(config, 'read_lines', { path: all.matches[1].file }, undefined, undefined, deps);
  assert.equal(read.result.content, '1\texport const needle = true;\n');
});

test('grep_files never searches outside the work folders, even through a symlink inside them', async (t) => {
  const { config, deps, root, outside } = await project(t);
  await fs.symlink(path.join(outside, 'private.js'), path.join(root, 'src', 'link.js'));
  await fs.symlink(outside, path.join(root, 'src', 'linkdir'), 'dir');
  const grep = args => companion.execute(config, 'grep_files', args, undefined, undefined, deps);

  const { result } = await grep({ pattern: 'needle outside' });
  assert.deepEqual(result.matches, []);
  await assert.rejects(grep({ pattern: 'needle', path: '../outside' }), /outside the paired work folders/);
  await assert.rejects(grep({ pattern: 'needle', path: 'src/linkdir' }), /outside the paired work folders/);
  await assert.rejects(grep({ pattern: 'needle', path: 'src/link.js' }), /outside the paired work folders/);
  await assert.rejects(grep({ pattern: '(unclosed' }), /Invalid regular expression/);
});

test('a runaway search pattern is stopped by cancellation and by the time limit', async (t) => {
  const { config, deps, root } = await workspace(t);
  // Catastrophic backtracking: this would otherwise block the companion for longer than its lifetime.
  await fs.writeFile(path.join(root, 'trap.txt'), 'a'.repeat(48) + '!\n');
  const args = { pattern: '(a+)+$' };

  const started = Date.now();
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 150);
  await assert.rejects(companion.execute(config, 'grep_files', args, controller.signal, undefined, deps), /Task cancelled/);
  await assert.rejects(companion.execute(config, 'grep_files', args, undefined, undefined, { ...deps, searchTimeoutMs: 150 }), /took too long/);
  assert.ok(Date.now() - started < 5000, 'both searches ended promptly');
});

test('glob_files lists matching files, skips dependencies and confines its root', async (t) => {
  const { config, deps } = await project(t);
  const glob = args => companion.execute(config, 'glob_files', args, undefined, undefined, deps).then(out => out.result);

  assert.deepEqual(await glob({ pattern: '*.js' }), { matches: ['src/alpha.js'], truncated: false });
  assert.deepEqual((await glob({ pattern: 'src/**/*.{js,ts}' })).matches, ['src/alpha.js', 'src/deep/beta.ts']);
  assert.deepEqual((await glob({ pattern: '*.ts', path: 'src' })).matches, ['src/deep/beta.ts']);
  assert.deepEqual((await glob({ pattern: '*.py' })).matches, []);
  await assert.rejects(glob({ pattern: '*.js', path: '../outside' }), /outside the paired work folders/);
  await assert.rejects(glob({}), /non-empty string "pattern"/);
});

test('read_lines returns numbered lines for a range and refuses binary and outside files', async (t) => {
  const { config, deps, root, outside } = await workspace(t);
  await fs.writeFile(path.join(root, 'ten.txt'), Array.from({ length: 10 }, (_, i) => 'line ' + (i + 1)).join('\n') + '\n');
  await fs.writeFile(path.join(root, 'blob.bin'), Buffer.from([1, 2, 0, 3]));
  await fs.writeFile(path.join(outside, 'secret.txt'), 'outside\n');
  const read = args => companion.execute(config, 'read_lines', args, undefined, undefined, deps).then(out => out.result);

  const part = await read({ path: 'ten.txt', start_line: 3, end_line: 5 });
  assert.equal(part.content, '3\tline 3\n4\tline 4\n5\tline 5\n');
  assert.deepEqual([part.start_line, part.end_line, part.total_lines, part.truncated], [3, 5, 10, false]);
  assert.match(part.sha256, /^[a-f0-9]{64}$/);

  // Unlike the CLI there is no "unchanged" shortcut: every job stands alone, so the text is always returned.
  assert.equal((await read({ path: 'ten.txt', start_line: 3, end_line: 5 })).content, part.content);
  assert.equal((await read({ path: 'ten.txt' })).end_line, 10);

  await assert.rejects(read({ path: 'ten.txt', start_line: 11 }), /Invalid line range/);
  await assert.rejects(read({ path: 'blob.bin' }), /binary file/);
  await assert.rejects(read({ path: '../outside/secret.txt' }), /outside the paired work folders/);
  await assert.rejects(read({}), /Provide a file path/);
});

test('read_lines needs a range for a very long file and shortens a result that would be too large to deliver', async (t) => {
  const { config, deps, root } = await workspace(t);
  await fs.writeFile(path.join(root, 'long.txt'), Array.from({ length: 2500 }, (_, i) => 'row ' + (i + 1) + ' ' + 'é'.repeat(60)).join('\n') + '\n');
  const read = args => companion.execute(config, 'read_lines', args, undefined, undefined, deps).then(out => out.result);

  await assert.rejects(read({ path: 'long.txt' }), /2500 lines[\s\S]*start_line and end_line/);

  const page = await read({ path: 'long.txt', start_line: 1, end_line: 2000 });
  // Studio refuses a result over 48,000 bytes, so the companion must stay under it.
  assert.ok(Buffer.byteLength(JSON.stringify(page)) <= 42000);
  assert.equal(page.truncated, true);
  assert.ok(page.end_line > 100 && page.end_line < 2000);
  assert.equal(page.content.trimEnd().split('\n').length, page.end_line);
  assert.ok(page.content.endsWith('\n'));
  assert.match(page.note, new RegExp('start_line ' + (page.end_line + 1) + '\\.'));

  const next = await read({ path: 'long.txt', start_line: page.end_line + 1, end_line: page.end_line + 2 });
  assert.ok(next.content.startsWith((page.end_line + 1) + '\trow ' + (page.end_line + 1) + ' '));
});

test('oversized search results and diffs are shortened and small results are returned as they are', () => {
  const small = { matches: [{ file: 'a', line: 1, text: 'x' }], files_matched: 1, truncated: false };
  assert.equal(companion.fitHarnessResult(small), small);

  const matches = Array.from({ length: 400 }, (_, i) => ({ file: 'src/file-' + i + '.js', line: i + 1, text: 'y'.repeat(380) }));
  const fitted = companion.fitHarnessResult({ matches, files_matched: 400, truncated: false });
  assert.ok(Buffer.byteLength(JSON.stringify(fitted)) <= 42000);
  assert.ok(fitted.matches.length > 10 && fitted.matches.length < 400);
  assert.equal(fitted.truncated, true);
  assert.equal(matches.length, 400); // the input is not modified

  const edited = companion.fitHarnessResult({ path: 'a', edits_applied: 1, replacements: 1, sha256: 'f'.repeat(64), diff: 'z'.repeat(90000) });
  assert.ok(Buffer.byteLength(JSON.stringify(edited)) <= 42000);
  assert.match(edited.diff, /the whole edit was applied/);
});

test('a result that is large only in bytes is still shortened below the limit', async (t) => {
  const { config, deps, root } = await workspace(t);
  const escapes = '\u001b'.repeat(400);

  // One grep match with ten lines of context on each side, every line dense with control characters.
  const lines = Array.from({ length: 30 }, (_, i) => (i === 14 ? escapes + 'X' : escapes));
  await fs.writeFile(path.join(root, 'ctl.log'), lines.join('\n') + '\n');
  const found = (await companion.execute(config, 'grep_files', { pattern: 'X', path: 'ctl.log', context: 10 }, undefined, undefined, deps)).result;
  assert.ok(resultBytes(found) <= 40000, resultBytes(found) + ' bytes');
  assert.equal(found.matches.length, 1);
  assert.equal(found.matches[0].line, 15);
  assert.equal(found.truncated, true);
  assert.ok(found.matches[0].before.length + found.matches[0].after.length < 20, 'context was given up to fit');

  // A replace_all edit whose diff is 60 lines of control characters.
  await fs.writeFile(path.join(root, 'ctl.txt'), Array.from({ length: 60 }, () => '\u001b'.repeat(300) + 'old').join('\n') + '\n');
  const edited = (await companion.execute(config, 'edit_file', { path: 'ctl.txt', edits: [{ old_string: 'old', new_string: 'new', replace_all: true }] }, undefined, undefined, deps)).result;
  assert.ok(resultBytes(edited) <= 40000, resultBytes(edited) + ' bytes');
  assert.equal(edited.replacements, 60);
  assert.match(edited.diff, /the whole edit was applied/);
  assert.doesNotMatch(await fs.readFile(path.join(root, 'ctl.txt'), 'utf8'), /old/);

  // The shapes fitHarnessResult knows, at their worst, and one it does not know.
  const worst = '\u0001'.repeat(60000);
  for (const shape of [
    { matches: [{ file: 'a', line: 1, text: worst, before: [worst], after: [worst] }], files_matched: 1, truncated: false },
    { path: 'a', start_line: 1, end_line: 1, total_lines: 1, content: '1\t' + worst + '\n', sha256: 'f'.repeat(64), truncated: false },
    { path: 'a', edits_applied: 1, replacements: 1, sha256: 'f'.repeat(64), diff: worst },
    { exit_code: 0, stdout: worst, stderr: worst, timed_out: false },
    { something_else: worst },
  ]) {
    const fitted = companion.fitHarnessResult(shape);
    assert.ok(resultBytes(fitted) <= 40000, Object.keys(shape)[0] + ': ' + resultBytes(fitted) + ' bytes');
    assert.equal(fitted.truncated, true);
  }
});

test('glob_files with a pattern built to backtrack answers at once and leaves the companion responsive', async (t) => {
  const { config, deps, root } = await workspace(t);
  await fs.writeFile(path.join(root, 'a'.repeat(30) + '.txt'), '');
  let ticks = 0;
  const ticker = setInterval(() => { ticks += 1; }, 10);
  t.after(() => clearInterval(ticker));
  const started = Date.now();
  // The server allows 300 characters: 149 "*a" pairs. As a RegExp, ten of them already ran for minutes.
  const { result } = await companion.execute(config, 'glob_files', { pattern: '*a'.repeat(149) + '*b' }, undefined, undefined, deps);
  assert.deepEqual(result, { matches: [], truncated: false });
  assert.ok(Date.now() - started < 3000, 'took ' + (Date.now() - started) + ' ms');
  assert.deepEqual((await companion.execute(config, 'glob_files', { pattern: '*a'.repeat(20) + '*t' }, undefined, undefined, deps)).result.matches, ['a'.repeat(30) + '.txt']);

  // Stop reaches a glob search too.
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(companion.execute(config, 'glob_files', { pattern: '*.txt' }, controller.signal, undefined, deps), /Task cancelled/);
});

test('a pipe inside a work folder is refused at once and can never hold up the companion', async (t) => {
  const { config, deps, root } = await workspace(t);
  execFileSync('mkfifo', [path.join(root, 'pipe')]);
  await fs.writeFile(path.join(root, 'real.txt'), 'needle\n');
  const started = Date.now();
  const run = (operation, args, signal) => companion.execute(config, operation, args, signal, undefined, deps);
  await assert.rejects(run('read_lines', { path: 'pipe' }, AbortSignal.timeout(500)), /not a regular file/);
  await assert.rejects(run('edit_file', { path: 'pipe', edits: [{ old_string: 'a', new_string: 'b' }] }), /not a regular file/);
  assert.deepEqual((await run('grep_files', { pattern: 'needle' })).result.matches.map(match => match.file), ['real.txt']);
  assert.ok(Date.now() - started < 3000, 'took ' + (Date.now() - started) + ' ms');
});

test('edit_file through a symlink changes its target inside the work folder and never one outside', async (t) => {
  const { config, deps, root, outside } = await workspace(t);
  await fs.mkdir(path.join(root, 'real'));
  await fs.writeFile(path.join(root, 'real', 'conf.txt'), 'mode=old\n', { mode: 0o640 });
  await fs.chmod(path.join(root, 'real', 'conf.txt'), 0o640);
  await fs.symlink('real/conf.txt', path.join(root, 'conf-link.txt'));
  const edit = file => companion.execute(config, 'edit_file', { path: file, edits: [{ old_string: 'old', new_string: 'new' }] }, undefined, undefined, deps);

  await edit('conf-link.txt');
  assert.equal((await fs.lstat(path.join(root, 'conf-link.txt'))).isSymbolicLink(), true, 'the link is still a link');
  assert.equal(await fs.readFile(path.join(root, 'real', 'conf.txt'), 'utf8'), 'mode=new\n');
  assert.equal((await fs.stat(path.join(root, 'real', 'conf.txt'))).mode & 0o777, 0o640);

  await fs.writeFile(path.join(outside, 'secret.txt'), 'mode=old\n');
  await fs.symlink(path.join(outside, 'secret.txt'), path.join(root, 'escape.txt'));
  await assert.rejects(edit('escape.txt'), /outside the paired work folders/);
  assert.equal(await fs.readFile(path.join(outside, 'secret.txt'), 'utf8'), 'mode=old\n');
  assert.equal((await fs.lstat(path.join(root, 'escape.txt'))).isSymbolicLink(), true);
});

test('the SSH opt-in is described as a default-off switch, not as a security boundary', async () => {
  const readme = await fs.readFile(path.join(__dirname, '..', 'companion', 'README.md'), 'utf8');
  assert.match(readme, /It is not a security boundary/);
  assert.match(readme, /a model that has the Commands\s+permission can already run any command/);
  assert.doesNotMatch(readme, /so a model cannot turn SSH on/);
  const source = await fs.readFile(path.join(__dirname, '..', 'companion', 'companion.cjs'), 'utf8');
  const prompt = /rl\.question\('Studio will be able to run any command on '[^\n]*Type ENABLE: '\)/.exec(source);
  assert.ok(prompt, 'the ssh-enable prompt was found');
  assert.match(prompt[0], /It is not a security barrier/);
  assert.match(prompt[0], /can already use the same key without it/);
  assert.doesNotMatch(source, /never for a model that can run commands/);
});

test('file contents and error hints pass through the redactor before leaving the computer', async (t) => {
  const { config, deps, root } = await workspace(t);
  await fs.writeFile(path.join(root, 'settings.env'), 'NAME=studio\nAPI_KEY=synthetic-api-key-0123456789\nport = 8080\n');
  const run = (operation, args) => companion.execute(config, operation, args, undefined, undefined, deps);

  const read = await run('read_lines', { path: 'settings.env' });
  assert.equal(read.result.content, '1\tNAME=studio\n2\tAPI_KEY=[redacted]\n3\tport = 8080\n');
  const found = await run('grep_files', { pattern: 'API_KEY' });
  assert.equal(found.result.matches[0].text, 'API_KEY=[redacted]');
  // A failed edit quotes the closest line; that hint must not carry the secret either.
  await assert.rejects(run('edit_file', { path: 'settings.env', edits: [{ old_string: 'API_KEY=synthetic-api-key-wrong', new_string: 'x' }] }), (error) => {
    assert.match(error.message, /old_string was not found/);
    assert.doesNotMatch(error.message, /synthetic-api-key/);
    return true;
  });
});

test('the existing file operations and unknown operations behave as before', async (t) => {
  const { config, deps, root } = await workspace(t);
  await companion.execute(config, 'write_file', { path: 'plan.txt', content: 'API_KEY=synthetic-api-key-0123456789', expected_sha256: null });
  // read_file is the original operation: byte offsets, no line numbers and no redaction.
  const read = await companion.execute(config, 'read_file', { path: 'plan.txt' });
  assert.deepEqual(Object.keys(read.result), ['path', 'content', 'offset', 'next_offset', 'size', 'sha256']);
  assert.equal(read.result.content, 'API_KEY=synthetic-api-key-0123456789');
  const listed = await companion.execute(config, 'list_files', {});
  assert.deepEqual(listed.result, { path: root, entries: [{ name: 'plan.txt', type: 'file' }], truncated: false });
  await assert.rejects(companion.execute(config, 'grep', { pattern: 'x' }, undefined, undefined, deps), /Unsupported computer operation/);
});

test('both poll requests tell Studio that this companion knows the harness operations', async () => {
  assert.equal(companion.HARNESS_PROTOCOL, 1);
  const source = await fs.readFile(path.join(__dirname, '..', 'companion', 'companion.cjs'), 'utf8');
  const polls = source.split('\n').filter(line => line.includes("'device_poll'"));
  assert.equal(polls.length, 2);
  for (const line of polls) assert.match(line, /harness_protocol: HARNESS_PROTOCOL/);
});

// ---------------------------------------------------------------------------------------------
// Studio server: lib/studio-devices.js
// ---------------------------------------------------------------------------------------------

const { fixture } = require('./helpers/studio-storage-fixture.cjs');
const { ownerHash } = require('../lib/admin-auth');
const devices = require('../lib/studio-devices');

const env = {
  SITE_URL: 'https://getpurelabs.com',
  ADMIN_AUTH_EMAIL: 'harness-fixture@example.test',
  ADMIN_AUTH_SIGNING_SECRET: 'synthetic-harness-fixture-signing-secret'.repeat(3),
};
let storage;
let serverDeps;

async function server() {
  // One database for the server tests, created on first use so the companion tests above do not pay for it.
  storage ||= await fixture({ actorOwnerHash: ownerHash(env) });
  await storage.reset();
  serverDeps = { db: storage.db, env, actor: storage.actor, pollHoldMs: 0 };
  return storage;
}
test.after(async () => { await storage?.pg.close(); });

async function pairedDevice(capabilities, platform = 'darwin 24.6.0') {
  const started = await devices.pairStart({
    name: 'Fixture computer',
    allow_files: capabilities.includes('files'),
    allow_shell: capabilities.includes('shell'),
    allow_browser: capabilities.includes('browser'),
  }, serverDeps);
  const exchange = await devices.exchange({ pairing_code: started.pairing_code, roots: ['/synthetic/work'], capabilities, platform }, serverDeps);
  return devices.authenticate({ headers: { authorization: 'Bearer ' + exchange.device_token } }, { db: storage.db, env });
}

async function workRun() {
  const thread = await storage.thread();
  const created = await storage.store.startRun({
    threadId: thread.id, expectedThreadVersion: thread.version, requestId: randomUUID(),
    mode: 'work', text: 'Synthetic harness work.', routing: { mode: 'auto_free' },
  });
  return { thread, run: created.run };
}

function request(device, work, operation, args) {
  return { device_id: device.key, operation, args, run_id: work.run.id, thread_id: work.thread.id, idempotency_key: randomUUID() };
}

const VALID = {
  ssh_exec: { command: 'uptime', timeout_ms: 30000 },
  edit_file: { path: 'src/app.js', edits: [{ old_string: 'a', new_string: 'b', replace_all: true }] },
  grep_files: { pattern: 'needle', path: 'src', glob: '*.js', ignore_case: true, context: 2, max_results: 50 },
  glob_files: { pattern: 'src/**/*.js', path: '.' },
  read_lines: { path: 'src/app.js', start_line: 1, end_line: 40 },
};

test('the server maps each harness operation to the capability that grants it', () => {
  assert.equal(devices.OPERATIONS.ssh_exec, 'shell');
  for (const operation of ['edit_file', 'grep_files', 'glob_files', 'read_lines']) assert.equal(devices.OPERATIONS[operation], 'files');
  // The original operations keep their capability.
  assert.deepEqual([devices.OPERATIONS.read_file, devices.OPERATIONS.write_file, devices.OPERATIONS.run_command], ['files', 'files', 'shell']);
});

test('a companion that has not reported harness support is never queued a harness operation', async () => {
  const f = await server();
  const device = await pairedDevice(['files', 'shell']);
  const work = await workRun();

  for (const operation of Object.keys(VALID)) {
    await assert.rejects(devices.queue(request(device, work, operation, VALID[operation]), serverDeps), (error) => {
      assert.equal(error.code, 'DEVICE_FORBIDDEN');
      assert.match(error.message, /does not support .* yet\. Update and restart it/);
      return true;
    }, operation);
  }
  assert.equal((await f.store.recordList({ namespace: 'job' })).length, 0);
  // Operations every companion knows are unaffected.
  const queued = await devices.queue(request(device, work, 'read_file', { path: 'a.txt' }), serverDeps);
  assert.equal(queued.content.status, 'queued');
  const listed = devices.publicDevice(await f.store.recordGet({ namespace: 'device', key: device.key }));
  assert.equal(Object.hasOwn(listed, 'harness_ready'), false);
});

test('harness support is recorded from the poll and its jobs reach only a worker that reports it', async () => {
  const f = await server();
  const device = await pairedDevice(['files', 'shell']);
  const work = await workRun();
  const stored = async () => (await f.store.recordGet({ namespace: 'device', key: device.key })).value;

  // Only the exact protocol number counts.
  for (const value of [true, '1', 2, 0]) {
    await devices.poll(device, serverDeps, { harness_protocol: value });
    assert.equal((await stored()).harness_protocol, null);
  }
  await devices.poll(device, serverDeps, { harness_protocol: 1 });
  assert.equal((await stored()).harness_protocol, 1);
  assert.equal(devices.publicDevice(await f.store.recordGet({ namespace: 'device', key: device.key })).harness_ready, true);

  const queued = await devices.queue(request(device, work, 'read_lines', VALID.read_lines), serverDeps);
  assert.equal(queued.content.status, 'queued');
  assert.equal(queued.content.operation, 'read_lines');

  // The companion was replaced by an older copy: it polls without the flag and must not receive the job.
  assert.equal((await devices.poll(device, serverDeps, {})).job, null);
  assert.equal((await stored()).harness_protocol, null);
  await assert.rejects(devices.queue(request(device, work, 'grep_files', VALID.grep_files), serverDeps), { code: 'DEVICE_FORBIDDEN' });

  // Updated again: the first poll reports support, the next one claims the waiting job.
  await devices.poll(device, serverDeps, { harness_protocol: 1 });
  const claimed = (await devices.poll(device, serverDeps, { harness_protocol: 1 })).job;
  assert.equal(claimed.id, queued.job_id);
  assert.equal(claimed.operation, 'read_lines');
  assert.deepEqual(claimed.args, VALID.read_lines);

  // The busy heartbeat carries the flag too, so support is not forgotten while a job runs.
  await devices.poll(device, serverDeps, { busy_job_id: claimed.id, harness_protocol: 1 });
  assert.equal((await stored()).harness_protocol, 1);
});

test('a database without the harness claim migration fails the job with the reason and keeps the computer working', async () => {
  const f = await server();
  // Put back the claim function as it was before the harness migration.
  const migrations = path.join(__dirname, '..', 'supabase', 'migrations');
  const names = await fs.readdir(migrations);
  const sql = name => fs.readFile(path.join(migrations, names.find(item => item.endsWith(name))), 'utf8');
  // The fixture runs as the service role, which may call functions but not redefine them.
  const define = async name => f.pg.exec('reset role;' + await sql(name) + ';set role service_role');
  await define('_studio_suite_control_claim.sql');
  try {
    const device = await pairedDevice(['files', 'shell']);
    const work = await workRun();
    await devices.poll(device, serverDeps, { harness_protocol: 1 });
    const harness = request(device, work, 'ssh_exec', VALID.ssh_exec);
    await devices.queue(harness, serverDeps);
    const ordinary = await devices.queue(request(device, work, 'read_file', { path: 'a.txt' }), serverDeps);

    // The poll neither throws nor stalls: the unknown job is closed and the next job is handed over.
    // Waiting jobs come in no fixed order, so the second poll covers the case where the ordinary job went first.
    const first = (await devices.poll(device, serverDeps, { harness_protocol: 1 })).job;
    const second = (await devices.poll(device, serverDeps, { harness_protocol: 1 })).job;
    assert.equal(first.id, ordinary.job_id);
    assert.equal(second, null);
    const replay = await devices.queue(harness, serverDeps);
    assert.equal(replay.content.status, 'failed');
    assert.match(replay.content.error, /ssh_exec[\s\S]*No command was sent to the computer\.$/);
  } finally {
    await define('_studio_harness_device_claim.sql');
  }
});

test('harness operations still need their capability, and a browser extension never gets them', async () => {
  await server();
  const work = await workRun();
  const filesOnly = await pairedDevice(['files']);
  await devices.poll(filesOnly, serverDeps, { harness_protocol: 1 });
  await assert.rejects(devices.queue(request(filesOnly, work, 'ssh_exec', VALID.ssh_exec), serverDeps), { code: 'DEVICE_FORBIDDEN' });
  assert.equal((await devices.queue(request(filesOnly, work, 'glob_files', VALID.glob_files), serverDeps)).content.status, 'queued');

  // Local Work tasks plan with their own fixed operation list, so the harness operations stay with hosted Work.
  const { run_id: _, ...localRequest } = request(filesOnly, work, 'read_lines', VALID.read_lines);
  const localTask = { id: randomUUID(), thread: work.thread.id, check: async () => assert.fail('a refused operation is never checked') };
  await assert.rejects(devices.queue(localRequest, { ...serverDeps, localTask }), { code: 'DEVICE_FORBIDDEN', message: 'This operation is available in Work tasks.' });

  const extension = await pairedDevice(['browser', 'files'], 'Chrome MV3');
  await devices.poll(extension, serverDeps, { harness_protocol: 1 });
  await assert.rejects(devices.queue(request(extension, work, 'read_lines', VALID.read_lines), serverDeps), { code: 'DEVICE_FORBIDDEN' });
});

test('valid harness arguments are queued and junk is rejected before any job exists', async () => {
  const f = await server();
  const device = await pairedDevice(['files', 'shell']);
  const work = await workRun();
  await devices.poll(device, serverDeps, { harness_protocol: 1 });

  const junk = {
    ssh_exec: [
      {}, { command: '' }, { command: '   ' }, { command: 7 }, { command: ['uptime'] }, { command: 'x'.repeat(16001) },
      { command: 'uptime\u0000' }, { command: 'uptime', timeout_ms: '30000' }, { command: 'uptime', timeout_ms: 0 },
      { command: 'uptime', timeout_ms: 120001 }, { command: 'uptime', timeout_ms: 1.5 }, { command: 'uptime', host: 'elsewhere' },
      { command: 'uptime', cwd: '/' },
      // ssh would read a leading "-" as one of its own options and act on the paired computer.
      { command: '-oProxyCommand=sh -c "id"' }, { command: '-fND1080' }, { command: '  -J evil' }, { command: '\t-l root' },
    ],
    edit_file: [
      {}, { path: 'a.js' }, { edits: VALID.edit_file.edits }, { path: 'a.js', edits: [] }, { path: 'a.js', edits: 'a->b' },
      { path: '', edits: VALID.edit_file.edits }, { path: 7, edits: VALID.edit_file.edits }, { path: 'a\u0000.js', edits: VALID.edit_file.edits },
      { path: 'p'.repeat(4097), edits: VALID.edit_file.edits }, { path: 'a.js', edits: [null] }, { path: 'a.js', edits: [['a', 'b']] },
      { path: 'a.js', edits: [{ old_string: '', new_string: 'b' }] }, { path: 'a.js', edits: [{ old_string: 'a' }] },
      { path: 'a.js', edits: [{ old_string: 'a', new_string: 7 }] }, { path: 'a.js', edits: [{ old_string: 'a', new_string: 'b', replace_all: 'yes' }] },
      { path: 'a.js', edits: [{ old_string: 'a', new_string: 'b', regex: true }] },
      { path: 'a.js', edits: Array.from({ length: 51 }, () => ({ old_string: 'a', new_string: 'b' })) },
      { path: 'a.js', old_string: 'a', new_string: 'b' }, { path: 'a.js', edits: VALID.edit_file.edits, expected_sha256: null },
    ],
    grep_files: [
      {}, { pattern: '' }, { pattern: 7 }, { pattern: 'x'.repeat(1001) }, { pattern: 'x', path: 7 }, { pattern: 'x', path: '' },
      { pattern: 'x', glob: ['*.js'] }, { pattern: 'x', ignore_case: 'true' }, { pattern: 'x', context: 11 }, { pattern: 'x', context: -1 },
      { pattern: 'x', max_results: 0 }, { pattern: 'x', max_results: 1001 }, { pattern: 'x', max_results: '5' }, { pattern: 'x', flags: 'g' },
    ],
    glob_files: [{}, { pattern: '' }, { pattern: 7 }, { pattern: '*'.repeat(301) }, { pattern: '*.js', path: {} }, { pattern: '*.js', depth: 2 }],
    read_lines: [
      {}, { path: '' }, { path: 7 }, { path: 'a.js', start_line: 0 }, { path: 'a.js', start_line: '1' }, { path: 'a.js', end_line: 1.5 },
      { path: 'a.js', start_line: 9, end_line: 3 }, { path: 'a.js', offset: 0 }, { path: 'a.js', start_line: -4 },
    ],
  };
  for (const [operation, cases] of Object.entries(junk)) {
    for (const args of cases) {
      await assert.rejects(devices.queue(request(device, work, operation, args), serverDeps), (error) => {
        assert.equal(error.code, 'INVALID_DEVICE_TOOL', operation + ' ' + JSON.stringify(args).slice(0, 80));
        assert.equal(error.effect_not_started, true);
        assert.match(error.message, /No job was submitted\.$/);
        return true;
      });
    }
  }
  // Arguments that are not a plain object never reach the per-operation checks.
  for (const args of [null, 'uptime', ['uptime']]) {
    await assert.rejects(devices.queue(request(device, work, 'ssh_exec', args), serverDeps), { code: 'INVALID_DEVICE_TOOL' });
  }
  assert.equal((await f.store.recordList({ namespace: 'job' })).length, 0);

  for (const [operation, args] of Object.entries(VALID)) {
    const queued = await devices.queue(request(device, work, operation, args), serverDeps);
    assert.deepEqual([queued.pending, queued.content.status, queued.content.operation], [true, 'queued', operation]);
  }
  // Optional arguments really are optional.
  for (const [operation, args] of [['ssh_exec', { command: 'uptime' }], ['grep_files', { pattern: 'x' }], ['glob_files', { pattern: '*.js' }], ['read_lines', { path: 'a.js' }]]) {
    assert.equal((await devices.queue(request(device, work, operation, args), serverDeps)).content.status, 'queued');
  }
  assert.equal((await f.store.recordList({ namespace: 'job' })).length, 9);
});
