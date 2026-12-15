'use strict';

// A dry comparison is never an authorization. The exact route is checked
// again at Work approval, SQL reservation, worker claim and provider preflight.
const {input}=require('../studio-connections');
const {problem}=require('../studio-network');
const {SECRET}=require('./payload');
const {TASKS,hosted,compatible,classify}=require('./registry');
const {fits,availableBudget}=require('./profiles');
const media=require('./media-intent');
const {createStudioStore}=require('../studio-store');
const provider=require('../studio-provider');
const freeAuto=require('../studio-free-auto');
const {overview}=require('./work');
const sequence=require('./sequence');
const specialists=require('./specialists');
const generation=new Set(['coding','reasoning','text-generation']);

function options(body) {
  const {text,mime=null,privacy='workers',ceiling_usd=0}=body;
  if(!Object.keys(body).every(key=>['text','mime','privacy','ceiling_usd'].includes(key))||
    typeof text!=='string'||text.length>16000||!text.trim()||text.includes('\0')||SECRET.test(text)||
    mime!==null&&(typeof mime!=='string'||!/^[a-z]+\/[a-z0-9.+-]{1,80}$/.test(mime))||
    !['local','workers','connected'].includes(privacy)||!Number.isFinite(ceiling_usd)||
    ceiling_usd<0||ceiling_usd>100||Number(ceiling_usd.toFixed(6))!==ceiling_usd)
    throw problem('INVALID_ROUTING','Check the draft, privacy scope and maximum price. Remove any credentials.');
  const adapter=require('../studio-capabilities/intent').parse(text);
  if(adapter)return {task:'custom',privacy:'local',ceiling_usd:0,mime,adapter};
  const ordered=sequence.draft(text,mime);
  if(ordered)return {task:'specialists',source:ordered.source,output:ordered.output,privacy:'local',ceiling_usd:0,
    issue:ordered.issue||null,ordered,mime};
  const task=classify(text,{mime});
  const [source,output]=TASKS[task];
  const missing=['audio','video','image','file'].includes(source)&&!mime;
  const mismatch=mime&&(source!=='file'&&!mime.startsWith(source+'/')||!['file','image','audio','video'].includes(source));
  const instruction=task==='batch-inference'&&mime==='application/json'?require('./tables').prediction(text)||text:text;
  return {task,source,output,text:instruction,mime,privacy,ceiling_usd,issue:missing?'attachment_required':mismatch?'attachment_mismatch':null};
}

function proposals(criteria,rows,budget) {
  const {task,source,output,text,privacy}=criteria;
  const choices=[],blocked=new Set(),install=[],reviews=[];
  for(const p of rows){
    if(p.task!==task||p.engine==='extension'||privacy==='local'&&p.location!=='local')continue;
    if(!media.accepts(p,{mime:criteria.mime},text)){blocked.add('incompatible');continue;}
    if(p.max_usd>budget){blocked.add('over_budget');continue;}
    if(!require('./rows-plan').accepts(p,{mime:criteria.mime},text)||!require('./browser').accepts(p,{mime:criteria.mime},text)||!require('./visual').accepts(p,{mime:criteria.mime},text)||!require('./mesh').accepts(p,criteria.mime?{mime:criteria.mime}:null,text)){blocked.add('incompatible');continue;}
    const tables=require('./tables');
    if(p.model.id===tables.model&&(!tables.fits(p,text)||!tables.input(p,{mime:criteria.mime},text))){blocked.add('incompatible');continue;}
    if(!fits(p,text,criteria.extraBytes)){blocked.add('context_limit');continue;}
    if(p.model.hardware?.compatible===false){blocked.add('incompatible');continue;}
    if(p.state!=='ready'){
      blocked.add(p.state);
      if(p.acquisition&&p.location==='local'&&p.max_usd===0&&['staged','disabled'].includes(p.acquisition.state)) {
        // A staged version may already be verified, but still needs an owner's
        // activation. Keep changes on its versioned approval screen.
        reviews.push({id:p.acquisition.id,version:p.acquisition.version,state:p.acquisition.state,
          worker:p.worker,model:p.model.id});
      }else if(!p.acquisition&&p.state==='not_verified'&&p.model_set&&p.model.sha256){
        // A base checkpoint or GGUF can be shared by many incompatible sets.
        // Match the immutable descriptor, including every dependent file.
        const cache=rows.find(r=>r.worker===p.worker&&r.engine==='cache'&&!r.acquisition&&
          r.task==='model-install'&&r.state==='ready'&&r.max_usd===0&&r.weights?.id===p.model_set&&
          r.model.id===p.model.id&&r.version===p.version&&r.model.sha256===p.model.sha256&&
          r.model.installed!==true&&(privacy!=='local'||r.location==='local'));
        if(cache&&!install.includes(cache.id))install.push(cache.id);
      }
      continue;
    }
    if(!compatible(p.model,{task,inputs:[source],output})){blocked.add('incompatible');continue;}
    const observed=p.model.benchmark;
    choices.push({kind:'worker',id:p.id,model:p.model.id,provider:p.engine,location:p.location,
      estimate_usd:p.estimate_usd,maximum_usd:p.max_usd,queue:p.queue,limit_seconds:p.seconds,
      expected_ms:p.expected_ms,successes:observed?.successes||0,workflow:p.workflow,
      reason:media.summary(p,text)||(p.location==='local'?'A local worker passed its capability checks.':
        p.quote?'The approved GPU profile fits the current memory and price limits.':'A private worker passed its capability checks.')});
  }
  return {choices,blocked,install,reviews:reviews.slice(0,4)};
}

function hostedInput(plan){
  if(plan.privacy!=='connected'||plan.issue)return null;
  if(!plan.mime&&generation.has(plan.task))return 'text';
  return plan.task==='vision'&&['image/jpeg','image/png','image/webp'].includes(plan.mime)?'image':null;
}
function connected(plan,catalogue,evidence,budget,now=Date.now(),ctx) {
  const input=hostedInput(plan);
  if(!input)return [];
  // Use only a media part's type for the provider adapter's token and
  // cost calculations. Never sign, fetch or encode a file during review.
  const image=input==='image';
  const prompt=[{role:'user',content:image?[{type:'text',text:plan.text},{type:'image_url'}]:plan.text}];
  const requirements={tools:true,image,output_modality:'text',output_tokens:8192,
    context_tokens:provider.estimateContextTokens(prompt,[],8192)};
  const live=new Set(catalogue.providers.filter(p=>p.connected===true).map(p=>p.id));
  const reviewed=image?[]:freeAuto.rank(catalogue.models.filter(r=>r.provider==='free'),{scope:'standard',task:plan.text,requirements,now});
  const accepted=new Set(reviewed.map(r=>r.id));
  const choices=[],counts=new Map();
  for(const model of catalogue.models)counts.set(model.id,(counts.get(model.id)||0)+1);
  for(const model of catalogue.models) {
    if(counts.get(model.id)!==1||!['free','venice','openai'].includes(model.provider)||!live.has(model.provider)||
       model.provider==='free'&&!accepted.has(model.id)||!model.context_length||model.dynamic)continue;
    const normalized=hosted(model);
    if(!compatible(normalized,{task:plan.task,inputs:image?['text','image']:['text'],output:'text',tools:true}))continue;
    const stats=Object.hasOwn(evidence,model.id)?evidence[model.id]:null;
    if(Date.parse(stats?.cooldown_until)>now)continue;
    try {
      if(!model.free&&!budget)continue;
      const route=provider.selectRoute({models:[model],requirements,routing:model.free?
        {mode:'fixed_free',model_id:model.id}:{mode:'fixed_paid',model_id:model.id,allow_paid:true,budget_usd:budget}});
      const estimate=provider.estimateCost(route,prompt);
      if(!Number.isFinite(estimate)||estimate>budget)continue;
      const price_lock=!model.free&&ctx?require('./hosted-review').lock(route,'work',ctx):null;
      choices.push({kind:'hosted',...(price_lock?{price_lock}:{}),id:model.id,model:normalized.name,provider:normalized.provider,location:'hosted',
        estimate_usd:estimate,maximum_usd:model.free?0:budget,...(image?{input_mime:plan.mime}:{}),expected_ms:stats?.mean_ms??null,
        successes:stats?.successes||0,verified_at:stats?.verified_at||null,
        reason:image?(model.free?'This connected Work model accepts images at published zero rates.':
          'This estimate reserves the full input window, one image and the model output limit for a single call.'):
          model.free?'A connected model supports this Work task at published zero rates.':
          'This provider supports the task. The draft estimate excludes history, Work tools and later turns.'});
    }catch{ /* Missing metadata, consent or bounded rates exclude the model. */ }
  }
  return choices;
}
function rank(row) {
  if(row.location==='local')return 0;
  if(row.kind==='hosted'&&!row.maximum_usd)return 1;
  if(row.location==='private')return 2;
  if(row.provider==='runpod')return 3;
  return 4;
}
// Suggestions come solely from the fixed task vocabulary. Never interpolate a
// draft, attachment, project or account into an external discovery request.
function discovery(task){
  if(!Object.hasOwn(TASKS,task)||['voice-cloning','model-install','model-remove','capability-test'].includes(task))return null;
  const software=['python','shell','node','automation','browser-automation','custom','data-processing','lora-training','training','batch-inference'];
  const terms={'text-to-video':'Wan','image-to-video':'Wan','video-to-video':'Wan','text-to-image':'SDXL',
    'image-to-image':'SDXL','lora-to-image':'SDXL LoRA','text-generation':'instruct GGUF',
    'text-to-speech':'text-to-speech',vision:'vision GGUF',coding:'coder GGUF',reasoning:'reasoning GGUF',
    embeddings:'embedding GGUF',reranking:'reranker GGUF',transcription:'Whisper'};
  return {source:software.includes(task)?'github':'huggingface',query:terms[task]||task.replaceAll('-',' ')};
}
function orderedProposal(plan,{profiles}){
  const {source,output,privacy,ordered,mime}=plan;
  const empty={task:'specialists',source,output,privacy,choices:[],install:[],blocked:[],ceiling_usd:0};
  if(ordered.issue)return {...empty,issue:ordered.issue,step:ordered.step};
  const chain=[],dataFlow=require('./data-flow');
  let transfer;
  for(const [index,step] of ordered.steps.entries()){
    const {task,role}=step;
    const [source,output]=TASKS[task];
    const text=specialists.instructions(step);
    const extraBytes=step.read?step.max_handoff_bytes+48:0;
    const fromTable=step.file_from&&source==='file';
    const rows=profiles.filter(p=>p.task===task&&specialists.availableRoles(p).includes(role)&&
      (!fromTable||dataFlow.accepts(p,transfer,text)));
    const criteria={task,source,output,text,privacy,mime:step.attachment?mime:fromTable?transfer?.mime:sequence.media[source]||null,extraBytes};
    const {choices,blocked}=proposals(criteria,rows,0);
    const candidates=new Set(choices.map(c=>c.id));
    const best=require('./profiles').choose(rows.filter(p=>candidates.has(p.id)),{task,inputs:[source],text,localOnly:true});
    if(!best){
      // Cache profiles are never eligible for specialist dispatch. They can
      // still be offered as a separate, explicitly reviewed installation.
      const ids=new Set(rows.map(p=>p.id));
      const {install,reviews}=proposals(criteria,profiles.filter(p=>ids.has(p.id)||p.task==='model-install'&&p.location==='local'&&!p.max_usd),0);
      const topic=discovery(task);
      return {...empty,issue:'no_match',step:index+1,missing_task:task,blocked:[...blocked],install:install.slice(0,4),
        ...(reviews.length?{reviews}:{}),...(!install.length&&!reviews.length&&topic?{discovery:topic}:{})};
    }
    transfer=dataFlow.source(best,text);
    chain.push({task,role,profile:best.id,expected_ms:best.expected_ms,limit_seconds:best.seconds,
      ...(task==='training'?{requires_training_rights:true}:{}),
      requires_voice_consent:!!best.requires_voice_consent});
  }
  const measured=chain.every(c=>Number.isFinite(c.expected_ms));
  return {...empty,issue:null,choices:[{kind:'specialists',id:'local',model:chain.length+' local tasks',provider:'Studio',
    location:'local',maximum_usd:0,estimate_usd:0,steps:chain,limit_seconds:chain.reduce((n,c)=>n+c.limit_seconds,0),
    expected_ms:measured?chain.reduce((n,c)=>n+c.expected_ms,0):null,
    reason:'Review the assignments and handoffs together. If a step fails, its dependents stop.'}]};
}
function compare(plan,data,catalogue={models:[],providers:[]},evidence={},ctx) {
  if(plan.adapter)return require('../studio-capabilities/intent').advise(plan.adapter,data,plan.mime);
  if(plan.ordered)return orderedProposal(plan,data);
  const {task,source,output,privacy,issue}=plan;
  if(issue)return {task,source,output,privacy,issue,choices:[],install:[],blocked:[]};
  const budget=availableBudget(data.billing,plan.ceiling_usd);
  const {choices,blocked,install,reviews}=proposals(plan,data.profiles,budget);
  choices.push(...connected(plan,catalogue,evidence,budget,Date.now(),ctx));
  const time=row=>row.expected_ms??(row.limit_seconds?row.limit_seconds*1000:Infinity);
  const preference=new Map(data.profiles.filter(p=>p.task===task).map(p=>[p.id,media.preference(p,plan.text)]));
  const grade=c=>c.kind==='worker'?preference.get(c.id)||0:0;
  choices.sort((a,b)=>rank(a)-rank(b)||a.estimate_usd-b.estimate_usd||grade(a)-grade(b)||(a.queue||0)-(b.queue||0)||
    time(a)-time(b)||
    b.successes-a.successes||a.id.localeCompare(b.id));
  return {task,source,output,privacy,issue:choices.length?null:'no_match',
    ...(reviews.length?{reviews}:{}),...(!choices.length&&!install.length&&!reviews.length&&discovery(task)?{discovery:discovery(task)}:{}),
    choices:choices.slice(0,8),install:install.slice(0,4),blocked:[...blocked],ceiling_usd:budget};
}

async function advise(req,ctx,discover) {
  if(req.method!=='POST')throw problem('METHOD_NOT_ALLOWED','Review a draft using POST.',405);
  const plan=options(input(req));
  const store=ctx.store||createStudioStore({db:ctx.db,ownerHash:ctx.actor.owner_hash});
  const search=!!hostedInput(plan);
  // No draft, attachment bytes, history, owner identity or accounts are sent
  // by this module to a discovery endpoint.
  const [data,catalogue,evidence]=await Promise.all([
    overview({...ctx,store}),search?discover():undefined,search?store.routeHealth():undefined
  ]);
  return compare(plan,data,catalogue,evidence,ctx);
}
module.exports={options,proposals,connected,compare,advise};
