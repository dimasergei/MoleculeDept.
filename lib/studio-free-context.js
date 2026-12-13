'use strict';

// The durable run list is owner-scoped. A user message has no provider tag
// and the thread's selected model can change, so neither is provenance.
const MAX_TURNS = 12;
const MAX_HISTORY_BYTES = 32000;

function pairs(run, messages, boundary, rows) {
  if (run.routing?.free_context !== true || !run.thread_id || !Array.isArray(rows) ||
      !Number.isSafeInteger(boundary) || boundary < 1 || messages[boundary]?.role !== 'user' ||
      messages[boundary].content !== run.text || Number(run.last_message_seq) !== messages.length) return [];
  const prior = [];
  const newest = rows.filter(row => row?.thread_id === run.thread_id && row.id && row.id !== run.id)
    .sort((a, b) => Number(b.last_message_seq) - Number(a.last_message_seq));
  for (const row of newest) {
    const seq = Number(row.last_message_seq), routing = row.routing;
    if (!Number.isSafeInteger(seq) || seq < 2 || seq > boundary || row.status !== 'completed' ||
        routing?.mode !== 'fixed_free' || !routing.model_id?.startsWith('free/') ||
        (routing.free_context !== undefined && routing.free_context !== true) ||
        routing.allow_paid !== false || routing.budget_usd !== 0 || Number(row.spent_usd) !== 0 ||
        row.attachment_ids?.length || row.connection_ids?.length || !row.selected_model?.startsWith('free/') ||
        typeof row.text !== 'string' || !row.text.trim()) continue;
    const final = messages[seq - 1];
    if (final?.role !== 'assistant' || final.provider !== 'free' || final.model !== row.selected_model ||
        (final.status && final.status !== 'completed') || final.tool_calls?.length ||
        typeof final.content !== 'string' || !final.content.trim()) continue;
    prior.push([row.text, final.content]);
    if (prior.length === MAX_TURNS) break;
  }
  return prior;
}

function clip(text, bytes) {
  if (Buffer.byteLength(text) <= bytes) return text;
  const marker = '\n[…]\n', room = bytes - Buffer.byteLength(marker);
  const data = Buffer.from(text), pivot = Math.floor(room * 0.65);
  const first = data.subarray(0, pivot).toString().replace(/\uFFFD$/, '');
  const last = data.subarray(data.length - (room - pivot)).toString().replace(/^\uFFFD+/, '');
  return first + marker + last;
}

// Preserve the current request and live tool loop intact. Budget in UTF-8
// bytes using estimateContextTokens' 64-byte overhead for each message.
function fit(previous, inputTokens, model, outputTokens) {
  const available = Math.min(model.context_length - outputTokens, model.max_input_tokens || Infinity);
  let room = Math.min(MAX_HISTORY_BYTES, 2 * (available - inputTokens));
  const result = [];
  for (const [question, answer] of previous) {
    if (room < 256) break;
    const bytes = Buffer.byteLength(question) + Buffer.byteLength(answer) + 128;
    if (bytes > room && result.length) break;
    const usable = room - 128;
    const questionBudget = Math.min(Buffer.byteLength(question), Math.max(Math.floor(usable / 2), usable - Buffer.byteLength(answer)));
    const text = clip(question, questionBudget);
    result.unshift({ role: 'user', content: text }, { role: 'assistant', content: clip(answer, usable - Buffer.byteLength(text)) });
    room -= bytes;
  }
  return result;
}

module.exports = { pairs, fit };
