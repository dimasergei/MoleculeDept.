'use strict';

// Single-use GPU gateway. No general HTTP proxy, Comfy routes, CORS, model
// selector, arbitrary process launcher or credential forwarding.
const http=require('node:http');
const {timingSafeEqual}=require('node:crypto');
const {digest,SHA,ID}=require('../../../lib/studio-compute/profiles');
const {UUID,TOKEN,hash}=require('../../../lib/studio-compute/protocol');
const {validateInput}=require('../../../lib/studio-compute/payload');
const {decode,unpack}=require('../job-format.cjs');

const ceiling=30*1024*1024;
function verify(value) {if(!value)throw Error('Job rejected.');}
function contract(profile,binding) {
  verify(ID.test(binding.workflow||''));
  if(binding.volume_set!=null)verify(SHA.test(binding.volume_set));
  return {schema:1,...(binding.volume_set?{volume_set:binding.volume_set}:{}),model:profile.model.id,task:profile.task,version:profile.version,workflow:binding.workflow};
}
function context(p,b,job,manifestHash) {
  const shape=contract(p,b);
  if(job?.manifest_sha256!==undefined){
    verify(typeof manifestHash==='string'&&SHA.test(manifestHash)&&job.manifest_sha256===manifestHash);
    shape.manifest_sha256=manifestHash;
  }
  verify(job&&UUID.test(job.id||'')&&Object.keys(shape).every(key=>shape[key]===job[key])&&
    Object.keys(job).every(k=>Object.hasOwn(shape,k)||['id','text','seed','attachment'].includes(k)));
  verify(job.seed===undefined||(Number.isInteger(job.seed)&&job.seed>=0&&job.seed<=2147483647));
  const args={task:p.task,text:job.text,seed:job.seed};
  const route={operation:p.task,model:p.model.id};
  let input=null;
  if(job.attachment) {
    const a=job.attachment;
    verify(Object.keys(a).sort().join(',')==='base64,mime,sha256'&&typeof a.mime==='string'&&
      /^[a-z0-9.+-]+\/[a-z0-9.+-]{1,120}$/.test(a.mime));
    input=decode(a.base64);
    verify(hash(input)===a.sha256);
    args.file_id=job.id;
    route.input={sha256:a.sha256,mime:a.mime,bytes:input.length};
  }
  const kind=validateInput(args);
  if(['audio','image','video'].includes(kind))verify(route.input.mime.startsWith(kind+'/'));
  return {id:job.id,profile:p,binding:b,input,args,route,verifiedManifest:shape.manifest_sha256};
}

async function execute(engine,ctx,signal,report) {
  signal.throwIfAborted();
  const result=await engine.run({...ctx,signal,report});
  signal.throwIfAborted();
  verify(result.state==='completed');
  const packet={...contract(ctx.profile,ctx.binding),id:ctx.id,state:'completed'};
  if(result.text)packet.text=result.text;
  if(result.artifact) {
    const {data,mime}=result.artifact;
    packet.artifact={mime,sha256:hash(data),base64:data.toString('base64')};
  }
  await unpack(ctx,packet);
  if(ctx.verifiedManifest)packet.manifest_sha256=ctx.verifiedManifest;
  verify(Buffer.byteLength(JSON.stringify(packet))<=ceiling);
  return packet;
}

async function receive(stream) {
  const parts=[];
  let size=0;
  for await(const part of stream){
    size+=part.length;
    verify(size<=ceiling);
    parts.push(part);
  }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts)));
}

function settings(env,now=Date.now()) {
  const {STUDIO_JOB_ID:id,STUDIO_EPHEMERAL_TOKEN:token,STUDIO_JOB_WORKFLOW:workflow,STUDIO_INPUT_SHA256:input}=env;
  const idle=Number(env.STUDIO_IDLE_SECONDS),startup=Number(env.STUDIO_STARTUP_SECONDS);
  const expires=Date.parse(env.STUDIO_JOB_EXPIRES);
  verify(UUID.test(id||'')&&TOKEN.test(token||'')&&ID.test(workflow||'')&&SHA.test(input||'')&&
    Number.isInteger(idle)&&idle>=5&&idle<=120&&Number.isInteger(startup)&&startup>=10&&startup<=86400&&
    Number.isFinite(expires)&&expires>now&&expires<=now+86400000);
  return {id,workflow,token,input,expires,idle:idle*1000,startup:startup*1000};
}

function gateway({profile,binding,engine,env,manifestHash,now=Date.now,onClose=()=>{}}) {
  const control=new AbortController();
  const {id,workflow,token,input,expires,idle,startup}=settings(env,now());
  verify(binding.workflow===workflow);
  const expected=Buffer.from(hash('Bearer '+token));
  const started=now();
  const pin=env.STUDIO_MANIFEST_SHA256;
  if(pin!==undefined)verify(typeof pin==='string'&&SHA.test(pin)&&pin===manifestHash);
  const common={id,workflow,...(pin?{manifest_sha256:pin}:{})};
  let state='starting',last=started,progress={},output,closed=false,pending;
  const authorized=value=>typeof value==='string'&&timingSafeEqual(Buffer.from(hash(value)),expected);
  function reply(res,code,data={}) {
    if(!res.headersSent&&!res.destroyed) {
      res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      res.end(JSON.stringify(data));
    }
  }
  function expired() {
    return closed||now()>=expires||now()>=((state==='starting'?started+startup:last+idle));
  }
  function stop() {
    if(closed)return;
    closed=true;
    clearInterval(timer);
    control.abort();
    output=null;
    server.close();
    server.closeAllConnections();
    onClose();
  }
  const report=async({stage,percent})=>{
    if(state!=='running')return;
    progress={stage};
    if(Number.isInteger(percent)&&percent>=0&&percent<=100)progress.percent=percent;
  };
  function start(ctx) {
    state='running';last=now();
    pending=execute(engine,ctx,control.signal,report).then(result=>{
      if(!closed) {state='completed';output=result;}
    },()=>{state='failed';});
  }
  const server=http.createServer({maxHeaderSize:8192,requestTimeout:20000,headersTimeout:5000},async (req,res)=>{
    try {
      if(expired()){stop();return;}
      if(!authorized(req.headers.authorization)||req.headers.cookie||req.headers.origin)return reply(res,403);
      if(req.method==='GET'&&req.url==='/studio/v1/ready'){
        if(state==='ready')last=now();
        return reply(res,state==='starting'?503:200,{...common,state});
      }
      if(req.method==='GET'&&req.url==='/studio/v1/result'&&['running','completed','failed'].includes(state)){
        last=now();
        return reply(res,200,output||{...common,state,...(state==='running'?progress:{})});
      }
      if(req.method!=='POST'||req.url!=='/studio/v1/run')return reply(res,404);
      if(state!=='ready')return reply(res,409);
      if(req.headers['content-type']!=='application/json'||req.headers['content-encoding']||
        !(Number(req.headers['content-length'])<=ceiling))return reply(res,400);
      const job=await receive(req);
      if(expired()||state!=='ready')return reply(res,409);
      verify(job.id===id&&digest(job)===input&&job.manifest_sha256===pin);
      start(context(profile,binding,job,manifestHash));
      return reply(res,202,{...common,state:'running'});
    }catch {reply(res,400);}
  });
  server.maxConnections=8;
  server.keepAliveTimeout=3000;
  const timer=setInterval(()=>{if(expired())stop();},500);
  timer.unref();
  async function prepare() {
    verify(state==='starting'&&!expired());
    verify(await engine.probe(profile,binding,control.signal));
    verify(!expired());
    last=now();state='ready';
  }
  return {server,prepare,stop,expired,settled:()=>pending};
}
module.exports={gateway,context,execute,receive,settings,contract};
