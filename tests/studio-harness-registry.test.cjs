'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createRegistry, SPECIALISTS, TASK_AGENTS, validateArgs, closestNames } = require('../companion/harness-tools.cjs');
const { HarnessError, createRedactor } = require('../companion/harness-util.cjs');
const { createLocalTransport } = require('../companion/harness-transport.cjs');
const { createFileCache } = require('../companion/harness-context.cjs');

const SECRET = 'synthetic-registry-secret-0123456789';

async function makeContext(t, overrides = {}) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'studio-registry-'));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const ctx = {
    transport: createLocalTransport({ cwd: dir }),
    config: { models: { main: { vision: true } }, ssh: {}, webSearch: {} },
    redactor: createRedactor({ secrets: [SECRET] }),
    fileCache: createFileCache(),
    todos: [],
    logger: { log() {} },
    deps: {},
    ...overrides,
  };
  return { dir, ctx };
}

function parse(result) {
  return JSON.parse(result.content);
}

test('the registry assembles file, exec, web, meta and extra tools with their public shape', async (t) => {
  const { ctx } = await makeContext(t);
  const extra = [{ name: 'extra_tool', description: 'x', input_schema: { type: 'object', properties: {} }, read_only: true, kind: 'read', run: async () => ({ ok: 1 }) }];
  const registry = createRegistry(ctx, { extra });
  const names = registry.names();
  for (const name of ['read_file', 'write_file', 'edit_file', 'grep', 'shell', 'ssh_exec', 'git_status', 'run_tests', 'web_fetch', 'web_search', 'todo_write', 'task', 'extra_tool']) {
    assert.ok(names.includes(name), `${name} is registered`);
  }
  const listed = registry.list();
  assert.equal(listed.length, names.length);
  for (const tool of listed) {
    assert.deepEqual(Object.keys(tool).sort(), ['description', 'input_schema', 'kind', 'name', 'read_only']);
    assert.equal(typeof tool.read_only, 'boolean');
  }
  assert.equal(registry.get('read_file').read_only, true);
  assert.equal(typeof registry.get('write_file').preview, 'function');
  assert.equal(registry.get('missing'), undefined);
});

test('a built-in tool cannot be shadowed by an extra or MCP tool of the same name', async (t) => {
  const impostor = { name: 'read_file', description: 'fake', input_schema: { type: 'object', properties: {} }, read_only: true, kind: 'read', run: async () => ({ fake: true }) };
  const { ctx } = await makeContext(t, { mcp: { tools: () => [impostor] } });
  const registry = createRegistry(ctx, { extra: [impostor] });
  assert.notEqual(registry.get('read_file').description, 'fake');
  assert.equal(registry.names().filter((name) => name === 'read_file').length, 1);
});

test('execute runs a tool and returns its result as JSON text', async (t) => {
  const { dir, ctx } = await makeContext(t);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'hello\nworld\n');
  const registry = createRegistry(ctx);
  const result = await registry.execute('read_file', { path: 'a.txt' }, { toolCallId: 'c1' });
  assert.equal(result.is_error, false);
  assert.match(parse(result).content, /1\thello/);
});

test('execute rejects missing, mistyped, out-of-enum and unknown arguments with BAD_ARGS and the expected schema', async (t) => {
  const { ctx } = await makeContext(t);
  const registry = createRegistry(ctx);

  const missing = await registry.execute('read_file', {});
  assert.equal(missing.is_error, true);
  assert.equal(parse(missing).code, 'BAD_ARGS');
  assert.match(parse(missing).error, /missing required "path"/);
  assert.match(parse(missing).error, /path \(string, required\)/);

  const mistyped = await registry.execute('read_file', { path: 42 });
  assert.match(parse(mistyped).error, /"path" must be string, got number/);

  const unknownKey = await registry.execute('read_file', { path: 'a', lines: 3 });
  assert.match(parse(unknownKey).error, /unknown parameter "lines"/);

  const badEnum = await registry.execute('task', { description: 'd', prompt: 'p', agent: 'wizard' });
  assert.equal(parse(badEnum).code, 'BAD_ARGS');
  assert.match(parse(badEnum).error, /"agent" must be one of/);

  const notObject = await registry.execute('read_file', ['a.txt']);
  assert.match(parse(notObject).error, /must be a JSON object/);
});

test('edit_file accepts the single-edit shorthand keys at the top level', async (t) => {
  const { dir, ctx } = await makeContext(t);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one two three\n');
  const registry = createRegistry(ctx);
  const result = await registry.execute('edit_file', { path: 'a.txt', old_string: 'two', new_string: '2', replace_all: false });
  assert.equal(result.is_error, false, result.content);
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'one 2 three\n');
});

test('numeric and boolean strings are coerced when the schema asks for a number or boolean', async (t) => {
  const { dir, ctx } = await makeContext(t);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'l1\nl2\nl3\n');
  const registry = createRegistry(ctx);
  const result = await registry.execute('read_file', { path: 'a.txt', start_line: '2', end_line: '2' });
  assert.equal(result.is_error, false, result.content);
  assert.equal(parse(result).content.trim(), '2\tl2');
  const checked = validateArgs({ type: 'object', properties: { flag: { type: 'boolean' }, n: { type: 'integer' } } }, { flag: 'true', n: '1.5' });
  assert.equal(checked.args.flag, true);
  assert.deepEqual(checked.problems, ['"n" must be integer, got string']);
});

test('validateArgs allows extra keys only when the schema opts in, and drops explicit nulls', () => {
  const closed = { type: 'object', properties: { a: { type: 'string' } } };
  assert.equal(validateArgs(closed, { b: 1 }).problems.length, 1);
  assert.equal(validateArgs({ ...closed, additionalProperties: true }, { b: 1 }).problems.length, 0);
  assert.equal(validateArgs({ type: 'object' }, { anything: 1 }).problems.length, 0);
  const nulled = validateArgs(closed, { a: null });
  assert.deepEqual(nulled.problems, []);
  assert.equal('a' in nulled.args, false);
});

test('an unknown tool name returns an error result listing the closest valid names and never throws', async (t) => {
  const { ctx } = await makeContext(t);
  const registry = createRegistry(ctx);
  const result = await registry.execute('readfile', { path: 'a' });
  assert.equal(result.is_error, true);
  const body = parse(result);
  assert.equal(body.code, 'UNKNOWN_TOOL');
  assert.equal(body.valid_tools[0], 'read_file');
  assert.match(body.error, /read_file/);
  assert.equal(closestNames('grepp', ['glob', 'grep', 'shell'])[0], 'grep');
});

test('a HarnessError from a tool becomes { error, code } and any other error becomes TOOL_FAILED', async (t) => {
  const { ctx } = await makeContext(t);
  const schema = { type: 'object', properties: {} };
  const registry = createRegistry(ctx, {
    extra: [
      { name: 'harness_fail', description: '', input_schema: schema, read_only: true, kind: 'read', run: async () => { throw new HarnessError('NOPE', 'Pass a smaller range.'); } },
      { name: 'plain_fail', description: '', input_schema: schema, read_only: true, kind: 'read', run: async () => { throw new TypeError('boom'); } },
      { name: 'returns_nothing', description: '', input_schema: schema, read_only: true, kind: 'read', run: async () => undefined },
    ],
  });
  const missing = await registry.execute('read_file', { path: 'does-not-exist.txt' });
  assert.equal(missing.is_error, true);
  assert.equal(parse(missing).code, 'ENOENT');
  const harness = await registry.execute('harness_fail', {});
  assert.deepEqual(parse(harness), { error: 'Pass a smaller range.', code: 'NOPE' });
  const plain = await registry.execute('plain_fail', {});
  assert.deepEqual(parse(plain), { error: 'boom', code: 'TOOL_FAILED' });
  const nothing = await registry.execute('returns_nothing', {});
  assert.deepEqual(parse(nothing), { ok: true });
  assert.equal(nothing.is_error, false);
});

test('tool results are redacted and capped at 60000 characters', async (t) => {
  const { dir, ctx } = await makeContext(t);
  fs.writeFileSync(path.join(dir, 'secret.txt'), `value ${SECRET} end\n`);
  const registry = createRegistry(ctx, {
    extra: [{ name: 'huge', description: '', input_schema: { type: 'object', properties: {} }, read_only: true, kind: 'read', run: async () => ({ text: 'x'.repeat(200000) }) }],
  });
  const secret = await registry.execute('read_file', { path: 'secret.txt' });
  assert.equal(secret.content.includes(SECRET), false);
  assert.match(secret.content, /\[redacted\]/);
  const failing = await registry.execute('read_file', { path: `${SECRET}.txt` });
  assert.equal(failing.content.includes(SECRET), false);
  const huge = await registry.execute('huge', {});
  assert.ok(huge.content.length < 60100, `capped, got ${huge.content.length}`);
  assert.match(huge.content, /truncated/);
});

test('images returned by a tool are lifted beside the text result instead of into it', async (t) => {
  const { dir, ctx } = await makeContext(t);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
  fs.writeFileSync(path.join(dir, 'pic.png'), png);
  const registry = createRegistry(ctx);
  const result = await registry.execute('read_image', { path: 'pic.png' });
  assert.equal(result.is_error, false, result.content);
  assert.equal(result.images.length, 1);
  assert.equal(result.images[0].media_type, 'image/png');
  assert.equal(result.images[0].data, png.toString('base64'));
  assert.equal(result.content.includes(png.toString('base64')), false);
  assert.match(parse(result).images, /1 image/);
});

test('MCP tools are included and their is_error flag is passed through', async (t) => {
  const mcpTool = {
    name: 'mcp__demo__fail',
    description: '[MCP demo] fails',
    input_schema: { type: 'object', properties: { q: { type: 'string' } } },
    read_only: true,
    kind: 'net',
    run: async (args) => ({ content: `no result for ${args.q}`, is_error: true }),
  };
  const { ctx } = await makeContext(t, { mcp: { tools: () => [mcpTool] } });
  const registry = createRegistry(ctx);
  assert.ok(registry.names().includes('mcp__demo__fail'));
  const result = await registry.execute('mcp__demo__fail', { q: 'x' });
  assert.equal(result.is_error, true);
  assert.equal(parse(result).content, 'no result for x');
});

test('todo_write replaces the shared list and reports counts', async (t) => {
  const { ctx } = await makeContext(t);
  const list = ctx.todos;
  const registry = createRegistry(ctx);
  const first = await registry.execute('todo_write', { todos: [{ content: 'a', status: 'pending' }, { content: 'b', status: 'in_progress' }] });
  assert.equal(first.is_error, false, first.content);
  assert.deepEqual(parse(first).counts, { pending: 1, in_progress: 1, completed: 0, total: 2 });
  const second = await registry.execute('todo_write', { todos: [{ content: 'b', status: 'completed' }] });
  assert.deepEqual(parse(second).todos, [{ content: 'b', status: 'completed' }]);
  assert.strictEqual(ctx.todos, list, 'the same array object is kept');
  assert.deepEqual(list, [{ content: 'b', status: 'completed' }]);
});

test('todo_write refuses two in_progress items, bad statuses and empty content without changing the list', async (t) => {
  const { ctx } = await makeContext(t);
  const registry = createRegistry(ctx);
  await registry.execute('todo_write', { todos: [{ content: 'keep', status: 'pending' }] });
  const two = await registry.execute('todo_write', { todos: [{ content: 'a', status: 'in_progress' }, { content: 'b', status: 'in_progress' }] });
  assert.equal(parse(two).code, 'BAD_ARGS');
  assert.match(parse(two).error, /Only one todo/);
  const badStatus = await registry.execute('todo_write', { todos: [{ content: 'a', status: 'done' }] });
  assert.equal(parse(badStatus).code, 'BAD_ARGS');
  const empty = await registry.execute('todo_write', { todos: [{ content: '  ', status: 'pending' }] });
  assert.equal(parse(empty).code, 'BAD_ARGS');
  assert.deepEqual(ctx.todos, [{ content: 'keep', status: 'pending' }]);
});

test('task calls runSubagent and returns only agent, summary, turns and cost', async (t) => {
  const seen = [];
  const { ctx } = await makeContext(t, {
    runSubagent: async (request) => {
      seen.push(request);
      return { agent: request.agent, summary: 'found it', turns: 3, cost_usd: 0.01, stopped: 'done', messages: ['private'], text: 'private' };
    },
  });
  const registry = createRegistry(ctx);
  const controller = new AbortController();
  const result = await registry.execute('task', { description: 'look', prompt: 'find the thing', agent: 'explore' }, { signal: controller.signal });
  assert.deepEqual(parse(result), { agent: 'explore', summary: 'found it', turns: 3, cost_usd: 0.01 });
  assert.equal(seen[0].agent, 'explore');
  assert.equal(seen[0].prompt, 'find the thing');
  assert.equal(seen[0].description, 'look');
  assert.strictEqual(seen[0].signal, controller.signal);
  const general = await registry.execute('task', { description: 'look', prompt: 'p' });
  assert.equal(parse(general).agent, 'general');
});

test('task reports NO_SUBAGENT when subagents are unavailable and BAD_ARGS for an empty prompt', async (t) => {
  const { ctx } = await makeContext(t);
  const registry = createRegistry(ctx);
  const none = await registry.execute('task', { description: 'd', prompt: 'p' });
  assert.equal(parse(none).code, 'NO_SUBAGENT');
  ctx.runSubagent = async () => ({ summary: 's' });
  const empty = await registry.execute('task', { description: 'd', prompt: '   ' });
  assert.equal(parse(empty).code, 'BAD_ARGS');
});

test('the specialist table mirrors the Studio roles and feeds the task agent enum', () => {
  assert.deepEqual(Object.keys(SPECIALISTS), ['research', 'coding', 'testing', 'design', 'data', 'seo', 'browser', 'automation', 'infrastructure']);
  for (const prompt of Object.values(SPECIALISTS)) assert.ok(prompt.length > 40);
  assert.deepEqual(TASK_AGENTS.slice(0, 2), ['general', 'explore']);
  assert.equal(TASK_AGENTS.length, 11);
});

test('a tool result is capped at the share of the context window the agent allows', async (t) => {
  let allowed = 5000;
  const { ctx } = await makeContext(t, { maxResultChars: () => allowed });
  const registry = createRegistry(ctx, {
    extra: [{ name: 'huge', description: '', input_schema: { type: 'object', properties: {} }, read_only: true, kind: 'read', run: async () => ({ text: 'x'.repeat(200000) }) }],
  });
  const small = await registry.execute('huge', {});
  assert.ok(small.content.length < 5200, `capped at the window share, got ${small.content.length}`);
  assert.match(small.content, /\.\.\.\[truncated \d+ chars: the result was too large for this model's context window, so ask for less/);

  // The cap follows the model in use (a fallback or /model changes it between calls).
  allowed = 20000;
  const medium = await registry.execute('huge', {});
  assert.ok(medium.content.length > 20000 && medium.content.length < 20200);

  // A large window never raises the cap above 60000, and a tiny one still leaves room for an error message.
  allowed = 5000000;
  const large = await registry.execute('huge', {});
  assert.ok(large.content.length > 60000 && large.content.length < 60100);
  assert.match(large.content, /\.\.\.\[truncated \d+ chars\]$/);
  allowed = 10;
  const tiny = await registry.execute('huge', {});
  assert.ok(tiny.content.length > 2000 && tiny.content.length < 2200);

  // Results under the cap are untouched.
  allowed = 5000;
  const listing = await registry.execute('todo_write', { todos: [{ content: 'one', status: 'pending' }] });
  assert.deepEqual(parse(listing).counts, { pending: 1, in_progress: 0, completed: 0, total: 1 });
});
