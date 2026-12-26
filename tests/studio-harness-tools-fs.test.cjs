'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { createLocalTransport } = require('../companion/harness-transport.cjs');
const { sha256 } = require('../companion/harness-util.cjs');
const fsTools = require('../companion/harness-tools-fs.cjs');

/** Minimal file cache with the contract's interface, recording calls for assertions. */
function createFakeCache() {
  const seen = new Set();
  const cache = {
    invalidated: [],
    key: (file, start, end) => `${file}:${start}:${end}`,
    seen: (file, hash, start, end) => seen.has(`${file}:${hash}:${start}:${end}`),
    record: (file, hash, start, end) => seen.add(`${file}:${hash}:${start}:${end}`),
    invalidate(file) {
      cache.invalidated.push(file);
      for (const key of [...seen]) {
        if (key.startsWith(`${file}:`)) seen.delete(key);
      }
    },
    reset: () => seen.clear(),
  };
  return cache;
}

async function setup(t, overrides = {}) {
  const dir = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'studio-fs-tools-')));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const checkpointed = [];
  const ctx = {
    transport: createLocalTransport({ cwd: dir }),
    config: { models: { main: { vision: true } } },
    fileCache: createFakeCache(),
    checkpoint: { before: async (file) => { checkpointed.push(file); } },
    ...overrides,
  };
  const byName = Object.fromEntries(fsTools.tools(ctx).map((tool) => [tool.name, tool]));
  const write = (name, content) => fsp.mkdir(path.dirname(path.join(dir, name)), { recursive: true })
    .then(() => fsp.writeFile(path.join(dir, name), content));
  const read = (name) => fsp.readFile(path.join(dir, name), 'utf8');
  return { dir, ctx, tools: byName, write, read, checkpointed };
}

function numbered(count, prefix = 'line') {
  return Array.from({ length: count }, (_, i) => `${prefix} ${i + 1}`).join('\n') + '\n';
}

// ---- tool definitions ----

test('fs tools expose the contract names, kinds and previews', async (t) => {
  const { tools } = await setup(t);
  assert.deepEqual(Object.keys(tools).sort(), ['edit_file', 'glob', 'grep', 'list_dir', 'read_file', 'read_image', 'write_file']);
  for (const name of ['read_file', 'list_dir', 'glob', 'grep', 'read_image']) {
    assert.equal(tools[name].read_only, true, name);
    assert.equal(tools[name].kind, 'read', name);
  }
  for (const name of ['write_file', 'edit_file']) {
    assert.equal(tools[name].read_only, false, name);
    assert.equal(tools[name].kind, 'write', name);
    assert.equal(typeof tools[name].preview, 'function', name);
  }
  for (const tool of Object.values(tools)) {
    assert.equal(tool.input_schema.type, 'object');
    assert.equal(typeof tool.description, 'string');
    assert.equal(typeof tool.run, 'function');
  }
  assert.deepEqual(Object.keys(tools.edit_file.input_schema.properties).sort(), ['edits', 'new_string', 'old_string', 'path', 'replace_all']);
});

// ---- read_file ----

test('read_file returns numbered lines, totals and the content hash', async (t) => {
  const { dir, tools, write } = await setup(t);
  await write('a.txt', 'alpha\nbeta\ngamma\n');
  const result = await tools.read_file.run({ path: 'a.txt' });
  assert.deepEqual(result, {
    path: path.join(dir, 'a.txt'),
    start_line: 1,
    end_line: 3,
    total_lines: 3,
    content: '1\talpha\n2\tbeta\n3\tgamma\n',
    sha256: sha256(Buffer.from('alpha\nbeta\ngamma\n')),
    truncated: false,
  });
});

test('read_file returns only the requested line range', async (t) => {
  const { tools, write } = await setup(t);
  await write('a.txt', numbered(10));
  const result = await tools.read_file.run({ path: 'a.txt', start_line: 4, end_line: 6 });
  assert.equal(result.content, '4\tline 4\n5\tline 5\n6\tline 6\n');
  assert.equal(result.start_line, 4);
  assert.equal(result.end_line, 6);
  assert.equal(result.total_lines, 10);
  const tail = await tools.read_file.run({ path: 'a.txt', start_line: 9, end_line: 500 });
  assert.equal(tail.end_line, 10);
});

test('read_file handles empty files and files without a trailing newline', async (t) => {
  const { tools, write } = await setup(t);
  await write('empty.txt', '');
  const empty = await tools.read_file.run({ path: 'empty.txt' });
  assert.equal(empty.total_lines, 0);
  assert.equal(empty.content, '');
  await write('crlf.txt', 'one\r\ntwo');
  const crlf = await tools.read_file.run({ path: 'crlf.txt' });
  assert.equal(crlf.content, '1\tone\n2\ttwo\n');
  assert.equal(crlf.total_lines, 2);
});

test('read_file refuses files over 2000 lines without a range and says how to proceed', async (t) => {
  const { tools, write } = await setup(t);
  await write('big.txt', numbered(2001));
  await assert.rejects(tools.read_file.run({ path: 'big.txt' }), (error) => {
    assert.equal(error.code, 'RANGE_REQUIRED');
    assert.match(error.message, /2001/);
    assert.match(error.message, /start_line/);
    return true;
  });
  await write('ok.txt', numbered(2000));
  assert.equal((await tools.read_file.run({ path: 'ok.txt' })).total_lines, 2000);
});

test('read_file returns at most 2000 lines for a range and marks the result truncated', async (t) => {
  const { tools, write } = await setup(t);
  await write('big.txt', numbered(5000, 'x'));
  const result = await tools.read_file.run({ path: 'big.txt', start_line: 100 });
  assert.equal(result.start_line, 100);
  assert.equal(result.end_line, 2099);
  assert.equal(result.total_lines, 5000);
  assert.equal(result.truncated, true);
  assert.match(result.note, /start_line 2100/);
  assert.equal(result.content.split('\n').length - 1, 2000);
});

test('read_file caps each line at 2000 chars and the content at 60000 chars', async (t) => {
  const { tools, write } = await setup(t);
  await write('long.txt', `${'q'.repeat(2500)}\nshort\n`);
  const long = await tools.read_file.run({ path: 'long.txt' });
  const firstLine = long.content.split('\n')[0];
  assert.ok(firstLine.startsWith(`1\t${'q'.repeat(2000)}...[line truncated 500 chars]`));
  assert.equal(long.truncated, true);

  await write('wide.txt', Array.from({ length: 100 }, () => 'w'.repeat(1500)).join('\n'));
  const wide = await tools.read_file.run({ path: 'wide.txt' });
  assert.ok(wide.content.length <= 60000);
  assert.equal(wide.truncated, true);
  assert.ok(wide.end_line < 100);
  assert.match(wide.note, new RegExp(`start_line ${wide.end_line + 1}`));
});

test('read_file skips binary files with a BINARY error', async (t) => {
  const { tools, write } = await setup(t);
  await write('blob.bin', Buffer.from([0x41, 0x00, 0x42]));
  await assert.rejects(tools.read_file.run({ path: 'blob.bin' }), { code: 'BINARY' });
});

test('read_file reports missing files, directories and invalid ranges', async (t) => {
  const { tools, write } = await setup(t);
  await write('a.txt', 'one\ntwo\n');
  await assert.rejects(tools.read_file.run({ path: 'nope.txt' }), { code: 'ENOENT' });
  await assert.rejects(tools.read_file.run({ path: '.' }), { code: 'EISDIR' });
  await assert.rejects(tools.read_file.run({ path: 'a.txt', start_line: 5 }), { code: 'BAD_RANGE' });
  await assert.rejects(tools.read_file.run({ path: 'a.txt', start_line: 2, end_line: 1 }), { code: 'BAD_RANGE' });
  await assert.rejects(tools.read_file.run({ path: 'a.txt', start_line: 0 }), { code: 'BAD_RANGE' });
  await assert.rejects(tools.read_file.run({}), { code: 'BAD_ARGS' });
});

test('read_file refuses a FIFO or a device at once instead of blocking on it', async (t) => {
  const { dir, tools } = await setup(t);
  execFileSync('mkfifo', [path.join(dir, 'pipe')]);
  const started = Date.now();
  await assert.rejects(tools.read_file.run({ path: 'pipe' }), { code: 'NOT_A_FILE' });
  await assert.rejects(tools.read_file.run({ path: '/dev/zero' }), { code: 'NOT_A_FILE' });
  await assert.rejects(tools.read_image.run({ path: 'pipe' }), { code: 'NOT_A_FILE' });
  assert.ok(Date.now() - started < 1000);
});

test('every fs tool honours the abort signal, even when the transport never answers', async (t) => {
  const never = new Promise(() => {});
  const stuck = {
    kind: 'local',
    cwd: '/synthetic',
    resolve: (value) => path.posix.resolve('/synthetic', String(value)),
    stat: () => never,
    readFile: () => never,
    listDir: () => never,
    walk: () => never,
    writeFile: () => { throw new Error('nothing may be written after an interrupt'); },
  };
  const tools = Object.fromEntries(fsTools.tools({ transport: stuck, config: { models: { main: { vision: true } } } }).map((tool) => [tool.name, tool]));
  const calls = {
    read_file: { path: 'a.txt' },
    read_image: { path: 'a.png' },
    list_dir: {},
    glob: { pattern: '*.js' },
    grep: { pattern: 'x' },
    write_file: { path: 'a.txt', content: 'x' },
    edit_file: { path: 'a.txt', old_string: 'a', new_string: 'b' },
  };
  for (const [name, args] of Object.entries(calls)) {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    const started = Date.now();
    await assert.rejects(tools[name].run(args, { signal: controller.signal }), { code: 'ABORTED' }, name);
    assert.ok(Date.now() - started < 1000, name);

    const already = new AbortController();
    already.abort();
    await assert.rejects(tools[name].run(args, { signal: already.signal }), { code: 'ABORTED' }, `${name} (aborted before the call)`);
  }
});

test('write_file and edit_file interrupted before the write leave the file untouched', async (t) => {
  const { tools, write, read, checkpointed } = await setup(t);
  await write('a.txt', 'original\n');
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(tools.write_file.run({ path: 'a.txt', content: 'changed\n' }, { signal: controller.signal }), { code: 'ABORTED' });
  await assert.rejects(tools.edit_file.run({ path: 'a.txt', old_string: 'original', new_string: 'changed' }, { signal: controller.signal }), { code: 'ABORTED' });
  assert.equal(await read('a.txt'), 'original\n');
  assert.deepEqual(checkpointed, []);
});

test('read_file answers unchanged without content when the same range was already read', async (t) => {
  const { dir, tools, write } = await setup(t);
  await write('a.txt', 'alpha\nbeta\n');
  const first = await tools.read_file.run({ path: 'a.txt' });
  const second = await tools.read_file.run({ path: 'a.txt' });
  assert.equal(second.unchanged, true);
  assert.equal(second.path, path.join(dir, 'a.txt'));
  assert.equal(second.sha256, first.sha256);
  assert.equal(typeof second.note, 'string');
  assert.equal('content' in second, false);
  // A different range, or changed content, is read again.
  assert.equal((await tools.read_file.run({ path: 'a.txt', start_line: 2, end_line: 2 })).content, '2\tbeta\n');
  await write('a.txt', 'alpha\nBETA\n');
  assert.equal((await tools.read_file.run({ path: 'a.txt' })).content, '1\talpha\n2\tBETA\n');
});

test('read_file works without a file cache', async (t) => {
  const { tools, write } = await setup(t, { fileCache: undefined });
  await write('a.txt', 'x\n');
  assert.equal((await tools.read_file.run({ path: 'a.txt' })).content, '1\tx\n');
  assert.equal((await tools.read_file.run({ path: 'a.txt' })).content, '1\tx\n');
});

// ---- write_file ----

test('write_file creates a file, checkpoints first and invalidates the cache', async (t) => {
  const { dir, ctx, tools, read, checkpointed } = await setup(t);
  const result = await tools.write_file.run({ path: 'new/dir/a.txt', content: 'one\ntwo\n' });
  const file = path.join(dir, 'new/dir/a.txt');
  assert.deepEqual(result, { path: file, bytes: 8, lines: 2, created: true, sha256: sha256('one\ntwo\n') });
  assert.equal(await read('new/dir/a.txt'), 'one\ntwo\n');
  assert.deepEqual(checkpointed, [file]);
  assert.deepEqual(ctx.fileCache.invalidated, [file]);
});

test('write_file overwrites an existing file and reports created false', async (t) => {
  const { tools, write, read } = await setup(t);
  await write('a.txt', 'old');
  const result = await tools.write_file.run({ path: 'a.txt', content: 'héllo' });
  assert.equal(result.created, false);
  assert.equal(result.bytes, 6);
  assert.equal(result.lines, 1);
  assert.equal(await read('a.txt'), 'héllo');
});

test('write_file calls the checkpoint before the content changes', async (t) => {
  const seenAtCheckpoint = [];
  const context = await setup(t);
  context.ctx.checkpoint.before = async (file) => {
    seenAtCheckpoint.push(await fsp.readFile(file, 'utf8'));
  };
  await context.write('a.txt', 'before');
  await context.tools.write_file.run({ path: 'a.txt', content: 'after' });
  assert.deepEqual(seenAtCheckpoint, ['before']);
});

test('write_file rejects a directory target and non-string content without writing', async (t) => {
  const { dir, tools, checkpointed } = await setup(t);
  await fsp.mkdir(path.join(dir, 'folder'));
  await assert.rejects(tools.write_file.run({ path: 'folder', content: 'x' }), { code: 'EISDIR' });
  await assert.rejects(tools.write_file.run({ path: 'a.txt' }), { code: 'BAD_ARGS' });
  await assert.rejects(tools.write_file.run({ content: 'x' }), { code: 'BAD_ARGS' });
  assert.deepEqual(checkpointed, []);
  assert.deepEqual(await fsp.readdir(dir), ['folder']);
});

test('write_file preview shows a diff against the existing file without side effects', async (t) => {
  const { tools, write, read, checkpointed } = await setup(t);
  await write('a.txt', 'one\ntwo\nthree\n');
  const preview = await tools.write_file.preview({ path: 'a.txt', content: 'one\nTWO\nthree\n' });
  assert.match(preview.summary, /a\.txt/);
  assert.match(preview.diff, /@@/);
  assert.match(preview.diff, /^-two$/m);
  assert.match(preview.diff, /^\+TWO$/m);
  assert.equal(await read('a.txt'), 'one\ntwo\nthree\n');
  assert.deepEqual(checkpointed, []);
});

test('write_file preview marks a file that does not exist yet as a new file', async (t) => {
  const { dir, tools } = await setup(t);
  const preview = await tools.write_file.preview({ path: 'fresh.txt', content: 'hello\n' });
  assert.match(preview.summary, /new file/);
  assert.match(preview.diff, /^new file/);
  assert.match(preview.diff, /\+hello/);
  assert.deepEqual(await fsp.readdir(dir), []);
  const broken = await tools.write_file.preview({ path: 'fresh.txt' });
  assert.match(broken.summary, /will fail/);
});

// ---- edit_file ----

test('edit_file replaces a unique match and returns a diff', async (t) => {
  const { dir, ctx, tools, write, read, checkpointed } = await setup(t);
  await write('a.js', 'const a = 1;\nconst b = 2;\n');
  const result = await tools.edit_file.run({ path: 'a.js', edits: [{ old_string: 'const b = 2;', new_string: 'const b = 3;' }] });
  const file = path.join(dir, 'a.js');
  assert.equal(await read('a.js'), 'const a = 1;\nconst b = 3;\n');
  assert.equal(result.path, file);
  assert.equal(result.edits_applied, 1);
  assert.equal(result.replacements, 1);
  assert.equal(result.sha256, sha256('const a = 1;\nconst b = 3;\n'));
  assert.match(result.diff, /^-const b = 2;$/m);
  assert.match(result.diff, /^\+const b = 3;$/m);
  assert.deepEqual(checkpointed, [file]);
  assert.deepEqual(ctx.fileCache.invalidated, [file]);
});

test('edit_file accepts top-level old_string and new_string as a single edit', async (t) => {
  const { tools, write, read } = await setup(t);
  await write('a.txt', 'x x x\n');
  const result = await tools.edit_file.run({ path: 'a.txt', old_string: 'x', new_string: 'y', replace_all: true });
  assert.equal(await read('a.txt'), 'y y y\n');
  assert.equal(result.edits_applied, 1);
  assert.equal(result.replacements, 3);
});

test('edit_file applies several edits in order, each seeing the previous result', async (t) => {
  const { tools, write, read } = await setup(t);
  await write('a.txt', 'one\ntwo\n');
  const result = await tools.edit_file.run({
    path: 'a.txt',
    edits: [
      { old_string: 'one', new_string: 'uno' },
      { old_string: 'uno\ntwo', new_string: 'uno\ndos' },
    ],
  });
  assert.equal(await read('a.txt'), 'uno\ndos\n');
  assert.equal(result.edits_applied, 2);
  assert.equal(result.replacements, 2);
});

test('edit_file fails loudly with NO_MATCH and writes nothing', async (t) => {
  const { tools, write, read, checkpointed, ctx } = await setup(t);
  await write('a.js', 'function total(items) {\n  return items.length;\n}\n');
  await assert.rejects(
    tools.edit_file.run({ path: 'a.js', edits: [{ old_string: 'return items.size;', new_string: 'return 0;' }] }),
    (error) => {
      assert.equal(error.code, 'NO_MATCH');
      assert.match(error.message, /Edit 0/);
      assert.match(error.message, /line 2/i);
      assert.match(error.message, /return items\.length;/);
      assert.match(error.message, /Nothing was written/);
      return true;
    },
  );
  assert.equal(await read('a.js'), 'function total(items) {\n  return items.length;\n}\n');
  assert.deepEqual(checkpointed, []);
  assert.deepEqual(ctx.fileCache.invalidated, []);
});

test('edit_file NO_MATCH points out a line that differs only in whitespace', async (t) => {
  const { tools, write } = await setup(t);
  await write('a.py', 'def f():\n    return 1\n');
  await assert.rejects(
    tools.edit_file.run({ path: 'a.py', old_string: '\treturn 1', new_string: '\treturn 2' }),
    (error) => error.code === 'NO_MATCH' && /different whitespace/.test(error.message) && /Line 2/.test(error.message),
  );
});

test('edit_file fails loudly with NOT_UNIQUE, giving the count and line numbers, and writes nothing', async (t) => {
  const { tools, write, read, checkpointed } = await setup(t);
  await write('a.txt', 'dup\nother\ndup\nmore\ndup\n');
  await assert.rejects(
    tools.edit_file.run({ path: 'a.txt', edits: [{ old_string: 'dup', new_string: 'x' }] }),
    (error) => {
      assert.equal(error.code, 'NOT_UNIQUE');
      assert.match(error.message, /3 times/);
      assert.match(error.message, /lines 1, 3, 5/);
      assert.match(error.message, /replace_all/);
      assert.match(error.message, /context/);
      return true;
    },
  );
  assert.equal(await read('a.txt'), 'dup\nother\ndup\nmore\ndup\n');
  assert.deepEqual(checkpointed, []);
});

test('edit_file rejects identical old_string and new_string with NO_CHANGE', async (t) => {
  const { tools, write, read } = await setup(t);
  await write('a.txt', 'same\n');
  await assert.rejects(tools.edit_file.run({ path: 'a.txt', old_string: 'same', new_string: 'same' }), { code: 'NO_CHANGE' });
  await assert.rejects(
    tools.edit_file.run({ path: 'a.txt', edits: [{ old_string: 'same', new_string: 'other' }, { old_string: 'other', new_string: 'same' }] }),
    { code: 'NO_CHANGE' },
  );
  assert.equal(await read('a.txt'), 'same\n');
});

test('edit_file is all-or-nothing: a failing later edit leaves the file untouched', async (t) => {
  const { tools, write, read, checkpointed, ctx } = await setup(t);
  await write('a.txt', 'alpha\nbeta\ngamma\n');
  await assert.rejects(
    tools.edit_file.run({
      path: 'a.txt',
      edits: [
        { old_string: 'alpha', new_string: 'ALPHA' },
        { old_string: 'beta', new_string: 'BETA' },
        { old_string: 'missing', new_string: 'x' },
      ],
    }),
    (error) => error.code === 'NO_MATCH' && /Edit 2/.test(error.message),
  );
  assert.equal(await read('a.txt'), 'alpha\nbeta\ngamma\n');
  assert.deepEqual(checkpointed, []);
  assert.deepEqual(ctx.fileCache.invalidated, []);
});

test('edit_file rejects malformed edits, missing files and binary files', async (t) => {
  const { tools, write } = await setup(t);
  await write('a.txt', 'text\n');
  await write('b.bin', Buffer.from([0, 1, 2]));
  await assert.rejects(tools.edit_file.run({ path: 'a.txt' }), { code: 'BAD_ARGS' });
  await assert.rejects(tools.edit_file.run({ path: 'a.txt', edits: [] }), { code: 'BAD_ARGS' });
  await assert.rejects(tools.edit_file.run({ path: 'a.txt', edits: [{ old_string: 'text' }] }), { code: 'BAD_ARGS' });
  await assert.rejects(tools.edit_file.run({ path: 'a.txt', old_string: '', new_string: 'x' }), { code: 'BAD_ARGS' });
  await assert.rejects(tools.edit_file.run({ path: 'missing.txt', old_string: 'a', new_string: 'b' }), { code: 'ENOENT' });
  await assert.rejects(tools.edit_file.run({ path: 'b.bin', old_string: 'a', new_string: 'b' }), { code: 'BINARY' });
});

test('edit_file matches LF text copied from read_file against a CRLF file and keeps the file CRLF', async (t) => {
  const { tools, write, read } = await setup(t);
  await write('win.txt', 'a\r\nb\r\nc\r\n');
  // read_file hides the "\r", so this is exactly what a model sends back.
  assert.equal((await tools.read_file.run({ path: 'win.txt' })).content, '1\ta\n2\tb\n3\tc\n');
  const result = await tools.edit_file.run({ path: 'win.txt', old_string: 'a\nb', new_string: 'x\ny' });
  assert.equal(result.replacements, 1);
  assert.equal(await read('win.txt'), 'x\r\ny\r\nc\r\n');

  // A one-line match replaced by several lines must not introduce bare "\n".
  await tools.edit_file.run({ path: 'win.txt', old_string: 'c', new_string: 'C1\nC2' });
  assert.equal(await read('win.txt'), 'x\r\ny\r\nC1\r\nC2\r\n');

  // Text that already carries "\r\n" is used as given, and replace_all adapts too.
  await tools.edit_file.run({ path: 'win.txt', edits: [
    { old_string: 'x\r\ny', new_string: 'p\r\nq' },
    { old_string: '\nC', new_string: '\nD', replace_all: true },
  ] });
  assert.equal(await read('win.txt'), 'p\r\nq\r\nD1\r\nD2\r\n');
  assert.doesNotMatch(await read('win.txt'), /[^\r]\n/);

  // A stretch of bare "\n" lines inside a mostly CRLF file still matches as it was given.
  await write('mixed.txt', 'a\r\nb\r\nc\r\nm1\nm2\nz\r\n');
  await tools.edit_file.run({ path: 'mixed.txt', old_string: 'm1\nm2', new_string: 'M' });
  assert.equal(await read('mixed.txt'), 'a\r\nb\r\nc\r\nM\nz\r\n');
});

test('edit_file leaves LF files LF, and the NO_MATCH hint never shows a stray carriage return', async (t) => {
  const { tools, write, read } = await setup(t);
  await write('unix.txt', 'a\nb\nc\n');
  await tools.edit_file.run({ path: 'unix.txt', old_string: 'a\nb', new_string: 'x\ny\nz' });
  assert.equal(await read('unix.txt'), 'x\ny\nz\nc\n');

  await write('win.txt', 'const a = 1;\r\n');
  await assert.rejects(
    tools.edit_file.run({ path: 'win.txt', old_string: '  const a = 1;\nmissing', new_string: 'x' }),
    (error) => error.code === 'NO_MATCH' && error.message.includes('"const a = 1;"') && !error.message.includes('\\r'),
  );
  assert.equal(fsTools.applyEdits('a\r\nb\r\n', [{ old_string: 'a\nb', new_string: 'c\nd' }], { eol: '\r\n' }).text, 'c\r\nd\r\n');
});

test('edit_file refuses a file that is not valid UTF-8 instead of corrupting it', async (t) => {
  const { tools, write, dir, checkpointed } = await setup(t);
  const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a, 0x78, 0x0a]); // "café\nx\n" in Latin-1
  await write('legacy.txt', latin1);
  await assert.rejects(
    tools.edit_file.run({ path: 'legacy.txt', old_string: 'x', new_string: 'y' }),
    (error) => error.code === 'NOT_UTF8' && /Nothing was written/.test(error.message),
  );
  assert.deepEqual([...await fsp.readFile(path.join(dir, 'legacy.txt'))], [...latin1], 'every byte is as it was');
  assert.deepEqual(checkpointed, []);
  assert.match((await tools.edit_file.preview({ path: 'legacy.txt', old_string: 'x', new_string: 'y' })).summary, /will fail.*not valid UTF-8/);

  // Valid UTF-8 with non-ASCII text is edited without touching the other characters.
  await write('utf8.txt', 'caf\u00e9 \u65e5\u672c\nx\n');
  await tools.edit_file.run({ path: 'utf8.txt', old_string: 'x', new_string: 'y' });
  assert.equal(await fsp.readFile(path.join(dir, 'utf8.txt'), 'utf8'), 'caf\u00e9 \u65e5\u672c\ny\n');
});

test('edit_file and write_file through a symlink change the target and keep the link', async (t) => {
  const { tools, write, read, dir } = await setup(t);
  await write('real/t.sh', 'echo hi\n');
  await fsp.symlink('real/t.sh', path.join(dir, 'link.sh'));
  await tools.edit_file.run({ path: 'link.sh', old_string: 'hi', new_string: 'yo' });
  assert.equal((await fsp.lstat(path.join(dir, 'link.sh'))).isSymbolicLink(), true);
  assert.equal(await read('real/t.sh'), 'echo yo\n');
  await tools.write_file.run({ path: 'link.sh', content: 'echo rewritten\n' });
  assert.equal((await fsp.lstat(path.join(dir, 'link.sh'))).isSymbolicLink(), true);
  assert.equal(await read('real/t.sh'), 'echo rewritten\n');
});

test('edit_file preview returns the diff without writing, and never throws', async (t) => {
  const { tools, write, read, checkpointed } = await setup(t);
  await write('a.txt', 'one\ntwo\n');
  const preview = await tools.edit_file.preview({ path: 'a.txt', old_string: 'two', new_string: 'dos' });
  assert.match(preview.summary, /a\.txt/);
  assert.match(preview.diff, /^\+dos$/m);
  assert.equal(await read('a.txt'), 'one\ntwo\n');
  assert.deepEqual(checkpointed, []);
  const failing = await tools.edit_file.preview({ path: 'a.txt', old_string: 'absent', new_string: 'x' });
  assert.match(failing.summary, /will fail/);
  assert.equal(failing.diff, '');
});

test('edit_file treats replacement text literally, including dollar patterns', async (t) => {
  const { tools, write, read } = await setup(t);
  await write('a.txt', 'price\n');
  await tools.edit_file.run({ path: 'a.txt', old_string: 'price', new_string: "$& $1 $$ $'" });
  assert.equal(await read('a.txt'), "$& $1 $$ $'\n");
});

// ---- list_dir ----

test('list_dir lists a directory and defaults to the working directory', async (t) => {
  const { dir, tools, write } = await setup(t);
  await write('b.txt', 'bb');
  await write('sub/inner.txt', '');
  const result = await tools.list_dir.run({});
  assert.equal(result.path, dir);
  assert.deepEqual(result.entries.map((entry) => `${entry.type}:${entry.name}`), ['file:b.txt', 'dir:sub']);
  assert.equal(result.entries[0].size, 2);
  assert.equal(result.truncated, false);
  assert.deepEqual((await tools.list_dir.run({ path: 'sub' })).entries.map((entry) => entry.name), ['inner.txt']);
  await assert.rejects(tools.list_dir.run({ path: 'missing' }), { code: 'ENOENT' });
});

// ---- glob ----

// The matcher is no longer a RegExp, so it is exported as compileGlob; every expectation below is unchanged.
test('compileGlob supports star, double star, question mark and braces', () => {
  const globToRegExp = fsTools.compileGlob;
  assert.equal(globToRegExp('*.js').test('a.js'), true);
  assert.equal(globToRegExp('*.js').test('src/a.js'), false);
  assert.equal(globToRegExp('src/*.js').test('src/a.js'), true);
  assert.equal(globToRegExp('src/*.js').test('src/deep/a.js'), false);
  assert.equal(globToRegExp('src/**/*.js').test('src/a.js'), true);
  assert.equal(globToRegExp('src/**/*.js').test('src/x/y/a.js'), true);
  assert.equal(globToRegExp('**/*.md').test('README.md'), true);
  assert.equal(globToRegExp('docs/**').test('docs/a/b.txt'), true);
  assert.equal(globToRegExp('a?.txt').test('ab.txt'), true);
  assert.equal(globToRegExp('a?.txt').test('a/.txt'), false);
  assert.equal(globToRegExp('*.{js,cjs}').test('x.cjs'), true);
  assert.equal(globToRegExp('*.{js,cjs}').test('x.mjs'), false);
  assert.equal(globToRegExp('a.b').test('axb'), false);
  assert.equal(globToRegExp('file(1)+.txt').test('file(1)+.txt'), true);
  assert.equal(globToRegExp('[ab].txt').test('b.txt'), true);
  assert.equal(globToRegExp('[!ab].txt').test('b.txt'), false);
  assert.equal(globToRegExp('{a,b').test('a'), true);
});

test('compileGlob keeps the finer points of the old translation', () => {
  const matches = (pattern, subject) => fsTools.compileGlob(pattern).test(subject);
  assert.equal(matches('**/a.js', 'a.js'), true);
  assert.equal(matches('**/a.js', 'x/y/a.js'), true);
  assert.equal(matches('**/a.js', 'xa.js'), false);
  assert.equal(matches('src/**', 'src'), false);
  assert.equal(matches('*.{js,{c,m}js}', 'x.mjs'), true);
  assert.equal(matches('*.{js,{c,m}js}', 'x.ts'), false);
  assert.equal(matches('a\\*b', 'a*b'), true);
  assert.equal(matches('a\\*b', 'axb'), false);
  assert.equal(matches('a,b}', 'a,b}'), true);
  assert.equal(matches('[a-c]x', 'bx'), true);
  assert.equal(matches('[', '['), true);
  assert.equal(matches('', ''), true);
  assert.equal(matches('*', ''), true);
  assert.equal(matches('?', '/'), false);
});

test('a glob built to backtrack is matched in linear time', async (t) => {
  // As a RegExp, each "*a" doubles the work on a name full of "a": 20 of them already take seconds.
  const pattern = `${'*a'.repeat(149)}*b`;
  const name = `${'a'.repeat(250)}.txt`;
  const started = Date.now();
  assert.equal(fsTools.compileGlob(pattern).test(name), false);
  assert.equal(fsTools.compileGlob(`${'*a'.repeat(149)}*t`).test(name), true);
  assert.equal(fsTools.compileGlob(`{${'*a,'.repeat(100)}x}${'{a,*}'.repeat(60)}b`).test(name), false);
  assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);
  assert.throws(() => fsTools.compileGlob('*'.repeat(1001)), { code: 'BAD_PATTERN' });

  const { tools, write } = await setup(t);
  await write(name, '');
  const toolStarted = Date.now();
  assert.deepEqual(await tools.glob.run({ pattern }), { matches: [], truncated: false });
  assert.deepEqual((await tools.grep.run({ pattern: 'x', glob: pattern })).matches, []);
  assert.ok(Date.now() - toolStarted < 2000);
  await assert.rejects(tools.glob.run({ pattern: '[z-a]' }), { code: 'BAD_PATTERN' });
});

test('glob finds files under the working directory, sorted, skipping .git and node_modules', async (t) => {
  const { tools, write } = await setup(t);
  await write('src/b.js', '');
  await write('src/deep/a.js', '');
  await write('src/deep/a.ts', '');
  await write('top.js', '');
  await write('node_modules/pkg/index.js', '');
  await write('.git/hooks/x.js', '');
  assert.deepEqual(await tools.glob.run({ pattern: '*.js' }), { matches: ['src/b.js', 'src/deep/a.js', 'top.js'], truncated: false });
  assert.deepEqual((await tools.glob.run({ pattern: 'src/**/*.{js,ts}' })).matches, ['src/b.js', 'src/deep/a.js', 'src/deep/a.ts']);
  assert.deepEqual((await tools.glob.run({ pattern: '*.ts', path: 'src' })).matches, ['src/deep/a.ts']);
  assert.deepEqual((await tools.glob.run({ pattern: '*.py' })).matches, []);
  await assert.rejects(tools.glob.run({}), { code: 'BAD_ARGS' });
});

test('glob returns at most 500 matches and reports truncation', async (t) => {
  const { dir, tools } = await setup(t);
  await Promise.all(Array.from({ length: 503 }, (_, i) => fsp.writeFile(path.join(dir, `f${String(i).padStart(3, '0')}.txt`), '')));
  const result = await tools.glob.run({ pattern: '*.txt' });
  assert.equal(result.matches.length, 500);
  assert.equal(result.truncated, true);
  assert.equal(result.matches[0], 'f000.txt');
});

// ---- grep ----

test('grep returns matching lines with file and line number', async (t) => {
  const { tools, write } = await setup(t);
  await write('a.js', 'const one = 1;\nconst two = 2;\n// TODO: tidy\n');
  await write('lib/b.js', 'function todo() {}\n// TODO: remove\n');
  await write('c.txt', 'nothing here\n');
  const result = await tools.grep.run({ pattern: 'TODO: \\w+' });
  assert.deepEqual(result, {
    matches: [
      { file: 'a.js', line: 3, text: '// TODO: tidy' },
      { file: 'lib/b.js', line: 2, text: '// TODO: remove' },
    ],
    files_matched: 2,
    truncated: false,
  });
});

test('grep supports ignore_case, a glob filter, a single file path and context lines', async (t) => {
  const { tools, write } = await setup(t);
  await write('a.js', 'one\ntwo\nNeedle\nfour\nfive\n');
  await write('a.md', 'needle in docs\n');
  const insensitive = await tools.grep.run({ pattern: 'needle', ignore_case: true });
  assert.deepEqual(insensitive.matches.map((match) => match.file), ['a.js', 'a.md']);
  const filtered = await tools.grep.run({ pattern: 'needle', ignore_case: true, glob: '*.md' });
  assert.deepEqual(filtered.matches.map((match) => match.file), ['a.md']);
  const single = await tools.grep.run({ pattern: 'Needle', path: 'a.js', context: 1 });
  assert.deepEqual(single.matches, [{ file: 'a.js', line: 3, text: 'Needle', before: ['two'], after: ['four'] }]);
  const edge = await tools.grep.run({ pattern: '^one$', path: 'a.js', context: 2 });
  assert.deepEqual(edge.matches[0].before, []);
  assert.deepEqual(edge.matches[0].after, ['two', 'Needle']);
});

test('grep rejects an invalid pattern with BAD_PATTERN and a missing path with ENOENT', async (t) => {
  const { tools } = await setup(t);
  await assert.rejects(tools.grep.run({ pattern: '(unclosed' }), { code: 'BAD_PATTERN' });
  await assert.rejects(tools.grep.run({ pattern: 'x', path: 'missing-dir' }), { code: 'ENOENT' });
  await assert.rejects(tools.grep.run({}), { code: 'BAD_ARGS' });
});

test('grep skips binary files, files over 2 MiB, .git and node_modules', async (t) => {
  const { dir, tools, write } = await setup(t);
  await write('text.txt', 'marker\n');
  await write('blob.bin', Buffer.concat([Buffer.from('marker\n'), Buffer.from([0])]));
  await write('huge.txt', 'marker\n');
  await fsp.truncate(path.join(dir, 'huge.txt'), 2 * 1024 * 1024 + 1);
  await write('node_modules/pkg/x.js', 'marker\n');
  await write('.git/config', 'marker\n');
  const result = await tools.grep.run({ pattern: 'marker' });
  assert.deepEqual(result.matches.map((match) => match.file), ['text.txt']);
  assert.equal(result.files_matched, 1);
});

test('grep stops at max_results, defaults to 200 and caps line text at 400 chars', async (t) => {
  const { tools, write } = await setup(t);
  await write('many.txt', numbered(300, 'hit'));
  const byDefault = await tools.grep.run({ pattern: 'hit' });
  assert.equal(byDefault.matches.length, 200);
  assert.equal(byDefault.truncated, true);
  const limited = await tools.grep.run({ pattern: 'hit', max_results: 5 });
  assert.equal(limited.matches.length, 5);
  assert.equal(limited.truncated, true);
  assert.equal((await tools.grep.run({ pattern: 'hit 300$' })).truncated, false);
  await write('wide.txt', `${'k'.repeat(1000)}\n`);
  const wide = await tools.grep.run({ pattern: 'kkk', path: 'wide.txt' });
  assert.equal(wide.matches[0].text, `${'k'.repeat(400)}...`);
});

test('grep stops with ABORTED when the call signal is aborted', async (t) => {
  const { tools, write } = await setup(t);
  await write('a.txt', 'x\n');
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(tools.grep.run({ pattern: 'x' }, { signal: controller.signal }), { code: 'ABORTED' });
});

// Catastrophic backtracking: on the main thread this line would hold the process for years.
const REDOS_PATTERN = '(a+)+$';
const REDOS_LINE = `${'a'.repeat(60)}!\n`;

test('grep is interrupted in the middle of a runaway pattern and the process stays responsive', async (t) => {
  const { tools, write } = await setup(t);
  await write('trap.txt', REDOS_LINE);
  let ticks = 0;
  const ticker = setInterval(() => { ticks += 1; }, 10);
  t.after(() => clearInterval(ticker));
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 200);
  const started = Date.now();
  await assert.rejects(tools.grep.run({ pattern: REDOS_PATTERN }, { signal: controller.signal }), { code: 'ABORTED' });
  assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
  // The timers kept firing, so the pattern was not running on this thread.
  assert.ok(ticks >= 5, `only ${ticks} timer ticks during the search`);
});

test('grep gives up on a runaway pattern after its time limit', async (t) => {
  const { tools, write } = await setup(t, { searchTimeoutMs: 200 });
  await write('trap.txt', REDOS_LINE);
  const started = Date.now();
  await assert.rejects(
    tools.grep.run({ pattern: REDOS_PATTERN }),
    (error) => error.code === 'ETIMEDOUT' && /took too long/.test(error.message),
  );
  assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
  // The next search starts clean.
  assert.equal((await tools.grep.run({ pattern: '!$' })).matches.length, 1);
});

test('grep only reads regular files: a FIFO in the tree is skipped, not waited on', async (t) => {
  const { dir, tools, write } = await setup(t);
  await write('a.txt', 'needle\n');
  execFileSync('mkfifo', [path.join(dir, 'pipe')]);
  const started = Date.now();
  const result = await tools.grep.run({ pattern: 'needle' });
  assert.deepEqual(result.matches.map((match) => match.file), ['a.txt']);
  await assert.rejects(tools.grep.run({ pattern: 'needle', path: 'pipe' }), { code: 'NOT_A_FILE' });
  assert.ok(Date.now() - started < 2000);
});

/** A scripted ssh-kind transport: grep must use one remote command, never per-file reads. */
function fakeSshTransport(reply) {
  const commands = [];
  return {
    commands,
    kind: 'ssh',
    cwd: '/srv/app',
    resolve: (value) => (String(value).startsWith('/') ? String(value) : path.posix.resolve('/srv/app', String(value))),
    stat: async () => ({ type: 'dir', size: 0, mtimeMs: 0 }),
    readFile: async () => { throw new Error('grep over ssh must not read files one by one'); },
    walk: async () => { throw new Error('grep over ssh must not walk'); },
    exec: async (command, options) => {
      commands.push({ command, options });
      return { exit_code: 0, stdout: '', stderr: '', timed_out: false, interrupted: false, truncated: false, ...reply };
    },
  };
}

test('grep over ssh runs one remote grep and returns the same result shape', async () => {
  const stdout = [
    '/srv/app/src/b.js\u00004:// TODO: second',
    '/srv/app/src/a.js\u00001-line one',
    '/srv/app/src/a.js\u00002:// TODO: first',
    '/srv/app/src/a.js\u00003-line three',
    '--',
    '/srv/app/docs/readme.md\u00009:TODO: docs',
    '',
  ].join('\n');
  const transport = fakeSshTransport({ stdout, exit_code: 1 });
  const tools = Object.fromEntries(fsTools.tools({ transport, config: {} }).map((tool) => [tool.name, tool]));
  const result = await tools.grep.run({ pattern: 'TODO:\\s\\d*', glob: '*.js', ignore_case: true, context: 1 });
  assert.deepEqual(result, {
    matches: [
      { file: 'src/a.js', line: 2, text: '// TODO: first', before: ['line one'], after: ['line three'] },
      { file: 'src/b.js', line: 4, text: '// TODO: second', before: [], after: [] },
    ],
    files_matched: 2,
    truncated: false,
  });
  assert.equal(transport.commands.length, 1);
  assert.equal(
    transport.commands[0].command,
    // -H: a symlinked search root is followed, as the local search does.
    "find -H '/srv/app' \\( -name .git -o -name node_modules \\) -prune -o -type f -size -2049k "
    + "-exec grep -nIE -Z -H -i -C 1 -e 'TODO:\\s[0-9]*' -- {} +",
  );
});

test('grep over ssh marks a search that timed out as partial instead of complete', async () => {
  const stdout = '/srv/app/a.js\u00001:needle one\n/srv/app/b.js\u00007:needle tw';
  const partial = fakeSshTransport({ stdout, exit_code: 124, timed_out: true });
  const tools = Object.fromEntries(fsTools.tools({ transport: partial, config: {} }).map((tool) => [tool.name, tool]));
  const result = await tools.grep.run({ pattern: 'needle' });
  assert.deepEqual(result.matches, [{ file: 'a.js', line: 1, text: 'needle one' }]); // the cut-off line is dropped
  assert.equal(result.truncated, true);

  const nothing = fakeSshTransport({ stdout: '', exit_code: 124, timed_out: true });
  const empty = Object.fromEntries(fsTools.tools({ transport: nothing, config: {} }).map((tool) => [tool.name, tool]));
  await assert.rejects(empty.grep.run({ pattern: 'needle' }), { code: 'ETIMEDOUT' });
});

test('grep over ssh quotes the pattern, reports remote pattern errors and refuses lookarounds', async () => {
  const quoting = fakeSshTransport({});
  const quotingTools = Object.fromEntries(fsTools.tools({ transport: quoting, config: {} }).map((tool) => [tool.name, tool]));
  const empty = await quotingTools.grep.run({ pattern: "it's; rm -rf /" });
  assert.deepEqual(empty, { matches: [], files_matched: 0, truncated: false });
  assert.ok(quoting.commands[0].command.includes("-e 'it'\\''s; rm -rf /' --"));

  const rejecting = fakeSshTransport({ exit_code: 1, stderr: 'grep: Unmatched [ or [^\n' });
  const rejectingTools = Object.fromEntries(fsTools.tools({ transport: rejecting, config: {} }).map((tool) => [tool.name, tool]));
  await assert.rejects(rejectingTools.grep.run({ pattern: 'a[b\\]' }), { code: 'BAD_PATTERN' });
  await assert.rejects(rejectingTools.grep.run({ pattern: 'foo(?=bar)' }), { code: 'BAD_PATTERN' });

  const down = fakeSshTransport({ exit_code: 255, stderr: 'Connection refused' });
  const downTools = Object.fromEntries(fsTools.tools({ transport: down, config: {} }).map((tool) => [tool.name, tool]));
  await assert.rejects(downTools.grep.run({ pattern: 'x' }), { code: 'SSH_FAILED' });
});

test('toExtendedRegex rewrites JavaScript shorthands for the remote grep', () => {
  const { toExtendedRegex } = fsTools;
  assert.equal(toExtendedRegex('\\d+\\D'), '[0-9]+[^0-9]');
  assert.equal(toExtendedRegex('[\\d\\w\\s]'), '[0-9[:alnum:]_[:space:]]');
  assert.equal(toExtendedRegex('(?:a|b)\\.c'), '(a|b)\\.c');
  assert.equal(toExtendedRegex('[\\.\\-]'), '[.-]');
  assert.equal(toExtendedRegex('\\bword\\b'), '\\bword\\b');
});

// ---- read_image ----

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('synthetic-png-body')]);

test('read_image returns base64 image data with a sniffed media type', async (t) => {
  const { dir, tools, write } = await setup(t);
  await write('shot.dat', PNG); // the extension is deliberately wrong: the bytes decide
  const result = await tools.read_image.run({ path: 'shot.dat' });
  assert.deepEqual(result, {
    path: path.join(dir, 'shot.dat'),
    media_type: 'image/png',
    bytes: PNG.length,
    images: [{ media_type: 'image/png', data: PNG.toString('base64') }],
  });
});

test('read_image recognises jpeg, gif and webp by magic bytes', async (t) => {
  const { tools, write } = await setup(t);
  await write('a.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
  await write('a.gif', Buffer.from('GIF89a-synthetic'));
  await write('a.webp', Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBPVP8 ')]));
  assert.equal((await tools.read_image.run({ path: 'a.jpg' })).media_type, 'image/jpeg');
  assert.equal((await tools.read_image.run({ path: 'a.gif' })).media_type, 'image/gif');
  assert.equal((await tools.read_image.run({ path: 'a.webp' })).media_type, 'image/webp');
});

test('read_image fails with NO_VISION when the main model does not accept images', async (t) => {
  const withoutVision = await setup(t, { config: { models: { main: { vision: false } } } });
  await withoutVision.write('a.png', PNG);
  await assert.rejects(withoutVision.tools.read_image.run({ path: 'a.png' }), (error) => {
    assert.equal(error.code, 'NO_VISION');
    assert.match(error.message, /does not accept images/);
    return true;
  });
  const withoutModel = await setup(t, { config: { models: { main: null } } });
  await withoutModel.write('a.png', PNG);
  await assert.rejects(withoutModel.tools.read_image.run({ path: 'a.png' }), { code: 'NO_VISION' });
});

test('read_image is gated on the model running the agent (ctx.activeSpec), falling back to the main model', async (t) => {
  // A text-only model is running this agent (a subagent, or a fallback), although the main model has vision.
  const textOnly = await setup(t, {
    config: { models: { main: { id: 'venice/main', vision: true } } },
    activeSpec: () => ({ id: 'venice/text-only', vision: false }),
  });
  await textOnly.write('a.png', PNG);
  await assert.rejects(textOnly.tools.read_image.run({ path: 'a.png' }), (error) => {
    assert.equal(error.code, 'NO_VISION');
    assert.match(error.message, /venice\/text-only/);
    return true;
  });

  // The other way round: the active model has vision although the configured main model does not.
  const visionActive = await setup(t, {
    config: { models: { main: { id: 'venice/main', vision: false } } },
    activeSpec: () => ({ id: 'venice/eyes', vision: true }),
  });
  await visionActive.write('a.png', PNG);
  assert.equal((await visionActive.tools.read_image.run({ path: 'a.png' })).media_type, 'image/png');

  // The getter is read on every call, so a model switch in the middle of a session is followed.
  let active = { id: 'venice/eyes', vision: true };
  const switching = await setup(t, { activeSpec: () => active });
  await switching.write('a.png', PNG);
  assert.equal((await switching.tools.read_image.run({ path: 'a.png' })).bytes, PNG.length);
  active = { id: 'venice/text-only', vision: false };
  await assert.rejects(switching.tools.read_image.run({ path: 'a.png' }), { code: 'NO_VISION' });

  // A plain spec object works too, and no active model at all falls back to config.models.main.
  const plain = await setup(t, { activeSpec: { id: 'venice/text-only', vision: false } });
  await plain.write('a.png', PNG);
  await assert.rejects(plain.tools.read_image.run({ path: 'a.png' }), { code: 'NO_VISION' });
  const unknown = await setup(t, { activeSpec: () => null });
  await unknown.write('a.png', PNG);
  assert.equal((await unknown.tools.read_image.run({ path: 'a.png' })).media_type, 'image/png');
});

test('read_image rejects non-images, oversized files and missing files', async (t) => {
  const { dir, tools, write } = await setup(t);
  await write('notes.png', 'just text');
  await assert.rejects(tools.read_image.run({ path: 'notes.png' }), { code: 'NOT_IMAGE' });
  await write('big.png', PNG);
  await fsp.truncate(path.join(dir, 'big.png'), 5 * 1024 * 1024 + 1);
  await assert.rejects(tools.read_image.run({ path: 'big.png' }), { code: 'ETOOBIG' });
  await assert.rejects(tools.read_image.run({ path: 'missing.png' }), { code: 'ENOENT' });
});
