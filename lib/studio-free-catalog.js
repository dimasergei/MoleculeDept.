'use strict';

// Free routes are chosen individually or from a reviewed Auto pool.
// Only a provider's own origin can receive its key. Discovery is anonymous.
const { error } = require('./studio-provider');
const keys = require('./studio-free-keys');
const descriptors = /uncensor|abliterat|heretic|derestrict|unfilter/i;
const valid = id => typeof id === 'string' && /^[A-Za-z0-9~][A-Za-z0-9._~:/@+\-]{0,174}$/.test(id) && !/\.\.|\/\/|\/$/.test(id);
const publicNote = 'Public service. Use non-sensitive text only. The service can see your message.';
// https://tos.electronhub.ai/service-terms — :free uses the daily Neutrino allowance.
const electronModels = new Map([
  ['gemma-4-26b-a4b-uncensored:free', {name: 'Gemma 4 26B A4B Uncensored', owner: 'google', units: 1}],
  ['venice-uncensored-1.2:free', {name: 'Venice Uncensored 1.2', owner: 'mistralai', units: 1}],
  ['venice-uncensored-role-play:free', {name: 'Venice Role Play Uncensored', owner: 'mistralai', units: 1}],
  ['deepseek-v4.1-flash-uncensored:free', {name: 'DeepSeek V4.1 Flash Uncensored', owner: 'deepseekai', units: 2}],
  ['gpt-oss-20b:free', {name: 'GPT OSS 20B', owner: 'openai', units: 1, context: 64000, standard: true}],
  ['gpt-oss-120b:free', {name: 'GPT OSS 120B', owner: 'openai', units: 1, context: 64000, standard: true}],
  ['nemotron-3.5-lightning:free', {name: 'Nemotron 3.5 Lightning 30B', owner: 'nvidia', units: 1, context: 40000, standard: true}],
  ['nemotron-3-nano-30b-a3b:free', {name: 'Nemotron 3 Nano 30B A3B', owner: 'nvidia', units: 1, context: 40000, standard: true}],
  ['deepseek-v3.2:free', {name: 'DeepSeek V3.2', owner: 'deepseekai', units: 2, context: 40000, standard: true}],
  ['deepseek-v4.1-flash:free', {name: 'DeepSeek V4.1 Flash', owner: 'deepseekai', units: 2, context: 40000, standard: true}],
  ['ministral-3-8b-instruct:free', {name: 'Ministral 3 8B Instruct', owner: 'mistralai', units: 1, context: 64000, standard: true}],
  ['qwen-2.5-7b-instruct:free', {name: 'Qwen2.5 7B Instruct', owner: 'alibaba', units: 1, context: 32000, standard: true}],
  ['qwen3.6-27b:free', {name: 'Qwen3.6 27B', owner: 'alibaba', units: 1, context: 40000, standard: true}],
  ['qwen3.6-35b-a3b:free', {name: 'Qwen3.6 35B A3B', owner: 'alibaba', units: 1, context: 40000, standard: true}],
  ['qwen3.5-35b-a3b:free', {name: 'Qwen3.5 35B A3B', owner: 'alibaba', units: 1, context: 40000, standard: true}],
  ['qwen3-vl-235b-a22b:free', {name: 'Qwen3 VL 235B A22B', owner: 'alibaba', units: 2, context: 40000, standard: true}],
  ['qwen3-vl-30b-a3b:free', {name: 'Qwen3 VL 30B A3B', owner: 'alibaba', units: 1, context: 40000, standard: true}],
  ['qwen3.8-27b:free', {name: 'Qwen3.8 27B', owner: 'alibaba', units: 1, context: 40000, standard: true}],
  ['aion-3.0-mini:free', {name: 'Aion-3.0-Mini', owner: 'aion-labs', units: 1, context: 40000, standard: true}],
  ['aion-3.0:free', {name: 'Aion-3.0', owner: 'aion-labs', units: 2, context: 40000, standard: true}],
  ['glm-4.7:free', {name: 'GLM 4.7', owner: 'zhipuai', units: 2, context: 40000, standard: true}],
  ['glm-4.7-flash:free', {name: 'GLM 4.7 Flash', owner: 'zhipuai', units: 1, context: 40000, standard: true}],
  ['glm-5:free', {name: 'GLM 5', owner: 'zhipuai', units: 3, context: 40000, standard: true}],
  ['glm-5.2:free', {name: 'GLM 5.2', owner: 'zhipuai', units: 3, context: 40000, standard: true}],
  ['glm-5.3-flash:free', {name: 'GLM 5.3 Flash', owner: 'zhipuai', units: 2, context: 40000, standard: true}]
]);
const providers = {
  ...require('./studio-standard-public'),
  // https://console.groq.com/docs/rate-limits — dedicated Free Plan accounts
  // only. Keep the context budget within the published 8K tokens per minute.
  groq: {
    name: 'Groq', origin: 'https://api.groq.com', chat: '/openai/v1/chat/completions',
    signup: 'https://console.groq.com/keys', standard: true, tools: true,
    note: 'Groq processes your requests. Use only a dedicated Free Plan account without billing or a payment method.',
    limit: '30/min · 1,000/day · 8K tokens/min · 200K tokens/day',
    models: [
      ['openai/gpt-oss-120b', 'GPT-OSS 120B', 8000, 2048],
      ['openai/gpt-oss-20b', 'GPT-OSS 20B', 8000, 2048],
      ['qwen/qwen3.8-27b', 'Qwen 3.8 27B', 8000, 2048]
    ]
  },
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
      ['minimax-m3.1-flash-abliterated', 'MiniMax M3.1 Flash Abliterated'],
      ['qwen3-8b', 'Qwen 3 8B', 40960, 2048, null, true],
      ['llama-3.2-3b-instruct', 'Llama 3.2 3B Instruct', 131072, 2048, null, true]
    ]
  },
  crowllm: {
    name: 'CrowLLM', origin: 'https://crowllm.com', signup: 'https://crowllm.com/keys', discovery: '/api/pricing', stream: false,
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
    name: 'ABUSEGPT', origin: 'https://api.abusegpt.net', signup: 'https://abusegpt.ai/register/', stream: false,
    note: 'ABUSEGPT routes requests to third parties whose retention policies may vary.',
    limit: '5/day · 28,500 input tokens · resets at midnight UTC', maxInput: 28500,
    models: [['qwen3.8-27b-free-uncensored', 'Qwen 3.8 27B Uncensored', 28500 + 1024, 1024]]
  },
  // https://kyrune.com/roleplay-api-plans — base and roleplay requests share one quota.
  kyrune: {
    name: 'Kyrune', origin: 'https://kyrune.com', signup: 'https://kyrune.com/api/',
    discovery: '/api/v1/models', chat: '/api/v1/chat/completions', runDiscoveryMs: 15000,
    note: 'Kyrune and its inference partners receive your text. Free accounts may have older messages shortened.',
    limit: '10/day shared · resets at midnight UTC',
    models: [
      ['gemma-4-31b-sdft-heretic-rp', 'Gemma 4 31B SDFT Heretic RP', 8000, 1024],
      ['glm-5.3-flash-uncensored', 'GLM 5.3 Flash Abliterated', 8000, 1024],
      ['glm-4.6-derestricted', 'GLM 4.6 Derestricted', 8000, 1024],
      ['kyrune-mini-1.0-free', 'Kyrune Mini 1.0', 28672, 2048, '100/day separate · resets at midnight UTC', true],
      ...[
        ['devstral-2-123b', 'Devstral 2 123B'], ['glm-5.3', 'GLM 5.3'],
        ['glm-5.3-flash', 'GLM 5.3 Flash'], ['glm-5.2', 'GLM 5.2'],
        ['deepseek-v4-flash-0731', 'DeepSeek V4 Flash 0731'], ['deepseek-v3.2', 'DeepSeek V3.2'],
        ['kimi-k2.6', 'Kimi K2.6'], ['qwen-3.5-397b', 'Qwen 3.5 397B'],
        ['nemotron-3-ultra-550b-a55b', 'Nemotron 3 Ultra 550B A55B'], ['minimax-m3.1-flash', 'MiniMax M3.1 Flash'],
        ['minimax-m3', 'MiniMax M3'], ['mimo-v2.6-pro', 'MiMo V2.6 Pro']
      ].map(([id, name]) => [id, name, 8000, 2048, null, true])
    ]
  },
  electronhub: {
    name: 'Electron Hub', origin: 'https://api.electronhub.ai', signup: 'https://app.electronhub.ai',
    discovery: '/v1/models', runDiscoveryMs: 15000,
    note: 'Electron Hub and its partners receive your text. Providers may train on :free prompts. Avoid sensitive data. Free access may require verification or ad rewards. Neutrinos reset at 21:00 UTC.',
    models: Array.from(electronModels, ([id, model]) => [id, model.name, model.context || 40000, 2048,
      '5/min · up to 200 Neutrinos/day · ' + model.units + ' per request', model.standard])
  }
};

function chatEndpoint(id) {
  if (!Object.hasOwn(providers, id) || providers[id].gradio) return null;
  const p = providers[id];
  return p.origin + (p.chat || '/v1/chat/completions');
}

async function discover(p, deps, signal, running) {
  const timeout = AbortSignal.timeout(deps.freeDiscoveryTimeoutMs || (running && p.runDiscoveryMs) || 4500);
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
  const rows = await discover(p, deps, signal, running).catch(() => null);
  if (rows && !deps.fetchImpl) inventory.set(id, { rows, expires: Date.now() + 30000 });
  return rows;
}
function electronFree(row) {
  // This coefficient counts free requests. Reject any new billing fields,
  // alternate backing routes or a conversion to token pricing.
  const model = electronModels.get(row.id);
  if (!model || row.owned_by !== model.owner || row.object !== 'model' || !row.id.endsWith(':free')) return false;
  const freePrice = price => price?.type === 'per_request' && price.coefficient === model.units && Object.keys(price).length === 2;
  return row.premium_model === false && row.ultimate_model === false &&
    Object.keys(row).every(k => ['id', 'name', 'description', 'object', 'created', 'owned_by', 'tokens', 'pricing', 'endpoints',
      'premium_model', 'ultimate_model', 'providers', 'context_length', 'max_model_len', 'max_input_tokens', 'metadata'].includes(k)) &&
    Array.isArray(row.endpoints) && row.endpoints.includes('/v1/chat/completions') && freePrice(row.pricing) &&
    Array.isArray(row.providers) && row.providers.length === 1 && row.providers[0]?.id === model.owner &&
    Object.keys(row.providers[0]).every(k => ['id', 'name', 'tokens', 'pricing'].includes(k)) && freePrice(row.providers[0].pricing);
}
function eligible(id, row) {
  if (providers[id].eligible) return providers[id].eligible(row) === true;
  if (id === 'hfjolly') return row.object === 'model' && row.owned_by === 'jolly' &&
    row.id === 'qwen35-4b-uncensored' && Object.keys(row).length === 3;
  // The plan catalogue has a distinct owner and no pricing. Paid aliases in
  // this same response carry pricing.billing = pay_as_you_go_balance.
  if (id === 'kyrune') return row.object === 'model' && row.owned_by === 'kammii' &&
    Object.keys(row).every(k => ['id', 'object', 'owned_by', 'created'].includes(k));
  if (id === 'electronhub') return electronFree(row);
  if (id === 'aihorde') return row.owned_by === 'aihorde' && Number.isSafeInteger(row.x_horde?.workers) && row.x_horde.workers > 0;
  if (id === 'malibu') return row.owned_by === 'macprovider' && !row.routed && row.available === true &&
    Number.isSafeInteger(row.provider_count) && row.provider_count > 0;
  return id === 'crowllm' && row.model_name.endsWith(':free') && row.model_ratio === 0 && row.model_price === 0 &&
    Array.isArray(row.enable_groups) && row.enable_groups.includes('free') &&
    Array.isArray(row.supported_endpoint_types) && row.supported_endpoint_types.includes('openai');
}
function modelsFor(id, rows) {
  const p = providers[id], entries = new Map(p.models.map(([slug, name, context, cap, limit, standard]) => [slug, {name, context, cap, limit, standard}]));
  const live = new Map();
  for (const row of rows || []) {
    const slug = id === 'crowllm' ? row?.model_name : row?.id;
    if (!valid(slug)) continue;
    // Only volunteer workers and Crow's explicit zero-price SKUs may expand
    // the catalogue. Every other host uses a fixed list checked against live data.
    if (!entries.has(slug)) {
      if (id !== 'aihorde' && id !== 'crowllm') continue;
      if (!descriptors.test(slug) && !(id === 'aihorde' && /obliterat/i.test(slug))) continue;
    }
    // Jolly serves its active model regardless of the requested name.
    const allowed = eligible(id, row) && (id !== 'hfjolly' || rows.length === 1);
    if (!entries.has(slug) && entries.size < 120 && allowed) entries.set(slug, {});
    live.set(slug, live.has(slug) || !allowed ? null : row);
  }
  return Array.from(entries, ([upstream, base]) => {
    const row = live.get(upstream);
    // The gateway reported a nonzero cost for this exact free alias even
    // while its discovery price was zero. Block both the picker and direct
    // dispatch until the provider reconciles those signals.
    const costConflict = id === 'crowllm' && upstream === 'gpt-oss-120b-uncensored:free';
    const context = row?.context_length || row?.capabilities?.context_length;
    const cap = row?.top_provider?.max_completion_tokens;
    return {
      id: 'free/' + id + '/' + upstream, upstream, providerId: id, endpoint: chatEndpoint(id), maxInput: p.maxInput,
      standard: p.standard === true || base.standard === true, strictModel: p.strictModel === true,
      name: base.name || upstream.replace(/^koboldcpp\//, '').replace(/:free$/, '').replaceAll('-', ' '),
      context: Number.isSafeInteger(context) && context > 0 ? Math.min(1048576, context) : base.context || 16384,
      maxOutput: id === 'aihorde' ? Math.min(1024, Number.isSafeInteger(cap) && cap > 0 ? cap : 1024) : base.cap || 4096,
      tools: p.tools === true, stream: p.stream !== false, limit: base.limit || p.limit,
      offline: costConflict ? 'Blocked · conflicting cost reports' : !p.discovery || row ? '' : !rows ? 'Could not verify availability' :
        id === 'hfjolly' ? 'Model not active' : id === 'aihorde' || id === 'malibu' ? 'No active workers' : 'Free price unavailable'
    };
  });
}
function project(spec, saved, env) {
  const p = providers[spec.providerId];
  const managed = !!env['STUDIO_FREE_' + spec.providerId.toUpperCase() + '_API_KEY'];
  const label = spec.offline || (p.signup && !saved ? 'Needs key' : '');
  return {
    id: spec.id, name: spec.name, provider: 'free', provider_id: spec.providerId, provider_name: p.name, standard: spec.standard,
    available: !label, availability_label: label || (spec.providerId === 'aihorde' ? 'Worker online' : spec.providerId.startsWith('hf') ? 'Public demo' : 'Ready'), free_limit: spec.limit, privacy_notice: p.note,
    key_required: !!p.signup && !managed, key_saved: !!p.signup && saved && !managed, signup_url: p.signup || null,
    free_catalog: true, free: true, dynamic: false, capabilities: {streaming:spec.stream}, pricing: {prompt: 0, completion: 0}, pricing_bounds: {prompt: 0, completion: 0},
    context_length: spec.context, ...(spec.maxInput ? { max_input_tokens: spec.maxInput } : {}), top_provider: {max_completion_tokens: spec.maxOutput},
    architecture: {input_modalities: ['text'], output_modalities: ['text']}, supported_parameters: spec.tools ? ['max_tokens', 'tools', 'tool_choice'] : ['max_tokens']
  };
}
async function list(deps = {}, signal, autoScope = null) {
  const auto = autoScope && require('./studio-free-auto');
  // Do not look up credentials or wait for discovery on unrelated services.
  // streamTurn still verifies the exact chosen route again before every POST.
  const hosts = auto ? auto.providerIdsFor(autoScope).map(id => [id, providers[id]]) : Object.entries(providers);
  const rows = await Promise.all(hosts.map(async ([id, p]) => {
    const [live, saved] = await Promise.all([pool(id, deps, signal, false), p.signup ? keys.get(id, deps).then(Boolean).catch(() => false) : false]);
    return modelsFor(id, live).map(spec => project(spec, saved, deps.env || process.env));
  }));
  if (signal?.aborted) error(499, 'STOPPED', 'The catalogue request was stopped.');
  return auto ? rows.flat().filter(row => auto.eligible(row, autoScope)) : rows.flat();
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
module.exports = { list, modelForRun, resolveForRun, chatEndpoint };
