'use strict';

// Only explicitly reviewed routes with successful Studio replies participate.
// Keep the exact ID and category here so neither a new catalog entry nor a
// dynamically discovered alias can silently become an Auto destination.
// Smaller numbers are preferred. These are routing priorities, not benchmarks.
const profiles = new Map([
  // ID (after free/)                                Standard  Quick  Deep  Code  Writing
  ['groq/openai/gpt-oss-20b',                           true,     1,    6,    5,    5],
  ['groq/openai/gpt-oss-120b',                          true,     5,    1,    3,    4],
  ['groq/qwen/qwen3.8-27b',                             true,     4,    3,    1,    6],
  ['kilo/nvidia/nemotron-3.5-lightning:free',           true,     2,    2,    6,    1],
  ['malibu/qwen3-8b',                                   true,     6,    9,    9,    8],
  ['kyrune/kyrune-mini-1.0-free',                       true,     7,   11,   11,   10],
  ['inferway/qwen/qwen4-35b-a3b-uncensored',           false,     3,    4,    4,    3],
  ['unlid/deepseek-v4.1-flash-abliterated:free',       false,     9,    5,    2,    9],
  ['malibu/glm-5.3-flash-uncensored',                   false,     8,    7,    7,    2],
  ['kyrune/glm-4.6-derestricted',                       false,    11,    8,   10,    7],
  ['apisfreellm/free-ai',                               false,    10,   10,    8,   11]
].map(([id, standard, quick, deep, code, writing]) =>
  ['free/' + id, { host: id.split('/')[0], standard, quick, deep, code, writing }]));
const scopes = new Map(['all', 'standard', 'modified'].map(key => ['free/auto/' + key, key]));
const scope = id => scopes.get(id) || null;
const inScope = (group, standard) => group === 'all' || group === (standard ? 'standard' : 'modified');
function providerIdsFor(group) {
  return [...new Set([...profiles.values()].filter(p => inScope(group, p.standard)).map(p => p.host))];
}

function approved(row) {
  const profile = profiles.get(row?.id);
  return !!profile && row.provider === 'free' && row.provider_id === profile.host && row.standard === profile.standard;
}

function zero(prices) {
  return prices?.prompt === 0 && prices.completion === 0 && Object.values(prices).every(value => value === 0);
}
const textOnly = list => Array.isArray(list) && list.length === 1 && list[0] === 'text';
const positive = n => Number.isSafeInteger(n) && n > 0;
function eligible(row, group = 'all') {
  return approved(row) && inScope(group, row.standard) &&
    row.free_catalog === true && row.available === true && row.free === true && row.dynamic === false &&
    zero(row.pricing) && zero(row.pricing_bounds) && (!row.key_required || row.key_saved === true) &&
    textOnly(row.architecture?.input_modalities) && textOnly(row.architecture?.output_modalities) &&
    Array.isArray(row.supported_parameters) && positive(row.context_length) && positive(row.top_provider?.max_completion_tokens);
}

// A tool-equipped Work turn can use a smaller reply allowance to fit a
// reviewed Free model's advertised quota. Keep all instructions, tools and
// receipts, reserve at least 512 tokens for a meaningful completion (or the
// model's smaller nominal cap), and never expand the advertised limit.
function outputCap(row, requirements = {}) {
  const nominal = Math.max(1, Math.min(requirements.output_limit || 8192, row.top_provider?.max_completion_tokens || 8192,
    row.context_length ? Math.floor(row.context_length / 2) : requirements.output_limit || 8192));
  const { context_tokens: total, output_tokens: reserved, compact_output } = requirements;
  if (compact_output !== true || !eligible(row) || !Number.isSafeInteger(total) ||
      !Number.isSafeInteger(reserved) || reserved < 0 || total < reserved) return nominal;
  return Math.min(nominal, Math.max(Math.min(nominal, 512), row.context_length - (total - reserved)));
}

function compatible(row, requirements) {
  const { tools, image, audio, file, context_tokens: total = 0, output_tokens: reserved = 0 } = requirements;
  if (image || audio || file || (tools && !row.supported_parameters.includes('tools'))) return false;
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(reserved) || reserved < 0 || total < reserved) return false;
  // Match selectRoute's actual output reservation, even in Work where the
  // initial estimate alone can exceed the context of a small tool model.
  const cap = outputCap(row, requirements);
  return total - reserved + (requirements.output_tokens === undefined ? 0 : cap) <= row.context_length;
}

// No classification API, prompt logging or extra quota consumption.
function kind(task) {
  const text = typeof task === 'string' ? task.slice(0, 16000) : '';
  if (/```|\b(code|coding|debug\w*|refactor\w*|programming|stack trace|typescript|javascript|python|sql|html|css|api|regex|unit tests?|bash|shell script|rust|swift|java)\b/i.test(text)) return 'code';
  if (/\b(writ(?:e|ing)|draft|rewrite|edit|translate|email|poem|story|copywriting|captions?|script|brainstorm)\b/i.test(text)) return 'writing';
  if (text.length > 240 || /\b(explain|plan|strategy|reason\w*|compare|analy[sz]\w*|analysis|research|calculate|solve|proof|math|evaluate|recommend|step.by.step)\b/i.test(text)) return 'deep';
  return 'quick';
}

// All maps are bounded by the reviewed host/model list. Keep only numeric
// observations on this process. A cold start still applies the full policy.
function createRouter() {
  const hosts = new Map(), models = new Map(), latency = new Map();
  function failure(row, error, now = Date.now()) {
    if (!approved(row)) return;
    const code = error?.code;
    let pause = 0;
    if (code === 'PROVIDER_RATE_LIMITED' || error?.status === 429) {
      const retry = Date.parse(error?.retry_at);
      pause = Number.isFinite(retry) && retry > now ? Math.min(retry - now, 86400000) : 60000;
    } else if (['PROVIDER_AUTH', 'PROVIDER_CREDITS', 'UNEXPECTED_PROVIDER_COST'].includes(code)) {
      pause = 300000;
    } else if (['FREE_CAPACITY_UNAVAILABLE', 'PROVIDER_UNAVAILABLE', 'PROVIDER_TIMEOUT', 'FREE_AUTO_TIMEOUT'].includes(code)) {
      pause = 30000;
    } else if (['MODEL_UNAVAILABLE', 'PROVIDER_RESPONSE', 'PROVIDER_ACCESS'].includes(code)) {
      models.set(row.id, now + 60000);
    }
    if (pause) hosts.set(row.provider_id, Math.max(hosts.get(row.provider_id) || 0, now + pause));
  }
  function success(row, elapsedMs, now = Date.now()) {
    if (!approved(row) || !Number.isFinite(elapsedMs) || elapsedMs < 0) return;
    const prior = latency.get(row.id), sample = Math.min(elapsedMs, 30000);
    const ms = prior && prior.expires > now ? (prior.ms * 3 + sample) / 4 : sample;
    latency.set(row.id, { ms, expires: now + 300000 });
    // An overlapping successful request must not erase another request's 429.
  }
  function rank(rows, { scope: group = 'all', task, requirements = {}, failedModels = [], preferredId, now = Date.now() } = {}) {
    const failed = new Set(failedModels);
    const triedHosts = new Set([...failed].map(id => profiles.get(id)?.host));
    const category = kind(task);
    const counts = new Map();
    for (const row of rows) if (approved(row)) counts.set(row.id, (counts.get(row.id) || 0) + 1);
    const choices = [];
    for (const row of rows) {
      if (!eligible(row, group) || counts.get(row.id) !== 1 || !compatible(row, requirements) || failed.has(row.id) ||
          hosts.get(row.provider_id) > now || models.get(row.id) > now) continue;
      const observation = latency.get(row.id);
      const penalty = observation?.expires > now ? observation.ms / (category === 'quick' ? 3000 : 10000) : 0;
      choices.push({ row, repeated: triedHosts.has(row.provider_id), preferred: row.id === preferredId,
        score: profiles.get(row.id)[category] + penalty });
    }
    return choices.sort((a, b) => a.repeated - b.repeated || b.preferred - a.preferred ||
      a.score - b.score || a.row.id.localeCompare(b.row.id)).map(choice => choice.row);
  }
  return { rank, failure, success };
}

module.exports = { scope, approved, eligible, outputCap, providerIdsFor, createRouter, ...createRouter() };
