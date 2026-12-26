'use strict';

// Minimal Model Context Protocol client for the Studio harness.
//
// It speaks just enough MCP to list and call tools: JSON-RPC 2.0 over a child process (newline-delimited
// stdio) or over Streamable HTTP (POST with JSON or SSE replies). MCP servers are optional extras, so the
// one rule that shapes this file is that a broken, slow or missing server is reported and never takes the
// CLI down with it.

const childProcess = require('node:child_process');
const { HarnessError, capText } = require('./harness-util.cjs');

const PROTOCOL_VERSION = '2025-06-18';
const CLIENT_INFO = { name: 'studio-cli', version: '1.0.0' };
const CALL_TIMEOUT_MS = 30000;
const MAX_RESULT_CHARS = 20000;
const MAX_TOOL_NAME = 64;
const MAX_DESCRIPTION_CHARS = 2000;
const MAX_LINE_CHARS = 16 * 1024 * 1024;
const MAX_HTTP_BODY_CHARS = 16 * 1024 * 1024;
const MAX_LIST_PAGES = 20;
const STDERR_TAIL_CHARS = 300;

function abortedError() {
  return new HarnessError('ABORTED', 'The MCP call was interrupted.');
}

function timeoutError(name, method, timeoutMs) {
  return new HarnessError(
    'MCP_TIMEOUT',
    `MCP server "${name}" did not answer ${method} within ${timeoutMs}ms. Try again later or use a different tool.`
  );
}

function rpcError(name, method, error) {
  const message = (error && error.message) || 'unknown error';
  const code = error && error.code !== undefined ? ` (code ${error.code})` : '';
  return new HarnessError('MCP_ERROR', `MCP server "${name}" rejected ${method}: ${message}${code}`);
}

// ---------------------------------------------------------------------------------------------------------
// stdio transport
// ---------------------------------------------------------------------------------------------------------

function createStdioConnection(name, server, { spawnImpl, env, timeoutMs }) {
  const pending = new Map(); // id -> { settle(error, result) }
  let child = null;
  let nextId = 1;
  let lineBuffer = '';
  let stderrTail = '';
  let failure = null; // set once the process is gone; every later request fails with it

  function fail(error) {
    if (failure) return;
    failure = error;
    for (const entry of [...pending.values()]) entry.settle(error);
    pending.clear();
  }

  function send(message) {
    if (failure || !child || !child.stdin || !child.stdin.writable) return false;
    try {
      child.stdin.write(`${JSON.stringify(message)}\n`);
      return true;
    } catch {
      return false;
    }
  }

  function handleMessage(message) {
    if (!message || typeof message !== 'object') return;
    const isReply = message.id !== undefined && message.id !== null && message.method === undefined;
    if (isReply) {
      const entry = pending.get(message.id);
      if (entry) entry.settle(null, message);
      return;
    }
    // A request from the server (it has both method and id) must get an answer or the server may wait
    // for it forever. We implement nothing but ping.
    if (message.method !== undefined && message.id !== undefined && message.id !== null) {
      if (message.method === 'ping') send({ jsonrpc: '2.0', id: message.id, result: {} });
      else send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } });
    }
    // Notifications from the server (logging, progress, list changes) are ignored.
  }

  function handleStdout(chunk) {
    lineBuffer += chunk;
    let newline = lineBuffer.indexOf('\n');
    while (newline !== -1) {
      const line = lineBuffer.slice(0, newline).trim();
      lineBuffer = lineBuffer.slice(newline + 1);
      if (line) {
        try {
          handleMessage(JSON.parse(line));
        } catch {
          // Servers sometimes print banners or logs on stdout; anything that is not JSON is skipped.
        }
      }
      newline = lineBuffer.indexOf('\n');
    }
    if (lineBuffer.length > MAX_LINE_CHARS) {
      fail(new HarnessError('MCP_CLOSED', `MCP server "${name}" sent an oversized message and was stopped.`));
      killChild();
    }
  }

  function killChild() {
    if (!child) return;
    try {
      if (child.stdin && !child.stdin.destroyed) child.stdin.end();
    } catch {
      // already closed
    }
    try {
      child.kill('SIGTERM');
    } catch {
      // already gone
    }
  }

  function exitError(code, signal) {
    const how = signal ? `was killed by ${signal}` : `exited with code ${code}`;
    const tail = stderrTail.trim();
    return new HarnessError('MCP_CLOSED', `MCP server "${name}" ${how}${tail ? `: ${tail}` : ''}`);
  }

  function start() {
    if (typeof server.command !== 'string' || !server.command) {
      throw new HarnessError('MCP_CONFIG', `MCP server "${name}" has no command.`);
    }
    const args = Array.isArray(server.args) ? server.args.map(String) : [];
    try {
      child = spawnImpl(server.command, args, {
        env: { ...env, ...(server.env || {}) },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      throw new HarnessError('MCP_SPAWN', `Could not start MCP server "${name}": ${(error && error.code) || error.message}`);
    }

    child.on('error', (error) => {
      fail(new HarnessError('MCP_SPAWN', `Could not start MCP server "${name}": ${(error && error.code) || error.message}`));
    });
    // 'close' fires after stdout is drained, so a reply written just before exiting is still delivered.
    child.on('close', (code, signal) => fail(exitError(code, signal)));
    // If a grandchild keeps the pipes open 'close' may never come; do not let callers hang on that.
    child.on('exit', (code, signal) => {
      const timer = setTimeout(() => fail(exitError(code, signal)), 100);
      if (typeof timer.unref === 'function') timer.unref();
    });

    if (child.stdout) {
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', handleStdout);
      child.stdout.on('error', () => {});
    }
    if (child.stderr) {
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => {
        stderrTail = (stderrTail + chunk).slice(-STDERR_TAIL_CHARS);
      });
      child.stderr.on('error', () => {});
    }
    // Writing to a process that already died raises EPIPE on the stream; without a listener that is fatal.
    if (child.stdin) child.stdin.on('error', () => {});
  }

  function request(method, params, options = {}) {
    const limit = options.timeoutMs || timeoutMs;
    const signal = options.signal;
    return new Promise((resolve, reject) => {
      if (failure) return reject(failure);
      if (signal && signal.aborted) return reject(abortedError());

      const id = nextId;
      nextId += 1;
      let timer = null;
      const onAbort = () => {
        send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'aborted' } });
        entry.settle(abortedError());
      };
      const entry = {
        settle(error, message) {
          pending.delete(id);
          clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
          if (error) reject(error);
          else if (message.error) reject(rpcError(name, method, message.error));
          else resolve(message.result);
        },
      };
      pending.set(id, entry);
      timer = setTimeout(() => {
        send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'timeout' } });
        entry.settle(timeoutError(name, method, limit));
      }, limit);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      const message = { jsonrpc: '2.0', id, method };
      if (params !== undefined) message.params = params;
      if (!send(message)) entry.settle(failure || new HarnessError('MCP_CLOSED', `MCP server "${name}" is not running.`));
    });
  }

  async function notify(method, params) {
    const message = { jsonrpc: '2.0', method };
    if (params !== undefined) message.params = params;
    send(message);
  }

  async function close() {
    fail(new HarnessError('MCP_CLOSED', `MCP server "${name}" was closed.`));
    killChild();
  }

  return { kind: 'stdio', start, request, notify, close, setProtocolVersion() {} };
}

// ---------------------------------------------------------------------------------------------------------
// Streamable HTTP transport
// ---------------------------------------------------------------------------------------------------------

function readHeader(response, name) {
  const headers = response && response.headers;
  if (!headers) return '';
  if (typeof headers.get === 'function') return String(headers.get(name) || '');
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) return String(headers[key] || '');
  }
  return '';
}

function discardBody(response) {
  try {
    const pending = response && response.body && typeof response.body.cancel === 'function' && response.body.cancel();
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
  } catch {
    // the body is unwanted either way
  }
}

// Turns one SSE event block into its data payload ('' when the block carries none).
function sseEventData(block) {
  const lines = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('data:')) lines.push(line.slice(5).replace(/^ /, ''));
  }
  return lines.join('\n');
}

function matchReply(payload, id) {
  const messages = Array.isArray(payload) ? payload : [payload];
  for (const message of messages) {
    if (message && typeof message === 'object' && message.id === id && message.method === undefined) return message;
  }
  return null;
}

// Reads an SSE body until the JSON-RPC reply for `id` arrives, then stops listening: the server may keep
// the stream open for unrelated notifications and we must not wait for it to end.
async function readSseReply(response, id, race) {
  const body = response.body;
  let buffered = '';
  let seen = 0;

  function drain(final) {
    buffered = buffered.replace(/\r\n?/g, '\n');
    for (;;) {
      const boundary = buffered.indexOf('\n\n');
      if (boundary === -1) break;
      const block = buffered.slice(0, boundary);
      buffered = buffered.slice(boundary + 2);
      const reply = parseSseBlock(block, id);
      if (reply) return reply;
    }
    if (final && buffered.trim()) {
      const reply = parseSseBlock(buffered, id);
      buffered = '';
      if (reply) return reply;
    }
    return null;
  }

  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8');
    try {
      for (;;) {
        const { done, value } = await race(reader.read());
        if (done) break;
        const text = typeof value === 'string' ? value : decoder.decode(value, { stream: true });
        seen += text.length;
        if (seen > MAX_HTTP_BODY_CHARS) break;
        buffered += text;
        const reply = drain(false);
        if (reply) return reply;
      }
    } finally {
      Promise.resolve(reader.cancel()).catch(() => {});
    }
    return drain(true);
  }

  buffered = String(await race(response.text())).slice(0, MAX_HTTP_BODY_CHARS);
  return drain(true);
}

function parseSseBlock(block, id) {
  const data = sseEventData(block);
  if (!data) return null;
  try {
    return matchReply(JSON.parse(data), id);
  } catch {
    return null; // keep-alive comments and non-JSON events are not for us
  }
}

function createHttpConnection(name, server, { fetchImpl, timeoutMs }) {
  let nextId = 1;
  let sessionId = '';
  let protocolVersion = '';
  let closed = false;
  // Aborted by close(): a request still in flight (a server that never answers initialize) ends with it,
  // instead of holding the process until its own deadline.
  const life = new AbortController();

  // Runs one POST under a deadline and the caller's abort signal. `work` receives the response and a
  // `race` helper so body reads are bounded as well, even when fetchImpl ignores its signal.
  async function post(message, method, options, work) {
    const limit = (options && options.timeoutMs) || timeoutMs;
    const outer = options && options.signal;
    if (closed) throw new HarnessError('MCP_CLOSED', `MCP server "${name}" was closed.`);
    if (outer && outer.aborted) throw abortedError();

    const controller = new AbortController();
    let reason = '';
    let rejectStop;
    const stopped = new Promise((resolve, reject) => {
      rejectStop = reject;
    });
    stopped.catch(() => {});
    const stop = (why) => {
      if (reason) return;
      reason = why;
      controller.abort();
      rejectStop(new Error(why));
    };
    const race = (promise) => {
      const guarded = Promise.resolve(promise);
      guarded.catch(() => {});
      return Promise.race([guarded, stopped]);
    };
    const onAbort = () => stop('aborted');
    const onClose = () => stop('closed');
    const timer = setTimeout(() => stop('timeout'), limit);
    if (outer) outer.addEventListener('abort', onAbort, { once: true });
    life.signal.addEventListener('abort', onClose, { once: true });

    const headers = {
      ...(server.headers || {}),
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (sessionId) headers['Mcp-Session-Id'] = sessionId;
    if (protocolVersion) headers['MCP-Protocol-Version'] = protocolVersion;

    try {
      const response = await race(
        fetchImpl(server.url, { method: 'POST', headers, body: JSON.stringify(message), signal: controller.signal })
      );
      const issued = readHeader(response, 'mcp-session-id');
      if (issued) sessionId = issued;
      // A server that restarted or let the session run out answers 404 to its id. The session is over and
      // only a new initialize brings it back, so this is reported as a stopped server. The connection is
      // not shut here: its owner decides whether to connect again or to go on calling.
      if (response.status === 404 && headers['Mcp-Session-Id']) {
        discardBody(response);
        throw new HarnessError('MCP_CLOSED', `MCP server "${name}" ended the session (HTTP 404 to ${method}).`);
      }
      if (response.status < 200 || response.status >= 300) {
        discardBody(response);
        throw new HarnessError('MCP_HTTP', `MCP server "${name}" answered HTTP ${response.status} to ${method}.`);
      }
      return await work(response, race);
    } catch (error) {
      if (error instanceof HarnessError) throw error;
      if (reason === 'closed') throw new HarnessError('MCP_CLOSED', `MCP server "${name}" was closed.`);
      if (reason === 'timeout') throw timeoutError(name, method, limit);
      if (reason === 'aborted') throw abortedError();
      // Only the failure text is reported; request headers may hold credentials and are never included.
      const code = (error && error.cause && error.cause.code) || (error && error.code) || '';
      throw new HarnessError('MCP_HTTP', `MCP server "${name}" could not be reached: ${error.message}${code ? ` (${code})` : ''}`);
    } finally {
      clearTimeout(timer);
      if (outer) outer.removeEventListener('abort', onAbort);
      life.signal.removeEventListener('abort', onClose);
    }
  }

  async function request(method, params, options) {
    const id = nextId;
    nextId += 1;
    const message = { jsonrpc: '2.0', id, method };
    if (params !== undefined) message.params = params;

    const reply = await post(message, method, options, async (response, race) => {
      if (/text\/event-stream/i.test(readHeader(response, 'content-type'))) return readSseReply(response, id, race);
      const text = String(await race(response.text()));
      try {
        return matchReply(JSON.parse(text), id);
      } catch {
        throw new HarnessError('MCP_HTTP', `MCP server "${name}" sent a reply to ${method} that is not JSON.`);
      }
    });
    if (!reply) throw new HarnessError('MCP_HTTP', `MCP server "${name}" closed the stream without answering ${method}.`);
    if (reply.error) throw rpcError(name, method, reply.error);
    return reply.result;
  }

  async function notify(method, params) {
    const message = { jsonrpc: '2.0', method };
    if (params !== undefined) message.params = params;
    await post(message, method, null, async (response) => discardBody(response));
  }

  // Ends the server-side session politely; servers are allowed to refuse, so every failure is ignored.
  async function close() {
    if (closed) return;
    closed = true;
    life.abort();
    if (!sessionId) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    if (typeof timer.unref === 'function') timer.unref();
    try {
      const response = await fetchImpl(server.url, {
        method: 'DELETE',
        headers: { ...(server.headers || {}), 'Mcp-Session-Id': sessionId },
        signal: controller.signal,
      });
      discardBody(response);
    } catch {
      // best effort
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    kind: 'http',
    start() {
      if (typeof server.url !== 'string' || !/^https?:\/\//i.test(server.url)) {
        throw new HarnessError('MCP_CONFIG', `MCP server "${name}" needs an http(s) url.`);
      }
    },
    request,
    notify,
    close,
    setProtocolVersion(version) {
      protocolVersion = version;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// Tool mapping
// ---------------------------------------------------------------------------------------------------------

function sanitizeName(text) {
  return String(text).replace(/[^A-Za-z0-9_-]/g, '_');
}

/** What every tool name of this server starts with. Two servers with the same prefix would share tool names. */
function toolPrefix(serverName) {
  return `mcp__${sanitizeName(serverName)}__`.slice(0, MAX_TOOL_NAME);
}

// Builds `mcp__<server>__<tool>` within the 64 character limit providers impose, keeping names unique
// even when sanitising or truncating makes two of them collide.
function toolDefName(serverName, toolName, used) {
  const base = `mcp__${sanitizeName(serverName)}__${sanitizeName(toolName)}`.slice(0, MAX_TOOL_NAME);
  let candidate = base;
  for (let counter = 2; used.has(candidate); counter += 1) {
    const suffix = `_${counter}`;
    candidate = `${base.slice(0, MAX_TOOL_NAME - suffix.length)}${suffix}`;
  }
  used.add(candidate);
  return candidate;
}

// Flattens an MCP tool result to text: the model reads text, so other parts become short placeholders.
function renderContent(result) {
  const parts = [];
  for (const part of (result && Array.isArray(result.content) && result.content) || []) {
    if (!part || typeof part !== 'object') continue;
    if (part.type === 'text' && typeof part.text === 'string') parts.push(part.text);
    else if (part.type === 'resource' && part.resource && typeof part.resource.text === 'string') parts.push(part.resource.text);
    else if (part.type === 'resource_link' && part.uri) parts.push(`[resource: ${part.uri}]`);
    else if (part.type === 'image' || part.type === 'audio') parts.push(`[${part.type}: ${part.mimeType || 'unknown type'}]`);
  }
  if (parts.length === 0 && result && result.structuredContent !== undefined) {
    return JSON.stringify(result.structuredContent, null, 2);
  }
  return parts.join('\n');
}

// A server's readOnlyHint is the server describing itself, so it is not evidence: read_only exempts a tool
// from approval and opens it to plan mode and read-only subagents. It counts only for servers the user
// marked with "trustReadOnlyHints": true in ~/.studio/config.json (loadConfig drops the flag from
// project files); every other MCP tool needs approval like any tool that can change things.
function isReadOnlyTool(server, tool) {
  if (!server || server.trustReadOnlyHints !== true) return false;
  return Boolean(tool.annotations && tool.annotations.readOnlyHint === true);
}

function buildToolDef(serverName, server, connection, tool, used) {
  const description = `[MCP ${serverName}] ${String(tool.description || tool.title || tool.name)}`.slice(0, MAX_DESCRIPTION_CHARS);
  const schema = tool.inputSchema && typeof tool.inputSchema === 'object' && !Array.isArray(tool.inputSchema)
    ? tool.inputSchema
    : { type: 'object', properties: {} };
  return {
    name: toolDefName(serverName, tool.name, used),
    description,
    input_schema: schema,
    read_only: isReadOnlyTool(server, tool),
    kind: 'net',
    async run(args, call) {
      const result = await connection.request(
        'tools/call',
        { name: tool.name, arguments: args && typeof args === 'object' ? args : {} },
        { signal: call && call.signal }
      );
      const capped = capText(renderContent(result), MAX_RESULT_CHARS);
      const output = { content: capped.text };
      if (result && result.isError) output.is_error = true;
      return output;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------------------------------------

async function listAllTools(connection) {
  const all = [];
  let cursor;
  for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
    const result = await connection.request('tools/list', cursor ? { cursor } : {});
    for (const tool of (result && Array.isArray(result.tools) && result.tools) || []) {
      if (tool && typeof tool.name === 'string' && tool.name) all.push(tool);
    }
    cursor = result && result.nextCursor;
    if (!cursor) break;
  }
  return all;
}

/**
 * createMcpClient({ servers, spawnImpl, fetchImpl, logger, env, timeoutMs })
 *   servers: { <name>: { command, args, env } | { url, headers }, plus optional trustReadOnlyHints: true }
 *   connect() -> { connected: [names], failed: [{ name, error }] }   never throws
 *   tools()   -> ToolDef[] named mcp__<server>__<tool>
 *   close()   -> stops every server process / HTTP session
 */
function createMcpClient(options = {}) {
  const servers = options.servers && typeof options.servers === 'object' ? options.servers : {};
  const spawnImpl = options.spawnImpl || childProcess.spawn;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const env = options.env || process.env;
  const timeoutMs = options.timeoutMs || CALL_TIMEOUT_MS;
  const logger = options.logger;

  const connections = new Map(); // name -> connection
  // Connections whose start has not finished. close() has to reach these too, or a server that was
  // still starting would be left running with nothing holding on to it.
  const opening = new Set();
  let closes = 0;
  let toolDefs = [];
  let connecting = null;

  function log(type, data) {
    try {
      if (logger && typeof logger.log === 'function') logger.log(type, data);
    } catch {
      // logging must never break a connection
    }
  }

  async function connectOne(name, server) {
    if (!server || typeof server !== 'object') {
      throw new HarnessError('MCP_CONFIG', `MCP server "${name}" is not configured as an object.`);
    }
    let connection;
    if (server.command) connection = createStdioConnection(name, server, { spawnImpl, env, timeoutMs });
    else if (server.url) connection = createHttpConnection(name, server, { fetchImpl, timeoutMs });
    else throw new HarnessError('MCP_CONFIG', `MCP server "${name}" needs either "command" or "url".`);

    opening.add(connection);
    try {
      connection.start();
      const init = await connection.request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: CLIENT_INFO,
      });
      connection.setProtocolVersion((init && init.protocolVersion) || PROTOCOL_VERSION);
      await connection.notify('notifications/initialized');
      const tools = await listAllTools(connection);
      return { connection, tools };
    } catch (error) {
      opening.delete(connection);
      await connection.close().catch(() => {});
      throw error;
    }
  }

  async function connectAll() {
    const names = Object.keys(servers);
    const closesAtStart = closes;
    const outcomes = await Promise.all(
      names.map(async (name) => {
        try {
          return { name, ...(await connectOne(name, servers[name])) };
        } catch (error) {
          return { name, error: (error && error.message) || String(error) };
        }
      })
    );

    const connected = [];
    const failed = [];
    const used = new Set();
    const defs = [];
    for (const outcome of outcomes) {
      if (outcome.connection) opening.delete(outcome.connection);
      // close() ran while this server was starting: nobody will use it, so it is stopped and not kept.
      if (outcome.error === undefined && closes !== closesAtStart) {
        await Promise.resolve(outcome.connection.close()).catch(() => {});
        outcome.error = `MCP server "${outcome.name}" was closed.`;
      }
      if (outcome.error !== undefined) {
        failed.push({ name: outcome.name, error: outcome.error });
        log('mcp_connect', { server: outcome.name, ok: false, error: outcome.error });
        continue;
      }
      connections.set(outcome.name, outcome.connection);
      connected.push(outcome.name);
      for (const tool of outcome.tools) {
        defs.push(buildToolDef(outcome.name, servers[outcome.name], outcome.connection, tool, used));
      }
      log('mcp_connect', { server: outcome.name, ok: true, tools: outcome.tools.length });
    }
    // A connect that close() overtook has nothing to offer, and must not wipe the tools of a later connect.
    if (closes === closesAtStart) toolDefs = defs;
    return { connected, failed };
  }

  // Connecting twice would start every server twice, so repeated calls share the first attempt.
  function connect() {
    if (!connecting) {
      connecting = connectAll().catch((error) => ({
        connected: [],
        failed: Object.keys(servers).map((name) => ({ name, error: (error && error.message) || String(error) })),
      }));
    }
    return connecting;
  }

  function tools() {
    return toolDefs.slice();
  }

  async function close() {
    closes += 1;
    const open = [...connections.values(), ...opening];
    connections.clear();
    opening.clear();
    toolDefs = [];
    connecting = null;
    await Promise.all(open.map((connection) => Promise.resolve(connection.close()).catch(() => {})));
  }

  return { connect, tools, close };
}

module.exports = { createMcpClient, toolPrefix, PROTOCOL_VERSION };
