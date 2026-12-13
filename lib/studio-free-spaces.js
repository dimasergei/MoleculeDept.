'use strict';

// Public llama.cpp Spaces. Only static, individually tested endpoints receive
// the shared text. The upstream ID is the accepted GGUF basename, including
// when a server advertises a container-local /app/ prefix in its inventory.
// Conservative Studio limits keep shared CPU calls bounded.
const shared = {
  stream: false,
  limit: 'Shared CPU · subject to capacity',
  note: 'Independent community Space on Hugging Face. The operator may read or store shared messages. Use public text only. Requests can queue or time out.'
};

module.exports = {
  // https://huggingface.co/spaces/usermma/MiniCPM5-ABLITERATED-Q3
  hfminicpm5: {
    ...shared, name: 'HF · usermma',
    origin: 'https://usermma-minicpm5-abliterated-q3.hf.space',
    models: [['Huihui-MiniCPM5-1B-abliterated.Q3_K_L.gguf', 'MiniCPM 5 1B Abliterated', 16384, 512]]
  },
  // https://huggingface.co/spaces/usermma/LFM2.5-8B-A1B-Abliterated-Q3
  hflfm25: {
    ...shared, name: 'HF · usermma',
    origin: 'https://usermma-lfm2-5-8b-a1b-abliterated-q3.hf.space',
    models: [['Huihui-LFM2.5-8B-A1B-abliterated.Q4_K_M.gguf', 'LFM 2.5 8B A1B Abliterated', 16384, 512]]
  },
  // https://huggingface.co/spaces/mikeee/Gemma-4-E4B-Uncensored-HauhauCS-Aggressive-Q5_K_P
  hfhaue4b: {
    ...shared, name: 'HF · mikeee',
    origin: 'https://mikeee-gemma-4-e4b-uncensored-hauhaucs-aggressive-q5-k-p.hf.space',
    models: [['Gemma-4-E4B-Uncensored-HauhauCS-Aggressive-Q5_K_P.gguf', 'Gemma 4 E4B Uncensored · HauhauCS', 16384, 512]]
  },
  // https://huggingface.co/spaces/titoo3/Gemma-4-E4B-Uncensored-HauhauCS-Aggressive-Q5_K_P
  hfhaue2b: {
    ...shared, name: 'HF · titoo3',
    origin: 'https://titoo3-gemma-4-e4b-uncensored-hauhaucs-aggressive-q5-k-p.hf.space',
    models: [['Gemma-4-E2B-Uncensored-HauhauCS-Aggressive-Q6_K_P.gguf', 'Gemma 4 E2B Uncensored · HauhauCS Q6', 16384, 512]]
  },
  // https://huggingface.co/spaces/NanoBotAIAgent/gemma4-e2b-iq3m-uncensored-api
  hfnanogemma: {
    ...shared, name: 'HF · NanoBotAIAgent',
    origin: 'https://nanobotaiagent-gemma4-e2b-iq3m-uncensored-api.hf.space',
    models: [['Gemma-4-E2B-Uncensored-HauhauCS-Aggressive-IQ3_M.gguf', 'Gemma 4 E2B Uncensored · HauhauCS IQ3', 8192, 512]]
  },
  // https://huggingface.co/spaces/Architect8999/supergemma4-e4b-abliterated-multimodal-gguf-4bit
  hfsupergemma: {
    ...shared, name: 'HF · Architect8999',
    origin: 'https://architect8999-supergemma4-e4b-abliterated-multim-21adc6f.hf.space',
    models: [['Supergemma4-E4B-Abliterated-7.5B-Q4_K_M.gguf', 'SuperGemma 4 E4B 7.5B Abliterated', 16384, 512]]
  },
  // https://huggingface.co/spaces/Rikunarita/Spark-X2.6-4B-abliterated-FIT-GGUF-Q6_K
  hfsparkx26: {
    ...shared, name: 'HF · Rikunarita',
    origin: 'https://rikunarita-spark-x2-6-4b-abliterated-fit-gguf-q6-k.hf.space',
    models: [['Spark-X2.6-4B-abliterated-FIT-REFERENCE-3G-Q6_K.gguf', 'Spark X2.6 4B Abliterated FIT', 16384, 512]]
  },
  // https://huggingface.co/spaces/MaxKopan/gemma-4-12B-obliterated
  hfmaxkopan: {
    ...shared, name: 'HF · MaxKopan',
    origin: 'https://maxkopan-gemma-4-12b-obliterated.hf.space',
    models: [['model.gguf', 'Gemma 4 12B Obliterated', 16384, 512]]
  },
  // https://huggingface.co/spaces/OwenPowell/Gemma-4-E4B-Uncensored-HauhauCS-Aggressive-Q5_K_P
  hfowengemma: {
    ...shared, name: 'HF · OwenPowell', limit: 'Alternate endpoint · shared CPU',
    origin: 'https://owenpowell-gemma-4-e4b-uncensored-hauhaucs-aggre-515bfc4.hf.space',
    models: [['Gemma-4-E4B-Uncensored-HauhauCS-Aggressive-Q5_K_P.gguf', 'Gemma 4 E4B Uncensored · HauhauCS', 16384, 512]]
  },
  // https://huggingface.co/spaces/MhmodijlAi/LFM2.5-8B-A1B-Abliterated-Q3
  hfmhmodlfm: {
    ...shared, name: 'HF · MhmodijlAi', limit: 'Alternate endpoint · shared CPU',
    origin: 'https://mhmodijlai-lfm2-5-8b-a1b-abliterated-q3.hf.space',
    models: [['Huihui-LFM2.5-8B-A1B-abliterated.Q4_K_M.gguf', 'LFM 2.5 8B A1B Abliterated', 16384, 512]]
  },
  // https://huggingface.co/spaces/djikon/qwen-7b-chat
  hfdjikon: {
    ...shared, name: 'HF · djikon', limit: 'Alternate endpoint · shared CPU',
    origin: 'https://djikon-qwen-7b-chat.hf.space',
    models: [['Gemma-4-E4B-Uncensored-HauhauCS-Aggressive-Q5_K_P.gguf', 'Gemma 4 E4B Uncensored · HauhauCS', 16384, 512]]
  },
  // https://huggingface.co/spaces/AmirKazim/qwen-7b-chat
  hfamirkazim: {
    ...shared, name: 'HF · AmirKazim', limit: 'Alternate endpoint · shared CPU',
    origin: 'https://amirkazim-qwen-7b-chat.hf.space',
    models: [['Gemma-4-E4B-Uncensored-HauhauCS-Aggressive-Q5_K_P.gguf', 'Gemma 4 E4B Uncensored · HauhauCS', 16384, 512]]
  },
  // https://huggingface.co/spaces/kenken999/qwen-7b-chat
  hfkenken999: {
    ...shared, name: 'HF · kenken999', limit: 'Alternate endpoint · shared CPU',
    origin: 'https://kenken999-qwen-7b-chat.hf.space',
    models: [['Gemma-4-E4B-Uncensored-HauhauCS-Aggressive-Q5_K_P.gguf', 'Gemma 4 E4B Uncensored · HauhauCS', 16384, 512]]
  },
  // https://huggingface.co/spaces/codermhf/mygemmaunc
  hfcodermhf: {
    ...shared, name: 'HF · codermhf', limit: 'Alternate endpoint · shared CPU',
    origin: 'https://codermhf-mygemmaunc.hf.space',
    models: [['Gemma-4-E4B-Uncensored-HauhauCS-Aggressive-Q5_K_P.gguf', 'Gemma 4 E4B Uncensored · HauhauCS', 16384, 512]]
  },
  // https://huggingface.co/spaces/Jolly4927/Obsidian
  hfjolly: {
    name: 'HF · Jolly4927', origin: 'https://jolly4927-obsidian.hf.space',
    stream: false, discovery: '/v1/models', runDiscoveryMs: 15000,
    limit: 'Shared CPU · rotating model',
    note: 'Public Hugging Face Space. Its operator may read or store shared messages and can switch models. Use public text only.',
    models: [['qwen35-4b-uncensored', 'Qwen 3.5 4B Uncensored · HauhauCS', 8192, 512]]
  }
};
