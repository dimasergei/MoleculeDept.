'use strict';

// Model providers for the Studio harness.
//
// Two wire styles are supported: OpenAI chat-completions (Venice, OpenRouter, OpenAI, Groq, Ollama, ...) and the
// Anthropic Messages API. Both are driven from the same canonical message format (see the harness contract) and
// both resolve the same result shape, so the agent loop never has to know which one answered.

const { HarnessError } = require('./harness-util.cjs');

const ANTHROPIC_VERSION = '2023-06-01';
const MAX_RETRY_DELAY_MS = 30000;
const ERROR_BODY_CAP = 500;
// Statuses that mean "this provider cannot serve this account or model at all", so the next model in the chain
// should be tried: bad key (401), out of credits (402), no access (403), unknown model (404), retired model (410).
const FALLBACK_STATUSES = new Set([401, 402, 403, 404, 410]);
// Hosts also report the same two problems as a generic 400/422. Those fall back only when the error text is about
// the model or the account; a 400 about the request content would fail the same way on every other model.
const CONTENT_ERROR_STATUSES = new Set([400, 422]);
const MODEL_PROBLEM = new RegExp([
  'model[^.]{0,80}(not found|does not exist|not exist|not available|unavailable|not supported|unsupported',
  '|deprecated|decommissioned|no longer|retired)',
  '|(unknown|invalid|unsupported|no such) model',
  '|not a valid model',
  '|model_not_found',
].join(''), 'i');
const ACCOUNT_PROBLEM = /credit|billing|quota|insufficient (funds|balance)|balance (is )?too low|payment required/i;
const IMAGE_OMITTED = '[image omitted: this model does not accept images]';
const EMPTY_TOOL_ERROR = '(the tool failed without any output)';
const UNSUPPORTED_WORDING = new RegExp(
  'unsupported|not supported|unrecogni[sz]ed|unknown|unexpected|not allowed|not permitted|extra inputs?'
  + '|additional propert|invalid (parameter|argument|field)|no longer',
  'i',
);

class ProviderError extends HarnessError {
  constructor(code, message, extra = {}) {
    super(code, message, extra);
    this.name = 'ProviderError';
    this.status = Number.isFinite(extra.status) ? extra.status : 0;
    this.retryable = Boolean(extra.retryable);
    this.retryAfterMs = Number.isFinite(extra.retryAfterMs) ? extra.retryAfterMs : null;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------------------------

function trimSlash(url) {
  return String(url || '').replace(/\/+$/, '');
}

function isRetryableStatus(status) {
  return status === 408 || status === 409 || status === 429 || status >= 500;
}

// Error text can echo request headers back (some proxies do), so the key is scrubbed from everything we throw.
function scrub(text, spec) {
  let out = String(text == null ? '' : text);
  const key = spec && spec.apiKey ? String(spec.apiKey) : '';
  if (key) out = out.split(key).join('[redacted]');
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]');
  return out;
}

function abortedError() {
  return new HarnessError('ABORTED', 'The model request was interrupted.');
}

function isAbort(signal, error) {
  if (signal && signal.aborted) return true;
  return Boolean(error && (error.name === 'AbortError' || error.code === 'ABORT_ERR' || error.code === 'ABORTED'));
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Waits for the backoff delay but wakes immediately on abort, so Ctrl+C is never stuck behind a 30s Retry-After.
function wait(sleep, ms, signal) {
  if (!signal) return Promise.resolve(sleep(ms));
  if (signal.aborted) return Promise.reject(abortedError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortedError());
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(sleep(ms)).then(
      () => { signal.removeEventListener('abort', onAbort); resolve(); },
      (error) => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}

function parseRetryAfter(value, now) {
  if (value == null || value === '') return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.min(Math.max(seconds, 0) * 1000, MAX_RETRY_DELAY_MS);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return null;
  return Math.min(Math.max(date - now(), 0), MAX_RETRY_DELAY_MS);
}

function backoffDelay(error, attempt, baseDelayMs, random) {
  if (error.retryAfterMs != null) return error.retryAfterMs;
  // Full exponential step with 50-100% jitter so parallel subagents do not retry in lockstep.
  const step = baseDelayMs * 2 ** attempt;
  return Math.min(Math.round(step * (0.5 + random() * 0.5)), MAX_RETRY_DELAY_MS);
}

function safeParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function roughTokens(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value || '');
  return Math.ceil(text.length / 3.5);
}

let callSequence = 0;

// Hosts that omit tool-call ids still need ids that are unique across the whole (possibly resumed) conversation,
// otherwise two tool results could claim the same call.
function syntheticCallId(now) {
  callSequence += 1;
  return `call_${Number(now()).toString(36)}${callSequence}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Canonical -> OpenAI wire
// ---------------------------------------------------------------------------------------------------------------

function imageUrlPart(image) {
  return { type: 'image_url', image_url: { url: `data:${image.media_type};base64,${image.data}` } };
}

// A spec that says vision is off must never be sent image bytes: text-only models answer them with a 400 that
// no retry or fallback can recover from, because the image stays in the transcript.
function acceptsImages(spec) {
  return !spec || spec.vision !== false;
}

function openaiUserContent(content, vision) {
  if (typeof content === 'string') return content;
  const parts = [];
  for (const part of content || []) {
    if (part.type === 'text') parts.push({ type: 'text', text: part.text });
    else if (part.type === 'image') parts.push(vision ? imageUrlPart(part) : { type: 'text', text: IMAGE_OMITTED });
  }
  return parts;
}

function openaiAssistant(message) {
  const out = { role: 'assistant', content: message.content || null };
  if (Array.isArray(message.tool_calls) && message.tool_calls.length) {
    out.tool_calls = message.tool_calls.map((call) => ({
      id: call.id,
      type: 'function',
      // The raw string goes back exactly as the model wrote it so the transcript stays truthful.
      function: { name: call.name, arguments: typeof call.arguments === 'string' ? call.arguments : '{}' },
    }));
    return out;
  }
  out.content = message.content || '';
  return out;
}

function openaiToolMessage(message, vision) {
  let content = String(message.content ?? '');
  const images = Array.isArray(message.images) ? message.images : [];
  if (!vision) {
    for (let count = 0; count < images.length; count += 1) content += `${content ? '\n' : ''}${IMAGE_OMITTED}`;
  }
  return { role: 'tool', tool_call_id: message.tool_call_id, content };
}

function toOpenAiMessages(system, messages, vision = true) {
  const out = [];
  if (system) out.push({ role: 'system', content: system });
  // The tool role cannot carry images, and a user message may not sit between two tool results, so images are
  // held back until the run of tool messages ends.
  let pendingImages = [];
  const flushImages = () => {
    if (!pendingImages.length) return;
    const parts = [{ type: 'text', text: 'Images returned by the tool call(s) above:' }];
    for (const image of pendingImages) parts.push(imageUrlPart(image));
    out.push({ role: 'user', content: parts });
    pendingImages = [];
  };
  for (const message of messages || []) {
    if (message.role !== 'tool') flushImages();
    if (message.role === 'user') {
      out.push({ role: 'user', content: openaiUserContent(message.content, vision) });
    } else if (message.role === 'assistant') {
      out.push(openaiAssistant(message));
    } else if (message.role === 'tool') {
      out.push(openaiToolMessage(message, vision));
      if (vision && Array.isArray(message.images)) pendingImages.push(...message.images);
    }
  }
  flushImages();
  return out;
}

// The optional parts of a chat-completions body that hosts disagree about. api.openai.com takes
// max_completion_tokens for every chat model and rejects max_tokens for its reasoning models; most compatible
// hosts only know max_tokens. Anything else is discovered at run time by adaptOpenAiShape.
function defaultOpenAiShape(spec) {
  const official = /^https?:\/\/api\.openai\.com(\/|$)/i.test(String((spec && spec.baseUrl) || ''));
  return { tokenParam: official ? 'max_completion_tokens' : 'max_tokens', streamOptions: true };
}

// Reads a 400 that complains about one of those optional parts and returns the shape to try instead, or null
// when the error is about something else. `tried` holds what this call already changed, so each part is changed
// at most once and two hosts' worth of complaints can never make the request loop.
function adaptOpenAiShape(shape, error, tried) {
  if (!CONTENT_ERROR_STATUSES.has(error.status)) return null;
  const detail = String(error.detail || error.message || '');
  if (!UNSUPPORTED_WORDING.test(detail)) return null;
  const next = { ...shape };
  let changed = false;
  if (!tried.has('tokenParam') && detail.includes(shape.tokenParam)) {
    next.tokenParam = shape.tokenParam === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens';
    tried.add('tokenParam');
    changed = true;
  }
  if (shape.streamOptions && !tried.has('streamOptions') && /stream_options|include_usage/.test(detail)) {
    next.streamOptions = false;
    tried.add('streamOptions');
    changed = true;
  }
  return changed ? next : null;
}

function buildOpenAiRequest(spec, request, shape = defaultOpenAiShape(spec)) {
  const body = {
    model: spec.model,
    messages: toOpenAiMessages(request.system, request.messages, acceptsImages(spec)),
    stream: true,
  };
  if (shape.streamOptions) body.stream_options = { include_usage: true };
  body[shape.tokenParam] = request.maxOutput || spec.maxOutput || 4096;
  if (Array.isArray(request.tools) && request.tools.length) {
    body.tools = request.tools.map((tool) => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description || '',
        parameters: tool.input_schema || { type: 'object', properties: {} },
      },
    }));
  }
  const headers = { 'content-type': 'application/json', accept: 'text/event-stream' };
  // Local hosts such as Ollama have no key; sending an empty Bearer header makes some of them reject the call.
  if (spec.apiKey) headers.authorization = `Bearer ${spec.apiKey}`;
  return { url: `${trimSlash(spec.baseUrl)}/chat/completions`, headers, body };
}

// ---------------------------------------------------------------------------------------------------------------
// Canonical -> Anthropic wire
// ---------------------------------------------------------------------------------------------------------------

function imageBlock(image) {
  return { type: 'image', source: { type: 'base64', media_type: image.media_type, data: image.data } };
}

// The Messages API answers a text block that is empty or only whitespace with a 400.
function hasText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function anthropicUserBlocks(content, vision) {
  const blocks = [];
  if (typeof content === 'string') {
    if (hasText(content)) blocks.push({ type: 'text', text: content });
  } else {
    for (const part of content || []) {
      if (part.type === 'text' && hasText(part.text)) blocks.push({ type: 'text', text: part.text });
      else if (part.type === 'image') blocks.push(vision ? imageBlock(part) : { type: 'text', text: IMAGE_OMITTED });
    }
  }
  // The API rejects empty content, so an empty turn becomes a visible placeholder instead of a 400.
  if (!blocks.length) blocks.push({ type: 'text', text: '(empty message)' });
  return blocks;
}

function anthropicAssistantBlocks(message, wireId) {
  const blocks = [];
  if (hasText(message.content)) blocks.push({ type: 'text', text: message.content });
  for (const call of message.tool_calls || []) {
    const parsed = safeParse(call.arguments);
    // tool_use.input must be an object; arguments the model got wrong were already answered with an error result.
    blocks.push({
      type: 'tool_use',
      id: wireId(call.id),
      name: call.name,
      input: isPlainObject(parsed) ? parsed : {},
    });
  }
  if (!blocks.length) blocks.push({ type: 'text', text: '(no content)' });
  return blocks;
}

function anthropicToolResult(message, wireId, vision) {
  let text = String(message.content ?? '');
  const images = Array.isArray(message.images) ? message.images : [];
  // An error result must say something; the API rejects is_error together with empty content.
  if (message.is_error && !hasText(text)) text = EMPTY_TOOL_ERROR;
  if (!vision) {
    for (let count = 0; count < images.length; count += 1) text += `${hasText(text) ? '\n' : ''}${IMAGE_OMITTED}`;
  }
  const block = { type: 'tool_result', tool_use_id: wireId(message.tool_call_id), content: text };
  if (vision && images.length) {
    block.content = [];
    if (hasText(text)) block.content.push({ type: 'text', text });
    for (const image of images) block.content.push(imageBlock(image));
  }
  if (message.is_error) block.is_error = true;
  return block;
}

// Anthropic only accepts tool ids made of [A-Za-z0-9_-], while other hosts hand out ids such as
// "functions.bash:0". The returned function rewrites an id the same way every time it is asked, so a tool_use
// and its tool_result stay paired, and never gives two different ids the same wire form. Ids are numbered in
// transcript order, which keeps the rewritten prefix identical from one request to the next (prompt caching).
function anthropicIdMapper() {
  const wireIds = new Map();
  const taken = new Set();
  return (id) => {
    const original = String(id ?? '');
    if (wireIds.has(original)) return wireIds.get(original);
    const base = original.replace(/[^A-Za-z0-9_-]/g, '_') || 'call';
    let wire = base;
    for (let suffix = 2; taken.has(wire); suffix += 1) wire = `${base}_${suffix}`;
    taken.add(wire);
    wireIds.set(original, wire);
    return wire;
  };
}

function toAnthropicMessages(messages, vision = true) {
  const out = [];
  const wireId = anthropicIdMapper();
  let toolRun = null;
  for (const message of messages || []) {
    if (message.role === 'tool') {
      // Every result for one assistant turn must arrive in a single user message.
      if (!toolRun) {
        toolRun = { role: 'user', content: [] };
        out.push(toolRun);
      }
      toolRun.content.push(anthropicToolResult(message, wireId, vision));
      continue;
    }
    toolRun = null;
    if (message.role === 'user') {
      out.push({ role: 'user', content: anthropicUserBlocks(message.content, vision) });
    } else if (message.role === 'assistant') {
      out.push({ role: 'assistant', content: anthropicAssistantBlocks(message, wireId) });
    }
  }
  return out;
}

function buildAnthropicRequest(spec, request) {
  const cache = Boolean(spec.cache);
  const marker = { type: 'ephemeral' };
  const messages = toAnthropicMessages(request.messages, acceptsImages(spec));
  const body = {
    model: spec.model,
    max_tokens: request.maxOutput || spec.maxOutput || 4096,
    stream: true,
    messages,
  };
  if (request.system) {
    body.system = cache
      ? [{ type: 'text', text: request.system, cache_control: marker }]
      : request.system;
  }
  if (Array.isArray(request.tools) && request.tools.length) {
    body.tools = request.tools.map((tool) => ({
      name: tool.name,
      description: tool.description || '',
      input_schema: tool.input_schema || { type: 'object', properties: {} },
    }));
    if (cache) body.tools[body.tools.length - 1].cache_control = marker;
  }
  if (cache && messages.length) {
    // Breakpoint on the newest block: the next turn re-reads everything up to here from the cache.
    const last = messages[messages.length - 1].content;
    last[last.length - 1] = { ...last[last.length - 1], cache_control: marker };
  }
  const headers = {
    'content-type': 'application/json',
    accept: 'text/event-stream',
    'anthropic-version': ANTHROPIC_VERSION,
  };
  if (spec.apiKey) headers['x-api-key'] = spec.apiKey;
  return { url: `${trimSlash(spec.baseUrl)}/v1/messages`, headers, body };
}

// ---------------------------------------------------------------------------------------------------------------
// SSE reading
// ---------------------------------------------------------------------------------------------------------------

// Yields { event, data } for every server-sent event. Chunks can split anywhere (mid line, mid UTF-8 sequence),
// so text is buffered until a full line is available.
async function* readSse(body) {
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let event = '';
  let data = [];
  const takeEvent = () => {
    const ready = data.length ? { event, data: data.join('\n') } : null;
    event = '';
    data = [];
    return ready;
  };
  const feedLine = (line) => {
    if (line === '') return takeEvent();
    if (line.startsWith(':')) return null;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
    return null;
  };
  for await (const chunk of body) {
    buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline !== -1) {
      const line = buffer.slice(0, newline).replace(/\r$/, '');
      buffer = buffer.slice(newline + 1);
      const ready = feedLine(line);
      if (ready) yield ready;
      newline = buffer.indexOf('\n');
    }
  }
  buffer += decoder.decode();
  if (buffer) feedLine(buffer.replace(/\r$/, ''));
  const tail = takeEvent();
  if (tail) yield tail;
}

// ---------------------------------------------------------------------------------------------------------------
// OpenAI responses
// ---------------------------------------------------------------------------------------------------------------

function openaiStop(reason, hasToolCalls) {
  if (reason === 'length') return 'length';
  if (hasToolCalls || reason === 'tool_calls' || reason === 'function_call') return 'tool_calls';
  return 'stop';
}

function openaiUsage(usage) {
  if (!isPlainObject(usage)) return null;
  const details = usage.prompt_tokens_details || {};
  return {
    input_tokens: Number(usage.prompt_tokens) || 0,
    output_tokens: Number(usage.completion_tokens) || 0,
    cached_tokens: Number(details.cached_tokens) || 0,
    cache_write_tokens: Number(details.cache_write_tokens) || 0,
    cost: typeof usage.cost === 'number' && Number.isFinite(usage.cost) ? usage.cost : null,
  };
}

// A body that closes cleanly before the host said the answer was finished (proxy idle cut, gateway timeout) is
// a transport failure, not an answer. It is retryable here; chat() turns that off when text was already shown,
// and the text that did arrive travels on the error as `partial` so the caller can still keep it.
function incompleteStreamError(spec, content) {
  const extra = { status: 0, retryable: true };
  if (content) extra.partial = content;
  return new ProviderError(
    'PROVIDER_STREAM',
    `${spec.id} closed the stream before the answer was complete.`,
    extra,
  );
}

function streamErrorFromPayload(spec, error) {
  const message = isPlainObject(error) ? error.message || error.type || JSON.stringify(error) : String(error);
  const type = isPlainObject(error) ? String(error.type || error.code || '') : '';
  let status = 400;
  if (/overloaded/i.test(type)) status = 529;
  else if (/rate_limit|429/i.test(type)) status = 429;
  else if (/api_error|server_error|timeout|unavailable|5\d\d/i.test(type)) status = 500;
  return new ProviderError(
    'PROVIDER_STREAM',
    scrub(`${spec.id} reported an error mid-stream: ${message}`, spec).slice(0, ERROR_BODY_CAP + 80),
    { status, retryable: isRetryableStatus(status) },
  );
}

async function readOpenAiStream(spec, response, request, state, deps) {
  let content = '';
  let reason = null;
  let usage = null;
  let model = spec.model;
  let finished = false;
  // Calls in the order they first appeared. The host's `index` only says which open call a fragment continues;
  // it is not trusted as an identity, because some hosts send every parallel call whole with index 0.
  const calls = [];
  const openByIndex = new Map();
  let lastSlot = null;

  const slotFor = (fragment) => {
    const indexed = Number.isInteger(fragment.index);
    let slot = indexed ? openByIndex.get(fragment.index) : lastSlot;
    if (slot && fragment.id && slot.id !== fragment.id) {
      // A different id is a different call. Without `index` any fresh id starts one; with it, only an id that
      // replaces one already seen does, since a call may legitimately get its id after its first fragment.
      if (!indexed || slot.id) slot = null;
    }
    if (!slot) {
      slot = { id: '', name: '', arguments: '' };
      calls.push(slot);
      if (indexed) openByIndex.set(fragment.index, slot);
    }
    lastSlot = slot;
    return slot;
  };

  const addName = (slot, name) => {
    // Names normally arrive once or in pieces, but some hosts repeat the whole name on every fragment.
    if (name !== slot.name) slot.name += name;
  };

  for await (const event of readSse(response.body)) {
    if (event.data === '[DONE]') {
      finished = true;
      break;
    }
    const chunk = safeParse(event.data);
    if (!isPlainObject(chunk)) continue;
    if (chunk.error) throw streamErrorFromPayload(spec, chunk.error);
    if (chunk.model) model = chunk.model;
    if (chunk.usage) usage = openaiUsage(chunk.usage) || usage;
    const choice = Array.isArray(chunk.choices) ? chunk.choices[0] : null;
    if (!choice) continue;
    if (choice.finish_reason) {
      reason = choice.finish_reason;
      finished = true;
    }
    const delta = choice.delta || {};
    if (typeof delta.content === 'string' && delta.content) {
      content += delta.content;
      state.emitted = true;
      if (request.onText) request.onText(delta.content);
    }
    for (const fragment of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
      const slot = slotFor(fragment);
      const fn = fragment.function || {};
      if (typeof fn.name === 'string' && fn.name) addName(slot, fn.name);
      if (fragment.id) slot.id = fragment.id;
      if (typeof fn.arguments === 'string') slot.arguments += fn.arguments;
    }
  }
  if (!finished) throw incompleteStreamError(spec, content);

  const toolCalls = calls
    .filter((call) => call && (call.name || call.arguments))
    .map((call) => ({ id: call.id || syntheticCallId(deps.now), name: call.name, arguments: call.arguments }));
  return { content, toolCalls, usage, stop: openaiStop(reason, toolCalls.length > 0), model };
}

function openaiMessageText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((part) => (part && typeof part.text === 'string' ? part.text : '')).join('');
}

function readOpenAiJson(spec, payload, request, state, deps) {
  if (payload.error) throw streamErrorFromPayload(spec, payload.error);
  const choice = Array.isArray(payload.choices) ? payload.choices[0] || {} : {};
  const message = choice.message || {};
  const content = openaiMessageText(message.content);
  if (content) {
    state.emitted = true;
    if (request.onText) request.onText(content);
  }
  const toolCalls = (Array.isArray(message.tool_calls) ? message.tool_calls : []).map((call) => {
    const fn = call.function || {};
    const raw = typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments ?? {});
    return { id: call.id || syntheticCallId(deps.now), name: fn.name || '', arguments: raw };
  });
  return {
    content,
    toolCalls,
    usage: openaiUsage(payload.usage),
    stop: openaiStop(choice.finish_reason, toolCalls.length > 0),
    model: payload.model || spec.model,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Anthropic responses
// ---------------------------------------------------------------------------------------------------------------

function anthropicStop(reason) {
  if (reason === 'tool_use') return 'tool_calls';
  if (reason === 'max_tokens' || reason === 'model_context_window_exceeded') return 'length';
  return 'stop';
}

// Anthropic reports uncached, cache-read and cache-write input separately. They are summed so `input_tokens`
// means "everything the model read", the same as prompt_tokens on the OpenAI side; the cached parts are kept
// next to it because they are billed at different rates (see priceUsage).
function mergeAnthropicUsage(into, usage) {
  if (!isPlainObject(usage)) return into;
  const next = into || { fresh: 0, read: 0, written: 0, output: 0 };
  if (Number.isFinite(usage.input_tokens)) next.fresh = usage.input_tokens;
  if (Number.isFinite(usage.cache_read_input_tokens)) next.read = usage.cache_read_input_tokens;
  if (Number.isFinite(usage.cache_creation_input_tokens)) next.written = usage.cache_creation_input_tokens;
  if (Number.isFinite(usage.output_tokens)) next.output = usage.output_tokens;
  return next;
}

function anthropicUsage(raw) {
  if (!raw) return null;
  return {
    input_tokens: raw.fresh + raw.read + raw.written,
    output_tokens: raw.output,
    cached_tokens: raw.read,
    cache_write_tokens: raw.written,
    cost: null,
  };
}

async function readAnthropicStream(spec, response, request, state) {
  let content = '';
  let reason = null;
  let usage = null;
  let model = spec.model;
  let finished = false;
  const blocks = new Map();

  for await (const event of readSse(response.body)) {
    const payload = safeParse(event.data);
    if (!isPlainObject(payload)) continue;
    const type = payload.type || event.event;
    if (type === 'error') {
      throw streamErrorFromPayload(spec, payload.error);
    } else if (type === 'message_start') {
      const message = payload.message || {};
      if (message.model) model = message.model;
      usage = mergeAnthropicUsage(usage, message.usage);
    } else if (type === 'content_block_start') {
      const block = payload.content_block || {};
      blocks.set(payload.index, {
        type: block.type,
        id: block.id || '',
        name: block.name || '',
        json: '',
        initial: block.input,
      });
      if (block.type === 'text' && block.text) {
        content += block.text;
        state.emitted = true;
        if (request.onText) request.onText(block.text);
      }
    } else if (type === 'content_block_delta') {
      const delta = payload.delta || {};
      const block = blocks.get(payload.index);
      if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
        content += delta.text;
        state.emitted = true;
        if (request.onText) request.onText(delta.text);
      } else if (delta.type === 'input_json_delta' && block && typeof delta.partial_json === 'string') {
        // Kept as the raw string: the loop decides whether it parses, so a truncated call is visible as such.
        block.json += delta.partial_json;
      }
    } else if (type === 'message_delta') {
      if (payload.delta && payload.delta.stop_reason) {
        reason = payload.delta.stop_reason;
        finished = true;
      }
      usage = mergeAnthropicUsage(usage, payload.usage);
    } else if (type === 'message_stop') {
      finished = true;
    }
    // ping, content_block_stop and unknown future events need no action.
  }
  if (!finished) throw incompleteStreamError(spec, content);

  const toolCalls = [];
  for (const index of [...blocks.keys()].sort((a, b) => a - b)) {
    const block = blocks.get(index);
    if (block.type !== 'tool_use') continue;
    let raw = block.json;
    if (!raw) raw = isPlainObject(block.initial) ? JSON.stringify(block.initial) : '{}';
    toolCalls.push({ id: block.id, name: block.name, arguments: raw });
  }
  return { content, toolCalls, usage: anthropicUsage(usage), stop: anthropicStop(reason), model };
}

function readAnthropicJson(spec, payload, request, state) {
  if (payload.type === 'error' || payload.error) throw streamErrorFromPayload(spec, payload.error);
  let content = '';
  const toolCalls = [];
  for (const block of Array.isArray(payload.content) ? payload.content : []) {
    if (block.type === 'text' && typeof block.text === 'string') content += block.text;
    else if (block.type === 'tool_use') {
      toolCalls.push({ id: block.id, name: block.name, arguments: JSON.stringify(block.input ?? {}) });
    }
  }
  if (content) {
    state.emitted = true;
    if (request.onText) request.onText(content);
  }
  return {
    content,
    toolCalls,
    usage: anthropicUsage(mergeAnthropicUsage(null, payload.usage)),
    stop: anthropicStop(payload.stop_reason),
    model: payload.model || spec.model,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------------------------------------------

function priceOr(value, fallback) {
  const number = value == null || value === '' ? NaN : Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

// USD for one reply. `input_tokens` is the whole prompt; the part read from the cache and the part written to it
// are billed at their own rates (USD per 1M tokens): spec.priceCacheRead / spec.priceCacheWrite when given,
// otherwise the published ratios - Anthropic reads at 10% and writes at 125% of the input price, OpenAI-style
// hosts read at 50% and do not charge extra for writes.
function priceUsage(spec, usage) {
  const anthropic = spec.style === 'anthropic';
  const priceIn = Number(spec.priceIn) || 0;
  const priceOut = Number(spec.priceOut) || 0;
  const priceRead = priceOr(spec.priceCacheRead, priceIn * (anthropic ? 0.1 : 0.5));
  const priceWrite = priceOr(spec.priceCacheWrite, priceIn * (anthropic ? 1.25 : 1));
  const total = Math.max(0, Number(usage.input_tokens) || 0);
  const read = Math.min(total, Math.max(0, Number(usage.cached_tokens) || 0));
  const written = Math.min(total - read, Math.max(0, Number(usage.cache_write_tokens) || 0));
  const fresh = total - read - written;
  const output = Math.max(0, Number(usage.output_tokens) || 0);
  return (fresh * priceIn + read * priceRead + written * priceWrite + output * priceOut) / 1e6;
}

function finishResult(spec, request, parsed) {
  let usage = parsed.usage;
  let estimated = false;
  if (!usage) {
    // Some hosts never report usage. A rough estimate keeps the spend cap and context maths from going blind.
    estimated = true;
    usage = {
      input_tokens: roughTokens(request.system || '') + roughTokens(request.messages || []),
      output_tokens: roughTokens(parsed.content) + roughTokens(parsed.toolCalls),
      cached_tokens: 0,
      cache_write_tokens: 0,
      cost: null,
    };
  }
  const priced = priceUsage(spec, usage);
  const explicit = usage.cost != null;
  const result = {
    content: parsed.content,
    tool_calls: parsed.toolCalls,
    usage: {
      input_tokens: usage.input_tokens,
      output_tokens: usage.output_tokens,
      cached_tokens: usage.cached_tokens,
      cache_write_tokens: usage.cache_write_tokens || 0,
    },
    cost_usd: explicit ? usage.cost : priced,
    cost_known: explicit ? true : Boolean(spec.priceKnown),
    stop_reason: parsed.stop,
    model: parsed.model || spec.model,
  };
  if (estimated) result.usage.estimated = true;
  return result;
}

function errorDetail(text) {
  const payload = safeParse(text);
  if (isPlainObject(payload)) {
    const error = payload.error;
    if (isPlainObject(error) && error.message) return String(error.message);
    if (typeof error === 'string') return error;
    if (payload.message) return String(payload.message);
  }
  return String(text || '').replace(/\s+/g, ' ').trim();
}

// True when an HTTP failure is about the provider, account or model rather than about what was sent, so the
// same request has a real chance on the next model of the chain.
function isProviderProblem(status, detail) {
  if (FALLBACK_STATUSES.has(status)) return true;
  if (!CONTENT_ERROR_STATUSES.has(status)) return false;
  return MODEL_PROBLEM.test(detail) || ACCOUNT_PROBLEM.test(detail);
}

async function httpError(spec, response, now) {
  let text = '';
  try {
    text = await response.text();
  } catch {
    text = '';
  }
  const status = response.status;
  const detail = scrub(errorDetail(text), spec).slice(0, ERROR_BODY_CAP);
  let hint = '';
  if (status === 401 || status === 403) hint = ' Check the API key configured for this provider.';
  else if (status === 402) hint = ' Check the credit balance of this provider account.';
  else if (status === 404) hint = ' Check the model id and base URL.';
  return new ProviderError(
    'PROVIDER_HTTP',
    `${spec.id} returned HTTP ${status}${detail ? `: ${detail}` : ''}.${hint}`,
    {
      status,
      retryable: isRetryableStatus(status),
      retryAfterMs: parseRetryAfter(response.headers.get('retry-after'), now),
      fallback: isProviderProblem(status, detail),
      detail,
    },
  );
}

function networkError(spec, error) {
  const cause = error && error.cause && error.cause.message ? ` (${error.cause.message})` : '';
  const message = scrub(`${spec.id} request failed: ${(error && error.message) || error}${cause}`, spec);
  return new ProviderError('PROVIDER_NETWORK', message.slice(0, ERROR_BODY_CAP + 80), { status: 0, retryable: true });
}

function createProvider(spec, deps = {}) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const sleep = deps.sleep || defaultSleep;
  const now = deps.now || Date.now;
  const random = deps.random || Math.random;
  const maxRetries = Number.isInteger(deps.maxRetries) ? deps.maxRetries : 4;
  const baseDelayMs = Number.isFinite(deps.baseDelayMs) ? deps.baseDelayMs : 500;
  const anthropic = spec.style === 'anthropic';
  // The body shape this host last accepted; learned once, then reused for every later call on this provider.
  let openaiShape = anthropic ? null : defaultOpenAiShape(spec);

  async function attempt(wire, request, state) {
    const response = await fetchImpl(wire.url, {
      method: 'POST',
      headers: wire.headers,
      body: JSON.stringify(wire.body),
      signal: request.signal,
    });
    if (!response.ok) throw await httpError(spec, response, now);
    const type = String(response.headers.get('content-type') || '').toLowerCase();
    if (type.includes('application/json')) {
      const payload = safeParse(await response.text());
      if (!isPlainObject(payload)) {
        throw new ProviderError('PROVIDER_BAD_RESPONSE', `${spec.id} returned a body that is not valid JSON.`, {
          status: response.status,
          retryable: true,
        });
      }
      return anthropic
        ? readAnthropicJson(spec, payload, request, state)
        : readOpenAiJson(spec, payload, request, state, { now });
    }
    if (!response.body) {
      throw new ProviderError('PROVIDER_BAD_RESPONSE', `${spec.id} returned an empty response body.`, {
        status: response.status,
        retryable: true,
      });
    }
    return anthropic
      ? readAnthropicStream(spec, response, request, state)
      : readOpenAiStream(spec, response, request, state, { now });
  }

  async function chat(request = {}) {
    const signal = request.signal;
    let shape = openaiShape;
    let wire = anthropic ? buildAnthropicRequest(spec, request) : buildOpenAiRequest(spec, request, shape);
    const reshaped = new Set();
    let tries = 0;
    for (;;) {
      if (signal && signal.aborted) throw abortedError();
      const state = { emitted: false };
      try {
        const parsed = await attempt(wire, request, state);
        if (!anthropic) openaiShape = shape;
        return finishResult(spec, request, parsed);
      } catch (error) {
        if (isAbort(signal, error)) throw abortedError();
        const failure = error instanceof ProviderError ? error : networkError(spec, error);
        // Text already streamed to the user cannot be taken back, so a retry (or fallback) would print it twice.
        if (state.emitted) failure.retryable = false;
        const nextShape = anthropic ? null : adaptOpenAiShape(shape, failure, reshaped);
        if (nextShape) {
          // The host rejected an optional parameter, not the request: resend at once in the shape it asked for.
          shape = nextShape;
          wire = buildOpenAiRequest(spec, request, shape);
          continue;
        }
        if (!failure.retryable || tries >= maxRetries) throw failure;
        await wait(sleep, backoffDelay(failure, tries, baseDelayMs, random), signal);
        tries += 1;
      }
    }
  }

  return { spec, chat };
}

// ---------------------------------------------------------------------------------------------------------------
// Fallback chain
// ---------------------------------------------------------------------------------------------------------------

function shouldFallBack(error) {
  if (!(error instanceof ProviderError)) return false;
  return error.retryable || error.fallback === true || FALLBACK_STATUSES.has(error.status);
}

function createChain(specs, deps = {}) {
  const list = (specs || []).filter(Boolean);
  const providers = list.map((spec) => createProvider(spec, deps));
  // The chain stays on the provider that last answered: going back to a dead one would cost a full round of
  // retries with backoff on every single turn.
  let active = 0;

  function current() {
    return list[active] || null;
  }

  async function chat(request, options = {}) {
    if (!providers.length) {
      throw new HarnessError('NO_MODEL', 'No model is configured. Set STUDIO_MODEL_MAIN=<provider>/<model>.');
    }
    for (let index = active; ; index += 1) {
      try {
        const result = await providers[index].chat(request);
        active = index;
        return { ...result, spec: list[index] };
      } catch (error) {
        const next = list[index + 1];
        if (!next || !shouldFallBack(error)) throw error;
        if (typeof options.onFallback === 'function') {
          options.onFallback({
            from: list[index].id,
            to: next.id,
            reason: error.message,
            fromSpec: list[index],
            toSpec: next,
            error,
          });
        }
      }
    }
  }

  return { specs: list, current, chat };
}

// ---------------------------------------------------------------------------------------------------------------
// Self-test
// ---------------------------------------------------------------------------------------------------------------

const PING_TOOL = {
  name: 'studio_ping',
  description: 'Connectivity check. Call it with the value "pong".',
  input_schema: {
    type: 'object',
    properties: { value: { type: 'string', description: 'Must be exactly "pong".' } },
    required: ['value'],
  },
};

// Proves the one thing the harness cannot work without: the model answers with a well-formed tool call.
async function selfTest(spec, deps = {}) {
  const now = deps.now || Date.now;
  const started = now();
  const id = (spec && spec.id) || 'unknown';
  const done = (ok, detail) => ({ id, ok, detail, ms: Math.max(0, now() - started) });
  const controller = new AbortController();
  const timeoutMs = Number.isFinite(deps.timeoutMs) ? deps.timeoutMs : 30000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();
  const forward = () => controller.abort();
  if (deps.signal) {
    if (deps.signal.aborted) controller.abort();
    else deps.signal.addEventListener('abort', forward, { once: true });
  }
  try {
    if (!spec) return done(false, 'No model is configured.');
    const provider = createProvider(spec, {
      ...deps,
      maxRetries: Number.isInteger(deps.maxRetries) ? deps.maxRetries : 1,
    });
    const result = await provider.chat({
      system: 'You are running a connectivity self-test. Reply only by calling the requested tool.',
      messages: [{ role: 'user', content: 'Call the studio_ping tool with {"value": "pong"}.' }],
      tools: [PING_TOOL],
      signal: controller.signal,
      maxOutput: 256,
    });
    const call = result.tool_calls.find((entry) => entry.name === PING_TOOL.name);
    if (!call) {
      const said = result.content ? ` It answered with text instead: ${result.content.slice(0, 120)}` : '';
      return done(false, `The model did not call ${PING_TOOL.name}; it may not support tool calling.${said}`);
    }
    const args = safeParse(call.arguments);
    if (!isPlainObject(args)) {
      return done(false, `The tool call arguments were not valid JSON: ${String(call.arguments).slice(0, 120)}`);
    }
    if (args.value !== 'pong') {
      return done(false, `The tool call carried the wrong value: ${JSON.stringify(args).slice(0, 120)}`);
    }
    return done(true, `Tool calling works (${result.model}).`);
  } catch (error) {
    const timedOut = controller.signal.aborted && !(deps.signal && deps.signal.aborted);
    const detail = timedOut && error && error.code === 'ABORTED'
      ? `No answer within ${timeoutMs} ms.`
      : scrub((error && error.message) || String(error), spec);
    return done(false, detail);
  } finally {
    clearTimeout(timer);
    if (deps.signal) deps.signal.removeEventListener('abort', forward);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// repairJson
// ---------------------------------------------------------------------------------------------------------------

function stripFences(text) {
  const fenced = text.match(/```[A-Za-z0-9_-]*[ \t]*\r?\n?([\s\S]*?)```/);
  return fenced ? fenced[1] : text;
}

function outermostObject(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return start !== -1 && end > start ? text.slice(start, end + 1) : null;
}

function readQuoted(text, start) {
  // Returns the decoded-enough body of a quoted run and the index just past its closing quote.
  const quote = text[start];
  let body = '';
  let index = start + 1;
  while (index < text.length && text[index] !== quote) {
    const char = text[index];
    if (char === '\\' && index + 1 < text.length) {
      const next = text[index + 1];
      // \' is not a JSON escape; inside a converted string it is just an apostrophe.
      body += next === "'" ? "'" : char + next;
      index += 2;
    } else if (char === '"') {
      body += '\\"';
      index += 1;
    } else if (char === '\n') {
      body += '\\n';
      index += 1;
    } else if (char === '\r') {
      body += '\\r';
      index += 1;
    } else if (char === '\t') {
      body += '\\t';
      index += 1;
    } else {
      body += char;
      index += 1;
    }
  }
  return { body, end: index < text.length ? index + 1 : index, closed: index < text.length };
}

function lastSignificant(out) {
  for (let index = out.length - 1; index >= 0; index -= 1) {
    if (!/\s/.test(out[index])) return out[index];
  }
  return '';
}

function nextSignificant(text, from) {
  for (let index = from; index < text.length; index += 1) {
    if (!/\s/.test(text[index])) return text[index];
  }
  return '';
}

// One string-aware pass that fixes the mistakes models actually make, without touching text inside strings.
function normaliseJsonish(text) {
  let out = '';
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === '"' || char === "'") {
      const quoted = readQuoted(text, index);
      if (!quoted.closed) return null;
      out += `"${quoted.body}"`;
      index = quoted.end;
    } else if (char === ',') {
      const next = nextSignificant(text, index + 1);
      if (next !== '}' && next !== ']') out += char;
      index += 1;
    } else if (/[A-Za-z_$]/.test(char)) {
      let end = index;
      while (end < text.length && /[A-Za-z0-9_$-]/.test(text[end])) end += 1;
      const word = text.slice(index, end);
      const previous = lastSignificant(out);
      const isKey = (previous === '{' || previous === ',') && nextSignificant(text, end) === ':';
      out += isKey ? `"${word}"` : word;
      index = end;
    } else {
      out += char;
      index += 1;
    }
  }
  return out;
}

// Tolerant second-chance parser for tool arguments. It only repairs syntax; it never invents missing content,
// so a truncated call still fails instead of running with half its arguments.
function repairJson(text) {
  if (text != null && typeof text === 'object') return { ok: true, value: text };
  const source = String(text == null ? '' : text).trim();
  // A tool without parameters is often called with an empty argument string.
  if (!source) return { ok: true, value: {} };
  const direct = safeParse(source);
  if (direct !== undefined) return { ok: true, value: direct };

  const candidates = [];
  const unfenced = stripFences(source).trim();
  for (const candidate of [unfenced, outermostObject(unfenced), outermostObject(source)]) {
    if (candidate && !candidates.includes(candidate)) candidates.push(candidate);
  }
  for (const candidate of candidates) {
    const plain = safeParse(candidate);
    if (plain !== undefined) return { ok: true, value: plain };
    const repaired = normaliseJsonish(candidate);
    const value = repaired == null ? undefined : safeParse(repaired);
    if (value !== undefined) return { ok: true, value };
  }
  return { ok: false, value: null };
}

module.exports = {
  ProviderError,
  createProvider,
  createChain,
  selfTest,
  repairJson,
  // Exported for tests and for callers that want to inspect the exact wire payload.
  buildOpenAiRequest,
  buildAnthropicRequest,
  PING_TOOL,
};
