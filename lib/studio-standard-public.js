'use strict';

// Static allowlists only. Live inventory may disable an ID, never add one.
// Provider gateways sometimes substitute a different model under load.
// Check the reported model before accepting a response.
const publicChat = {
  chat: '/api/v1/chat/completions', discovery: '/api/v1/models', runDiscoveryMs: 15000,
  stream: true, standard: true, strictModel: true
};
const privacy = 'Use public text only. The gateway and its inference partners can read or store your messages.';
const zero = value => value === 0 || (typeof value === 'string' && /^0(?:\.0+)?$/.test(value));
function zeroPrices(pricing, input, output) {
  return !!pricing && Object.hasOwn(pricing, input) && Object.hasOwn(pricing, output) &&
    Object.values(pricing).every(zero);
}
function reviewed(models, check) {
  const ids = new Set(models.map(([id]) => id));
  return row => ids.has(row?.id) && check(row);
}

// https://kilo.ai/docs/gateway/authentication
const kilo = [
  ['nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', 'Nemotron 3 Nano Omni 30B', 256000, 4096],
  ['nvidia/nemotron-3-ultra-550b-a55b:free', 'Nemotron 3 Ultra 550B', 1000000, 4096],
  ['nvidia/nemotron-3.5-lightning:free', 'Nemotron 3.5 Lightning', 1000000, 4096],
  ['recursive/flint-v1.1:free', 'Flint 1.1', 262144, 4096]
];
// https://blockrun.ai/free
const blockrun = [
  ['nvidia/nemotron-3-ultra-550b', 'Nemotron 3 Ultra 550B', 1000000, 4096],
  ['nvidia/nemotron-3-super-120b', 'Nemotron 3.5 Super 120B', 131072, 4096],
  ['nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', 'Nemotron 3 Nano Omni 30B', 256000, 4096],
  ['nvidia/nemotron-3.5-lightning', 'Nemotron 3.5 Lightning', 1000000, 4096]
];
// https://grexlabs.in/free-anonymous-api
const grexlabs = [
  ['meta/llama-3.2-3b:free', 'Llama 3.2 3B', 131072, 2048],
  ['google/gemma-3-4b:free', 'Gemma 3 4B', 131072, 2048]
];

module.exports = {
  kilo: {
    ...publicChat, stream: false, name: 'Kilo', origin: 'https://ai-gateway.kilo.ai',
    note: privacy + ' Some free providers may use prompts for training.', limit: '200/hour per IP · shared',
    models: kilo, eligible: reviewed(kilo, row => row.isFree === true &&
      row.id.endsWith(':free') && zeroPrices(row.pricing, 'prompt', 'completion'))
  },
  blockrun: {
    ...publicChat, name: 'BlockRun', origin: 'https://blockrun.ai',
    note: privacy, limit: 'Shared free pool',
    models: blockrun, eligible: reviewed(blockrun, row => row.billing_mode === 'free' &&
      row.available === true && row.platform_fee_percent === 0 && zeroPrices(row.pricing, 'input', 'output'))
  },
  grexlabs: {
    ...publicChat, name: 'GrexLabs', origin: 'https://www.grexlabs.in',
    note: privacy, limit: 'Shared free pool',
    models: grexlabs, eligible: reviewed(grexlabs, row => row.free === true && row.id.endsWith(':free') &&
      zeroPrices(row.pricing, 'prompt', 'completion') &&
      [row.price_prompt_per_token, row.price_completion_per_token, row.price_prompt_per_1m, row.price_completion_per_1m].every(zero))
  }
};
