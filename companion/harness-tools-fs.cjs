'use strict';

// File tools for the Studio harness: read, write, edit, list, glob, grep and image reading.
// Everything goes through ctx.transport, so the same tools work locally and on the VPS.
//
// This file is also the entry point of its own worker thread (see createMatchWorker): patterns
// written by a model are matched there, so a pathological one can be stopped.

const { isUtf8 } = require('node:buffer');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

const { HarnessError, sha256, unifiedDiff } = require('./harness-util.cjs');
const { quote } = require('./harness-transport.cjs');

const MAX_READ_LINES = 2000;
const MAX_LINE_CHARS = 2000;
const MAX_READ_CHARS = 60000;
const BINARY_SNIFF_BYTES = 8192;
const MAX_GLOB_MATCHES = 500;
const MAX_GREP_FILE_BYTES = 2 * 1024 * 1024;
const DEFAULT_GREP_MATCHES = 200;
const MAX_GREP_MATCHES = 1000;
const MAX_GREP_LINE_CHARS = 400;
const MAX_GREP_CONTEXT = 10;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
// One search (walking, reading and matching together) may take this long before it is stopped.
const SEARCH_TIMEOUT_MS = 60000;

/** A NUL byte near the start is the cheapest reliable "this is not text" signal. */
function isBinary(buffer) {
  const end = Math.min(buffer.length, BINARY_SNIFF_BYTES);
  for (let i = 0; i < end; i += 1) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

/** Split into lines the way an editor numbers them: a final newline does not add an empty line. */
function splitLines(text) {
  if (text === '') return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
}

function countLines(text) {
  return splitLines(text).length;
}

/** Paths in results are relative to the session cwd when inside it, so they can be passed straight back. */
function displayPath(transport, absolute) {
  const cwd = transport.cwd;
  if (cwd && absolute === cwd) return '.';
  const prefix = cwd && cwd.endsWith('/') ? cwd : `${cwd}/`;
  if (cwd && absolute.startsWith(prefix)) return absolute.slice(prefix.length);
  return absolute;
}

function joinPath(root, relative) {
  if (!relative) return root;
  return root.endsWith('/') ? `${root}${relative}` : `${root}/${relative}`;
}

function requireString(value, name, tool) {
  if (typeof value !== 'string' || value === '') {
    throw new HarnessError('BAD_ARGS', `${tool} needs a non-empty string "${name}".`);
  }
  return value;
}

function throwIfAborted(call) {
  if (call && call.signal && call.signal.aborted) {
    throw new HarnessError('ABORTED', 'Interrupted.');
  }
}

// ---------------------------------------------------------------------------------------------
// glob
// ---------------------------------------------------------------------------------------------

const MAX_GLOB_CHARS = 1000;

function notSlash(char) {
  return char !== '/';
}

function anyChar() {
  return true;
}

function isSlash(char) {
  return char === '/';
}

/** A `[...]` class as a one-character test. `[!ab]` and `[^ab]` negate. */
function globClassTest(body) {
  let source = body.replace(/\\/g, '\\\\').replace(/^\]/, '\\]');
  if (source.startsWith('!')) source = `^${source.slice(1)}`;
  const regex = new RegExp(`^[${source}]$`); // one character against one class: nothing to backtrack
  return (char) => regex.test(char);
}

/**
 * Parse a glob into a list of items:
 *   { type: 'one', test }   exactly one character passing `test` (a literal, `?` or a class)
 *   { type: 'star' }        `*`   any run of characters inside one path segment
 *   { type: 'globstar' }    `**`  any run of characters, "/" included
 *   { type: 'dirs' }        `**` followed by "/": zero or more whole directories
 *   { type: 'alt', branches }  `{a,b}`: one of several item lists
 */
function parseGlob(source) {
  let index = 0;

  function parseList(insideBraces) {
    const branches = [[]];
    let items = branches[0];
    while (index < source.length) {
      const char = source[index];
      if (insideBraces && char === '}') {
        index += 1;
        return branches;
      }
      if (insideBraces && char === ',') {
        items = [];
        branches.push(items);
        index += 1;
      } else if (char === '{') {
        index += 1;
        items.push({ type: 'alt', branches: parseList(true) });
      } else if (char === '*' && source[index + 1] === '*') {
        const wholeDirectories = source[index + 2] === '/';
        items.push({ type: wholeDirectories ? 'dirs' : 'globstar' });
        index += wholeDirectories ? 3 : 2;
      } else if (char === '*') {
        items.push({ type: 'star' });
        index += 1;
      } else if (char === '?') {
        items.push({ type: 'one', test: notSlash });
        index += 1;
      } else if (char === '[' && source.indexOf(']', index + 2) >= 0) {
        const close = source.indexOf(']', index + 2);
        items.push({ type: 'one', test: globClassTest(source.slice(index + 1, close)) });
        index = close + 1;
      } else {
        // A backslash makes the next character literal; everything else is literal already.
        const escaped = char === '\\' && index + 1 < source.length;
        const literal = escaped ? source[index + 1] : char;
        items.push({ type: 'one', test: (candidate) => candidate === literal });
        index += escaped ? 2 : 1;
      }
    }
    return branches; // an unbalanced "{" simply ends with the pattern
  }

  return parseList(false)[0];
}

/**
 * Compile a glob into a matcher over "/"-separated relative paths.
 * `*` and `?` stay inside one path segment, `**` crosses segments, `{a,b}` alternates.
 *
 * The pattern comes from a model, so it is NOT turned into a backtracking RegExp (where
 * "*a*a*a*a*b" takes exponential time on a name full of "a"). It becomes a small state
 * machine that is advanced one character at a time while tracking every state it could be in:
 * the work is at most (path length x pattern length), whatever the pattern.
 */
function compileGlob(pattern) {
  const source = String(pattern);
  if (source.length > MAX_GLOB_CHARS) {
    throw new HarnessError('BAD_PATTERN', `The glob is ${source.length} characters long; the limit is ${MAX_GLOB_CHARS}.`);
  }
  // A state either consumes one character ({ test, out }), branches without consuming ({ split }),
  // or is the single accepting state.
  const states = [];
  const add = (state) => states.push(state) - 1;
  const accept = add({ accept: true });

  /** Zero or more characters passing `test`, then `next`. */
  function repeat(test, next) {
    const branch = add({ split: [next, next] });
    states[branch].split = [add({ test, out: branch }), next];
    return branch;
  }

  function buildItem(item, next) {
    if (item.type === 'one') return add({ test: item.test, out: next });
    if (item.type === 'star') return repeat(notSlash, next);
    if (item.type === 'globstar') return repeat(anyChar, next);
    if (item.type === 'dirs') {
      // Either no directory at all, or anything that ends with "/".
      return add({ split: [repeat(anyChar, add({ test: isSlash, out: next })), next] });
    }
    return item.branches
      .map((branch) => buildList(branch, next))
      .reduce((others, start) => add({ split: [start, others] }));
  }

  function buildList(items, next) {
    let target = next;
    for (let i = items.length - 1; i >= 0; i -= 1) target = buildItem(items[i], target);
    return target;
  }

  const start = buildList(parseGlob(source), accept);
  const seenAt = new Array(states.length).fill(0);
  let step = 0;

  /** Add a state to `list`, following branches, once per step. */
  function reach(list, first) {
    const stack = [first];
    while (stack.length > 0) {
      const id = stack.pop();
      if (seenAt[id] === step) continue;
      seenAt[id] = step;
      if (states[id].split) stack.push(states[id].split[1], states[id].split[0]);
      else list.push(id);
    }
  }

  function test(subject) {
    const text = String(subject);
    step += 1;
    let current = [];
    reach(current, start);
    for (let i = 0; i < text.length && current.length > 0; i += 1) {
      step += 1;
      const next = [];
      for (const id of current) {
        const state = states[id];
        if (state.test && state.test(text[i])) reach(next, state.out);
      }
      current = next;
    }
    return current.includes(accept);
  }

  return { test };
}

/**
 * A pattern without "/" (e.g. "*.js") matches the file NAME at any depth, which is what people
 * mean by it; a pattern with "/" matches the whole relative path.
 */
function createGlobMatcher(pattern) {
  const cleaned = String(pattern).replace(/^\.\//, '');
  let compiled;
  try {
    compiled = compileGlob(cleaned);
  } catch (error) {
    if (error instanceof HarnessError) throw error;
    throw new HarnessError('BAD_PATTERN', `Invalid glob "${pattern}": ${error.message}`);
  }
  const nameOnly = !cleaned.includes('/');
  return function matches(relative) {
    const subject = nameOnly ? relative.slice(relative.lastIndexOf('/') + 1) : relative;
    return compiled.test(subject);
  };
}

// ---------------------------------------------------------------------------------------------
// Matching off the main thread
// ---------------------------------------------------------------------------------------------

/** What the worker thread can be asked to do. Both only compute; neither touches the disk. */
const MATCH_TASKS = {
  /** The paths that match a glob. */
  glob({ pattern, paths }) {
    return paths.filter(createGlobMatcher(pattern));
  },
  /** Indexes of the lines of `text` that match a regular expression, at most `limit` of them. */
  grep({ source, flags, text, limit }) {
    const regex = new RegExp(source, flags);
    const lines = text.split('\n');
    const hits = [];
    for (let i = 0; i < lines.length && hits.length < limit; i += 1) {
      if (regex.test(lines[i])) hits.push(i);
    }
    return hits;
  },
};

/** Worker-thread side: answer each request with its id. */
function serveMatchRequests(port) {
  port.on('message', (request) => {
    try {
      port.postMessage({ id: request.id, result: MATCH_TASKS[request.task](request.payload) });
    } catch (error) {
      port.postMessage({ id: request.id, error: { code: error.code || 'EIO', message: String(error.message || error) } });
    }
  });
}

/**
 * A worker thread for running model-supplied patterns against file names and file contents.
 * A regular expression from a model can take hours on the wrong line, and JavaScript cannot
 * interrupt one on the thread it runs on. On a worker thread it can be ended: by the caller's
 * abort signal, or when `timeoutMs` (counted from creation) runs out. Always call close().
 */
function createMatchWorker({ signal, timeoutMs = SEARCH_TIMEOUT_MS } = {}) {
  const worker = new Worker(__filename, { workerData: { studioMatchWorker: true } });
  const pending = new Map();
  let lastId = 0;
  let stoppedBy = null;

  function stop(error) {
    if (stoppedBy) return;
    stoppedBy = error;
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
    for (const request of pending.values()) request.reject(error);
    pending.clear();
    worker.terminate().catch(() => {});
  }

  function onAbort() {
    stop(new HarnessError('ABORTED', 'Interrupted.'));
  }

  const timer = setTimeout(() => {
    stop(new HarnessError('ETIMEDOUT', 'The search took too long and was stopped. Use a simpler pattern or a narrower path.'));
  }, Number(timeoutMs) > 0 ? Number(timeoutMs) : SEARCH_TIMEOUT_MS);

  worker.on('message', (reply) => {
    const request = pending.get(reply.id);
    if (!request) return;
    pending.delete(reply.id);
    if (reply.error) request.reject(new HarnessError(reply.error.code, reply.error.message));
    else request.resolve(reply.result);
  });
  worker.on('error', (error) => stop(new HarnessError('EIO', `The search worker failed: ${error.message}`)));
  worker.on('exit', () => stop(new HarnessError('EIO', 'The search worker stopped unexpectedly.')));
  if (signal && signal.aborted) onAbort();
  else if (signal) signal.addEventListener('abort', onAbort, { once: true });

  function run(task, payload) {
    if (stoppedBy) return Promise.reject(stoppedBy);
    return new Promise((resolve, reject) => {
      lastId += 1;
      pending.set(lastId, { resolve, reject });
      worker.postMessage({ id: lastId, task, payload });
    });
  }

  function close() {
    stop(new HarnessError('EIO', 'The search worker was closed.'));
  }

  return { run, close };
}

/** Settle with ABORTED as soon as the call's signal fires, even if `promise` never settles. */
function raceAbort(promise, call) {
  const signal = call && call.signal;
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new HarnessError('ABORTED', 'Interrupted.'));
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** Wrap a read-only tool so an interrupt always ends the call. */
function abortable(run) {
  return function runAbortable(args, call) {
    try {
      throwIfAborted(call);
    } catch (error) {
      return Promise.reject(error);
    }
    return raceAbort(run(args, call), call);
  };
}

// ---------------------------------------------------------------------------------------------
// edit_file helpers
// ---------------------------------------------------------------------------------------------

function normaliseEdits(args) {
  let edits = args.edits;
  if (edits === undefined && (args.old_string !== undefined || args.new_string !== undefined)) {
    edits = [{ old_string: args.old_string, new_string: args.new_string, replace_all: args.replace_all }];
  }
  if (!Array.isArray(edits) || edits.length === 0) {
    throw new HarnessError('BAD_ARGS', 'edit_file needs "edits": a non-empty array of { old_string, new_string, replace_all? }.');
  }
  edits.forEach((edit, index) => {
    if (!edit || typeof edit.old_string !== 'string' || typeof edit.new_string !== 'string') {
      throw new HarnessError('BAD_ARGS', `Edit ${index} must have string "old_string" and "new_string".`);
    }
    if (edit.old_string === '') {
      throw new HarnessError('BAD_ARGS', `Edit ${index} has an empty old_string. Give the exact text to replace, or use write_file to create a file.`);
    }
  });
  return edits;
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function findOccurrences(text, needle) {
  const positions = [];
  let from = 0;
  while (true) {
    const at = text.indexOf(needle, from);
    if (at < 0) break;
    positions.push(at);
    from = at + needle.length;
  }
  return positions;
}

/** Best-effort hint for a failed match: the file line sharing the most words with the first wanted line. */
function closestLine(text, wanted) {
  const firstWanted = wanted.split('\n').map((line) => line.trim()).find((line) => line !== '');
  if (!firstWanted) return null;
  const wantedTokens = new Set(firstWanted.split(/[^A-Za-z0-9_]+/).filter(Boolean));
  if (wantedTokens.size === 0) return null;
  const lines = text.split('\n');
  let best = null;
  let bestScore = 0;
  for (let i = 0; i < lines.length && i < 20000; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed === '') continue;
    if (trimmed === firstWanted) return { line: i + 1, text: lines[i].replace(/\r$/, ''), whitespaceOnly: true };
    let score = 0;
    for (const token of new Set(trimmed.split(/[^A-Za-z0-9_]+/).filter(Boolean))) {
      if (wantedTokens.has(token)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = { line: i + 1, text: lines[i].replace(/\r$/, ''), whitespaceOnly: false };
    }
  }
  // One shared word in a long line is noise, not a hint.
  return bestScore * 2 >= wantedTokens.size ? best : null;
}

/** The line ending most lines of the text use: "\r\n" for a Windows-style file, otherwise "\n". */
function dominantEol(text) {
  let crlf = 0;
  let lf = 0;
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) {
    if (at > 0 && text.charCodeAt(at - 1) === 13) crlf += 1;
    else lf += 1;
  }
  return crlf > lf ? '\r\n' : '\n';
}

function toCrlf(text) {
  return text.replace(/\r?\n/g, '\r\n');
}

/**
 * read_file shows lines without their "\r", so a model working on a CRLF file writes "\n".
 * When neither string of an edit mentions "\r", both are given the file's line endings, so the
 * text matches and what is written keeps the file consistent. If the text only matches as it
 * was given (a stretch of bare "\n" lines in a mostly CRLF file), it is used as given.
 */
function adaptEditToEol(text, edit, eol) {
  if (eol !== '\r\n' || edit.old_string.includes('\r') || edit.new_string.includes('\r')) return edit;
  const adapted = { ...edit, old_string: toCrlf(edit.old_string), new_string: toCrlf(edit.new_string) };
  return text.includes(adapted.old_string) ? adapted : edit;
}

/**
 * Apply edits in order to in-memory text. Throws before returning anything if any edit fails.
 * `options.eol` is the file's line-ending style (see dominantEol); the default leaves the edits as given.
 */
function applyEdits(original, edits, options = {}) {
  let text = original;
  let replacements = 0;
  edits.forEach((given, index) => {
    if (given.old_string === given.new_string) {
      throw new HarnessError('NO_CHANGE', `Edit ${index}: old_string and new_string are identical, so nothing would change. Nothing was written.`);
    }
    const edit = adaptEditToEol(text, given, options.eol);
    const positions = findOccurrences(text, edit.old_string);
    if (positions.length === 0) {
      const hint = closestLine(text, edit.old_string);
      let message = `Edit ${index}: old_string was not found in the file. Nothing was written. `
        + 'Re-read the file and copy the text exactly, including indentation.';
      if (hint) {
        message += hint.whitespaceOnly
          ? ` Line ${hint.line} has the same text with different whitespace: ${JSON.stringify(hint.text.slice(0, 200))}`
          : ` The closest text is on line ${hint.line}: ${JSON.stringify(hint.text.slice(0, 200))}`;
      }
      if (index > 0) message += ' (Edits apply in order; an earlier edit may have changed this text.)';
      throw new HarnessError('NO_MATCH', message);
    }
    if (positions.length > 1 && !edit.replace_all) {
      const lines = positions.slice(0, 20).map((position) => lineNumberAt(text, position));
      throw new HarnessError(
        'NOT_UNIQUE',
        `Edit ${index}: old_string matches ${positions.length} times (lines ${lines.join(', ')}${positions.length > 20 ? ', ...' : ''}). `
        + 'Nothing was written. Add surrounding context to make it unique, or set replace_all: true.',
      );
    }
    text = edit.replace_all
      ? text.split(edit.old_string).join(edit.new_string)
      : text.slice(0, positions[0]) + edit.new_string + text.slice(positions[0] + edit.old_string.length);
    replacements += edit.replace_all ? positions.length : 1;
  });
  if (text === original) {
    throw new HarnessError('NO_CHANGE', 'The edits cancel each other out; the file would be unchanged. Nothing was written.');
  }
  return { text, replacements };
}

// ---------------------------------------------------------------------------------------------
// grep helpers
// ---------------------------------------------------------------------------------------------

function capGrepLine(text) {
  const clean = text.endsWith('\r') ? text.slice(0, -1) : text;
  return clean.length > MAX_GREP_LINE_CHARS ? `${clean.slice(0, MAX_GREP_LINE_CHARS)}...` : clean;
}

/**
 * Rewrite the JS-only shorthands the remote `grep -E` does not know.
 * Lookarounds have no ERE equivalent, so they are refused with advice instead of silently missing.
 */
function toExtendedRegex(pattern) {
  if (/\(\?<?[=!]/.test(pattern)) {
    throw new HarnessError('BAD_PATTERN', 'Lookahead/lookbehind is not supported when searching the remote host. Rewrite the pattern without (?=...), (?!...), (?<=...) or (?<!...).');
  }
  const outside = { d: '[0-9]', D: '[^0-9]' };
  const inside = { d: '0-9', w: '[:alnum:]_', s: '[:space:]' };
  let out = '';
  let inBracket = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    const next = pattern[i + 1];
    if (char === '\\' && next !== undefined) {
      if (inBracket && inside[next]) out += inside[next];
      else if (inBracket && /[^A-Za-z0-9\]]/.test(next)) out += next; // POSIX brackets take punctuation literally
      else if (!inBracket && outside[next]) out += outside[next];
      else out += char + next;
      i += 1;
    } else if (!inBracket && char === '(' && next === '?' && pattern[i + 2] === ':') {
      out += '(';
      i += 2;
    } else {
      if (char === '[' && !inBracket) inBracket = true;
      else if (char === ']' && inBracket) inBracket = false;
      out += char;
    }
  }
  return out;
}

/** Attach context lines to a match from a line-number -> text lookup. */
function withContext(match, lineText, context) {
  if (context <= 0) return match;
  const before = [];
  const after = [];
  for (let n = match.line - context; n < match.line; n += 1) {
    if (lineText(n) !== undefined) before.push(capGrepLine(lineText(n)));
  }
  for (let n = match.line + 1; n <= match.line + context; n += 1) {
    if (lineText(n) !== undefined) after.push(capGrepLine(lineText(n)));
  }
  return { ...match, before, after };
}

// ---------------------------------------------------------------------------------------------
// read_image helpers
// ---------------------------------------------------------------------------------------------

/** Trust the bytes, not the extension: a renamed file must not reach the model with a wrong type. */
function sniffImageType(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 6 && /^GIF8[79]a$/.test(buffer.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('latin1') === 'RIFF'
    && buffer.subarray(8, 12).toString('latin1') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Tool factory
// ---------------------------------------------------------------------------------------------

function tools(ctx) {
  const transport = ctx.transport;

  function resolvePath(value) {
    return transport.resolve(value === undefined || value === null || value === '' ? '.' : value);
  }

  async function readText(file, call) {
    const buffer = await transport.readFile(file, { signal: call && call.signal });
    if (isBinary(buffer)) {
      throw new HarnessError('BINARY', `${file} is a binary file and cannot be read or edited as text. Use read_image for images or shell tools (file, xxd) to inspect it.`);
    }
    return { buffer, text: buffer.toString('utf8') };
  }

  // ---- read_file ----

  async function readFileTool(args, call) {
    const file = resolvePath(requireString(args.path, 'path', 'read_file'));
    const { buffer, text } = await readText(file, call);
    const lines = splitLines(text);
    const total = lines.length;
    const hash = sha256(buffer);
    const hasRange = args.start_line !== undefined || args.end_line !== undefined;

    if (!hasRange && total > MAX_READ_LINES) {
      throw new HarnessError(
        'RANGE_REQUIRED',
        `${file} has ${total} lines (total_lines: ${total}), over the ${MAX_READ_LINES}-line limit for a whole-file read. `
        + 'Pass start_line and end_line (at most 2000 lines per call), or use grep to find the part you need.',
      );
    }

    const start = args.start_line === undefined ? 1 : Number(args.start_line);
    let end = args.end_line === undefined ? total : Number(args.end_line);
    const emptyFile = total === 0 && start === 1;
    if (!emptyFile && (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || start > total || end < start)) {
      throw new HarnessError('BAD_RANGE', `Invalid line range ${args.start_line}-${args.end_line} for ${file}, which has ${total} lines. Lines are 1-based and start_line must not exceed end_line.`);
    }
    const notes = [];
    end = Math.min(end, total);
    if (end - start + 1 > MAX_READ_LINES) {
      end = start + MAX_READ_LINES - 1;
      notes.push(`Range limited to ${MAX_READ_LINES} lines.`);
    }

    if (ctx.fileCache && ctx.fileCache.seen(file, hash, start, end)) {
      return {
        path: file,
        unchanged: true,
        sha256: hash,
        note: `Lines ${start}-${end} are unchanged since you last read them; the earlier output in this conversation is still accurate.`,
      };
    }

    let content = '';
    let lastLine = start - 1;
    let cutLines = 0;
    for (let n = start; n <= end; n += 1) {
      let line = lines[n - 1];
      if (line.length > MAX_LINE_CHARS) {
        line = `${line.slice(0, MAX_LINE_CHARS)}...[line truncated ${line.length - MAX_LINE_CHARS} chars]`;
        cutLines += 1;
      }
      const piece = `${n}\t${line}\n`;
      if (content.length + piece.length > MAX_READ_CHARS && n > start) {
        notes.push(`Output limited to ${MAX_READ_CHARS} chars.`);
        break;
      }
      content += piece;
      lastLine = n;
    }
    if (cutLines > 0) notes.push(`${cutLines} long line(s) were cut at ${MAX_LINE_CHARS} chars.`);
    if (lastLine < total && notes.length > 0) notes.push(`Continue with start_line ${lastLine + 1}.`);

    if (ctx.fileCache) ctx.fileCache.record(file, hash, start, lastLine);
    const result = {
      path: file,
      start_line: start,
      end_line: lastLine,
      total_lines: total,
      content,
      sha256: hash,
      truncated: notes.length > 0,
    };
    if (notes.length > 0) result.note = notes.join(' ');
    return result;
  }

  // ---- write_file ----

  /** Existing text of a file about to be replaced: null when absent, flagged when it is not text. */
  async function existingFile(file) {
    const info = await transport.stat(file);
    if (!info) return { exists: false, text: '', binary: false };
    if (info.type !== 'file') {
      throw new HarnessError('EISDIR', `${file} is not a regular file (it is a ${info.type}). Choose a file path.`);
    }
    const buffer = await transport.readFile(file);
    const binary = isBinary(buffer);
    return { exists: true, text: binary ? '' : buffer.toString('utf8'), binary };
  }

  function checkWriteArgs(args) {
    requireString(args.path, 'path', 'write_file');
    if (typeof args.content !== 'string') {
      throw new HarnessError('BAD_ARGS', 'write_file needs "content" as a string (use "" for an empty file).');
    }
  }

  async function writeFileTool(args, call) {
    throwIfAborted(call);
    checkWriteArgs(args);
    const file = resolvePath(args.path);
    const info = await raceAbort(transport.stat(file), call);
    if (info && info.type !== 'file') {
      throw new HarnessError('EISDIR', `${file} is not a regular file (it is a ${info.type}). Choose a file path.`);
    }
    // Past this point the write is not raced against the signal: it either happens whole or not at all.
    throwIfAborted(call);
    if (ctx.checkpoint) await ctx.checkpoint.before(file);
    await transport.writeFile(file, args.content);
    if (ctx.fileCache) ctx.fileCache.invalidate(file);
    return {
      path: file,
      bytes: Buffer.byteLength(args.content, 'utf8'),
      lines: countLines(args.content),
      created: !info,
      sha256: sha256(args.content),
    };
  }

  async function writeFilePreview(args) {
    try {
      checkWriteArgs(args);
      const file = resolvePath(args.path);
      const existing = await existingFile(file);
      const lines = countLines(args.content);
      if (!existing.exists) {
        return {
          summary: `Create ${file} (new file, ${lines} lines)`,
          diff: `new file\n${unifiedDiff('', args.content, file)}`,
        };
      }
      if (existing.binary) {
        return { summary: `Overwrite binary file ${file} with ${lines} lines of text`, diff: '(existing file is binary; no diff)' };
      }
      const diff = unifiedDiff(existing.text, args.content, file);
      return { summary: diff ? `Overwrite ${file} (${lines} lines)` : `Rewrite ${file} with identical content`, diff };
    } catch (error) {
      // A preview must never break the approval prompt; the real call reports the error.
      return { summary: `write_file will fail: ${error.message}`, diff: '' };
    }
  }

  // ---- edit_file ----

  async function planEdit(args, call) {
    const file = resolvePath(requireString(args.path, 'path', 'edit_file'));
    const edits = normaliseEdits(args);
    const { buffer, text } = await readText(file, call);
    if (!isUtf8(buffer)) {
      // Decoding and re-encoding would turn every non-ASCII byte of the file into U+FFFD.
      throw new HarnessError('NOT_UTF8', `${file} is not valid UTF-8 text (it may be Latin-1, Windows-1252 or another legacy encoding), so editing it here would corrupt its non-ASCII characters. Nothing was written. Convert it to UTF-8 first (for example with iconv), or change it with a shell tool such as sed.`);
    }
    const applied = applyEdits(text, edits, { eol: dominantEol(text) });
    // beforeSha256 is of the bytes on disk, so a caller can tell later whether the file is still the one planned for.
    return { file, edits, before: text, beforeSha256: sha256(buffer), after: applied.text, replacements: applied.replacements };
  }

  /**
   * Write what planEdit worked out and report it. Split from the planning so that a caller which
   * showed a plan to somebody first (the paired companion's approval card) writes exactly that plan.
   */
  async function applyEditPlan(plan) {
    if (ctx.checkpoint) await ctx.checkpoint.before(plan.file);
    await transport.writeFile(plan.file, plan.after);
    if (ctx.fileCache) ctx.fileCache.invalidate(plan.file);
    return {
      path: plan.file,
      edits_applied: plan.edits.length,
      replacements: plan.replacements,
      sha256: sha256(plan.after),
      diff: unifiedDiff(plan.before, plan.after, plan.file),
    };
  }

  async function editFileTool(args, call) {
    throwIfAborted(call);
    // Everything that can fail happens in planEdit, before the checkpoint and the write.
    const plan = await raceAbort(planEdit(args, call), call);
    // Past this point the write is not raced against the signal: it either happens whole or not at all.
    throwIfAborted(call);
    return applyEditPlan(plan);
  }

  async function editFilePreview(args) {
    try {
      const plan = await planEdit(args);
      return {
        summary: `Edit ${plan.file} (${plan.edits.length} edit(s), ${plan.replacements} replacement(s))`,
        diff: unifiedDiff(plan.before, plan.after, plan.file),
      };
    } catch (error) {
      return { summary: `edit_file will fail: ${error.message}`, diff: '' };
    }
  }

  // ---- list_dir ----

  async function listDirTool(args) {
    const dir = resolvePath(args.path);
    const entries = await transport.listDir(dir);
    return {
      path: dir,
      entries: entries.map((entry) => ({ name: entry.name, type: entry.type, size: entry.size })),
      truncated: Boolean(entries.truncated),
    };
  }

  // ---- glob ----

  function matchWorkerFor(call) {
    return createMatchWorker({ signal: call && call.signal, timeoutMs: ctx.searchTimeoutMs });
  }

  async function globTool(args, call) {
    const pattern = requireString(args.pattern, 'pattern', 'glob');
    createGlobMatcher(pattern); // reject a bad pattern before walking anything
    const root = resolvePath(args.path);
    const files = await transport.walk(root, { signal: call && call.signal });
    const worker = matchWorkerFor(call);
    let matched;
    try {
      matched = await worker.run('glob', { pattern, paths: [...files] });
    } finally {
      worker.close();
    }
    matched.sort();
    return {
      matches: matched.slice(0, MAX_GLOB_MATCHES).map((relative) => displayPath(transport, joinPath(root, relative))),
      truncated: matched.length > MAX_GLOB_MATCHES || Boolean(files.truncated),
    };
  }

  // ---- grep ----

  function grepOptions(args) {
    const pattern = requireString(args.pattern, 'pattern', 'grep');
    const flags = args.ignore_case ? 'i' : '';
    try {
      new RegExp(pattern, flags); // compiling is cheap; only MATCHING is left to the worker
    } catch (error) {
      throw new HarnessError('BAD_PATTERN', `Invalid regular expression: ${error.message}. Escape special characters such as ( [ { with a backslash.`);
    }
    const context = Math.max(0, Math.min(MAX_GREP_CONTEXT, Math.floor(Number(args.context) || 0)));
    const requested = Math.floor(Number(args.max_results) || DEFAULT_GREP_MATCHES);
    const max = Math.max(1, Math.min(MAX_GREP_MATCHES, requested));
    const matcher = args.glob ? createGlobMatcher(args.glob) : null;
    return { pattern, flags, context, max, glob: args.glob || null, matcher };
  }

  /** The text of a file worth searching, or null for anything that is not a small text file. */
  async function searchableText(file, call) {
    try {
      const info = await transport.stat(file);
      if (!info || info.type !== 'file' || info.size > MAX_GREP_FILE_BYTES) return null;
      const buffer = await transport.readFile(file, { signal: call && call.signal });
      return isBinary(buffer) ? null : buffer.toString('utf8');
    } catch (_) {
      return null; // unreadable file: searching the rest is more useful than failing
    }
  }

  /**
   * Portable path: walk the tree and test every line with the JS RegExp.
   * Files are read here; the pattern (and the glob filter) run on the worker thread.
   */
  async function grepByReading(root, rootType, options, call) {
    let candidates = rootType === 'file' ? [''] : await transport.walk(root, { signal: call && call.signal });
    const matches = [];
    let filesMatched = 0;
    let truncated = Boolean(candidates.truncated);

    const worker = matchWorkerFor(call);
    try {
      if (options.glob && rootType !== 'file') {
        candidates = await worker.run('glob', { pattern: options.glob, paths: [...candidates] });
      }
      for (const relative of candidates) {
        throwIfAborted(call);
        const file = joinPath(root, relative);
        const text = await searchableText(file, call);
        if (text === null) continue;

        const room = options.max - matches.length;
        // Asking for one more than fits tells us whether the result is complete.
        const hits = await worker.run('grep', { source: options.pattern, flags: options.flags, text, limit: room + 1 });
        if (hits.length === 0) continue;
        const lines = text.split('\n');
        for (const index of hits.slice(0, room)) {
          const match = { file: displayPath(transport, file), line: index + 1, text: capGrepLine(lines[index]) };
          matches.push(withContext(match, (n) => lines[n - 1], options.context));
        }
        if (room > 0) filesMatched += 1;
        if (hits.length > room) {
          truncated = true;
          break;
        }
      }
    } finally {
      worker.close();
    }
    return { matches, files_matched: filesMatched, truncated };
  }

  /** Remote path: one `find ... -exec grep` instead of one ssh round trip per file. */
  async function grepOverSsh(root, options, args, call) {
    const flags = ['-nIE', '-Z', '-H'];
    if (args.ignore_case) flags.push('-i');
    if (options.context > 0) flags.push('-C', String(options.context));
    // `root` comes from transport.resolve, so it can never be read as an option or a find operator.
    // -H: search a symlinked directory named as the root, as the local search does.
    const command = `find -H ${quote(root)} \\( -name .git -o -name node_modules \\) -prune -o -type f -size -2049k `
      + `-exec grep ${flags.join(' ')} -e ${quote(toExtendedRegex(options.pattern))} -- {} +`;
    const result = await transport.exec(command, { cap: 2000000, signal: call && call.signal, timeoutMs: 60000 });
    if (result.interrupted) throw new HarnessError('ABORTED', 'Interrupted.');
    if (result.exit_code === 255) throw new HarnessError('SSH_FAILED', `ssh failed while searching: ${String(result.stderr).trim()}`);
    if (result.timed_out && !result.stdout) {
      throw new HarnessError('ETIMEDOUT', 'The search on the server took too long and was stopped before it found anything. Use a simpler pattern or a narrower path.');
    }
    if (!result.stdout && /^grep: /m.test(result.stderr) && !/No such file|Permission denied/i.test(result.stderr)) {
      throw new HarnessError('BAD_PATTERN', `The remote grep rejected the pattern: ${String(result.stderr).trim().split('\n')[0]}`);
    }

    // With -Z every real line is "<file>\0<line><:|-><text>"; group separators ("--") have no NUL.
    const rawLines = result.stdout.split('\n');
    if (result.truncated) rawLines.splice(-2); // the truncation note and the possibly cut line before it
    else if (result.timed_out) rawLines.pop(); // the line the timeout may have cut
    const byFile = new Map();
    for (const raw of rawLines) {
      const nul = raw.indexOf('\0');
      if (nul < 0) continue;
      const parsed = /^(\d+)([:-])([\s\S]*)$/.exec(raw.slice(nul + 1));
      if (!parsed) continue;
      const file = raw.slice(0, nul);
      if (!byFile.has(file)) byFile.set(file, { lines: new Map(), hits: [] });
      const entry = byFile.get(file);
      entry.lines.set(Number(parsed[1]), parsed[3]);
      if (parsed[2] === ':') entry.hits.push(Number(parsed[1]));
    }

    const matches = [];
    let filesMatched = 0;
    // A search that ran out of time is partial, and must say so.
    let truncated = Boolean(result.truncated || result.timed_out);
    const rootPrefix = root.endsWith('/') ? root : `${root}/`;
    for (const file of [...byFile.keys()].sort()) {
      const relative = file.startsWith(rootPrefix) ? file.slice(rootPrefix.length) : '';
      if (options.matcher && relative !== '' && !options.matcher(relative)) continue;
      const entry = byFile.get(file);
      if (entry.hits.length === 0) continue;
      if (matches.length >= options.max) {
        truncated = true;
        break;
      }
      filesMatched += 1;
      for (const line of entry.hits.sort((a, b) => a - b)) {
        if (matches.length >= options.max) {
          truncated = true;
          break;
        }
        const match = { file: displayPath(transport, file), line, text: capGrepLine(entry.lines.get(line)) };
        matches.push(withContext(match, (n) => entry.lines.get(n), options.context));
      }
    }
    return { matches, files_matched: filesMatched, truncated };
  }

  async function grepTool(args, call) {
    const options = grepOptions(args);
    const root = resolvePath(args.path);
    const info = await raceAbort(transport.stat(root), call);
    if (!info) throw new HarnessError('ENOENT', `No such file or directory: ${root}. Check the path with list_dir.`);
    if (info.type !== 'file' && info.type !== 'dir') {
      throw new HarnessError('NOT_A_FILE', `${root} is neither a regular file nor a directory (it is a pipe, device or socket), so it cannot be searched.`);
    }
    if (transport.kind === 'ssh') return grepOverSsh(root, options, args, call);
    return grepByReading(root, info.type, options, call);
  }

  // ---- read_image ----

  // The model that will receive the image: the one running this agent (the loop keeps ctx.activeSpec
  // current across fallbacks and for subagents), or the configured main model when nothing says otherwise.
  function imageModel() {
    const active = typeof ctx.activeSpec === 'function' ? ctx.activeSpec() : ctx.activeSpec;
    if (active) return active;
    return ctx.config && ctx.config.models ? ctx.config.models.main : null;
  }

  async function readImageTool(args, call) {
    const file = resolvePath(requireString(args.path, 'path', 'read_image'));
    const model = imageModel();
    if (!model || !model.vision) {
      throw new HarnessError(
        'NO_VISION',
        `The model running this agent${model && model.id ? ` (${model.id})` : ''} does not accept images. ` +
        'Describe what you need from the file another way, or ask the user to configure a vision model ' +
        '(STUDIO_MODEL_MAIN_VISION=1, or STUDIO_MODEL_SUBAGENT_VISION=1 for subagents).'
      );
    }
    const info = await transport.stat(file);
    if (info && info.type === 'file' && info.size > MAX_IMAGE_BYTES) {
      throw new HarnessError('ETOOBIG', `${file} is ${info.size} bytes, over the 5 MiB image limit. Resize it first (e.g. with sips or convert).`);
    }
    const buffer = await transport.readFile(file, { signal: call && call.signal });
    if (buffer.length > MAX_IMAGE_BYTES) {
      throw new HarnessError('ETOOBIG', `${file} is ${buffer.length} bytes, over the 5 MiB image limit. Resize it first.`);
    }
    const mediaType = sniffImageType(buffer);
    if (!mediaType) {
      throw new HarnessError('NOT_IMAGE', `${file} is not a PNG, JPEG, GIF or WebP image. Use read_file for text files.`);
    }
    return {
      path: file,
      media_type: mediaType,
      bytes: buffer.length,
      images: [{ media_type: mediaType, data: buffer.toString('base64') }],
    };
  }

  const editItemSchema = {
    type: 'object',
    properties: {
      old_string: { type: 'string', description: 'Exact text to replace, including indentation.' },
      new_string: { type: 'string', description: 'Replacement text.' },
      replace_all: { type: 'boolean', description: 'Replace every occurrence instead of requiring a unique match.' },
    },
    required: ['old_string', 'new_string'],
  };

  return [
    {
      name: 'read_file',
      description: 'Read a text file with line numbers. Files over 2000 lines need start_line/end_line. Re-reading unchanged content returns { unchanged: true } instead of the text.',
      input_schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path, absolute or relative to the working directory.' },
          start_line: { type: 'integer', description: 'First line to return (1-based).' },
          end_line: { type: 'integer', description: 'Last line to return (inclusive).' },
        },
        required: ['path'],
      },
      read_only: true,
      kind: 'read',
      run: abortable(readFileTool),
    },
    {
      name: 'write_file',
      description: 'Create a file or replace its whole content. Parent directories are created. Prefer edit_file for changes to existing files.',
      input_schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path to create or overwrite.' },
          content: { type: 'string', description: 'Complete new file content.' },
        },
        required: ['path', 'content'],
      },
      read_only: false,
      kind: 'write',
      run: writeFileTool,
      preview: writeFilePreview,
    },
    {
      name: 'edit_file',
      description: 'Replace exact text in a file. Each old_string must match exactly once unless replace_all is set. Edits apply in order and all-or-nothing: if any edit fails, nothing is written.',
      input_schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File to edit.' },
          edits: { type: 'array', items: editItemSchema, description: 'Edits to apply in order.' },
          old_string: { type: 'string', description: 'Single-edit shorthand: exact text to replace.' },
          new_string: { type: 'string', description: 'Single-edit shorthand: replacement text.' },
          replace_all: { type: 'boolean', description: 'Single-edit shorthand: replace every occurrence.' },
        },
        required: ['path'],
      },
      read_only: false,
      kind: 'write',
      run: editFileTool,
      preview: editFilePreview,
      // Not for the model: the paired companion builds the owner's approval card from `plan`, and
      // once the owner has approved that card it writes the same plan with `apply`.
      plan: planEdit,
      apply: applyEditPlan,
    },
    {
      name: 'list_dir',
      description: 'List the entries of a directory (name, type, size), sorted by name, at most 1000.',
      input_schema: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Directory to list. Defaults to the working directory.' } },
        required: [],
      },
      read_only: true,
      kind: 'read',
      run: abortable(listDirTool),
    },
    {
      name: 'glob',
      description: 'Find files by glob pattern (*, **, ?, {a,b}). A pattern without "/" matches file names at any depth; .git and node_modules are skipped. At most 500 matches.',
      input_schema: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Glob such as "*.test.cjs" or "src/**/*.{js,ts}".' },
          path: { type: 'string', description: 'Directory to search. Defaults to the working directory.' },
        },
        required: ['pattern'],
      },
      read_only: true,
      kind: 'read',
      run: abortable(globTool),
    },
    {
      name: 'grep',
      description: 'Search file contents with a regular expression. Returns matching lines with file and line number. Skips binary files, files over 2 MiB, .git and node_modules.',
      input_schema: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Regular expression (JavaScript syntax).' },
          path: { type: 'string', description: 'File or directory to search. Defaults to the working directory.' },
          glob: { type: 'string', description: 'Only search files matching this glob, e.g. "*.cjs".' },
          ignore_case: { type: 'boolean', description: 'Case-insensitive match.' },
          context: { type: 'integer', description: 'Lines of context before and after each match (max 10).' },
          max_results: { type: 'integer', description: 'Maximum matches to return (default 200, max 1000).' },
        },
        required: ['pattern'],
      },
      read_only: true,
      kind: 'read',
      run: abortable(grepTool),
    },
    {
      name: 'read_image',
      description: 'Load a PNG, JPEG, GIF or WebP image (up to 5 MiB) so you can look at it. Only works when the configured model accepts images.',
      input_schema: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Image file path.' } },
        required: ['path'],
      },
      read_only: true,
      kind: 'read',
      run: abortable(readImageTool),
    },
  ];
}

if (!isMainThread && workerData && workerData.studioMatchWorker) serveMatchRequests(parentPort);

module.exports = { tools, compileGlob, isBinary, applyEdits, toExtendedRegex, sniffImageType };
