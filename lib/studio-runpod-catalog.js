'use strict';

// Serverless pool IDs: https://docs.runpod.io/references/gpu-types
// These are proposed worker sizes for text inference. Capacity, the exact
// checkpoint and pricing still need verification when deploying each worker.
const small = {gpu:'48 GB · A40, A6000 or L40 class', pools:['AMPERE_48','ADA_48_PRO']};
const large = {gpu:'80 GB · A100 or H100', pools:['AMPERE_80','ADA_80_PRO']};
const hopper = {gpu:'141 GB · H200', pools:['HOPPER_141']};
const multi = {gpu:'8 × H200 · 141 GB each', pools:['HOPPER_141'], count:8};
const blackwell = {gpu:'8 × B300 · 288 GB each', pools:['BLACKWELL_288'], count:8};

function preset(uuid, name, model, worker, disk, options={}) {
  return Object.freeze({
    id:'external-'+uuid+':chat', name:name+' · RunPod', model, custom:true, runpod:true,
    gpu:worker.gpu, pools:Object.freeze([...worker.pools]), count:worker.count || 1,
    disk, maxModelLen:32768, ...options
  });
}

// IDs are persisted in conversations. Keep them stable across label changes.
// Disk is ephemeral GB, with room for the checkpoint and runtime caches.
const presets = Object.freeze([
  // https://huggingface.co/OBLITERATUS/Kimi-K3.1-Pro-OBLITERATED/tree/main
  // 2,304 GB for the 1.56 TB immutable MXFP4 release and runtime overhead.
  preset('c2047a4a-3357-4a7e-a0b0-676c0c875d80', 'Kimi K3.1 Pro Obliterated',
    'OBLITERATUS/Kimi-K3.1-Pro-OBLITERATED', blackwell, 2000, {
      asyncJob:true, runtime:'kimi_k3', revision:'4d687428531a912639d702e57cdee2da3a15f0ca'
    }),
  // https://recipes.vllm.ai/deepseek-ai/DeepSeek-V4.1-Flash
  // Keep Engram tables on GPU. https://docs.vllm.ai/en/v0.32.0/features/engram/
  preset('ff64bc51-7062-40ac-b024-8c99b06407cd', 'DeepSeek V4.1 Flash 1214 Uncensored',
    'OpenUncensored/DeepSeek-V4.1-Flash-1214-Uncensored', multi, 600, {tokenizerMode:'deepseek_v41', engramGpu:true}),
  // https://huggingface.co/OBLITERATUS/DeepSeek-V4.1-Flash-1017-obliterated/tree/main
  preset('b19a6e98-b8a2-4d6e-9595-623ec2296524', 'DeepSeek V4.1 Flash 1017 Obliterated',
    'OBLITERATUS/DeepSeek-V4.1-Flash-1017-obliterated', blackwell, 2000, {
      asyncJob:true, runtime:'deepseek_v41', tokenizerMode:'deepseek_v41',
      revision:'29a9f998fe73e25c4f22734f5f312ba22d19e238'
    }),
  // https://recipes.vllm.ai/zai-org/GLM-5.3
  preset('2d4e929a-fb22-459b-815c-f1b017f02adf', 'GLM 5.3 Uncensored FP8',
    'MoonMath-ai/GLM-5.3-Uncensored-FP8', multi, 850),
  // Several authors use Heretic. https://huggingface.co/OpenIntelligenceNet/Qwen-3.8-27B-Heretic
  preset('4ce7a0ae-8fba-4c2f-99ab-8aa936c672af', 'Qwen 3.8 27B Heretic',
    'OpenIntelligenceNet/Qwen-3.8-27B-Heretic', large, 80),
  // Ollama alias huihui_ai/Qwen3.8-abliterated. https://huggingface.co/huihui-ai/Huihui-Qwen3.8-27B-abliterated
  preset('79be0c8e-7f9e-4da6-ac91-3127c52cb238', 'Huihui Qwen 3.8 27B Abliterated',
    'huihui-ai/Huihui-Qwen3.8-27B-abliterated', large, 80),
  // The repository retains an older 18-shard set alongside the indexed V3 weights.
  // https://huggingface.co/OBLITERATUS/Qwen3.8-27B-OBLITERATED/blob/main/model.safetensors.index.json
  preset('12d8fb73-356a-4508-9e70-23556bbe9714', 'Qwen 3.8 27B Obliterated',
    'OBLITERATUS/Qwen3.8-27B-OBLITERATED', large, 140, {ignorePatterns:'*-of-00018.safetensors'}),
  // https://huggingface.co/Danielbrdz/Barcenas-Qwen3.8-27B-Fable
  preset('170dc5d7-c5c4-4d88-b307-c5986aff9c44', 'Barcenas Qwen 3.8 27B Fable',
    'Danielbrdz/Barcenas-Qwen3.8-27B-Fable', large, 80),
  // https://huggingface.co/DavidAU/Qwen3.8-27B-TURBO-Fable-Cold-Fusion-735-882-Heretic-Uncensored-NM-DAU
  preset('95e883e8-a111-4aea-bf8c-23700ed05ad7', 'DavidAU Qwen 3.8 27B Turbo Fable 735-882',
    'DavidAU/Qwen3.8-27B-TURBO-Fable-Cold-Fusion-735-882-Heretic-Uncensored-NM-DAU', large, 80),
  preset('489fffc6-17b3-4f93-8bf6-7cf3194df32b', 'Gemma 4 31B IT Heretic',
    'coder3101/gemma-4-31B-it-heretic', large, 96),
  preset('33bd3da5-6d42-4e95-a280-523e6b79276e', 'Huihui Qwen 3.6 35B A3B Abliterated',
    'huihui-ai/Huihui-Qwen3.6-35B-A3B-abliterated', hopper, 100),
  preset('deb1a558-40a5-459d-b879-7e349b7e5e06', 'Huihui Gemma 4 12B IT Abliterated',
    'huihui-ai/Huihui-gemma-4-12B-it-abliterated', small, 48),
  preset('44a3a321-4a67-42f8-bd5b-1b84774da2ac', 'Qwable 9B Claude Fable 5 Obliterated',
    'usermma/Qwable-9B-Claude-Fable-5-OBLITERATED', small, 40)
]);

module.exports = presets;
