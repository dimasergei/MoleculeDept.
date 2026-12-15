'use strict';
// In-memory RunPod and storage transport for worker, SQL and UI tests.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {randomBytes}=require('node:crypto');
const {Readable}=require('node:stream');
const path=require('node:path');
const os=require('node:os');
const {operate}=require('../../scripts/studio-worker/storage/volume.cjs');
const {hash}=require('../../lib/studio-compute/protocol');
const {bundle,publishedFile}=require('../../lib/studio-compute/weights');
const {identity}=require('../../scripts/studio-worker/weights-file.cjs');

function makeSet(v) {
  return bundle('Example','v'+v,['weights-'+v,'decoder'].map((data,i)=>({slot:i?'vae':'checkpoint',
    repository:'example/test',revision:'1'.repeat(40),file:data+'.safetensors',license:'MIT',
    sha256:hash(data),size:data.length})));
}
const first=makeSet(1),second=makeSet(2);
const [main,common]=first.files.map(f=>publishedFile(f).key);
async function fixture(t,worker=false) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-volume-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  for(const set of [first,second]) {
    const stamps=[];
    for(const item of set.files){
      const {filename,key,folder}=publishedFile(item);
      const source=path.join(root,filename);
      await fs.mkdir(path.join(root,'models',folder),{recursive:true});
      try{
        await fs.writeFile(source,item.file.split('.')[0],{flag:'wx'});
        await fs.link(source,path.join(root,key));
      }catch(e){if(e.code!=='EEXIST')throw e;}
      stamps.push(identity(await fs.stat(source,{bigint:true})));
    }
    await fs.writeFile(path.join(root,'.studio-set-'+set.id+'.json'),
      JSON.stringify({...set,verified_at:new Date().toISOString(),stamps}));
  }
  const data=new Map(),events=[],options={};
  const env={RUNPOD_API_KEY:randomBytes(24).toString('base64url'),STUDIO_RUNPOD_S3_ACCESS_ID:'user_example123',
    STUDIO_RUNPOD_S3_SECRET:'rps_'+randomBytes(24).toString('base64url')};
  const config={account:'account-1',volume:'store1234',region:'US-CA-2',tier:'STANDARD',volume_gb:10,
    seconds:30,model_directory:root,set:first.id,key_sha256:hash(env.RUNPOD_API_KEY),transfer_limit:1000000,storage_limit:5000000,
    access_sha256:hash(env.STUDIO_RUNPOD_S3_ACCESS_ID),secret_sha256:hash(env.STUDIO_RUNPOD_S3_SECRET),
    dedicated_single_writer:true,license_reviewed_for_cloud:true};
  if(worker)Object.assign(config,{account:'owner',volume:'my-volume',volume_gb:50});
  const actual={...config};
  async function call(name,args,signal){
    const {Key}=args;
    signal.throwIfAborted();
    events.push([name,Key]);
    if(options.break?.(name,Key))throw Error('Interrupted');
    const buf=data.get(Key);
    switch(name){
    case 'ListMultipartUploads':return {IsTruncated:false};
    case 'ListObjectsV2':{
      const Contents=[...data].map(([Key,b])=>({Key,Size:b.length,ETag:hash(b)}));
      return {Contents,KeyCount:Contents.length,IsTruncated:false};
    }
    case 'HeadObject':return buf?{ContentLength:buf.length,ETag:hash(buf)}:null;
    case 'GetObject':return {ContentLength:buf.length,Body:Readable.from([buf])};
    case 'PutObject':
      assert.ok(!buf);data.set(Key,options.corrupt?Buffer.alloc(args.Body.length):Buffer.from(args.Body));return {};
    case 'DeleteObject':data.delete(Key);return {};
    default:assert.fail(name);
    }
  }
  async function fetchImpl(url,opts){
    assert.equal(opts.headers.Authorization,'Bearer '+env.RUNPOD_API_KEY);
    assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');
    const uri=new URL(url);
    assert.equal(uri.origin,'https://api.runpod.io');
    if(uri.pathname==='/v2/account')return Response.json({id:options.account||actual.account});
    if(uri.pathname==='/v2/billing/network-volumes'){
      assert.equal(uri.searchParams.get('networkVolumeId'),config.volume);
      const start=Date.parse(uri.searchParams.get('startTime'));
      return Response.json(require('./studio-runpod.cjs').billReply(url,options.bill===false?[]:[{totalAmount:0.01,standardAmount:0.01,
        highPerformanceAmount:0,networkVolumeId:options.billId||config.volume,startTime:new Date(start),
        endTime:new Date(start+3600000),diskSpaceBilledGb:10,timeBilledMs:3600000}]));
    }
    assert.equal(uri.pathname,'/v2/network-volumes/'+actual.volume);
    return Response.json({id:actual.volume,size:actual.volume_gb,dataCenter:'US-CA-2',type:options.tier||'STANDARD'});
  }
  let clock=Date.now();
  const doIt=(name,ticket)=>operate(config,name,ticket,{env,fetchImpl,open:()=>({call,close(){}}),now:()=>clock});
  const approve=async action=>doIt(action+'-approved',(await doIt('review-'+action)).approval);
  return {env,options,data,events,config,call,doIt,approve,advance:ms=>{clock+=ms;}};
}

async function guarded(t,mode='pod'){
  const f=await fixture(t,true);
  const {volume_guard}=await f.approve('publish');
  assert.equal(volume_guard.set,first.id);
  assert.equal(volume_guard.inventory,(await f.doIt('check')).volume_guard.inventory);
  f.events.length=0;
  const life={sessions:0,closed:0};
  const open=(options,env)=>{
    assert.equal(options.volume,f.config.volume);
    assert.equal(options.access_sha256,f.config.access_sha256);
    assert.equal(options.secret_sha256,f.config.secret_sha256);
    assert.equal(env.RUNPOD_API_KEY,f.env.RUNPOD_API_KEY);
    life.sessions++;
    return {call:f.call,close:()=>life.closed++};
  };
  const create=(g=volume_guard,env=f.env,mount=true)=>require('./studio-runpod.cjs').simulation(t,mode,{
    storage:{env,open},payload:()=>({text:'result',...(mount?{volume_set:first.id}:{})}),
    deployment:{binding:{...(g===null?{}:{volume_guard:g}),volume_set:first.id},profile:{model:first.model,version:first.version,
      sha256:first.files[0].sha256}}});
  return {...f,volume_guard,open,life,create};
}
module.exports={first,second,main,common,fixture,guarded};
