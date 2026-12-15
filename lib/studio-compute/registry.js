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
  'speaker-separation':['audio','audio'],'voice-conversion':['audio','audio'],'voice-cloning':['audio','audio'],
  'text-to-3d':['text','mesh'],'image-to-3d':['image','mesh'],training:['file','file'],'lora-training':['file','file'],'lora-to-image':['file','image'],
  python:['code','text'], node:['code','text'], shell:['code','text'], 'model-install':['data','data'],
  'model-remove':['data','data'],'capability-test':['data','data'],'data-processing':['file','data'],
  'batch-inference':['file','data'],'browser-automation':['file','data'],'automation':['text','data'],'custom':['text','data']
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

function intent(subject) {
  // Classify the requested output first. A video encoder in a debugging
  // question does not require a diffusion model.
  if(/\b(?:explain|describe how|how (?:do|can|should)|why (?:is|does)|write instructions|compare|evaluate)\b/.test(subject)&&
    !/\b(?:then|also|and) (?:create|make|generate|render|train)\b/.test(subject))return 'reasoning';
  if(/\b(?:write (?:a |the )?(?:python|javascript|typescript|bash|sql|node(?:\.js)?) (?:script|program|function|query)|debug|implement|refactor|write code|write a script|fix (?:a |the )?bug)\b/.test(subject))
    return 'coding';
  const tests=[
    ['lora-training',/\b(?:fine[- ]?tune|train)\b.{0,60}\blora\b/],
    ['training',/\b(?:fine[- ]?tune|train)\b.{0,55}\b(?:classifier|network|model|adapter|dataset|regression)\b/],
    ['batch-inference',/\b(?:batch (?:predictions?|inference|generation)|predict (?:each|every) row|classify (?:all|each) rows?)\b/],
    ['reranking',/\b(?:rerank|re-rank|rank (?:these |the )?documents)\b/],
    ['ocr',/\b(?:ocr|read (?:the )?(?:text|label)|extract (?:the )?text (?:in|from) (?:this |the )?(?:photo|image|scan))\b/],
    ['image-classification',/\bclassify\b.{0,30}\b(?:photo|picture|image)\b/],
    ['data-processing',/\b(?:transform|convert|filter|analy[sz]e|summari[sz]e|process|group|aggregate|deduplicate|clean)\b.{0,45}\b(?:csv|dataset|spreadsheet|table|json|rows)\b/],
    ['audio-classification',/\b(?:classify|identify|detect)\b.{0,35}\b(?:audio|sound|music|noise|silence)\b/],
    ['voice-cloning',/\b(?:clone|imitate|replicate|copy)\b.{0,35}\bvoice\b|\bvoice[- ]cloning\b/],
    ['voice-conversion',/\b(?:convert|change|raise|lower|shift)\b.{0,35}\b(?:voice|pitch)\b/],
    ['speaker-separation',/\b(?:separate|isolate|split)\b.{0,40}\b(?:speakers|voices)\b/],
    ['audio-enhancement',/\benhance\b.{0,45}\b(?:voice|speech|audio)\b/],
    ['frame-interpolation',/\binterpolat(?:e|ion)\b.{0,30}\bframes?\b/],
    ['video-to-video',/\b(?:edit|restyle|transform)\b.{0,35}\b(?:clip|video)\b/],
    ['document-analysis',/\b(?:extract|read|review|analyze)\b.{0,45}\b(?:pdf|document|report)\b/],
    ['vision',/\b(?:describe|analyze|classify)\b.{0,30}\b(?:photo|picture|image)\b/],
    ['text-to-3d',/\b(?:create|make|generate|design|render)\b.{0,30}\b3d\b/],
    ['python',/\b(?:run|execute|test)\b.{0,40}\bpython\b/],
    ['node',/\b(?:run|execute|test)\b.{0,40}\b(?:node\.?js|javascript)\b/],
    ['shell',/\b(?:run|execute|test)\b.{0,40}\b(?:bash|shell)\b/],
    ['transcription',/\b(?:transcribe|transcription|speech[- ]to[- ]text|dictation)\b/],
    ['text-to-speech',/\b(?:narrate|read (?:this )?aloud|voice[- ]?over|text[- ]to[- ]speech|synthesi[sz]e speech)\b/],
    ['audio-cleanup',/\b(?:denoise|remove (?:the )?(?:background )?noise|clean (?:up )?(?:(?:the|this) )?(?:audio|recording|sound))\b/],
    ['text-to-audio',/\b(?:generate|create|compose|make)\b.{0,50}\b(?:music|sound|audio)\b/],
    ['video-upscale',/\bupscale\b.{0,40}\b(?:video|clip|footage)\b/],
    ['image-to-video',/\b(?:animate\b.{0,45}\b(?:image|photo|picture)|(?:image|photo|picture) (?:in)?to (?:a |an )?(?:video|animation|clip))\b/],
    ['text-to-video',/\b(?:render|generate|create|produce|make|animate)\b.{0,60}\b(?:animation|film|video|clip|movie)\b/],
    ['background-removal',/\bremove (?:the )?background\b/],
    ['image-to-image',/\b(?:edit|retouch|repaint|inpaint|transform|restyle)\b.{0,40}\b(?:photo|image|picture|portrait)\b/],
    ['text-to-image',/\b(?:draw|illustrate|paint|sketch)\b|\b(?:design|render|make|generate|create)\b.{0,60}\b(?:photo|photograph|image|illustration|picture|poster|logo|portrait|artwork)\b/],
    ['ocr',/\bocr\b/],['embeddings',/\bembeddings?\b/],['reasoning',/\b(?:analyze|evaluate|compare|research)\b/]
  ];
  return tests.find(([,re])=>re.test(subject))?.[0]||'text-generation';
}

function classify(text,{mime}={}) {
  const subject=String(text||'').slice(0,16000).toLowerCase().replace(/\s+/g,' ').trim();
  if(['text/csv','application/json'].includes(mime)&&require('./rows-plan').parse(text))return 'data-processing';
  if(['text/csv','application/json'].includes(mime)&&require('./tables').training(subject))return 'training';
  if(mime==='application/json'&&require('./tables').prediction(text))return 'batch-inference';
  if(mime==='text/html'&&require('./browser').parse(text))return 'browser-automation';
  if(!mime&&subject.startsWith('{')&&require('./semantic').ranking(text))return 'reranking';
  if(!mime&&require('./score').score(text))return 'text-to-audio';
  if(subject.startsWith('{')&&require('./mesh').parse(text))return require('./mesh').parse(text).shape==='relief'?'image-to-3d':'text-to-3d';
  if(mime?.startsWith('image/')&&/\b(?:3d\s+relief|emboss(?:ed)?|height\s?map)\b/.test(subject))return 'image-to-3d';
  if(mime?.startsWith('image/')&&Array.isArray(require('./visual').labels(text)))return 'image-classification';
  if(mime==='application/json'&&subject.startsWith('{')) {
    try{if(Array.isArray(JSON.parse(text).rows))return 'batch-inference';}catch{ /* Classify the ordinary request below. */ }
  }
  if(!mime&&require('./media-intent').narration(text))return 'text-to-speech';
  const request=intent(subject);
  if(mime==='application/x-safetensors'&&['text-to-image','text-generation'].includes(request))return 'lora-to-image';
  if(!mime&&request==='text-generation'&&/^(?:(?:please )?(?:make|build|create|generate|design|render)\b.{0,96}\b)?(?:glb|3d)\b/.test(subject)&&
    !subject.includes('?')&&require('./mesh').parse(text))return 'text-to-3d';
  if(!mime)return request;
  if(mime==='application/pdf'&&request==='ocr')return 'document-analysis';
  // Never infer a new modality from an extension or model name. Only
  // specialize an ambiguous operation for the verified input modality.
  if(mime.startsWith('image/')){
    if(request==='text-to-3d')return 'image-to-3d';
    if(!['coding','reasoning'].includes(request)&&/\b(?:make (?:the |this |its )?(?:image |photo )?background transparent|(?:transparent|remove|erase|cut out) (?:the )?background|cut out (?:the )?(?:subject|foreground)|isolate (?:the )?subject)\b/.test(subject))return 'background-removal';
    if(!['coding','reasoning'].includes(request)&&/\b(?:ken burns|camera pan|pan (?:across|over|slowly))\b/.test(subject))return 'image-to-video';
    if(request==='text-to-video'||/\banimate (?:it|this)\b/.test(subject))return 'image-to-video';
    if(request==='text-to-image'||/\b(?:edit|retouch|inpaint|restyle|repaint)\b/.test(subject))return 'image-to-image';
    if(request==='text-generation'||request==='reasoning')return 'vision';
  }
  if(mime.startsWith('video/')){
    if(/\bupscale\b/.test(subject))return 'video-upscale';
    if(!['coding','reasoning'].includes(request)&&/\b(?:interpolat(?:e|ion)|smooth (?:this|the|my) (?:motion|video|clip|footage)|(?:video|clip|motion|footage) smoother|(?:double|triple|quadruple|increase|raise) (?:its |the )?(?:frame ?rate|fps))\b/.test(subject))return 'frame-interpolation';
    if(request==='text-to-video'||/\b(?:restyle|edit|reframe|resize|crop)\b/.test(subject))return 'video-to-video';
  }
  if(mime.startsWith('audio/')){
    if(['text-generation','audio-classification'].includes(request)&&require('./sound').intent(subject))return 'audio-classification';
    if(/\b(?:transcript|dictate)\b/.test(subject))return 'transcription';
    if(!['coding','reasoning'].includes(request)&&/\b(?:(?:voice|pitch) (?:higher|lower|deeper|up|down)|deepen (?:my |the |this )?voice)\b/.test(subject))return 'voice-conversion';
    if(/\b(?:denoise|clean|remove hiss)\b/.test(subject))return 'audio-cleanup';
    if(/\b(?:enhance|normalize)\b/.test(subject))return 'audio-enhancement';
  }
  if(['text/csv','application/json'].includes(mime)&&['text-generation','reasoning'].includes(request)&&
    /\b(?:analy[sz]e|convert|sort|clean|group|aggregate|filter|deduplicate|distinct|summari[sz]e|statistics)\b/.test(subject))return 'data-processing';
  if(['text-generation','reasoning'].includes(request)&&!/^(?:video|audio)\//.test(mime))return 'document-analysis';
  return request;
}
module.exports={TASKS,task,normalize,hosted,candidate,installedOllama,compatible,classify};
