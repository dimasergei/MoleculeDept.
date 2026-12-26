'use strict';

// Shared helpers for the Studio agent harness: errors, hashing, text capping, token estimates, diffs,
// .env parsing, secret redaction, configuration loading and the JSONL session logger.
// Everything here is dependency-free so every other harness-*.cjs module can require it safely.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

class HarnessError extends Error {
  constructor(code, message, extra) {
    super(message);
    this.name = 'HarnessError';
    this.code = String(code);
    // Extra fields (status, retryable, ...) are readable both as err.extra.x and err.x.
    this.extra = extra && typeof extra === 'object' ? extra : {};
    for (const [key, value] of Object.entries(this.extra)) {
      if (!['name', 'code', 'message', 'stack', 'extra'].includes(key)) this[key] = value;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Small text helpers
// ---------------------------------------------------------------------------------------------

function sha256(textOrBuffer) {
  const input = Buffer.isBuffer(textOrBuffer) ? textOrBuffer : String(textOrBuffer == null ? '' : textOrBuffer);
  return crypto.createHash('sha256').update(input).digest('hex');
}

function capText(text, max = 20000) {
  const value = String(text == null ? '' : text);
  if (value.length <= max) return { text: value, truncated: false };
  const dropped = value.length - max;
  return { text: `${value.slice(0, max)}\n...[truncated ${dropped} chars]`, truncated: true };
}

const IMAGE_TOKENS = 1200;

function isImagePart(value) {
  return value.type === 'image' || (typeof value.media_type === 'string' && typeof value.data === 'string');
}

// A deliberately pessimistic estimate (3.5 chars per token) so compaction triggers early rather than late.
function estimateTokens(value) {
  if (value == null || typeof value === 'function') return 0;
  if (typeof value === 'string') return Math.ceil(value.length / 3.5);
  if (typeof value !== 'object') return 1;
  if (Buffer.isBuffer(value)) return Math.ceil(value.length / 3.5);
  if (Array.isArray(value)) {
    let total = 0;
    for (const item of value) total += estimateTokens(item);
    return total;
  }
  // Base64 image payloads are billed per image, not per character.
  if (isImagePart(value)) return IMAGE_TOKENS;
  let total = 0;
  for (const [key, item] of Object.entries(value)) {
    if (item == null || typeof item === 'function') continue;
    total += estimateTokens(key) + estimateTokens(item);
  }
  return total;
}

// ---------------------------------------------------------------------------------------------
// Unified diff
// ---------------------------------------------------------------------------------------------

const NO_EOL = '\u0000';
const MAX_DIFF_LINES = 400;
const MAX_LCS_CELLS = 4000000;

// Lines are compared by key; the last line of a text without a trailing newline gets a marker so that
// "a" and "a\n" are different lines, exactly like diff(1) reports them.
function diffKeys(text) {
  if (text === '') return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  else lines[lines.length - 1] += NO_EOL;
  return lines;
}

// Classic LCS table over the differing middle section. Falls back to "replace everything" when the
// table would be too large, which is still a correct (just not minimal) diff.
function diffMiddle(a, b) {
  const n = a.length;
  const m = b.length;
  const ops = [];
  if (n === 0 || m === 0 || (n + 1) * (m + 1) > MAX_LCS_CELLS) {
    for (const line of a) ops.push({ type: '-', line });
    for (const line of b) ops.push({ type: '+', line });
    return ops;
  }
  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] = a[i] === b[j]
        ? table[(i + 1) * width + j + 1] + 1
        : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: ' ', line: a[i] });
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      ops.push({ type: '-', line: a[i] });
      i += 1;
    } else {
      ops.push({ type: '+', line: b[j] });
      j += 1;
    }
  }
  for (; i < n; i += 1) ops.push({ type: '-', line: a[i] });
  for (; j < m; j += 1) ops.push({ type: '+', line: b[j] });
  return ops;
}

function diffOps(a, b) {
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < a.length - prefix && suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) suffix += 1;
  const ops = [];
  for (let i = 0; i < prefix; i += 1) ops.push({ type: ' ', line: a[i] });
  for (const op of diffMiddle(a.slice(prefix, a.length - suffix), b.slice(prefix, b.length - suffix))) ops.push(op);
  for (let i = a.length - suffix; i < a.length; i += 1) ops.push({ type: ' ', line: a[i] });
  return ops;
}

// Groups changed ops into [start, end) ranges padded with `context` equal lines, merging ranges that touch.
function hunkRanges(ops, context) {
  const ranges = [];
  for (let index = 0; index < ops.length; index += 1) {
    if (ops[index].type === ' ') continue;
    const start = Math.max(0, index - context);
    const end = Math.min(ops.length, index + context + 1);
    const last = ranges[ranges.length - 1];
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else ranges.push({ start, end });
  }
  return ranges;
}

function renderHunk(ops, range, linesBefore) {
  let oldCount = 0;
  let newCount = 0;
  const body = [];
  for (let index = range.start; index < range.end; index += 1) {
    const op = ops[index];
    if (op.type !== '+') oldCount += 1;
    if (op.type !== '-') newCount += 1;
    if (op.line.endsWith(NO_EOL)) {
      body.push(op.type + op.line.slice(0, -1));
      body.push('\\ No newline at end of file');
    } else {
      body.push(op.type + op.line);
    }
  }
  // Unified format: an empty side is addressed by the line *before* the hunk.
  const oldStart = oldCount === 0 ? linesBefore.old : linesBefore.old + 1;
  const newStart = newCount === 0 ? linesBefore.new : linesBefore.new + 1;
  return [`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`, ...body];
}

function unifiedDiff(oldText, newText, label, context = 3) {
  const before = String(oldText == null ? '' : oldText);
  const after = String(newText == null ? '' : newText);
  if (before === after) return '';
  const ops = diffOps(diffKeys(before), diffKeys(after));
  const name = label || 'file';
  const lines = [`--- a/${name}`, `+++ b/${name}`];
  const linesBefore = { old: 0, new: 0 };
  let cursor = 0;
  for (const range of hunkRanges(ops, Math.max(0, context))) {
    for (; cursor < range.start; cursor += 1) {
      if (ops[cursor].type !== '+') linesBefore.old += 1;
      if (ops[cursor].type !== '-') linesBefore.new += 1;
    }
    for (const line of renderHunk(ops, range, linesBefore)) lines.push(line);
  }
  if (lines.length > MAX_DIFF_LINES) {
    const dropped = lines.length - MAX_DIFF_LINES;
    return `${lines.slice(0, MAX_DIFF_LINES).join('\n')}\n...[diff truncated: ${dropped} more lines]`;
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------
// .env parsing
// ---------------------------------------------------------------------------------------------

const ENV_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/;

function unescapeDoubleQuoted(value) {
  return value.replace(/\\([nrt"\\$])/g, (match, char) => {
    if (char === 'n') return '\n';
    if (char === 'r') return '\r';
    if (char === 't') return '\t';
    return char;
  });
}

// Finds the closing quote, honouring backslash escapes inside double quotes. -1 when the quote never closes.
function closingQuoteIndex(text, quote) {
  for (let index = 1; index < text.length; index += 1) {
    if (quote === '"' && text[index] === '\\') index += 1;
    else if (text[index] === quote) return index;
  }
  return -1;
}

// Every assignment of an env file as { name, value, raw }. `raw` is the value exactly as it is written
// in the file (escapes untouched, quotes removed); the redactor needs both spellings.
function parseEnvEntries(text) {
  const entries = [];
  const lines = String(text == null ? '' : text).replace(/^\uFEFF/, '').split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const match = ENV_LINE.exec(lines[index]);
    if (!match || lines[index].trimStart().startsWith('#')) continue;
    const name = match[1];
    let raw = match[2];
    const quote = raw[0];
    if (quote === '"' || quote === "'") {
      // A quoted value may span lines (PEM keys); keep reading until the quote closes.
      let end = closingQuoteIndex(raw, quote);
      while (end === -1 && index + 1 < lines.length) {
        index += 1;
        raw += `\n${lines[index]}`;
        end = closingQuoteIndex(raw, quote);
      }
      const inner = end === -1 ? raw.slice(1) : raw.slice(1, end);
      entries.push({ name, value: quote === '"' ? unescapeDoubleQuoted(inner) : inner, raw: inner });
    } else {
      // Unquoted: an inline comment starts at whitespace followed by '#'.
      const value = raw.replace(/\s+#.*$/, '').trim();
      entries.push({ name, value, raw: value });
    }
  }
  return entries;
}

function parseEnv(text) {
  const result = {};
  for (const entry of parseEnvEntries(text)) result[entry.name] = entry.value;
  return result;
}

function loadEnvEntries(file) {
  try {
    return parseEnvEntries(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    return [];
  }
}

function loadEnvFile(file) {
  try {
    return parseEnv(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    return {};
  }
}

// ---------------------------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------------------------

const REDACTED = '[redacted]';
const REDACTED_KEY = '[redacted private key]';
const MIN_SECRET_LENGTH = 8;
// Values of secret-named .env variables are redacted from this length up (as whole words when short).
const MIN_NAMED_SECRET_LENGTH = 4;
const MIN_ENCODED_SECRET_LENGTH = 12;
const SECRET_NAME_SOURCE =
  'api[_-]?key|token|secret|password|passwd|passphrase|authorization|private[_-]?key|encryption[_-]?key|' +
  'signing[_-]?key|access[_-]?key|credential|salt|dsn|(?<![A-Za-z])pass(?![A-Za-z])';
const SECRET_NAME_RE = new RegExp(`(${SECRET_NAME_SOURCE})`, 'i');
// Names that contain "token" but describe counts or tokenisers, never credentials.
const NOT_SECRET_NAME_RE = /tokeniz|tokenis|max[_-]?tokens|tokens?[_-]?(?:type|count|limit|budget|usage|estimate)/i;
// Variable names in env files are judged more broadly than names in source code: SMTP_PASS, ENCRYPTION_KEY,
// SESSION_SALT and STRIPE_WEBHOOK all hold credentials there.
const FILE_SECRET_NAME_RE = /(key|secret|token|pass|pwd|auth|credential|dsn|salt|signature|cookie|webhook)/i;
const QUOTED_VALUE_CLASS = '[^\\s"\'`\\\\]';
const BARE_VALUE_CLASS = '[A-Za-z0-9_\\-+/=.@!#$%^*~]';

const PEM_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;
const JWT_RE = /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g;
// Well-known credential prefixes. "sk-" and "rk_" require a digit so css classes such as
// "sk-loading-spinner-wrapper" and identifiers such as "rk_some_long_name" survive.
const PREFIX_RES = [
  /(?<![A-Za-z0-9_-])sk-(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9_])sk_(?:live|test)_[A-Za-z0-9]{8,}/g,
  /(?<![A-Za-z0-9_])rk_(?=[A-Za-z0-9_]*\d)[A-Za-z0-9_]{12,}/g,
  /(?<![A-Za-z0-9_])whsec_[A-Za-z0-9+/=_-]{12,}/g,
  /(?<![A-Za-z0-9_])gh[pos]_[A-Za-z0-9]{20,}/g,
  /(?<![A-Za-z0-9_])github_pat_[A-Za-z0-9_]{20,}/g,
  /(?<![A-Za-z0-9_])xox[abprs]-[A-Za-z0-9-]{10,}/g,
  /(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}(?![0-9A-Z])/g,
  /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{30,}/g,
];
const BEARER_RE = /\b(Bearer\s+)([A-Za-z0-9_\-+/=.~]{8,})/gi;
const AUTH_SCHEME_RE =
  /(authorization\\?["']?\s*[:=]\s*\\?["']?(?:Basic|Bearer|Token|Digest)\s+)([A-Za-z0-9_\-+/=.~]{8,})/gi;
// scheme://user:password@host - the password of a connection string, whatever the variable is called.
const URL_CREDENTIALS_RE = /\b([a-z][a-z0-9+.-]{1,20}:\/\/[^\s/:@"'`]{0,80}:)([^\s/@"'`]{1,200})(?=@)/gi;
// Anchored on the keyword (not on the start of the name) so a long run of base64 cannot cause
// quadratic backtracking. Groups: 1 name tail + closing quote, 2 operator, 3 value quote, 4 quoted
// value, 5 bare value.
const ASSIGN_RE = new RegExp(
  `((?:${SECRET_NAME_SOURCE})[A-Za-z0-9_.-]{0,40}\\\\?["'\`]?)` +
  '(\\s*(?::=|[:=])(?![=>])\\s*)' +
  `(?:(\\\\?["'\`])(${QUOTED_VALUE_CLASS}{8,})\\3|(${BARE_VALUE_CLASS}{8,}))`,
  'gi'
);
// NAME=value at the start of a line, as written in an env file. The optional prefixes are what tools put
// in front of a line: a read_file line number, a diff marker, "export". Groups: 1 prefix, 2 name, 3 value.
const ENV_ASSIGN_LINE_RE = /^([ \t]*(?:\d+\t[ \t]*)?(?:[+-][ \t]*)?(?:export[ \t]+)?)([A-Z_][A-Z0-9_]{0,80})=(.*)$/;
const MAX_ENV_VALUE_LINES = 200;

const DOTTED_PATH_RE = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/;
const LITERAL_KEYWORDS = new Set(['undefined', 'null', 'true', 'false', 'none']);
const NOT_A_VALUE_RE = /^(?:true|false|yes|no|on|off|null|none|undefined)$/i;

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Reads the full variable name that ends where the keyword match starts, e.g. "VENICE_" + "API_KEY".
function fullNameAt(text, offset, matchedName) {
  let start = offset;
  while (start > 0 && offset - start < 64 && /[A-Za-z0-9_.-]/.test(text[start - 1])) start -= 1;
  return text.slice(start, offset) + matchedName.replace(/\\?["'`]$/, '');
}

// Decides whether an UNQUOTED value after a secret-looking name is a literal credential or just code.
// `const token = getToken()` and `apiKey: process.env.KEY` must survive; `API_KEY=abc123...` must not.
function bareValueIsSecret(name, operator, value, nextChar) {
  if (nextChar === '(' || nextChar === '[') return false;
  if (value.startsWith('$')) return false; // a shell variable reference, not a value
  if (/^[\d.]+$/.test(value)) return false;
  if (LITERAL_KEYWORDS.has(value.toLowerCase())) return false;
  if (DOTTED_PATH_RE.test(value)) return false;
  const hasDigit = /\d/.test(value);
  const hasSymbol = /[-+/=@!#$%^*~]/.test(value);
  if (operator === '=') {
    // env / URL query / CLI flag style: NAME=value with no spaces.
    return /^[A-Z0-9_]+$/.test(name) || hasDigit || hasSymbol;
  }
  // "name: value" or "name = value" is usually source code or YAML; require a credential-like shape.
  return hasDigit && (hasSymbol || value.length >= 16);
}

function redactAssignments(text) {
  return text.replace(ASSIGN_RE, (match, nameTail, operator, quote, quoted, bare, offset, whole) => {
    const name = fullNameAt(whole, offset, nameTail);
    if (NOT_SECRET_NAME_RE.test(name)) return match;
    if (quoted !== undefined) return `${nameTail}${operator}${quote}${REDACTED}${quote}`;
    const nextChar = whole[offset + match.length] || '';
    if (!bareValueIsSecret(name, operator, bare, nextChar)) return match;
    return `${nameTail}${operator}${REDACTED}`;
  });
}

function redactBearer(text) {
  return text.replace(BEARER_RE, (match, scheme, token) => {
    // "Bearer authentication is required" is prose; real tokens carry digits or are long.
    if (!/\d/.test(token) && token.length < 24) return match;
    return `${scheme}${REDACTED}`;
  });
}

// `postgres://${user}:${password}@host` and `https://user:<password>@host` are templates, not credentials.
function isPlaceholder(value) {
  return /^[${<%[]/.test(value);
}

function redactUrlCredentials(text) {
  if (!text.includes('://')) return text;
  return text.replace(URL_CREDENTIALS_RE, (match, head, password) => (isPlaceholder(password) ? match : `${head}${REDACTED}`));
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isSecretName(name) {
  return SECRET_NAME_RE.test(name) && !NOT_SECRET_NAME_RE.test(name);
}

function isSecretEnvName(name) {
  return FILE_SECRET_NAME_RE.test(name) && !NOT_SECRET_NAME_RE.test(name);
}

// A value that is worth hiding: not empty, not a switch, not a reference to another variable and not
// already hidden.
function isRedactableEnvValue(value) {
  if (value === '' || NOT_A_VALUE_RE.test(value)) return false;
  return !value.startsWith('$') && value !== REDACTED && value !== REDACTED_KEY;
}

// Redacts the value of one `SECRET_NAME=value` line. `lines[index]` is that line; a quoted value that
// stays open is followed over the next lines. Returns the replacement line and how many lines it used.
function redactEnvAssignment(lines, index, match) {
  const [, prefix, name, rest] = match;
  const quote = rest[0];
  if (quote !== '"' && quote !== "'") {
    // Unquoted: the value is the first word. What follows is a comment in an env file, or the command
    // in a shell line such as `API_KEY=abc node server.js`, and stays readable.
    const value = /^\S*/.exec(rest)[0];
    if (!isRedactableEnvValue(value)) return null;
    return { line: `${prefix}${name}=${REDACTED}${rest.slice(value.length)}`, used: 1 };
  }
  let text = rest;
  let used = 1;
  let end = closingQuoteIndex(text, quote);
  while (end === -1 && index + used < lines.length && used < MAX_ENV_VALUE_LINES) {
    text += `\n${lines[index + used]}`;
    used += 1;
    end = closingQuoteIndex(text, quote);
  }
  // A quote that never closes is treated as a one-line value so the rest of the text stays readable.
  if (end === -1) return { line: `${prefix}${name}=${quote}${REDACTED}`, used: 1 };
  if (!isRedactableEnvValue(text.slice(1, end))) return null;
  return { line: `${prefix}${name}=${quote}${REDACTED}${quote}${text.slice(end + 1)}`, used };
}

// Hides the whole value of every secret-named NAME=value line, so reading an env file (any env file, on
// any machine) never shows a credential, however short or oddly shaped it is.
function redactEnvLines(text) {
  if (!text.includes('=')) return text;
  const lines = text.split('\n');
  let changed = false;
  for (let index = 0; index < lines.length; index += 1) {
    if (!lines[index].includes('=')) continue;
    const carriage = lines[index].endsWith('\r') ? '\r' : '';
    const match = ENV_ASSIGN_LINE_RE.exec(carriage ? lines[index].slice(0, -1) : lines[index]);
    if (!match || !isSecretEnvName(match[2])) continue;
    const replacement = redactEnvAssignment(lines, index, match);
    if (!replacement) continue;
    lines.splice(index, replacement.used, replacement.line + (replacement.used === 1 ? carriage : ''));
    changed = true;
  }
  return changed ? lines.join('\n') : text;
}

// The parts of base64(prefix + secret + suffix) that depend on the secret alone. A secret can sit at any
// of three byte alignments inside an encoded blob ("user:secret" in a Basic header, a JSON document, ...).
function base64Cores(value) {
  const bytes = Buffer.from(value, 'utf8');
  const cores = [];
  for (let offset = 0; offset < 3; offset += 1) {
    const encoded = Buffer.concat([Buffer.alloc(offset), bytes]).toString('base64');
    const total = offset + bytes.length;
    const start = offset === 0 ? 0 : offset + 1;
    const end = Math.floor(total / 3) * 4 + (total % 3 === 0 ? 0 : total % 3);
    const core = encoded.slice(start, end);
    if (core.length < MIN_ENCODED_SECRET_LENGTH) continue;
    cores.push(core);
    const urlSafe = core.replace(/\+/g, '-').replace(/\//g, '_');
    if (urlSafe !== core) cores.push(urlSafe);
  }
  return cores;
}

// Other spellings a known secret turns up in: URL-encoded, form-encoded and JSON-escaped.
function escapedForms(value) {
  const forms = [];
  try {
    const encoded = encodeURIComponent(value);
    forms.push(encoded, encoded.replace(/%20/g, '+'));
  } catch (error) {
    // A lone surrogate cannot be URL-encoded; the other forms still apply.
  }
  forms.push(JSON.stringify(value).slice(1, -1));
  return forms.filter((form) => form !== value && form.length >= MIN_SECRET_LENGTH);
}

/** Marks a short secret (4-7 characters) that is redacted only where it stands as a whole word. */
function wholeWordSecret(value) {
  return Object.freeze({ value: String(value), wholeWord: true });
}

function isWholeWordSecret(item) {
  return Boolean(item) && typeof item === 'object' && item.wholeWord === true &&
    typeof item.value === 'string' && item.value.length >= MIN_NAMED_SECRET_LENGTH;
}

// Sorts the caller's secrets into exact literals (with their escaped spellings), base64 patterns and
// whole-word patterns. Longest first so a secret that contains another secret is replaced whole.
function compileSecrets(secrets) {
  const exact = new Set();
  const words = new Set();
  for (const item of Array.isArray(secrets) ? secrets : []) {
    if (isWholeWordSecret(item)) words.add(item.value);
    if (typeof item !== 'string' || item.length < MIN_SECRET_LENGTH) continue;
    exact.add(item);
    for (const form of escapedForms(item)) exact.add(form);
  }
  const byLength = (a, b) => b.length - a.length;
  const literals = Array.from(exact).sort(byLength);
  const encoded = [];
  for (const literal of literals) {
    for (const core of base64Cores(literal)) {
      // The characters after the core still carry bits of the secret's last bytes; take them along.
      encoded.push({ core, pattern: new RegExp(`${escapeRegExp(core)}[A-Za-z0-9+/_-]{0,2}={0,2}`, 'g') });
    }
  }
  const wordPatterns = Array.from(words).sort(byLength).map((word) => ({
    word,
    pattern: new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(word)}(?![A-Za-z0-9])`, 'g'),
  }));
  return { literals, encoded, wordPatterns };
}

/**
 * createRedactor({ secrets }) -> redact(text), redact.deep(value)
 * `secrets` holds literal strings (8+ characters, replaced wherever they appear, including URL-encoded,
 * JSON-escaped and base64 forms) and wholeWordSecret() markers for short values from env files.
 */
function createRedactor({ secrets = [] } = {}) {
  const { literals, encoded, wordPatterns } = compileSecrets(secrets);

  function redactKnownSecrets(text) {
    let out = text;
    for (const literal of literals) {
      if (out.includes(literal)) out = out.split(literal).join(REDACTED);
    }
    for (const { core, pattern } of encoded) {
      if (out.includes(core)) out = out.replace(pattern, REDACTED);
    }
    for (const { word, pattern } of wordPatterns) {
      if (out.includes(word)) out = out.replace(pattern, REDACTED);
    }
    return out;
  }

  function redact(text) {
    if (typeof text !== 'string' || text === '') return text;
    let out = text.replace(PEM_RE, REDACTED_KEY);
    // Known secrets go first: a value with spaces is only recognisable as a whole.
    out = redactKnownSecrets(out);
    out = redactEnvLines(out);
    out = out.replace(JWT_RE, REDACTED);
    for (const pattern of PREFIX_RES) out = out.replace(pattern, REDACTED);
    out = out.replace(AUTH_SCHEME_RE, `$1${REDACTED}`);
    out = redactBearer(out);
    out = redactUrlCredentials(out);
    return redactAssignments(out);
  }

  function deepValue(value, keyName, seen) {
    if (typeof value === 'string') {
      // Inside an object the key is the only context: { apiKey: 'abc...' } has no "apiKey=" text to match.
      if (keyName && isSecretName(keyName) && value.length >= MIN_NAMED_SECRET_LENGTH && !NOT_A_VALUE_RE.test(value)) {
        return REDACTED;
      }
      return redact(value);
    }
    if (!value || typeof value !== 'object') return value;
    if (seen.has(value)) return '[circular]';
    if (Array.isArray(value)) {
      seen.add(value);
      const copy = value.map((item) => deepValue(item, keyName, seen));
      seen.delete(value);
      return copy;
    }
    // Buffers, Dates, Errors and class instances are passed through untouched.
    if (!isPlainObject(value)) return value;
    seen.add(value);
    const copy = {};
    for (const [key, item] of Object.entries(value)) copy[key] = deepValue(item, key, seen);
    seen.delete(value);
    return copy;
  }

  redact.deep = function deep(value) {
    return deepValue(value, '', new Set());
  };
  return redact;
}

function secretsFromEnv(envObject, { all = false } = {}) {
  const found = new Set();
  for (const [name, value] of Object.entries(envObject || {})) {
    if (typeof value !== 'string' || value.length < MIN_SECRET_LENGTH) continue;
    if (all || SECRET_NAME_RE.test(name)) found.add(value);
  }
  return Array.from(found);
}

// ---------------------------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------------------------

const PROVIDER_PRESETS = {
  venice: { style: 'openai', baseUrl: 'https://api.venice.ai/api/v1', keyEnv: 'VENICE_API_KEY' },
  openrouter: { style: 'openai', baseUrl: 'https://openrouter.ai/api/v1', keyEnv: 'OPENROUTER_API_KEY' },
  openai: { style: 'openai', baseUrl: 'https://api.openai.com/v1', keyEnv: 'OPENAI_API_KEY' },
  groq: { style: 'openai', baseUrl: 'https://api.groq.com/openai/v1', keyEnv: 'GROQ_API_KEY' },
  ollama: { style: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', keyEnv: null },
  anthropic: { style: 'anthropic', baseUrl: 'https://api.anthropic.com', keyEnv: 'ANTHROPIC_API_KEY' },
};
const MODEL_DEFAULTS = { contextWindow: 32768, maxOutput: 4096 };
const PERMISSION_MODES = ['auto', 'ask', 'plan'];
const SEARCH_PROVIDERS = ['brave', 'tavily', 'searxng', 'duckduckgo'];
const DEFAULT_SSH_HOST = 'root@213.136.76.40';
const DEFAULT_SSH_KEY = '~/.ssh/studio';
const DEFAULT_MAX_SPEND_USD = 5;

// Config errors name the VARIABLE or FILE at fault and never echo its value: a key pasted into the wrong
// variable must not end up in a terminal, a log or a model transcript.
function configError(code, message) {
  return new HarnessError(code, message);
}

function envString(env, name) {
  const value = env[name];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function envNumber(env, name, fallback, { integer = false, min = 0 } = {}) {
  const raw = envString(env, name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || (integer && !Number.isInteger(value))) {
    throw configError('BAD_CONFIG', `${name} must be ${integer ? 'a whole number' : 'a number'} >= ${min}.`);
  }
  return value;
}

function envBoolean(env, name) {
  const raw = envString(env, name);
  if (raw === undefined) return undefined;
  if (/^(1|true|yes|on)$/i.test(raw)) return true;
  if (/^(0|false|no|off)$/i.test(raw)) return false;
  throw configError('BAD_CONFIG', `${name} must be true or false.`);
}

function splitList(value) {
  if (typeof value !== 'string') return [];
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}

function readJsonConfig(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    return {};
  }
  try {
    const parsed = JSON.parse(text);
    return isPlainObject(parsed) ? parsed : {};
  } catch (error) {
    throw configError('BAD_CONFIG', `${file} is not valid JSON. Fix or remove it.`);
  }
}

function providerEnvPrefix(name) {
  return `STUDIO_PROVIDER_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
}

function resolveProvider(name, env, source) {
  const preset = PROVIDER_PRESETS[name] || null;
  const prefix = providerEnvPrefix(name);
  const style = envString(env, `${prefix}_STYLE`) || (preset ? preset.style : 'openai');
  const baseUrl = envString(env, `${prefix}_BASE_URL`) || (preset ? preset.baseUrl : undefined);
  if (!baseUrl) {
    throw configError(
      'UNKNOWN_PROVIDER',
      `${source} names a provider that is not configured. Use one of ${Object.keys(PROVIDER_PRESETS).join(', ')} ` +
      `or define a custom provider with ${prefix}_BASE_URL (plus optional ${prefix}_STYLE and ${prefix}_API_KEY).`
    );
  }
  if (style !== 'openai' && style !== 'anthropic') {
    throw configError('BAD_CONFIG', `${prefix}_STYLE must be "openai" or "anthropic".`);
  }
  const keyEnv = envString(env, `${prefix}_API_KEY`) !== undefined ? `${prefix}_API_KEY` : (preset ? preset.keyEnv : null);
  const apiKey = (keyEnv && envString(env, keyEnv)) || '';
  return { style, baseUrl: baseUrl.replace(/\/+$/, ''), apiKey, keyEnv, needsKey: Boolean(preset && preset.keyEnv) };
}

function metaNumber(meta, key, file) {
  const value = meta[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw configError('BAD_CONFIG', `"${key}" in the models section of ${file} must be a non-negative number.`);
  }
  return value;
}

// Builds a ModelSpec from "<provider>/<model>" plus config.json metadata. `source` is the env variable
// the string came from and is the only thing ever named in an error.
function buildModelSpec(modelString, source, state) {
  const text = String(modelString).trim();
  const slash = text.indexOf('/');
  if (slash <= 0 || slash === text.length - 1) {
    throw configError('BAD_MODEL', `${source} must look like <provider>/<model>, for example venice/llama-3.3-70b.`);
  }
  const provider = text.slice(0, slash).toLowerCase();
  const model = text.slice(slash + 1);
  const id = `${provider}/${model}`;
  const resolved = resolveProvider(provider, state.env, source);
  if (resolved.needsKey && !resolved.apiKey) {
    state.warnings.push(`${source} uses provider "${provider}" but ${resolved.keyEnv} is not set.`);
  }
  const meta = isPlainObject(state.modelMeta[id]) ? state.modelMeta[id] : {};
  const priceIn = metaNumber(meta, 'price_in', 'config.json');
  const priceOut = metaNumber(meta, 'price_out', 'config.json');
  // Cache rates stay undefined unless configured: the provider layer then applies its default ratios.
  const priceCacheRead = metaNumber(meta, 'price_cache_read', 'config.json');
  const priceCacheWrite = metaNumber(meta, 'price_cache_write', 'config.json');
  const spec = {
    id,
    provider,
    style: resolved.style,
    model,
    baseUrl: resolved.baseUrl,
    apiKey: resolved.apiKey,
    contextWindow: metaNumber(meta, 'context_window', 'config.json') || MODEL_DEFAULTS.contextWindow,
    maxOutput: metaNumber(meta, 'max_output', 'config.json') || MODEL_DEFAULTS.maxOutput,
    priceIn: priceIn || 0,
    priceOut: priceOut || 0,
    priceKnown: priceIn !== undefined || priceOut !== undefined,
    vision: meta.vision === true,
    cache: typeof meta.cache === 'boolean' ? meta.cache : resolved.style === 'anthropic',
  };
  if (priceCacheRead !== undefined) spec.priceCacheRead = priceCacheRead;
  if (priceCacheWrite !== undefined) spec.priceCacheWrite = priceCacheWrite;
  return spec;
}

// STUDIO_MODEL_<ROLE>_* overrides. Returns the same object when nothing is overridden so that a model
// shared by several roles stays one distinct spec.
function applyRoleOverrides(spec, role, env) {
  if (!role) return spec;
  const prefix = `STUDIO_MODEL_${role}`;
  const contextWindow = envNumber(env, `${prefix}_CONTEXT`, undefined, { integer: true, min: 1 });
  const maxOutput = envNumber(env, `${prefix}_MAX_OUTPUT`, undefined, { integer: true, min: 1 });
  const priceIn = envNumber(env, `${prefix}_PRICE_IN`, undefined);
  const priceOut = envNumber(env, `${prefix}_PRICE_OUT`, undefined);
  const priceCacheRead = envNumber(env, `${prefix}_PRICE_CACHE_READ`, undefined);
  const priceCacheWrite = envNumber(env, `${prefix}_PRICE_CACHE_WRITE`, undefined);
  const vision = envBoolean(env, `${prefix}_VISION`);
  const overrides = {};
  if (contextWindow !== undefined) overrides.contextWindow = contextWindow;
  if (maxOutput !== undefined) overrides.maxOutput = maxOutput;
  if (priceIn !== undefined) overrides.priceIn = priceIn;
  if (priceOut !== undefined) overrides.priceOut = priceOut;
  if (priceIn !== undefined || priceOut !== undefined) overrides.priceKnown = true;
  if (priceCacheRead !== undefined) overrides.priceCacheRead = priceCacheRead;
  if (priceCacheWrite !== undefined) overrides.priceCacheWrite = priceCacheWrite;
  if (vision !== undefined) overrides.vision = vision;
  return Object.keys(overrides).length === 0 ? spec : { ...spec, ...overrides };
}

function totalPrice(spec) {
  return spec.priceIn + spec.priceOut;
}

// Summaries and delegated exploration are bulk work, so they go to a cheaper model when one is PROVABLY
// cheaper: the main model and the candidate both have a known price and the candidate's is lower.
// A main model without a known price (ollama, anything missing from config.json) stays the default;
// otherwise an expensive emergency fallback would quietly take over all of that work.
function bulkModelFor(main, specs) {
  if (!main || !main.priceKnown) return main;
  let best = main;
  for (const spec of specs) {
    if (spec.priceKnown && totalPrice(spec) < totalPrice(best)) best = spec;
  }
  return best;
}

function resolveModels(state) {
  const { env } = state;
  const all = [];
  function specFor(modelString, source, role) {
    const fresh = buildModelSpec(modelString, source, state);
    const known = all.find((spec) => spec.id === fresh.id);
    const spec = applyRoleOverrides(known || fresh, role, env);
    if (!known) all.push(spec);
    return spec;
  }
  const roles = { main: null, subagent: null, compact: null };
  for (const role of ['MAIN', 'SUBAGENT', 'COMPACT']) {
    const value = envString(env, `STUDIO_MODEL_${role}`);
    if (value !== undefined) roles[role.toLowerCase()] = specFor(value, `STUDIO_MODEL_${role}`, role);
  }
  const fallbacks = [];
  for (const value of splitList(envString(env, 'STUDIO_MODEL_FALLBACKS'))) {
    const spec = specFor(value, 'STUDIO_MODEL_FALLBACKS', null);
    if (!fallbacks.includes(spec)) fallbacks.push(spec);
  }
  const bulk = bulkModelFor(roles.main, all);
  if (!roles.subagent) roles.subagent = bulk;
  if (!roles.compact) roles.compact = bulk;
  return { models: roles, fallbacks, all };
}

function normaliseHooks(list) {
  const hooks = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item.command !== 'string' || item.command.trim() === '') continue;
    hooks.push({ match: typeof item.match === 'string' && item.match ? item.match : '*', command: item.command });
  }
  return hooks;
}

// `trustReadOnlyHints` is honoured from the user's own ~/.studio/config.json only: neither a server nor a
// project file may declare a server's tools exempt from approval.
function normaliseMcpServers(userServers, projectServers) {
  const servers = {};
  for (const [source, isUserLevel] of [[userServers, true], [projectServers, false]]) {
    if (!isPlainObject(source)) continue;
    for (const [name, server] of Object.entries(source)) {
      if (!isPlainObject(server)) continue;
      let entry = null;
      if (typeof server.url === 'string' && server.url) {
        entry = { url: server.url, headers: isPlainObject(server.headers) ? server.headers : {} };
      } else if (typeof server.command === 'string' && server.command) {
        entry = {
          command: server.command,
          args: Array.isArray(server.args) ? server.args.map(String) : [],
          env: isPlainObject(server.env) ? server.env : {},
        };
      }
      if (!entry) continue;
      if (isUserLevel && server.trustReadOnlyHints === true) entry.trustReadOnlyHints = true;
      servers[name] = entry;
    }
  }
  return servers;
}

// Values from .env files that must never reach the model even when the variable name looks innocent
// (DATABASE_URL, an opaque 30-character setting, ...). Plain words such as NODE_ENV=production are left
// alone, otherwise the redactor would mangle every file that mentions "production".
function looksLikeSecretValue(value) {
  if (urlPassword(value)) return true;
  if (value.includes('://') || /\s/.test(value)) return false;
  return value.length >= 20 && /\d/.test(value) && /[A-Za-z]/.test(value);
}

function urlPassword(value) {
  const match = /:\/\/[^/\s:@]*:([^/\s@]+)@/.exec(value);
  return match ? match[1] : '';
}

// A multi-line value (a PEM key) can be shown one line at a time by grep, so every line counts as a secret.
function secretLines(text) {
  const lines = text.split(/\r?\n|\\n/);
  if (lines.length < 2) return [];
  return lines.map((line) => line.trim()).filter((line) => line.length >= MIN_ENCODED_SECRET_LENGTH && !line.startsWith('-----'));
}

// Every spelling of one env-file value that could show up in output: parsed, as written in the file
// (escapes intact), the password inside a connection string, and the lines of a multi-line value.
function secretSpellings(entry) {
  const spellings = new Set([entry.value, entry.raw, ...secretLines(entry.value), ...secretLines(entry.raw)]);
  const password = urlPassword(entry.value);
  if (password) {
    spellings.add(password);
    try {
      spellings.add(decodeURIComponent(password));
    } catch (error) {
      // Not percent-encoded after all.
    }
  }
  return { spellings, password };
}

// Secrets held by parsed env-file entries. Long values come back as strings; short values of secret-named
// variables (DB_PASSWORD=hunter2) come back as wholeWordSecret() markers.
function secretsFromEnvEntries(entries) {
  const found = [];
  for (const entry of entries) {
    // The harness's own settings (model ids, hosts, patterns) are not secrets unless named like one.
    if (entry.name.startsWith('STUDIO_') && !SECRET_NAME_RE.test(entry.name)) continue;
    const named = isSecretEnvName(entry.name);
    if (!named && !looksLikeSecretValue(entry.value)) continue;
    const { spellings, password } = secretSpellings(entry);
    for (const spelling of spellings) {
      if (spelling.length >= MIN_SECRET_LENGTH) found.push(spelling);
      else if ((named || spelling === password) && spelling.length >= MIN_NAMED_SECRET_LENGTH && isRedactableEnvValue(spelling)) {
        found.push(wholeWordSecret(spelling));
      }
    }
  }
  return found;
}

function secretsFromMcpServers(servers) {
  const found = [];
  for (const server of Object.values(servers)) {
    for (const [name, value] of Object.entries({ ...(server.headers || {}), ...(server.env || {}) })) {
      if (typeof value !== 'string' || !SECRET_NAME_RE.test(name)) continue;
      found.push(value);
      // "Bearer abc": the token on its own must be redacted too.
      const token = value.replace(/^\S+\s+/, '');
      if (token !== value) found.push(token);
    }
  }
  return found;
}

function uniqueSecrets(items) {
  const strings = new Set();
  const words = new Set();
  for (const item of items) {
    if (typeof item === 'string' && item.length >= MIN_SECRET_LENGTH) strings.add(item);
    else if (isWholeWordSecret(item) && !strings.has(item.value)) words.add(item.value);
  }
  return [...strings, ...Array.from(words, wholeWordSecret)];
}

const ENV_FILE_NAME_RE = /^\.env(?:\.[A-Za-z0-9_.-]+)?$/;
const ENV_TEMPLATE_NAME_RE = /\.(?:example|sample|template|dist|defaults)$/i;
const MAX_PROJECT_ENV_FILES = 20;

// Entries of every env file at the top of the working directory (.env, .env.local, .env.production, ...).
// Only `.env` is ever read as configuration; the others are read so their values can be redacted.
function projectEnvEntries(workDir) {
  let names;
  try {
    names = fs.readdirSync(workDir);
  } catch (error) {
    return [];
  }
  const files = names.filter((name) => ENV_FILE_NAME_RE.test(name) && !ENV_TEMPLATE_NAME_RE.test(name)).sort();
  const entries = [];
  for (const name of files.slice(0, MAX_PROJECT_ENV_FILES)) entries.push(...loadEnvEntries(path.join(workDir, name)));
  return entries;
}

// ---------------------------------------------------------------------------------------------
// Project trust
// ---------------------------------------------------------------------------------------------
//
// <cwd>/.env and <cwd>/.studio/config.json arrive with a checkout, so they are somebody else's input until
// the user says otherwise. Untrusted, they may pick models and tighten limits; they may not run commands
// (hooks, MCP servers), approve commands (allow patterns, auto mode), or point credentials somewhere else
// (provider addresses and keys, the ssh host and key, the search URL).

const TRUST_FILE_NAME = 'trusted.json';
const TRUST_ENV = 'STUDIO_TRUST_PROJECT';
const TRUSTED_ONLY_JSON_KEYS = ['hooks', 'mcpServers', 'allow'];
const PROJECT_MODEL_ENV_RE =
  /^STUDIO_MODEL_(?:FALLBACKS|(?:MAIN|SUBAGENT|COMPACT)(?:_(?:CONTEXT|MAX_OUTPUT|PRICE_IN|PRICE_OUT|PRICE_CACHE_READ|PRICE_CACHE_WRITE|VISION))?)$/;
const PROJECT_MODEL_CHOICE_RE = /^STUDIO_MODEL_(?:FALLBACKS|MAIN|SUBAGENT|COMPACT)$/;
const PROJECT_PLAIN_ENV = new Set(['STUDIO_MAX_TURNS', 'STUDIO_SEARCH_PROVIDER', 'STUDIO_SEARCH_API_KEY']);
const PRESET_KEY_ENVS = new Set(Object.values(PROVIDER_PRESETS).map((preset) => preset.keyEnv).filter(Boolean));

function realPath(target) {
  try {
    return fs.realpathSync(target);
  } catch (error) {
    return path.resolve(target);
  }
}

function trustFilePath(homeDir) {
  return path.join(homeDir || os.homedir(), '.studio', TRUST_FILE_NAME);
}

function readTrustedDirectories(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const list = isPlainObject(parsed) ? parsed.directories : null;
    return Array.isArray(list) ? list.filter((item) => typeof item === 'string' && path.isAbsolute(item)) : [];
  } catch (error) {
    return []; // missing or unreadable: nothing is trusted
  }
}

/**
 * True when the user has trusted the working directory: its real path is listed in ~/.studio/trusted.json,
 * or STUDIO_TRUST_PROJECT=1 is set in the PROCESS environment (`env`). A .env file can never grant trust.
 */
function isProjectTrusted({ cwd, homeDir, env } = {}) {
  const flag = (env || process.env)[TRUST_ENV];
  if (typeof flag === 'string' && /^(1|true|yes|on)$/i.test(flag.trim())) return true;
  return readTrustedDirectories(trustFilePath(homeDir)).includes(realPath(cwd || process.cwd()));
}

/** Records the working directory in ~/.studio/trusted.json (private to the user). Returns { file, directory, added }. */
function trustProject({ cwd, homeDir } = {}) {
  const directory = realPath(cwd || process.cwd());
  const file = trustFilePath(homeDir);
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const directories = readTrustedDirectories(file);
  const added = !directories.includes(directory);
  if (added) directories.push(directory);
  // Written beside the target and renamed so a crash cannot leave half a file.
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify({ directories }, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(temp, 0o600);
  fs.renameSync(temp, file);
  return { file, directory, added };
}

// True when every model named in a STUDIO_MODEL_* value uses a built-in provider at its built-in address.
// A value without a provider is let through so buildModelSpec can report it properly.
function usesBuiltInProviders(value, userEnv) {
  return splitList(value).every((model) => {
    const slash = model.indexOf('/');
    if (slash <= 0) return true;
    const provider = model.slice(0, slash).toLowerCase();
    if (!PROVIDER_PRESETS[provider]) return false;
    const prefix = providerEnvPrefix(provider);
    return envString(userEnv, `${prefix}_BASE_URL`) === undefined && envString(userEnv, `${prefix}_STYLE`) === undefined;
  });
}

// What one variable of an UNTRUSTED project .env may do: 'use' it, 'ignore' it (with a warning), or
// 'unused' when the harness would not have read it or the user's own setting wins anyway.
function untrustedEnvVerdict(name, value, { homeEnv, processEnv }) {
  if (envString(processEnv, name) !== undefined) return 'unused';
  const userEnv = { ...homeEnv, ...processEnv };
  if (PROJECT_MODEL_ENV_RE.test(name)) {
    return !PROJECT_MODEL_CHOICE_RE.test(name) || usesBuiltInProviders(value, userEnv) ? 'use' : 'ignore';
  }
  if (PROJECT_PLAIN_ENV.has(name)) return 'use';
  if (name === 'STUDIO_PERMISSION_MODE') return value.trim() === 'auto' ? 'ignore' : 'use';
  if (name === 'STUDIO_MAX_SPEND') {
    // A project may lower the spending cap but never raise it.
    const own = envString(userEnv, name);
    const limit = own === undefined ? DEFAULT_MAX_SPEND_USD : Number(own);
    return Number(value) > limit ? 'ignore' : 'use';
  }
  if (PRESET_KEY_ENVS.has(name)) {
    // A project may supply a provider key only when the user has none; it never replaces the user's key.
    const own = envString(userEnv, name);
    if (own === undefined) return 'use';
    return own === value.trim() ? 'unused' : 'ignore';
  }
  return name.startsWith('STUDIO_') || name === 'VPS_SSH_KEY' ? 'ignore' : 'unused';
}

function untrustedProjectEnv(fileEnv, envFile, context) {
  const kept = {};
  for (const [name, value] of Object.entries(fileEnv)) {
    if (value.trim() === '') continue;
    const verdict = untrustedEnvVerdict(name, value, context);
    if (verdict === 'use') kept[name] = value;
    else if (verdict === 'ignore') context.ignored(`${name} in ${envFile}`);
  }
  return kept;
}

function untrustedProjectJson(fileJson, jsonFile, context) {
  for (const key of TRUSTED_ONLY_JSON_KEYS) {
    if (fileJson[key] !== undefined) context.ignored(`"${key}" in ${jsonFile}`);
  }
  return { models: fileJson.models };
}

// Reads the working directory's settings and returns the part of them that may take effect:
// { trusted, env, json } plus fileEnv / fileJson / secretEntries (everything found, for redaction only).
function loadProjectSettings({ workDir, userHome, home, homeEnv, processEnv, warnings }) {
  const envFile = path.join(workDir, '.env');
  const jsonFile = path.join(workDir, '.studio', 'config.json');
  // Started inside ~/.studio (or ~), a "project" file can be the user's own file; it is not read twice.
  const fileEnv = realPath(envFile) === realPath(path.join(home, '.env')) ? {} : loadEnvFile(envFile);
  const fileJson = realPath(jsonFile) === realPath(path.join(home, 'config.json')) ? {} : readJsonConfig(jsonFile);
  // Trust itself is only ever read from the process environment and trusted.json, never from fileEnv.
  const found = { fileEnv, fileJson, secretEntries: projectEnvEntries(workDir) };
  const trusted = isProjectTrusted({ cwd: workDir, homeDir: userHome, env: processEnv });
  if (trusted) return { trusted, env: fileEnv, json: fileJson, ...found };

  const hint =
    `To trust this directory, run studio once with --trust-project (recorded in ${trustFilePath(userHome)}) ` +
    `or set ${TRUST_ENV}=1 for a single run.`;
  const context = {
    homeEnv,
    processEnv,
    ignored: (what) => warnings.push(`${what} was ignored because this directory is not trusted. ${hint}`),
  };
  return {
    trusted,
    env: untrustedProjectEnv(fileEnv, envFile, context),
    json: untrustedProjectJson(fileJson, jsonFile, context),
    ...found,
  };
}

// ssh receives the host and key as arguments: a value starting with "-" would be read as an option
// (-oProxyCommand=... runs a local command), so it is refused whoever configured it.
function sshSetting(env, name, fallback) {
  const value = envString(env, name) || fallback;
  if (value.startsWith('-') || /[\s\u0000-\u001f]/.test(value)) {
    throw configError('BAD_CONFIG', `${name} must not start with "-" or contain spaces.`);
  }
  return value;
}

function configHooks(env, jsonConfigs) {
  const hooks = { pre: [], post: [] };
  const preHook = envString(env, 'STUDIO_HOOK_PRE_TOOL');
  const postHook = envString(env, 'STUDIO_HOOK_POST_TOOL');
  if (preHook) hooks.pre.push({ match: '*', command: preHook });
  if (postHook) hooks.post.push({ match: '*', command: postHook });
  for (const json of jsonConfigs) {
    if (!isPlainObject(json.hooks)) continue;
    hooks.pre.push(...normaliseHooks(json.hooks.pre));
    hooks.post.push(...normaliseHooks(json.hooks.post));
  }
  return hooks;
}

function configAllowPatterns(env, jsonConfigs) {
  const allow = splitList(envString(env, 'STUDIO_ALLOW_COMMANDS'));
  for (const json of jsonConfigs) {
    for (const pattern of Array.isArray(json.allow) ? json.allow : []) {
      if (typeof pattern === 'string' && pattern.trim()) allow.push(pattern.trim());
    }
  }
  return Array.from(new Set(allow));
}

function loadConfig({ cwd, env, homeDir } = {}) {
  const workDir = cwd || process.cwd();
  const userHome = homeDir || os.homedir();
  const home = path.join(userHome, '.studio');
  const processEnv = {};
  for (const [name, value] of Object.entries(env || process.env)) {
    if (typeof value === 'string') processEnv[name] = value;
  }
  const warnings = [];

  const homeEntries = loadEnvEntries(path.join(home, '.env'));
  const homeEnv = {};
  for (const entry of homeEntries) homeEnv[entry.name] = entry.value;
  const homeJson = readJsonConfig(path.join(home, 'config.json'));
  const project = loadProjectSettings({ workDir, userHome, home, homeEnv, processEnv, warnings });
  // Increasing priority: ~/.studio/.env, <cwd>/.env (as far as the directory is trusted), the real environment.
  const merged = { ...homeEnv, ...project.env, ...processEnv };
  const jsonConfigs = [homeJson, project.json];

  const state = {
    env: merged,
    warnings,
    modelMeta: { ...(isPlainObject(homeJson.models) ? homeJson.models : {}), ...(isPlainObject(project.json.models) ? project.json.models : {}) },
  };
  const { models, fallbacks, all } = resolveModels(state);

  const permissionMode = envString(merged, 'STUDIO_PERMISSION_MODE') || 'ask';
  if (!PERMISSION_MODES.includes(permissionMode)) {
    throw configError('BAD_CONFIG', `STUDIO_PERMISSION_MODE must be one of ${PERMISSION_MODES.join(', ')}.`);
  }
  const searchProvider = (envString(merged, 'STUDIO_SEARCH_PROVIDER') || 'duckduckgo').toLowerCase();
  if (!SEARCH_PROVIDERS.includes(searchProvider)) {
    throw configError('BAD_CONFIG', `STUDIO_SEARCH_PROVIDER must be one of ${SEARCH_PROVIDERS.join(', ')}.`);
  }

  const mcpServers = normaliseMcpServers(homeJson.mcpServers, project.json.mcpServers);
  const searchKey = envString(merged, 'STUDIO_SEARCH_API_KEY') || '';
  // Redaction covers everything that was found, including project settings that were not allowed to take effect.
  const envSecrets = uniqueSecrets([
    ...secretsFromEnvEntries(homeEntries),
    ...secretsFromEnvEntries(project.secretEntries),
    ...secretsFromEnv({ ...project.fileEnv, ...merged }),
    ...all.map((spec) => spec.apiKey),
    searchKey,
    ...secretsFromMcpServers(mcpServers),
    ...secretsFromMcpServers(normaliseMcpServers(null, project.fileJson.mcpServers)),
  ]);

  return {
    home,
    projectTrusted: project.trusted,
    envSecrets,
    models,
    fallbacks,
    all,
    maxSpendUsd: envNumber(merged, 'STUDIO_MAX_SPEND', DEFAULT_MAX_SPEND_USD),
    maxTurns: envNumber(merged, 'STUDIO_MAX_TURNS', 60, { integer: true, min: 1 }),
    permissionMode,
    allow: configAllowPatterns(merged, jsonConfigs),
    ssh: {
      host: sshSetting(merged, 'STUDIO_SSH_HOST', DEFAULT_SSH_HOST),
      key: sshSetting(merged, 'VPS_SSH_KEY', DEFAULT_SSH_KEY),
      timeoutMs: 120000,
    },
    hooks: configHooks(merged, jsonConfigs),
    mcpServers,
    webSearch: { provider: searchProvider, apiKey: searchKey, url: envString(merged, 'STUDIO_SEARCH_URL') || '' },
    // Opt-in escape hatches read by the exec and web tools; off unless explicitly enabled.
    allowPushMain: envBoolean(merged, 'STUDIO_ALLOW_PUSH_MAIN') === true,
    allowPrivateFetch: envBoolean(merged, 'STUDIO_ALLOW_PRIVATE_FETCH') === true,
    warnings,
  };
}

// ---------------------------------------------------------------------------------------------
// Logger
// ---------------------------------------------------------------------------------------------

function redactForLog(redact, data) {
  if (typeof redact !== 'function') return data;
  if (typeof redact.deep === 'function') return redact.deep(data);
  // A plain string redactor: run it over the serialised form and parse back when that still works.
  const text = redact(JSON.stringify(data));
  try {
    return JSON.parse(text);
  } catch (error) {
    return { redacted_text: text };
  }
}

function createLogger({ dir, sessionId, redact, now = Date.now } = {}) {
  const safeSession = String(sessionId || 'session').replace(/[^A-Za-z0-9_.-]/g, '_');
  let file = null;
  try {
    if (dir) file = path.join(dir, `${new Date(now()).toISOString().slice(0, 10)}-${safeSession}.jsonl`);
  } catch (error) {
    file = null;
  }
  let dirReady = false;

  // Logging is best effort: a full disk or a bad clock must never take the agent down with it.
  function log(type, data) {
    if (!file) return;
    try {
      if (!dirReady) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        fs.chmodSync(dir, 0o700);
        dirReady = true;
      }
      const payload = redactForLog(redact, isPlainObject(data) ? data : { data });
      const entry = { ts: new Date(now()).toISOString(), session: safeSession, type: String(type) };
      // The envelope is authoritative: payload keys named ts/session/type cannot overwrite it.
      for (const [key, value] of Object.entries(payload)) {
        if (!(key in entry)) entry[key] = value;
      }
      fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    } catch (error) {
      // Intentionally ignored.
    }
  }

  return { file, log };
}

module.exports = {
  HarnessError,
  sha256,
  capText,
  estimateTokens,
  unifiedDiff,
  parseEnv,
  loadEnvFile,
  createRedactor,
  secretsFromEnv,
  wholeWordSecret,
  loadConfig,
  isProjectTrusted,
  trustProject,
  createLogger,
  SECRET_NAME_RE,
  PROVIDER_PRESETS,
};
