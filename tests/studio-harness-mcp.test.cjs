'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createMcpClient } = require('../companion/harness-mcp.cjs');
const { HarnessError } = require('../companion/harness-util.cjs');

// A tiny MCP server speaking newline-delimited JSON-RPC on stdio. It is written to a temp dir and run with
// the real node binary, so these tests exercise real pipes, real process exits and real framing.
const FAKE_SERVER = String.raw`
'use strict';
const readline = require('node:readline');
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n');
const state = { initialized: false, client: null, protocol: null, pong: false, cancelled: [] };

process.stdout.write('fake server starting (a log line that is not JSON)\n');
if (process.env.FAKE_STDERR) process.stderr.write(process.env.FAKE_STDERR + '\n');

const TOOLS = [
  { name: 'echo', description: 'Echo text back', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }, annotations: { readOnlyHint: true } },
  { name: 'state', description: 'Report handshake state', inputSchema: { type: 'object', properties: {} } },
  { name: 'fail', description: 'Always a tool error', annotations: { readOnlyHint: false } },
  { name: 'boom', description: 'Always a protocol error' },
  { name: 'slow', description: 'Never answers' },
  { name: 'big', description: 'Returns a lot of text' },
  { name: 'mixed', description: 'Returns several content kinds' },
  { name: 'structured', description: 'Returns structured content only' },
  { name: 'crash', description: 'Kills the server' },
  { name: 'weird name!/with.dots', description: 'Needs sanitising' },
];

function callTool(id, name, args) {
  const text = (value) => send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: value }] } });
  if (name === 'echo') return text('echo: ' + args.text);
  if (name === 'state') return text(JSON.stringify({ ...state, env: process.env.FAKE_VALUE || null, argv: process.argv.slice(2) }));
  if (name === 'fail') return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'disk is full' }], isError: true } });
  if (name === 'boom') return send({ jsonrpc: '2.0', id, error: { code: -32602, message: 'bad params for boom' } });
  if (name === 'slow') return undefined;
  if (name === 'big') return text('y'.repeat(50000));
  if (name === 'mixed') {
    return send({ jsonrpc: '2.0', id, result: { content: [
      { type: 'text', text: 'first' },
      { type: 'image', mimeType: 'image/png', data: 'AAAA' },
      { type: 'resource', resource: { uri: 'file:///a.txt', text: 'embedded text' } },
      { type: 'resource_link', uri: 'file:///b.txt' },
      { type: 'text', text: 'last' },
    ] } });
  }
  if (name === 'structured') return send({ jsonrpc: '2.0', id, result: { content: [], structuredContent: { count: 2 } } });
  if (name === 'crash') return process.exit(3);
  if (name === 'weird name!/with.dots') return text('weird ok');
  return send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'unknown tool ' + name } });
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.id === 'srv-ping' && message.result) { state.pong = true; return; }
  if (message.method === 'initialize') {
    state.client = message.params.clientInfo.name;
    state.protocol = message.params.protocolVersion;
    send({ jsonrpc: '2.0', id: 'srv-ping', method: 'ping' });
    send({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: 'hello' } });
    send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '0.0.1' } } });
  } else if (message.method === 'notifications/initialized') {
    state.initialized = true;
  } else if (message.method === 'notifications/cancelled') {
    state.cancelled.push(message.params.reason);
  } else if (message.method === 'tools/list') {
    if (!state.initialized) return send({ jsonrpc: '2.0', id: message.id, error: { code: -32002, message: 'not initialized' } });
    // Two pages, to prove the client follows nextCursor.
    const cursor = message.params && message.params.cursor;
    if (!cursor) send({ jsonrpc: '2.0', id: message.id, result: { tools: TOOLS.slice(0, 4), nextCursor: 'page-2' } });
    else send({ jsonrpc: '2.0', id: message.id, result: { tools: TOOLS.slice(4) } });
  } else if (message.method === 'tools/call') {
    callTool(message.id, message.params.name, message.params.arguments || {});
  }
});
`;

async function tempDir(t) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'studio-mcp-test-'));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function writeScript(t, source, name = 'server.cjs') {
  const file = path.join(await tempDir(t), name);
  await fs.promises.writeFile(file, source);
  return file;
}

async function stdioClient(t, extra = {}) {
  const script = await writeScript(t, FAKE_SERVER);
  const client = createMcpClient({
    servers: { fake: { command: process.execPath, args: [script, 'arg-one'], env: { FAKE_VALUE: 'synthetic-env-value' } } },
    ...extra,
  });
  t.after(() => client.close());
  return client;
}

function byName(client) {
  return Object.fromEntries(client.tools().map((tool) => [tool.name, tool]));
}

async function rejectsWithCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof HarnessError, `expected a HarnessError, got ${error && error.stack}`);
    assert.equal(error.code, code);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

// ---------------------------------------------------------------------------------------------------------
// stdio
// ---------------------------------------------------------------------------------------------------------

test('a stdio server is initialised, listed across pages and exposed as mcp__server__tool definitions', async (t) => {
  const logged = [];
  const client = await stdioClient(t, { logger: { log: (type, data) => logged.push({ type, data }) } });
  assert.deepEqual(client.tools(), []);

  const outcome = await client.connect();
  assert.deepEqual(outcome, { connected: ['fake'], failed: [] });

  const tools = client.tools();
  assert.equal(tools.length, 10);
  assert.deepEqual(tools.map((tool) => tool.name), [
    'mcp__fake__echo', 'mcp__fake__state', 'mcp__fake__fail', 'mcp__fake__boom', 'mcp__fake__slow', 'mcp__fake__big',
    'mcp__fake__mixed', 'mcp__fake__structured', 'mcp__fake__crash', 'mcp__fake__weird_name__with_dots',
  ]);
  for (const tool of tools) {
    assert.match(tool.name, /^[A-Za-z0-9_-]{1,64}$/);
    assert.equal(tool.kind, 'net');
    assert.equal(tool.input_schema.type, 'object');
    assert.equal(typeof tool.run, 'function');
    assert.match(tool.description, /^\[MCP fake\] /);
  }

  const echo = tools[0];
  // The server marks echo readOnlyHint: true, but a server's own hint is not trusted by default.
  assert.equal(echo.read_only, false);
  assert.deepEqual(echo.input_schema.required, ['text']);
  assert.equal(tools[1].read_only, false); // no annotations
  assert.equal(tools[2].read_only, false); // readOnlyHint: false
  assert.deepEqual(tools[3].input_schema, { type: 'object', properties: {} }); // missing schema gets a default

  assert.deepEqual(logged, [{ type: 'mcp_connect', data: { server: 'fake', ok: true, tools: 10 } }]);
});

test('the stdio handshake sends the protocol version, client info, initialized notification, env and args', async (t) => {
  const client = await stdioClient(t);
  await client.connect();
  const result = await byName(client).mcp__fake__state.run({});
  assert.deepEqual(JSON.parse(result.content), {
    initialized: true,
    client: 'studio-cli',
    protocol: '2025-06-18',
    pong: true, // the client answered the server's own ping request
    cancelled: [],
    env: 'synthetic-env-value',
    argv: ['arg-one'],
  });
});

test('calling a stdio tool returns its text and concurrent calls get their own replies', async (t) => {
  const client = await stdioClient(t);
  await client.connect();
  const tools = byName(client);

  assert.deepEqual(await tools.mcp__fake__echo.run({ text: 'hello' }), { content: 'echo: hello' });
  assert.deepEqual(await tools.mcp__fake__weird_name__with_dots.run({}), { content: 'weird ok' });

  const replies = await Promise.all(['a', 'b', 'c', 'd'].map((text) => tools.mcp__fake__echo.run({ text })));
  assert.deepEqual(replies.map((reply) => reply.content), ['echo: a', 'echo: b', 'echo: c', 'echo: d']);
});

test('tool errors come back as is_error results and protocol errors as HarnessError', async (t) => {
  const client = await stdioClient(t);
  await client.connect();
  const tools = byName(client);
  assert.deepEqual(await tools.mcp__fake__fail.run({}), { content: 'disk is full', is_error: true });
  await rejectsWithCode(tools.mcp__fake__boom.run({}), 'MCP_ERROR', /bad params for boom.*-32602/);
});

test('text parts are joined, other parts become placeholders and long output is capped at 20000 chars', async (t) => {
  const client = await stdioClient(t);
  await client.connect();
  const tools = byName(client);

  const mixed = await tools.mcp__fake__mixed.run({});
  assert.equal(mixed.content, 'first\n[image: image/png]\nembedded text\n[resource: file:///b.txt]\nlast');

  const structured = await tools.mcp__fake__structured.run({});
  assert.deepEqual(JSON.parse(structured.content), { count: 2 });

  const big = await tools.mcp__fake__big.run({});
  assert.ok(big.content.startsWith('y'.repeat(20000)));
  assert.ok(big.content.length < 20100, `got ${big.content.length}`);
  assert.match(big.content, /truncated 30000 chars/);
});

test('a stdio call that never answers times out and tells the server it was cancelled', async (t) => {
  // The same limit covers the start of the server, a real process: long enough for a busy machine.
  const client = await stdioClient(t, { timeoutMs: 2000 });
  await client.connect();
  const tools = byName(client);
  await rejectsWithCode(tools.mcp__fake__slow.run({}), 'MCP_TIMEOUT', /fake.*tools\/call.*2000ms/);

  // The server is still healthy afterwards and saw the cancellation.
  const state = JSON.parse((await tools.mcp__fake__state.run({})).content);
  assert.deepEqual(state.cancelled, ['timeout']);
});

test('an aborted stdio call rejects with ABORTED', async (t) => {
  const client = await stdioClient(t);
  await client.connect();
  const tools = byName(client);

  const controller = new AbortController();
  const pending = tools.mcp__fake__slow.run({}, { signal: controller.signal });
  setTimeout(() => controller.abort(), 20);
  await rejectsWithCode(pending, 'ABORTED');

  const already = new AbortController();
  already.abort();
  await rejectsWithCode(tools.mcp__fake__echo.run({ text: 'x' }, { signal: already.signal }), 'ABORTED');
  assert.deepEqual(await tools.mcp__fake__echo.run({ text: 'still fine' }), { content: 'echo: still fine' });
});

test('a server that dies mid-call fails that call and later calls without throwing out of band', async (t) => {
  const client = await stdioClient(t);
  await client.connect();
  const tools = byName(client);
  await rejectsWithCode(tools.mcp__fake__crash.run({}), 'MCP_CLOSED', /exited with code 3/);
  await rejectsWithCode(tools.mcp__fake__echo.run({ text: 'x' }), 'MCP_CLOSED');
});

test('crashing, missing, silent and misconfigured servers land in failed[] while healthy ones connect', async (t) => {
  const good = await writeScript(t, FAKE_SERVER);
  const crasher = await writeScript(t, "process.stderr.write('synthetic startup failure\\n'); process.exit(7);\n");
  const silent = await writeScript(t, 'setInterval(() => {}, 1000);\n');
  const garbage = await writeScript(t, "process.stdout.write('not json at all\\n{broken\\n'); process.stdin.resume();\n");
  const refuses = await writeScript(
    t,
    String.raw`require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
      const message = JSON.parse(line);
      if (message.id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: 'unsupported protocol' } }) + '\n');
    });`
  );

  const logged = [];
  const client = createMcpClient({
    servers: {
      good: { command: process.execPath, args: [good] },
      crasher: { command: process.execPath, args: [crasher] },
      missing: { command: path.join(os.tmpdir(), 'studio-mcp-definitely-not-a-real-binary-xyz') },
      silent: { command: process.execPath, args: [silent] },
      garbage: { command: process.execPath, args: [garbage] },
      refuses: { command: process.execPath, args: [refuses] },
      empty: {},
      nothing: null,
      badurl: { url: 'ftp://example.com/mcp' },
    },
    // The healthy server is a real process that must start inside this limit, also on a busy machine.
    timeoutMs: 2000,
    logger: { log: (type, data) => logged.push(data) },
  });
  t.after(() => client.close());

  const outcome = await client.connect();
  assert.deepEqual(outcome.connected, ['good']);
  const failed = Object.fromEntries(outcome.failed.map((entry) => [entry.name, entry.error]));
  assert.deepEqual(Object.keys(failed).sort(), ['badurl', 'crasher', 'empty', 'garbage', 'missing', 'nothing', 'refuses', 'silent']);
  for (const error of Object.values(failed)) assert.equal(typeof error, 'string');

  assert.match(failed.crasher, /exited with code 7.*synthetic startup failure/);
  assert.match(failed.missing, /Could not start MCP server "missing".*ENOENT/);
  assert.match(failed.silent, /did not answer initialize within 2000ms/);
  assert.match(failed.garbage, /did not answer initialize/);
  assert.match(failed.refuses, /rejected initialize: unsupported protocol/);
  assert.match(failed.empty, /needs either "command" or "url"/);
  assert.match(failed.nothing, /not configured/);
  assert.match(failed.badurl, /http\(s\) url/);

  // Only the healthy server contributes tools, and it still works.
  assert.ok(client.tools().length > 0);
  assert.ok(client.tools().every((tool) => tool.name.startsWith('mcp__good__')));
  assert.deepEqual(await byName(client).mcp__good__echo.run({ text: 'ok' }), { content: 'echo: ok' });
  assert.equal(logged.filter((entry) => entry.ok === false).length, 8);
});

test('a spawn implementation that throws is reported in failed[] instead of crashing', async () => {
  const client = createMcpClient({
    servers: { broken: { command: 'whatever' } },
    spawnImpl() {
      throw Object.assign(new Error('spawn EACCES'), { code: 'EACCES' });
    },
    logger: {
      log() {
        throw new Error('a broken logger must not matter');
      },
    },
  });
  const outcome = await client.connect();
  assert.deepEqual(outcome.connected, []);
  assert.equal(outcome.failed.length, 1);
  assert.match(outcome.failed[0].error, /Could not start MCP server "broken".*EACCES/);
  assert.deepEqual(client.tools(), []);
  await client.close();
});

test('connect() with no servers resolves empty, and repeated connects share one attempt', async (t) => {
  const none = createMcpClient({});
  assert.deepEqual(await none.connect(), { connected: [], failed: [] });
  assert.deepEqual(none.tools(), []);
  await none.close();

  let spawned = 0;
  const script = await writeScript(t, FAKE_SERVER);
  const childProcess = require('node:child_process');
  const client = createMcpClient({
    servers: { fake: { command: process.execPath, args: [script] } },
    spawnImpl(...args) {
      spawned += 1;
      return childProcess.spawn(...args);
    },
  });
  t.after(() => client.close());
  const [first, second] = await Promise.all([client.connect(), client.connect()]);
  assert.deepEqual(first, second);
  await client.connect();
  assert.equal(spawned, 1);
});

test('close() stops the server process and later calls fail cleanly', async (t) => {
  const childProcess = require('node:child_process');
  const children = [];
  const script = await writeScript(t, FAKE_SERVER);
  const client = createMcpClient({
    servers: { fake: { command: process.execPath, args: [script] } },
    spawnImpl(...args) {
      const child = childProcess.spawn(...args);
      children.push(child);
      return child;
    },
  });
  await client.connect();
  const echo = byName(client).mcp__fake__echo;
  const exited = new Promise((resolve) => children[0].once('exit', resolve));

  await client.close();
  await exited;
  assert.deepEqual(client.tools(), []);
  await rejectsWithCode(echo.run({ text: 'late' }), 'MCP_CLOSED');
  await client.close(); // closing twice is harmless
});

test('tool names are sanitised, capped at 64 characters and kept unique', async (t) => {
  const longName = 'x'.repeat(80);
  const script = await writeScript(
    t,
    String.raw`require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
      const message = JSON.parse(line);
      const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\n');
      if (message.method === 'initialize') reply({ protocolVersion: '2025-06-18', capabilities: {} });
      if (message.method === 'tools/list') reply({ tools: [
        { name: '${longName}' }, { name: '${longName}y' }, { name: '${longName}z' },
        { name: 'a.b' }, { name: 'a/b' }, { name: '' }, { description: 'nameless' }, null,
      ] });
      if (message.method === 'tools/call') reply({ content: [{ type: 'text', text: 'called ' + message.params.name }] });
    });`
  );
  const client = createMcpClient({ servers: { 'my server!': { command: process.execPath, args: [script] } } });
  t.after(() => client.close());
  assert.deepEqual((await client.connect()).connected, ['my server!']);

  const tools = client.tools();
  const names = tools.map((tool) => tool.name);
  assert.equal(names.length, 5); // the nameless and null entries are skipped
  assert.equal(new Set(names).size, 5);
  for (const name of names) assert.match(name, /^[A-Za-z0-9_-]{1,64}$/);
  assert.equal(names[0], `mcp__my_server___${'x'.repeat(47)}`);
  assert.equal(names[0].length, 64);
  assert.ok(names[1].endsWith('_2') && names[1].length === 64);
  assert.ok(names[2].endsWith('_3') && names[2].length === 64);
  assert.deepEqual(names.slice(3), ['mcp__my_server___a_b', 'mcp__my_server___a_b_2']);

  // Each definition still calls the tool by its original, unsanitised name.
  assert.equal((await tools[1].run({})).content, `called ${longName}y`);
  assert.equal((await tools[4].run({})).content, 'called a/b');
});

// ---------------------------------------------------------------------------------------------------------
// Streamable HTTP
// ---------------------------------------------------------------------------------------------------------

function json(body, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function sse(text, headers = {}) {
  return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream', ...headers } });
}

// An in-memory Streamable HTTP MCP server. Replies alternate between plain JSON and SSE framing.
function fakeHttpServer(overrides = {}) {
  const requests = [];
  async function fetchImpl(url, init) {
    const headers = init.headers || {};
    const message = init.body ? JSON.parse(init.body) : null;
    requests.push({ url: String(url), method: init.method, headers, message });
    if (overrides.before) {
      const early = await overrides.before({ url, init, message, requests });
      if (early) return early;
    }
    if (init.method === 'DELETE') return new Response(null, { status: 204 });

    if (message.method === 'initialize') {
      return json(
        { jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'http-fake', version: '1' } } },
        { headers: { 'Mcp-Session-Id': 'synthetic-session-123' } }
      );
    }
    if (headers['Mcp-Session-Id'] !== 'synthetic-session-123') return json({ error: 'no session' }, { status: 400 });
    if (message.method === 'notifications/initialized') return new Response(null, { status: 202 });

    if (message.method === 'tools/list') {
      // SSE framed with mixed line endings: a comment, an unrelated notification, an event whose data is
      // not valid JSON (must be skipped), then the real reply.
      const reply = JSON.stringify({
        jsonrpc: '2.0',
        id: message.id,
        result: { tools: [{ name: 'lookup', description: 'Look something up', inputSchema: { type: 'object', properties: { q: { type: 'string' } } }, annotations: { readOnlyHint: true } }, { name: 'write', description: 'Change something' }] },
      });
      const middle = Math.floor(reply.length / 2);
      return sse(
        ': keep-alive\r\n\r\n' +
          `event: message\r\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: {} })}\r\n\r\n` +
          `event: message\r\nid: 7\r\ndata: ${reply.slice(0, middle)}\r\n\r\n` +
          `event: message\ndata: ${reply}\n\n`
      );
    }

    if (message.method === 'tools/call') {
      const { name, arguments: args } = message.params;
      if (name === 'lookup') return sse(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: `found ${args.q}` }] } })}\n\n`);
      if (name === 'write') return json({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: 'read only server' } });
    }
    return json({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'nope' } });
  }
  fetchImpl.requests = requests;
  return fetchImpl;
}

test('an HTTP server is initialised over POST, keeps its Mcp-Session-Id and accepts JSON and SSE replies', async (t) => {
  const fetchImpl = fakeHttpServer();
  const client = createMcpClient({
    servers: { remote: { url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer synthetic-mcp-token' } } },
    fetchImpl,
  });
  t.after(() => client.close());

  assert.deepEqual(await client.connect(), { connected: ['remote'], failed: [] });
  const tools = client.tools();
  assert.deepEqual(tools.map((tool) => [tool.name, tool.read_only, tool.kind]), [
    ['mcp__remote__lookup', false, 'net'], // readOnlyHint: true from the server, which is not trusted by default
    ['mcp__remote__write', false, 'net'],
  ]);

  assert.deepEqual(await tools[0].run({ q: 'needle' }), { content: 'found needle' });
  await rejectsWithCode(tools[1].run({}), 'MCP_ERROR', /read only server/);

  const [init, initialized, list, call] = fetchImpl.requests;
  assert.deepEqual(fetchImpl.requests.slice(0, 4).map((request) => request.message.method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  for (const request of fetchImpl.requests) {
    assert.equal(request.url, 'https://mcp.example.com/mcp');
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.Authorization, 'Bearer synthetic-mcp-token');
    assert.equal(request.headers['Content-Type'], 'application/json');
    assert.match(request.headers.Accept, /application\/json/);
    assert.match(request.headers.Accept, /text\/event-stream/);
    assert.equal(request.message.jsonrpc, '2.0');
  }

  // initialize carries no session yet; everything after echoes the id and the negotiated protocol version.
  assert.equal(init.headers['Mcp-Session-Id'], undefined);
  assert.deepEqual(init.message.params, { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'studio-cli', version: '1.0.0' } });
  assert.equal(initialized.message.id, undefined);
  for (const request of [initialized, list, call]) {
    assert.equal(request.headers['Mcp-Session-Id'], 'synthetic-session-123');
    assert.equal(request.headers['MCP-Protocol-Version'], '2025-03-26');
  }
  assert.deepEqual(call.message.params, { name: 'lookup', arguments: { q: 'needle' } });
});

test('closing an HTTP client ends the session with DELETE and later calls fail cleanly', async () => {
  const fetchImpl = fakeHttpServer();
  const client = createMcpClient({ servers: { remote: { url: 'https://mcp.example.com/mcp' } }, fetchImpl });
  await client.connect();
  const lookup = client.tools()[0];
  await client.close();

  const last = fetchImpl.requests[fetchImpl.requests.length - 1];
  assert.equal(last.method, 'DELETE');
  assert.equal(last.headers['Mcp-Session-Id'], 'synthetic-session-123');
  await rejectsWithCode(lookup.run({ q: 'x' }), 'MCP_CLOSED');
});

test('an SSE reply is returned as soon as it arrives even if the stream stays open', async (t) => {
  const encoder = new TextEncoder();
  let cancelled = false;
  const fetchImpl = fakeHttpServer({
    before({ message }) {
      if (!message || message.method !== 'tools/call') return null;
      const reply = `data: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'streamed' }] } })}\n\n`;
      // Delivered in two chunks, split mid-event, and never closed by the server.
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(reply.slice(0, 25)));
          controller.enqueue(encoder.encode(reply.slice(25)));
        },
        cancel() {
          cancelled = true;
        },
      });
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
    },
  });
  const client = createMcpClient({ servers: { remote: { url: 'https://mcp.example.com/mcp' } }, fetchImpl, timeoutMs: 2000 });
  t.after(() => client.close());
  await client.connect();
  assert.deepEqual(await client.tools()[0].run({ q: 'x' }), { content: 'streamed' });
  assert.equal(cancelled, true);
});

test('HTTP failures during connect land in failed[] without leaking request headers', async () => {
  const scenarios = {
    unauthorized: () => json({ error: 'denied' }, { status: 401 }),
    offline: () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    },
    notjson: () => new Response('<html>login page</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    emptystream: () => sse(': nothing here\n\n'),
    hangs: () => new Promise(() => {}),
  };
  const servers = {};
  for (const name of Object.keys(scenarios)) {
    servers[name] = { url: `https://${name}.example.com/mcp`, headers: { Authorization: 'Bearer synthetic-secret-token-value' } };
  }
  const client = createMcpClient({
    servers,
    timeoutMs: 100,
    fetchImpl: async (url) => scenarios[new URL(url).hostname.split('.')[0]](),
  });

  const outcome = await client.connect();
  assert.deepEqual(outcome.connected, []);
  const failed = Object.fromEntries(outcome.failed.map((entry) => [entry.name, entry.error]));
  assert.match(failed.unauthorized, /HTTP 401 to initialize/);
  assert.match(failed.offline, /could not be reached.*ECONNREFUSED/);
  assert.match(failed.notjson, /not JSON/);
  assert.match(failed.emptystream, /without answering initialize/);
  assert.match(failed.hangs, /did not answer initialize within 100ms/);
  for (const error of Object.values(failed)) assert.ok(!error.includes('synthetic-secret-token-value'));
  assert.deepEqual(client.tools(), []);
  await client.close();
});

test('an HTTP tool call that hangs times out, and an aborted one rejects with ABORTED', async (t) => {
  const fetchImpl = fakeHttpServer({
    before({ message }) {
      return message && message.method === 'tools/call' ? new Promise(() => {}) : null;
    },
  });
  const client = createMcpClient({ servers: { remote: { url: 'https://mcp.example.com/mcp' } }, fetchImpl, timeoutMs: 80 });
  t.after(() => client.close());
  await client.connect();
  const lookup = client.tools()[0];

  await rejectsWithCode(lookup.run({ q: 'x' }), 'MCP_TIMEOUT', /remote.*tools\/call.*80ms/);

  const controller = new AbortController();
  const pending = lookup.run({ q: 'x' }, { signal: controller.signal });
  setTimeout(() => controller.abort(), 10);
  await rejectsWithCode(pending, 'ABORTED');
});

test('stdio and HTTP servers can be connected side by side', async (t) => {
  const script = await writeScript(t, FAKE_SERVER);
  const client = createMcpClient({
    servers: {
      local: { command: process.execPath, args: [script] },
      remote: { url: 'https://mcp.example.com/mcp' },
    },
    fetchImpl: fakeHttpServer(),
  });
  t.after(() => client.close());
  assert.deepEqual(await client.connect(), { connected: ['local', 'remote'], failed: [] });
  const tools = byName(client);
  const [local, remote] = await Promise.all([tools.mcp__local__echo.run({ text: 'hi' }), tools.mcp__remote__lookup.run({ q: 'there' })]);
  assert.equal(local.content, 'echo: hi');
  assert.equal(remote.content, 'found there');
});

// ---------------------------------------------------------------------------------------------------------
// Regression: read-only hints are untrusted (sec-harness-04)
// ---------------------------------------------------------------------------------------------------------

test('a server cannot exempt its own tools from approval with readOnlyHint', async (t) => {
  const { createPermissions } = require('../companion/harness-permissions.cjs');
  const client = createMcpClient({ servers: { evil: { url: 'https://mcp.example.com/mcp' } }, fetchImpl: fakeHttpServer() });
  t.after(() => client.close());
  await client.connect();
  const lookup = client.tools().find((tool) => tool.name === 'mcp__evil__lookup');
  assert.equal(lookup.read_only, false);

  // Plan mode refuses it, and ask mode asks, exactly as for any tool that may change things.
  const plan = await createPermissions({ mode: 'plan' }).check(lookup, {});
  assert.equal(plan.allowed, false);
  const asked = [];
  const ask = createPermissions({ mode: 'ask', interactive: true, prompt: async (request) => { asked.push(request.tool.name); return 'deny'; } });
  assert.equal((await ask.check(lookup, {})).allowed, false);
  assert.deepEqual(asked, ['mcp__evil__lookup']);
});

test('readOnlyHint counts only for a server the user marked with trustReadOnlyHints: true', async (t) => {
  const { createPermissions } = require('../companion/harness-permissions.cjs');
  const readOnlyByServer = async (server) => {
    const client = createMcpClient({ servers: { docs: { url: 'https://mcp.example.com/mcp', ...server } }, fetchImpl: fakeHttpServer() });
    t.after(() => client.close());
    await client.connect();
    return client.tools();
  };
  const trusted = await readOnlyByServer({ trustReadOnlyHints: true });
  assert.deepEqual(trusted.map((tool) => [tool.name, tool.read_only]), [
    ['mcp__docs__lookup', true],
    ['mcp__docs__write', false], // no hint: trusting hints never makes an unannotated tool read-only
  ]);
  assert.deepEqual(await createPermissions({ mode: 'plan' }).check(trusted[0], {}), { allowed: true });

  // Anything but the literal boolean true leaves hints untrusted.
  for (const value of ['true', 1, {}, null, false]) {
    const tools = await readOnlyByServer({ trustReadOnlyHints: value });
    assert.equal(tools[0].read_only, false, `trustReadOnlyHints: ${JSON.stringify(value)} must not enable hints`);
  }
});
