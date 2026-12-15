'use strict';

// Registry rows are projections, never raw provider payloads. An unknown
// capability stays unknown. Discovery alone cannot produce an executable route.
const MODALITIES = new Set(['text','image','video','audio','file','embedding','mesh','code','data']);
const TASKS = Object.freeze({
  'text-generation':['text','text'], coding:['text','text'], reasoning:['text','text'],
  vision:['image','text'], 'image-classification':['image','text'],ocr:['image','text'],
  'document-analysis':['file','text'], embeddings:['text','embedding'], reranking:['text','data'],
  'text-to-image':['text','image'], 'image-to-image':['image','image'], 'background-removal':['image','image'],
  'text-to-video':['text','video'], 'image-to-video':['image','video'],'video-to-video':['video','video'],
  'video-upscale':['video','video'], 'frame-interpolation':['video','video'],
  'text-to-speech':['text','audio'],'text-to-audio':['text','audio'],transcription:['audio','text'],
  'audio-cleanup':['audio','audio'],'audio-enhancement':['audio','audio'],'audio-classification':['audio','text'],
  'speaker-separation':['audio','audio'],'voice-conversion':['audio','audio'],
  'text-to-3d':['text','mesh'],'image-to-3d':['image','mesh'],training:['file','file'],'lora-training':['file','file'],
  python:['code','text'], node:['code','text'], shell:['code','text'], 'model-install':['data','data'],
  'model-remove':['data','data'],'capability-test':['data','data'],'data-processing':['file','data'],
  'batch-inference':['file','data'],'automation':['text','data'],'custom':['text','data']
});
const HF_TASKS={'automatic-speech-recognition':'transcription','feature-extraction':'embeddings','image-to-text':'vision',
  'audio-to-audio':'audio-enhancement','document-question-answering':'document-analysis','text-ranking':'reranking'};
const item = (x,n=160)=>typeof x==='string' && x.length<=n && !/[\x00-\x1f\x7f]/.test(x) ? x : null;
const positive = x=>Number.isSafeInteger(x)&&x>0?x:null;
const tri = x=>typeof x==='boolean'?x:null;
const finite = x=>Number.isFinite(x)&&x>=0?x:null;
const modes = xs=>Array.isArray(xs)?[...new Set(xs.filter(m=>MODALITIES.has(m)))]:[];
const task = id=>Object.hasOwn(TASKS,id)?id:Object.hasOwn(HF_TASKS,id)?HF_TASKS[id]:null;

function normalize(source,row) {
  const provider=item(source,80), id=item(row?.id,240);
  if (!provider||!id) return null;
  const params=Array.isArray(row.supported_parameters)?row.supported_parameters:null;
  const arch=row.architecture||{}, caps=row.capabilities||{};
  const tasks=[...new Set((Array.isArray(row.tasks)?row.tasks:[row.task]).map(task).filter(Boolean))];
  const inputs=modes(arch.input_modalities||row.inputs),outputs=modes(arch.output_modalities||row.outputs);
  if (inputs.includes('text') && outputs.includes('text') && !tasks.length) tasks.push('text-generation');
  if (inputs.includes('text') && outputs.includes('embedding') && !tasks.includes('embeddings')) tasks.push('embeddings');
  if (inputs.includes('image') && outputs.includes('text') && !tasks.includes('vision') && tasks.includes('text-generation')) tasks.push('vision');
  if (row.optimized_for_code===true && tasks.includes('text-generation')) tasks.push('coding');
  if (params?.includes('reasoning') && tasks.includes('text-generation')) tasks.push('reasoning');
  const verified=typeof row.verified_at==='string'&&Number.isFinite(Date.parse(row.verified_at))?new Date(row.verified_at).toISOString():null;
  const catalogOnly=source==='huggingface'||row.catalog_only===true;
  const available=!catalogOnly&&row.available===true;
  const pricing=row.pricing||{};
  const hardware=row.hardware||{};
  return {
    key: JSON.stringify([provider,id,item(row.revision)||item(row.version)]),
    provider,id,name:item(row.name,240)||id,version:item(row.revision)||item(row.version),family:item(row.family),
    architecture:item(arch.name)||item(arch),parameters:positive(row.parameters),quantization:item(row.quantization),
    bytes:positive(row.bytes),sha256:/^[a-f0-9]{64}$/.test(row.sha256||'')?row.sha256:null,
    hardware:{required_vram_mb:positive(hardware.required_vram_mb),recommended_vram_mb:positive(hardware.recommended_vram_mb),
      compatible:tri(hardware.compatible)},
    tasks:[...new Set(tasks)],inputs,outputs,
    context_length:positive(row.context_length),max_output:positive(row.top_provider?.max_completion_tokens||row.max_output),
    tools:params?params.includes('tools'):tri(caps.tools),
    structured_output:params?params.includes('response_format'):tri(caps.structured_output),
    streaming:tri(caps.streaming),
    pricing:{prompt:finite(pricing.prompt),completion:finite(pricing.completion),request:finite(pricing.request),
      maximum_usd:finite(pricing.maximum_usd),dynamic:tri(pricing.dynamic)},
    license:item(row.license),source:item(row.source,400),installed:catalogOnly?false:tri(row.installed),
    status:catalogOnly?'catalogue':available?'available':'unavailable',available,
    health:['ready','degraded','offline','unknown'].includes(row.health)?row.health:'unknown',
    verified_at:verified,benchmark:{mean_ms:finite(row.benchmark?.mean_ms),successes:finite(row.benchmark?.successes)}
  };
}

function hosted(row) {
  if (!row) return null;
  const provider=row.provider_id||row.provider;
  return normalize(provider,{...row,available:row.free_catalog?row.available===true:row.available!==false,
    capabilities:{...row.capabilities,streaming:row.capabilities?.streaming??null}});
}
function candidate(row) {
  if (!row) return null;
  const type=task(row.task), pair=TASKS[type];
  return normalize('huggingface',{...row,task:type,inputs:pair?[pair[0]]:[],outputs:pair?[pair[1]]:[],catalog_only:true});
}
function installedOllama(row) {
  if (!row || !/^[0-9a-f]{64}$/.test(row.digest||'') || !positive(row.bytes)) return null;
  return normalize('ollama',{id:row.id,name:row.name,bytes:row.bytes,sha256:row.digest,version:row.digest,
    installed:true,available:row.available===true,verified_at:row.verified_at,health:row.health,inputs:row.inputs,outputs:row.outputs,
    family:row.family,quantization:row.quantization,parameters:row.parameters,capabilities:row.capabilities,context_length:row.context_length});
}
function compatible(model,request={}) {
  if (!model?.available || model.health==='offline' || model.hardware?.compatible===false || model.installed===false) return false;
  if (request.task && !model.tasks.includes(request.task)) return false;
  if (request.output && !model.outputs.includes(request.output)) return false;
  if (request.inputs?.some(x=>!model.inputs.includes(x))) return false;
  for (const k of ['tools','structured_output','streaming']) if (request[k]===true && model[k]!==true) return false;
  if (request.tokens && !(model.context_length>=request.tokens)) return false;
  if (request.output_tokens && !(model.max_output>=request.output_tokens)) return false;
  if (request.vram_mb!=null && !(model.hardware?.required_vram_mb>0 && model.hardware.required_vram_mb<=request.vram_mb)) return false;
  return true;
}

function classify(text) {
  const subject=String(text||'').slice(0,16000).toLowerCase();
  const tests=[
    ['lora-training',/\b(?:fine[- ]?tune|train)\b.{0,60}\blora\b/],
    ['voice-conversion',/\b(?:clone|convert|change)\b.{0,35}\bvoice\b/],
    ['speaker-separation',/\b(?:separate|isolate|split)\b.{0,40}\b(?:speakers|voices)\b/],
    ['audio-enhancement',/\benhance\b.{0,45}\b(?:voice|speech|audio)\b/],
    ['frame-interpolation',/\binterpolat(?:e|ion)\b.{0,30}\bframes?\b/],
    ['video-to-video',/\b(?:edit|restyle|transform)\b.{0,35}\b(?:clip|video)\b/],
    ['document-analysis',/\b(?:extract|read|review|analyze)\b.{0,45}\b(?:pdf|document|report)\b/],
    ['vision',/\b(?:describe|analyze|classify)\b.{0,30}\b(?:photo|picture|image)\b/],
    ['text-to-3d',/\b(?:make|generate|design|render)\b.{0,30}\b3d\b/],
    ['python',/\b(?:run|execute|test)\b.{0,40}\bpython\b/],
    ['node',/\b(?:run|execute|test)\b.{0,40}\b(?:node\.?js|javascript)\b/],
    ['shell',/\b(?:run|execute|test)\b.{0,40}\b(?:bash|shell)\b/],
    ['coding',/\b(?:debug|implement|refactor|write code|write a script|fix (?:a |the )?bug)\b/],
    ['transcription',/\b(?:transcribe|transcription|speech to text)\b/],
    ['text-to-speech',/\b(?:narrate|read aloud|voiceover|text to speech)\b/],
    ['audio-cleanup',/\b(?:denoise|remove noise|clean up audio)\b/],
    ['text-to-audio',/\b(?:generate|create|compose|make)\b.{0,50}\b(?:music|sound|audio)\b/],
    ['video-upscale',/\bupscale\b.{0,40}\bvideo\b/],
    ['image-to-video',/\banimate\b.{0,45}\b(?:image|photo|picture)\b/],
    ['text-to-video',/\b(?:render|generate|create|produce|make)\b.{0,60}\b(?:animation|film|video|clip)\b/],
    ['background-removal',/\bremove (?:the )?background\b/],
    ['image-to-image',/\b(?:edit|retouch|transform)\b.{0,40}\b(?:photo|image|picture)\b/],
    ['text-to-image',/\b(?:draw|illustrate|render|make|generate|create)\b.{0,60}\b(?:photo|image|illustration|picture|poster|logo)\b/],
    ['ocr',/\bocr\b/],['embeddings',/\bembeddings?\b/],['reasoning',/\b(?:analyze|evaluate|compare|research)\b/]
  ];
  return tests.find(([,re])=>re.test(subject))?.[0]||'text-generation';
}
module.exports={TASKS,task,normalize,hosted,candidate,installedOllama,compatible,classify};
