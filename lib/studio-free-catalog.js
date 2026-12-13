'use strict';

// Free routes are chosen individually. Only the reviewed origin for that
// provider can receive its key. Discovery is anonymous and never follows links.
const { error } = require('./studio-provider');
const keys = require('./studio-free-keys');
const descriptors = /uncensor|abliterat|heretic|derestrict|unfilter/i;
const valid = id => typeof id === 'string' && /^[A-Za-z0-9~][A-Za-z0-9._~:/@+\-]{0,174}$/.test(id) && !/\.\.|\/\/|\/$/.test(id);
const publicNote = 'Public service. Use non-sensitive text only. The service can see your message.';
const providers = {
  apisfreellm: {
    name: 'APIsFreeLLM', origin: 'https://api.apisfreellm.com', stream: false, limit: '10k requests or 10M tokens/day per IP',
    note: publicNote, models: [['free-ai', 'Free-AI 35B Uncensored', 32768, 2048]]
  },
  aiapifreekey: {
    name: 'AI API Free Key', origin: 'https://api.aiapifreekey.com', limit: 'Alternate endpoint · 10k requests or 10M tokens/day per IP',
    note: publicNote + ' This serves the same Free-AI model through an alternate endpoint.',
    models: [['free-ai', 'Free-AI 35B Uncensored', 32768, 2048]]
  },
  ...Object.fromEntries(['freeapillm', 'freekeyaiapi'].map(id => [id, {
    name: id === 'freeapillm' ? 'Free API LLM' : 'Free Key AI API',
    origin: 'https://api.' + id + '.com', stream: false, limit: 'Alternate endpoint · shared limits',
    note: publicNote + ' This is another endpoint for the same Free-AI model.',
    models: [['free-ai', 'Free-AI 35B Uncensored', 32768, 2048]]
  }])),
  ...require('./studio-free-spaces'),
  hfspace: {
    name: 'Hugging Face Spaces', gradio: true,
    note: 'Community demo. Hugging Face and the Space operator can read or store your message. Use public text only. A sleeping Space may take time to start.',
    models: require('./studio-free-gradio').models.map(m => [m.slug, m.name, m.context, m.cap, m.limit])
  },
  aihorde: {
    name: 'AI Horde', origin: 'https://oai.aihorde.net', discovery: '/v1/models', anonymous: '0000000000',
    limit: 'Volunteer pool · low priority', note: 'Volunteer hosts can read your message. Use public text only. Capacity and wait times vary.',
    models: [
      ['koboldcpp/G4-MeroMero-26B-A4B-it-uncensored-heretic'], ['koboldcpp/debug-Gemma-4-E2B-it-ARA-Abliterated.i1'],
      ['koboldcpp/Gemma-4-E4B-it-Ultra-Uncensored-Heretic'], ['koboldcpp/Qwen3.5-35B-A3B-heretic-v2']
    ]
  },
  malibu: {
    name: 'Malibu', origin: 'https://api.malibu.tech', signup: 'https://malibu.tech/console/keys/', discovery: '/v1/models',
    note: 'Community Mac hosts can read your message. Use public text only. Only the free Mac pool is enabled.',
    limit: '1M tokens/day · Mac pool', models: [
      ['glm-5.3-flash-uncensored', 'GLM 5.3 Flash Uncensored', 200000],
      ['deepseek-v4-flash-abliterated', 'DeepSeek V4 Flash Abliterated'],
      ['inkling-2-mini-uncensored', 'Inkling 2 Mini Uncensored'],
      ['qwen3.8-27b-uncensored', 'Qwen 3.8 27B Uncensored'],
      ['minimax-m3.1-flash-abliterated', 'MiniMax M3.1 Flash Abliterated']
    ]
  },
  crowllm: {
    name: 'CrowLLM', origin: 'https://crowllm.com', signup: 'https://crowllm.com/keys', discovery: '/api/pricing',
    limit: 'Free group · shared capacity', note: 'CrowLLM and its inference partners can read your message.',
    models: [
      ['k2-horizon-375b-a23b-uncensored:free', 'K2 Horizon 375B Uncensored'], ['particle-1-uncensored:free', 'Particle 1 Uncensored'],
      ['gemma-4-31b-uncensored:free', 'Gemma 4 31B Uncensored'], ['nemotron-3-ultra-550b-a55b-uncensored:free', 'Nemotron 3 Ultra 550B Uncensored'],
      ['nemotron-3.5-lightning-30b-a3b-uncensored:free', 'Nemotron 3.5 Lightning 30B Uncensored'],
      ['gpt-oss-120b-uncensored:free', 'GPT-OSS 120B Uncensored'], ['gpt-oss-safeguard-120b-uncensored:free', 'GPT-OSS Safeguard 120B Uncensored']
    ]
  },
  unlid: {
    name: 'Unlid', origin: 'https://api.unlid.ai', signup: 'https://unlid.ai/signup', tools: true,
    note: 'Unlid and its inference partners receive model requests.', limit: '15/day · 2/min',
    models: [['deepseek-v4.1-flash-abliterated:free', 'DeepSeek V4.1 Flash Abliterated', 16384, 1024]]
  },
  inferway: {
    name: 'Inferway', origin: 'https://api.inferway.ai', signup: 'https://inferway.ai/sign-up', tools: true,
    note: 'Inferway receives model requests. Use a dedicated unfunded account to stay on the free tier.',
    models: [
      ['qwen/qwen4-35b-a3b-uncensored', 'Qwen 4 35B Uncensored', 1048576, 4096, '2M token equivalents/day'],
      ['inferway/qwen3.8-27b-uncensored', 'Qwen 3.8 27B Uncensored', 262144, 4096, '600k token equivalents/day']
    ]
  },
  kitani: {
    name: 'Kitani', origin: 'https://api.kitani.ai', signup: 'https://kitani.ai/signup', tools: true,
    note: 'Kitani sends free-tier requests through OpenAI moderation, including models labeled uncensored or abliterated.',
    limit: '200/day · 20/min · moderated', models: [
      ['qwen/qwen4-35b-a3b-uncensored', 'Qwen 4 35B Uncensored', 32768],
      ['qwen/qwen4-35b-a3b-abliterated', 'Qwen 4 35B Abliterated', 32768],
      ['qwen/qwen3.8-27b-uncensored', 'Qwen 3.8 27B Uncensored', 32768]
    ]
  },
  abusegpt: {
    name: 'ABUSEGPT', origin: 'https://api.abusegpt.net', signup: 'https://abusegpt.ai/register/',
    note: 'ABUSEGPT routes requests to third parties whose retention policies may vary.', limit: '5/day · resets at midnight UTC',
    models: [['qwen3.8-27b-free-uncensored', 'Qwen 3.8 27B Uncensored', 131072]]
  }
};

async function discover(p, deps, signal) {
  const timeout = AbortSignal.timeout(deps.freeDiscoveryTimeoutMs || 4500);
  const response = await (deps.fetchImpl || fetch)(p.origin + p.discovery, {
    method: 'GET', redirect: 'error', credentials: 'omit', headers: { Accept: 'application/json' },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  });
  if (!response.ok || !response.body) { await response.body?.cancel(); return null; }
  let size = 0;
  const chunks = [];
  for await (const bytes of response.body) {
    size += bytes.length;
    if (size > 2097152) return null;
    chunks.push(bytes);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8')).data;
  return Array.isArray(data) && data.length <= 5000 ? data : null;
}

// Cache only public inventory for picker refreshes. A submitted run must
// re-check the pool or live free price, even if the picker was just opened.
const inventory = new Map();
async function pool(id, deps, signal, running) {
  const p = providers[id];
  if (!p.discovery) return [];
  const recent = inventory.get(id);
  if (!running && !deps.fetchImpl && recent?.expires > Date.now()) return recent.rows;
  const rows = await discover(p, deps, signal).catch(() => null);
  if (rows && !deps.fetchImpl) inventory.set(id, { rows, expires: Date.now() + 30000 });
  return rows;
}
function eligible(id, row) {
  if (id === 'aihorde') return row.owned_by === 'aihorde' && Number.isSafeInteger(row.x_horde?.workers) && row.x_horde.workers > 0;
  if (id === 'malibu') return row.owned_by === 'macprovider' && !row.routed && row.available === true &&
    Number.isSafeInteger(row.provider_count) && row.provider_count > 0;
  return id === 'crowllm' && row.model_name.endsWith(':free') && row.model_ratio === 0 && row.model_price === 0 &&
    Array.isArray(row.enable_groups) && row.enable_groups.includes('free') &&
    Array.isArray(row.supported_endpoint_types) && row.supported_endpoint_types.includes('openai');
}
function modelsFor(id, rows) {
  const p = providers[id], entries = new Map(p.models.map(([slug, name, context, cap, limit]) => [slug, {name, context, cap, limit}]));
  const live = new Map();
  for (const row of rows || []) {
    const slug = id === 'crowllm' ? row?.model_name : row?.id;
    if (!valid(slug) || !descriptors.test(slug)) continue;
    // Newly listed community models and explicit zero-price :free SKUs are
    // safe to discover by ID. Never expand eligibility to Malibu routed names.
    if (!entries.has(slug) && id !== 'malibu' && entries.size < 120 && eligible(id, row)) entries.set(slug, {});
    live.set(slug, live.has(slug) || !eligible(id, row) ? null : row);
  }
  return Array.from(entries, ([upstream, base]) => {
    const row = live.get(upstream);
    const context = row?.context_length || row?.capabilities?.context_length;
    const cap = row?.top_provider?.max_completion_tokens;
    return {
      id: 'free/' + id + '/' + upstream, upstream, providerId: id, endpoint: p.gradio ? null : p.origin + '/v1/chat/completions',
      name: base.name || upstream.replace(/^koboldcpp\//, '').replace(/:free$/, '').replaceAll('-', ' '),
      context: Number.isSafeInteger(context) && context > 0 ? Math.min(1048576, context) : base.context || 16384,
      maxOutput: id === 'aihorde' ? Math.min(1024, Number.isSafeInteger(cap) && cap > 0 ? cap : 1024) : base.cap || 4096,
      tools: p.tools === true, stream: p.stream !== false, limit: base.limit || p.limit,
      offline: !p.discovery || row ? '' : !rows ? 'Could not verify availability' : id === 'crowllm' ? 'Free price unavailable' : 'No active workers'
    };
  });
}
function project(spec, saved, env) {
  const p = providers[spec.providerId];
  const managed = !!env['STUDIO_FREE_' + spec.providerId.toUpperCase() + '_API_KEY'];
  const label = spec.offline || (p.signup && !saved ? 'Needs key' : '');
  return {
    id: spec.id, name: spec.name, provider: 'free', provider_id: spec.providerId, provider_name: p.name,
    available: !label, availability_label: label || (spec.providerId === 'aihorde' ? 'Worker online' : spec.providerId.startsWith('hf') ? 'Public demo' : 'Ready'), free_limit: spec.limit, privacy_notice: p.note,
    key_required: !!p.signup && !managed, key_saved: !!p.signup && saved && !managed, signup_url: p.signup || null,
    free_catalog: true, free: true, dynamic: false, pricing: {prompt: 0, completion: 0}, pricing_bounds: {prompt: 0, completion: 0},
    context_length: spec.context, top_provider: {max_completion_tokens: spec.maxOutput},
    architecture: {input_modalities: ['text'], output_modalities: ['text']}, supported_parameters: spec.tools ? ['max_tokens', 'tools', 'tool_choice'] : ['max_tokens']
  };
}
async function list(deps = {}, signal) {
  const rows = await Promise.all(Object.entries(providers).map(async ([id, p]) => {
    const [live, saved] = await Promise.all([pool(id, deps, signal, false), p.signup ? keys.get(id, deps).then(Boolean).catch(() => false) : false]);
    return modelsFor(id, live).map(spec => project(spec, saved, deps.env || process.env));
  }));
  if (signal?.aborted) error(499, 'STOPPED', 'The catalogue request was stopped.');
  return rows.flat();
}
async function resolveForRun(id, deps = {}, signal) {
  const providerId = typeof id === 'string' && id.startsWith('free/') ? id.split('/')[1] : '';
  if (!Object.hasOwn(providers, providerId) || !valid(id.slice(6 + providerId.length))) error(400, 'MODEL_UNAVAILABLE', 'Choose a model from Free.');
  const p = providers[providerId];
  const key = p.signup ? await keys.get(providerId, deps) : p.anonymous || null;
  if (p.signup && !key) error(403, 'PROVIDER_AUTH', 'Connect this Free provider to continue.');
  const spec = modelsFor(providerId, await pool(providerId, deps, signal, true)).find(m => m.id === id);
  if (signal?.aborted) error(499, 'STOPPED', 'The task was stopped.');
  if (!spec || spec.offline) error(503, 'MODEL_UNAVAILABLE', spec?.offline || 'This Free model is unavailable.');
  return { ...spec, key };
}
async function modelForRun(id, deps = {}, signal) {
  return project(await resolveForRun(id, deps, signal), true, deps.env || process.env);
}
module.exports = { list, modelForRun, resolveForRun };
