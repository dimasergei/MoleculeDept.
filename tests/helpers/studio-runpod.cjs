'use strict';
const assert=require('node:assert/strict');
const {randomBytes,randomUUID}=require('node:crypto');
const {mkdtemp,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {hash}=require('../../lib/studio-compute/protocol');
const {profile}=require('../../lib/studio-compute/profiles');
const {configure}=require('../../scripts/studio-worker.cjs');
const {runpod}=require('../../scripts/studio-worker/runpod.cjs');

async function simulation(t,mode='pod',opt={}) {
  const directory=await mkdtemp(join(tmpdir(),'studio-pod-'));
  t.after(()=>rm(directory,{force:true,recursive:true}));
  const secret=randomBytes(32).toString('base64url');
  const key=opt.storage?.env.RUNPOD_API_KEY||randomBytes(24).toString('base64url');
  let time=Date.now();
  const clock={now:()=>time,advance:n=>{time+=n;}};
  const binding={mode,region:'US-CA-2',volume:'my-volume',volume_gb:50,volume_tier:'STANDARD',...(opt.monitor?{monitor_storage:true}:{}),workflow:'text',license_reviewed:true,
    disk_gb:20,storage_usd:0.01,other_usd:0.001,key_sha256:hash(key),billing_mode:'PREPAID',
    image:'studio/gateway@sha256:'+'3'.repeat(64),idle_seconds:10,startup_seconds:90,
    workload:{architectures:['Ampere'],minimumMiB:22528,weightBytes:21200000000},
    authorized:[{id:'NVIDIA A40',count:1,seconds:100,architecture:'Ampere',maxHourly:1.2}],
    ...(mode==='serverless'?{endpoint:'myendpoint',endpoint_version:2}:{})};
  const raw={server:'https://studio.example',worker:'studio',journal_directory:directory,
    profiles:[{id:'podtext',model:'text-v1',engine:'runpod',location:'cloud',worker:'studio',task:'text-generation',
      account:'owner',version:'v1',license:'Apache-2.0',seconds:600,max_usd:0.25,estimate_usd:0.08}],
    bindings:{podtext:binding}};
  if(opt.deployment){
    Object.assign(binding,opt.deployment.binding);
    Object.assign(raw.profiles[0],opt.deployment.profile);
  }
  const config=configure(raw),p=profile(config.profiles[0]),calls=[],progress=[],telemetry=[];
  let pod,token,packet;
  const json=Response.json.bind(Response);
  const missing=()=>json({error:'not available'},{status:404});
  const answer=()=>({id:packet.id,schema:1,task:p.task,model:p.model.id,version:p.version,
    workflow:binding.workflow,state:'completed',...(opt.payload?opt.payload(packet):{text:opt.answer||'result'})});
  const controller=new AbortController();
  const fetchImpl=async(url,init)=>{
    const parsed=new URL(url);
    const path=parsed.pathname.slice(4);
    const method=init.method||'GET';
    const body=init.body?JSON.parse(init.body):null;
    const proxy=parsed.origin==='https://pod123-8188.proxy.runpod.net';
    assert.equal(init.redirect,'error');
    assert.equal(init.headers.Authorization,'Bearer '+(proxy?token:key));
    assert.ok(!url.includes(key)&&!String(init.body).includes(key));
    const call={method,path,body,host:parsed.hostname,url};
    calls.push(call);
    const override=opt.handle?.(call,{pod,packet,controller});
    if(override!==undefined) return override;
    if(proxy) {
      if(url.endsWith('/ready')) return json({state:'ready',id:pod.env.STUDIO_JOB_ID,workflow:binding.workflow});
      if(url.endsWith('/run')){
        packet=body;
        return json({id:packet.id,state:'running'});
      }
      if(url.endsWith('/result'))return json(answer());
    }
    if(parsed.origin==='https://api.runpod.ai') {
      if(path==='myendpoint/run'){packet=body.input;return json({id:'myjob',status:'IN_QUEUE'});}
      if(path==='myendpoint/status/myjob')return json({id:'myjob',status:'COMPLETED',executionTime:1400,output:answer()});
      if(path==='myendpoint/cancel/myjob')return json({id:'myjob',status:'CANCELLED'});
      assert.fail('Unknown queue path.');
    }
    assert.equal(parsed.origin,'https://api.runpod.io');
    switch(path){
      case 'account':return json({id:opt.actor||'owner'});
      case 'billing/balance':return json({billingMode:opt.billingMode||'PREPAID',balanceAmount:opt.balance??20});
      case 'network-volumes/my-volume':return json({id:'my-volume',dataCenter:opt.region||binding.region,size:50,type:opt.tier||'STANDARD'});
      case 'catalog/gpus':
        assert.equal(parsed.searchParams.get('product'),mode.toUpperCase());
        assert.equal(parsed.searchParams.get('count'),String(opt.gpu_count||1));
        return json({gpus:[{id:'NVIDIA A40',secure:true,pool:'AMPERE48',memory:48,maxCount:{secure:2},
          manufacturer:'NVIDIA',cudaVersions:[{version:'12.11',available:true}],
          dataCenters:[{id:binding.region,availability:opt.stock||'HIGH'}],price:{secure:opt.rate||0.8,serverless:1},...opt.card},
          ...opt.extraGpus||[]]});
      case 'serverless/myendpoint':return json({id:'myendpoint',userId:'owner',type:'QUEUE',version:2,image:binding.image,
        disk:20,flashboot:'OFF',timeout:300000,workers:{min:0,max:1,idleTimeout:5,initTimeout:90},scaling:{type:'QUEUE_DELAY',queueDelay:2},
        args:'',cmd:[],entrypoint:[],env:{},ports:[],mounts:{network:binding.volume?[{volumeId:binding.volume}]:[],global:[],external:[]},
        gpu:{pools:['AMPERE48'],count:1,minCudaVersion:binding.min_cuda||null,allowedCudaVersions:[]},dataCenterIds:[binding.region],...opt.endpoint});
      case 'serverless/myendpoint/workers':return json({endpointVersion:2,workers:[],
        summary:{running:0,idle:0,initializing:0,throttled:0,unhealthy:0,total:0},...opt.pool});
      case 'pods':
        if(method==='GET')return json({pods:pod?[pod]:[],pagination:{hasNextPage:false,nextCursor:null}});
        assert.equal(method,'POST');
        pod={...body,id:'pod123',cudaVersion:'12.11',locked:false,cost:opt.cost||0.8,dataCenterId:binding.region,status:'RUNNING',
          args:'',entrypoint:[],cmd:[],globalNetworking:{enabled:false},runtime:{gpus:[{util:41}],uptime:18}};
        token=pod.env.STUDIO_EPHEMERAL_TOKEN;
        if(opt.lost)throw Error('Ambiguous response.');
        return json(pod,{status:201});
      case 'pods/pod123':
        if(!pod)return missing();
        if(method==='GET')return json(pod);
        assert.equal(method,'DELETE');pod=null;return new Response(null,{status:204});
      case 'pods/pod123/action':
        assert.deepEqual(body,{action:'stop'});pod.status='EXITED';return json(pod);
      default:assert.fail('Unknown control path '+path);
    }
  };
  const deps={env:{RUNPOD_API_KEY:key},secret,fetchImpl,now:clock.now,pause:async ms=>clock.advance(ms),telemetry:e=>telemetry.push(e)};
  if(opt.storage){
    deps.volumeSession=opt.storage.open;
    Object.assign(deps.env,opt.storage.env);
  }
  const engine=runpod(config,deps);
  const ready=()=>engine.probe(p,binding,controller.signal);
  async function context() {
    return {profile:p,binding,id:randomUUID(),signal:controller.signal,deadline:new Date(clock.now()+600000).toISOString(),
      args:{task:p.task,text:'test prompt'},route:{profile:p.id,operation:p.task,account:p.account,worker:p.worker,location:p.location,
        max_usd:p.max_usd,model:p.model.id,version:p.version,fingerprint:p.fingerprint,seconds:p.seconds,quote:await ready()},
      report:async event=>progress.push(event)};
  }
  return {directory,key,secret,config,p,binding,progress,telemetry,controller,deps,engine,clock,calls,ready,context,fetchImpl,
    get pod(){return pod;}};
}
function billReply(url,records){
  const query=Object.fromEntries(new URL(url).searchParams);
  const volume=!!query.networkVolumeId,endpoint=!!query.serverlessId;
  const count=volume?'uniqueNetworkVolumeCount':endpoint?'uniqueServerlessCount':'uniquePodCount';
  const fields=volume?['totalAmount','highPerformanceAmount','standardAmount']:
    ['totalAmount','cpuAmount','gpuAmount','diskAmount',...(endpoint?['feeAmount']:[])];
  const totals=Object.fromEntries(fields.map(field=>[field,records.reduce((sum,r)=>sum+r[field],0)]));
  return {records,metadata:{query,recordCount:records.length,[count]:records.length?1:0,totals}};
}
module.exports={simulation,billReply};
