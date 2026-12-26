'use strict';

// Context-window bookkeeping: a read cache that lets read_file answer "unchanged", and compaction that
// shrinks a canonical message list without ever leaving a tool result without its tool call.
// Compaction works in three steps and stops as soon as the list is small enough: stub out old tool
// output, replace older turns with ONE summary (the user's current request stays word for word in
// front of it), and finally shorten tool outputs that are still too long.

const { AsyncLocalStorage } = require('node:async_hooks');
const { estimateTokens, capText } = require('./harness-util.cjs');

const COMPACT_TRIGGER = 0.75;
const COMPACT_TARGET = 0.6;
const KEEP_TOOL_OUTPUTS = 6;
const KEEP_MESSAGES = 6;
const SUMMARY_MARKER = '[Summary of earlier conversation]';
const ELIDED_PREFIX = '[tool output elided during compaction:';
const SHORTENED_PREFIX = '[tool output shortened during compaction:';
const SUMMARY_CAP = 12000;
const TRANSCRIPT_CAP = 60000;
const EARLIER_SUMMARY_CAP = 3000;
// Older turns smaller than this share of the budget are not worth a summariser call: the summary
// would save next to nothing and, with a paid model, cost money on every turn.
const MIN_SUMMARY_SHARE = 0.05;
const MIN_TOOL_EXCERPT = 400;
const CHARS_PER_TOKEN = 3.5;
const FILE_WRITING_TOOLS = new Set(['write_file', 'edit_file']);

const SUMMARY_SYSTEM =
  'You compress an AI coding agent\'s conversation so the agent can continue the work with less context. ' +
  'Write a factual summary with these sections: Goal (what the user asked for, in their words), ' +
  'Done so far (files changed, commands run, results), Key facts (paths, names, decisions, errors seen), ' +
  'Next steps. Be specific, keep identifiers exact, do not invent anything, do not address the user.';

// ---------------------------------------------------------------------------------------------
// File cache
// ---------------------------------------------------------------------------------------------

function createFileCache() {
  const hashes = new Map();
  const SEPARATOR = '\u0000';
  // Which tool call is recording. A call the user interrupted keeps running in the background (its
  // promise was only abandoned), so it can reach record() long after the model was told "[interrupted]".
  const calls = new AsyncLocalStorage();

  function key(path, start, end) {
    return [path, start == null ? '' : start, end == null ? '' : end].join(SEPARATOR);
  }

  return {
    key,
    seen(path, hash, start, end) {
      return hashes.get(key(path, start, end)) === hash;
    },
    record(path, hash, start, end) {
      const owner = calls.getStore();
      // What an abandoned call read was never delivered, so it must not count as seen.
      if (owner && owner.abandoned) return;
      const cached = key(path, start, end);
      hashes.set(cached, hash);
      if (owner) owner.recorded.push(cached);
    },
    // Runs one tool call and returns its promise together with abandon(), which takes back everything
    // the call has recorded and makes it unable to record anything more, however late it finishes.
    track(run) {
      const owner = { abandoned: false, recorded: [] };
      return {
        promise: calls.run(owner, run),
        abandon() {
          owner.abandoned = true;
          for (const cached of owner.recorded) hashes.delete(cached);
          owner.recorded.length = 0;
        },
      };
    },
    // Every cached range of the file goes: after a write none of them describes the file any more.
    invalidate(path) {
      const prefix = `${path}${SEPARATOR}`;
      for (const cached of Array.from(hashes.keys())) {
        if (cached.startsWith(prefix)) hashes.delete(cached);
      }
    },
    reset() {
      hashes.clear();
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Message helpers
// ---------------------------------------------------------------------------------------------

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (part && part.type === 'text') return String(part.text || '');
      if (part && part.type === 'image') return '[image]';
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function isSummaryMessage(message) {
  return message.role === 'user' && typeof message.content === 'string' && message.content.startsWith(SUMMARY_MARKER);
}

function lastIndexOfRole(messages, role) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].role === role) return index;
  }
  return -1;
}

// A tool message is only valid directly after its assistant message (or after a sibling tool result),
// so a cut point may never land on one: walk back to the assistant message that issued the calls.
function alignToTurnStart(messages, index) {
  let start = Math.max(0, Math.min(index, messages.length));
  while (start > 0 && start < messages.length && messages[start].role === 'tool') start -= 1;
  return start;
}

// Step 1: replace all but the newest few tool outputs with a one-line stub.
function elideOldToolOutput(messages) {
  let remaining = KEEP_TOOL_OUTPUTS;
  let changed = false;
  const result = messages.slice();
  for (let index = result.length - 1; index >= 0; index -= 1) {
    const message = result[index];
    if (message.role !== 'tool') continue;
    if (remaining > 0) {
      remaining -= 1;
      continue;
    }
    const content = typeof message.content === 'string' ? message.content : '';
    const hasImages = Array.isArray(message.images) && message.images.length > 0;
    if (content.startsWith(ELIDED_PREFIX) && !hasImages) continue;
    const firstLine = content.split('\n', 1)[0].slice(0, 160);
    const stub = `${ELIDED_PREFIX} ${content.length} chars. First line: ${firstLine}]`;
    // Stubbing a short output would make it longer; only its images are worth dropping.
    if (stub.length >= content.length && !hasImages) continue;
    const replacement = { ...message, content: stub.length < content.length ? stub : content };
    delete replacement.images;
    result[index] = replacement;
    changed = true;
  }
  return { messages: result, changed };
}

function toolCallArguments(call) {
  try {
    const parsed = JSON.parse(call.arguments);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (error) {
    return {};
  }
}

// Keeps the beginning and the end of a long text; the middle matters least.
function middleCut(text, max, note) {
  if (text.length <= max) return text;
  const head = text.slice(0, Math.floor(max * 0.3));
  const tail = text.slice(text.length - Math.floor(max * 0.7));
  return `${head}\n\n...[${note}]...\n\n${tail}`;
}

function summaryText(message) {
  return message.content.slice(SUMMARY_MARKER.length).trim();
}

// What an earlier deterministic summary contributes to the next one. Its "Last assistant message" is
// stale by now and its own "Earlier summary:" heading is dropped, so repeated compactions produce one
// flat running summary instead of a summary of a summary of a summary.
function carriedForward(earlier) {
  const stale = earlier.indexOf('\nLast assistant message:');
  const lines = (stale === -1 ? earlier : earlier.slice(0, stale)).split('\n');
  const flat = lines.filter((line) => line.trim() !== 'Earlier summary:').join('\n').trim();
  return middleCut(flat, EARLIER_SUMMARY_CAP, 'part of the earlier summary omitted');
}

// Used when no model is available (or it failed): everything here is derived from the transcript alone.
// `earlier` is the text of the summary this one replaces; `pinned` is the request kept verbatim beside it.
function deterministicSummary(messages, { earlier = '', pinned = null } = {}) {
  const requests = [];
  const toolCounts = new Map();
  const files = new Set();
  let lastAssistantText = '';
  for (const message of messages) {
    if (message.role === 'user') {
      const text = textOf(message.content).trim();
      if (text) requests.push(capText(text, 500).text);
    } else if (message.role === 'assistant') {
      const text = textOf(message.content).trim();
      if (text) lastAssistantText = text;
      for (const call of Array.isArray(message.tool_calls) ? message.tool_calls : []) {
        toolCounts.set(call.name, (toolCounts.get(call.name) || 0) + 1);
        if (!FILE_WRITING_TOOLS.has(call.name)) continue;
        const args = toolCallArguments(call);
        if (typeof args.path === 'string' && args.path) files.add(args.path);
      }
    }
  }
  const lines = [];
  const carried = earlier ? carriedForward(earlier) : '';
  if (carried) lines.push('Earlier summary:', carried, '');
  lines.push('User requests:');
  if (requests.length === 0) {
    lines.push(pinned ? '- (only the current request, which is kept word for word in this conversation)' : '- (none recorded)');
  }
  for (const request of requests.slice(-10)) lines.push(`- ${request}`);
  if (toolCounts.size > 0) {
    const counts = Array.from(toolCounts.entries()).map(([name, count]) => `${name} x${count}`);
    lines.push('', `Tools called: ${counts.join(', ')}`);
  }
  if (files.size > 0) lines.push('', `Files written/edited: ${Array.from(files).slice(0, 50).join(', ')}`);
  if (lastAssistantText) lines.push('', 'Last assistant message:', capText(lastAssistantText, 1500).text);
  return lines.join('\n');
}

// Flattens messages into plain text for the summariser. One text message works with every provider,
// whereas replaying tool_calls would require the tool definitions to be sent along as well.
function renderTranscript(messages) {
  const blocks = [];
  for (const message of messages) {
    if (message.role === 'tool') {
      blocks.push(`[tool result: ${message.name || 'tool'}${message.is_error ? ' (error)' : ''}]\n${capText(message.content || '', 2000).text}`);
      continue;
    }
    const parts = [];
    const text = textOf(message.content).trim();
    if (text) parts.push(capText(text, 4000).text);
    for (const call of Array.isArray(message.tool_calls) ? message.tool_calls : []) {
      parts.push(`[tool call: ${call.name} ${capText(String(call.arguments || ''), 600).text}]`);
    }
    if (parts.length > 0) blocks.push(`[${message.role}]\n${parts.join('\n')}`);
  }
  // Keep the beginning (the goal) and the end (the current state).
  return middleCut(blocks.join('\n\n'), TRANSCRIPT_CAP, 'middle of the conversation omitted');
}

// The one message sent to the summariser. An earlier summary is handed over as material to merge, never
// as a turn of the transcript, so the new summary replaces it instead of wrapping it.
function summaryRequest({ older, earlier, pinned }) {
  const transcript = renderTranscript(older);
  if (!earlier && !pinned) return `Summarise this conversation so far:\n\n${transcript}`;
  const parts = ['Summarise this conversation so far.'];
  if (pinned) {
    parts.push(
      'The user\'s current request stays in the conversation word for word, so refer to it only briefly:\n' +
      capText(textOf(pinned.content).trim(), 2000).text
    );
  }
  if (earlier) {
    parts.push(
      'An earlier summary covers everything before the transcript below. Merge it into the new summary: keep ' +
      'what still matters, drop what is obsolete, and do not quote it as a section of its own:\n' +
      capText(earlier, SUMMARY_CAP).text
    );
  }
  parts.push(`${earlier ? 'Transcript since the earlier summary' : 'Transcript'}:\n\n${transcript}`);
  return parts.join('\n\n');
}

// A long tool output cut down to its beginning and end, with a note saying so.
function excerptOf(content, budget) {
  const head = Math.floor(budget * 0.7);
  const tail = budget - head;
  const omitted = content.length - head - tail;
  if (omitted <= 0) return content;
  return (
    `${SHORTENED_PREFIX} ${content.length} chars, showing the first ${head} and the last ${tail}. ` +
    `Call the tool again with a narrower request if you need the rest.]\n` +
    `${content.slice(0, head)}\n...[${omitted} chars omitted]...\n${content.slice(content.length - tail)}`
  );
}

// Step 3: cut tool outputs that are still too long, oldest first, until `fits` says the list is small
// enough. Each pass halves the per-output budget, so a few huge results cannot keep the context over
// the limit however new they are.
function shortenToolOutput(messages, fits, startBudget) {
  const result = messages.slice();
  let changed = false;
  for (let budget = Math.max(MIN_TOOL_EXCERPT, startBudget); budget >= MIN_TOOL_EXCERPT && !fits(result); budget = Math.floor(budget / 2)) {
    for (let index = 0; index < result.length && !fits(result); index += 1) {
      const message = result[index];
      if (message.role !== 'tool' || typeof message.content !== 'string') continue;
      const excerpt = excerptOf(message.content, budget);
      if (excerpt.length >= message.content.length) continue;
      result[index] = { ...message, content: excerpt };
      changed = true;
    }
  }
  return { messages: result, changed };
}

// ---------------------------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------------------------

function toolSchemas(tools) {
  if (!Array.isArray(tools)) return [];
  return tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.input_schema }));
}

function createContext({ spec, compact } = {}) {
  const contextWindow = spec && Number.isFinite(spec.contextWindow) ? spec.contextWindow : 32768;
  const maxOutput = spec && Number.isFinite(spec.maxOutput) ? spec.maxOutput : 4096;
  // A misconfigured model (max output >= window) still needs a usable positive budget.
  const limit = contextWindow - maxOutput > 0 ? contextWindow - maxOutput : Math.max(1, Math.floor(contextWindow / 2));
  // System prompt and tool schemas are sent with every request but are not part of `messages`;
  // remember their size from the last measurement so compaction aims at the real total.
  let overhead = 0;

  function tokens(system, messages, tools) {
    overhead = estimateTokens(system || '') + estimateTokens(toolSchemas(tools));
    return overhead + estimateTokens(messages || []);
  }

  function needsCompaction(system, messages, tools) {
    return tokens(system, messages, tools) > limit * COMPACT_TRIGGER;
  }

  function total(messages) {
    return overhead + estimateTokens(messages);
  }

  // True after a compaction that paid for a summary and still ended above the trigger. The next automatic
  // compaction then writes its summary without the model, so a context that cannot be brought under the
  // trigger is never billed for a summary on every single turn.
  let paidSummaryFailed = false;

  async function summarise(plan, signal, allowModel) {
    const fallback = () => capText(deterministicSummary(plan.older, plan), SUMMARY_CAP).text;
    if (allowModel && typeof compact === 'function') {
      try {
        const request = [{ role: 'user', content: summaryRequest(plan) }];
        const reply = await compact({ system: SUMMARY_SYSTEM, messages: request, signal });
        const text = reply && typeof reply.text === 'string' ? reply.text.trim() : '';
        const cost = reply && Number.isFinite(reply.cost_usd) ? reply.cost_usd : 0;
        if (text) return { text: capText(text, SUMMARY_CAP).text, cost_usd: cost, method: 'summary', paid: true };
        // An empty reply still cost money; fall through to the deterministic summary.
        return { text: fallback(), cost_usd: cost, method: 'deterministic', paid: true };
      } catch (error) {
        // Summarising is an optimisation; a failing model must not stop the session.
      }
    }
    return { text: fallback(), cost_usd: 0, method: 'deterministic', paid: false };
  }

  // Step 2: decide what a summary would replace. The last message the user really typed (never a summary)
  // is the request being worked on: it and everything after it are kept, and never fewer than
  // KEEP_MESSAGES. One long task is a single request followed by dozens of tool turns, so that rule can
  // keep nearly everything; when what it keeps is still too big (or the user forced a compaction) the
  // older turns of the task are summarised as well and the request is pinned in front of the summary,
  // word for word, however many times the conversation is compacted.
  // Returns null when there is nothing a summary could replace.
  function planSummary(working, force, target) {
    const summaries = working.filter(isSummaryMessage);
    const body = working.filter((message) => !isSummaryMessage(message));
    const lastUser = lastIndexOfRole(body, 'user');
    const tailStart = alignToTurnStart(body, Math.max(0, body.length - KEEP_MESSAGES));
    const keepFrom = alignToTurnStart(body, lastUser === -1 ? tailStart : Math.min(lastUser, tailStart));
    const keptTooBig = total(body.slice(keepFrom)) > target;
    const cut = (force || keptTooBig) && tailStart > keepFrom ? tailStart : keepFrom;
    const pinned = lastUser >= 0 && lastUser < cut ? body[lastUser] : null;
    const older = body.slice(0, cut).filter((message) => message !== pinned);
    if (older.length === 0) return null;
    return {
      pinned,
      older,
      kept: body.slice(cut),
      // The summary being replaced is merged into the new one, so there is only ever one.
      earlier: summaries.map(summaryText).filter(Boolean).join('\n\n'),
    };
  }

  async function compactMessages(input, { force = false, signal } = {}) {
    const original = Array.isArray(input) ? input.slice() : [];
    const before = total(original);
    const target = limit * COMPACT_TARGET;
    let written = null;
    function done(messages, method, summary) {
      const after = total(messages);
      if (after <= limit * COMPACT_TRIGGER) paidSummaryFailed = false;
      else if (written && written.paid) paidSummaryFailed = true;
      return { messages, summary: summary || '', before, after, cost_usd: written ? written.cost_usd : 0, method };
    }
    if (!force && before < target) return done(original, 'none');

    const elided = elideOldToolOutput(original);
    if (!force && elided.changed && total(elided.messages) < target) return done(elided.messages, 'elide');

    let current = elided.messages;
    let changed = elided.changed;
    let summary = null;
    const plan = planSummary(current, force, target);
    if (plan && (force || estimateTokens(plan.older) >= limit * MIN_SUMMARY_SHARE)) {
      written = await summarise(plan, signal, force || !paidSummaryFailed);
      const summaryMessage = { role: 'user', content: `${SUMMARY_MARKER}\n${written.text}` };
      const candidate = (plan.pinned ? [plan.pinned, summaryMessage] : [summaryMessage]).concat(plan.kept);
      // Replacing a few short messages with a longer summary would grow the context; keep them instead.
      // Any model cost already spent is still reported.
      if (force || total(candidate) < total(current)) {
        current = candidate;
        summary = written;
      }
    }

    if (total(current) > target) {
      const budget = Math.floor(((target - overhead) / KEEP_TOOL_OUTPUTS) * CHARS_PER_TOKEN);
      const shortened = shortenToolOutput(current, (messages) => total(messages) <= target, budget);
      current = shortened.messages;
      changed = changed || shortened.changed;
    }

    if (summary) return done(current, summary.method, summary.text);
    return done(current, changed ? 'elide' : 'none');
  }

  return { limit, tokens, needsCompaction, compact: compactMessages };
}

module.exports = { createFileCache, createContext, SUMMARY_MARKER };
