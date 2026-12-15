'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const {Readable}=require('node:stream');
const {simulation}=require('./studio-runpod.cjs');
const {hash}=require('../../lib/studio-compute/protocol');
const {prepare}=require('../../scripts/studio-worker/gateway/deployment.cjs');
const {main}=require('../../scripts/studio-worker/runpod-queue.cjs');
async function queue(t,opt={}){
  let current;
  const card=opt.card||{};
  const s=await simulation(t,'serverless',{card,extraGpus:[{id:'NVIDIA A6000',pool:'AMPERE48'}],
    handle(call){
      const {path:route,method,body}=call;
      const override=opt.handle?.(call,current);
      if(override!==undefined)return override;
      if(route==='serverless'){
        if(method==='GET')return Response.json({endpoints:current?[current]:[],pagination:{hasNextPage:false,nextCursor:null}});
        current={...body,id:'myendpoint',version:2,userId:'owner',args:'',cmd:[],entrypoint:[],registry:null,
          createdAt:new Date(s.clock.now()).toISOString(),mounts:{...body.mounts,global:[],external:[]},
          gpu:{...body.gpu,allowedCudaVersions:[]}};
        if(opt.lost)throw Error('connection closed');
        return Response.json(current,{status:201});
      }
      if(route==='serverless/myendpoint')return Response.json({...current,...opt.live});
      if(route==='serverless/myendpoint/workers'&&opt.busy){
        return Response.json({endpointVersion:2,workers:[{id:'row',status:'IDLE',isStale:false,image:current.image,
          gpuTypeId:'NVIDIA A40',gpuCount:1,dataCenterId:'US-CA-2'}],
          summary:{running:0,idle:1,initializing:0,throttled:0,unhealthy:0,total:1}});
      }
    }});
  const spec=structuredClone(require('../../scripts/studio-worker/gateway/example.gguf.json'));
  spec.stack='cu128';
  spec.mode='serverless';
  spec.license_reviewed=true;
  for(const file of spec.recipe.files)file.license_reviewed=true;
  const {manifest,set}=prepare(spec);
  const policy={id:'myqueue',account:'owner',image:'studio/gateway@sha256:'+'a'.repeat(64),manifest,
    key_sha256:hash(s.key),license_reviewed_for_cloud:true,region:'US-CA-2',billing_mode:'PREPAID',
    disk_gb:20,volume:'my-volume',volume_gb:50,volume_tier:'STANDARD',verify_at_mount:true,
    idle_seconds:10,startup_seconds:90,max_usd:0.25,estimate_usd:0.08,storage_usd:0.01,other_usd:0.001,
    workload:{architectures:['Ampere'],minimumMiB:8000,weightBytes:set.bytes,context:spec.profile.context_length},
    authorized:[{id:'NVIDIA A40',count:1,seconds:100,architecture:'Ampere',maxHourly:1.2}]};
  const loc=name=>path.join(s.directory,name);
  const review={worker:'gpu',server:'https://studio.example',queue_directory:loc('queues'),
    deployment:{gateway:'gateway.json',policy:'policy.json'}};
  for(const name of ['queues','jobs'])await fs.mkdir(loc(name),{mode:0o700});
  const save=(name,content)=>fs.writeFile(loc(name),JSON.stringify(content),{mode:0o600});
  await save('gateway.json',spec);
  await save('policy.json',policy);
  await save('review.json',review);
  const inspect=async(spec,image)=>({image,manifest,mode:spec.mode,workflow:spec.workflow,stack:spec.stack});
  const deps={...s.deps,inspect};
  const run=(command,ticket)=>main([command,loc('review.json'),...(ticket?['--approval-stdin']:[])],
    Readable.from([String(ticket)+'\n']),deps);
  return {s,spec,policy,review,run,loc,save,inspect,deps,card,get current(){return current;}};
}
module.exports={queue};
