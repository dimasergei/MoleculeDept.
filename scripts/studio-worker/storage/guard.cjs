'use strict';

// The writer issues a receipt only after reading the actual model bytes back.
// A paid worker compares the particular version's manifest and object metadata
// before submission. The gateway still hashes every mounted file on every job.
const {createHmac,timingSafeEqual}=require('node:crypto');
const {digest,SHA}=require('../../../lib/studio-compute/profiles');
const {hash}=require('../../../lib/studio-compute/protocol');
const {bundle,recordBytes,recordKey,publishedFile}=require('../../../lib/studio-compute/weights');
const {fail,regions,signed,transfer}=require('./s3.cjs');
const requireMatch=ok=>{if(!ok)fail('VOLUME_CHANGED');};
const hex=x=>typeof x==='string'&&SHA.test(x);
const version=1;
function stamp(set,get){
  const files=[[recordKey(set.id),recordBytes(set).length],...set.files.map(f=>[publishedFile(f).key,f.size])];
  return digest(files.map(([key,size])=>{
    const meta=get(key);
    requireMatch(meta?.size===size&&typeof meta.etag==='string'&&meta.etag.length>0&&meta.etag.length<=160);
    return [key,size,meta.etag];
  }));
}
function credentials(env) {
  const id=env.STUDIO_RUNPOD_S3_ACCESS_ID,secret=env.STUDIO_RUNPOD_S3_SECRET;
  if(typeof id!=='string'||!id||typeof secret!=='string'||!secret)fail('VOLUME_CREDENTIALS');
  return {access_sha256:hash(id),secret_sha256:hash(secret)};
}
function signature(key,env,receipt){
  if(typeof key!=='string'||!key)fail('VOLUME_CREDENTIALS');
  return createHmac('sha256',key).update('PURE Studio verified volume v1\n')
    .update(digest({receipt,credentials:credentials(env)})).digest('hex');
}
function issue(config,set,entries,verified_at,env){
  const {account,volume,region,tier,volume_gb}=config;
  const receipt={version,account,volume,region,tier,volume_gb,set:set.id,verified_at,
    inventory:stamp(set,key=>entries.get(key))};
  return {...receipt,signature:signature(env.RUNPOD_API_KEY,env,receipt)};
}

function matches(p,b){
  const g=b.volume_guard;
  return !!g&&!Array.isArray(g)&&Object.keys(g).length===10&&g.version===version&&
    g.account===p.account&&g.volume===b.volume&&regions.has(g.region)&&g.region===b.region&&
    g.volume_gb===b.volume_gb&&g.tier===b.volume_tier&&g.set===b.volume_set&&hex(g.set)&&
    hex(g.inventory)&&hex(g.signature)&&typeof g.verified_at==='string'&&Number.isFinite(Date.parse(g.verified_at))&&
    new Date(g.verified_at).toISOString()===g.verified_at;
}
async function inspect(p,b,deps,signal) {
  requireMatch(matches(p,b));
  const {signature:mac,...receipt}=b.volume_guard;
  const {env}=deps;
  const key=env[b.key_env||'RUNPOD_API_KEY'];
  requireMatch(key&&hash(key)===b.key_sha256&&Date.parse(receipt.verified_at)<=deps.now()+30000);
  const expected=signature(key,env,receipt);
  if(!timingSafeEqual(Buffer.from(mac),Buffer.from(expected)))fail('VOLUME_CREDENTIALS');
  const stop=AbortSignal.timeout(12000);
  const deadline=signal?AbortSignal.any([stop,signal]):stop;
  deadline.throwIfAborted();
  const open=deps.volumeSession||signed;
  const Key=recordKey(b.volume_set);
  const session=open({region:b.region,volume:b.volume,inspection_key:Key,...credentials(env)},env);
  const call=(name,input)=>{
    if(!['HeadObject','GetObject','ListMultipartUploads'].includes(name))fail('INVALID_VOLUME_OPERATION');
    deadline.throwIfAborted();
    return session.call(name,input,deadline);
  };
  try{
    const stable=async()=>{
      const pending=await call('ListMultipartUploads',{MaxUploads:1});
      requireMatch(pending.IsTruncated===false&&!pending.Uploads?.length);
      requireMatch(await call('HeadObject',{Key:recordKey(b.volume_set,true)})===null);
    };
    await stable();
    const record=await call('HeadObject',{Key});
    const size=record?.ContentLength;
    requireMatch(Number.isSafeInteger(size)&&size>0&&size<=65536);
    const raw=await transfer(call,65536,deadline).verify(Key,size);
    const doc=JSON.parse(raw.toString());
    const set=bundle(doc.model,doc.version,doc.files);
    requireMatch(set.id===b.volume_set&&set.model===p.model.id&&set.version===p.version&&recordBytes(set).equals(raw)&&
      (!p.model.sha256||p.model.sha256===set.files[0].sha256));
    const metadata=new Map();
    for(const name of [...set.files.map(f=>publishedFile(f).key),Key]){
      const head=await call('HeadObject',{Key:name});
      requireMatch(head);
      metadata.set(name,{size:head.ContentLength,etag:head.ETag});
    }
    requireMatch(record.ETag===metadata.get(Key).etag&&receipt.inventory===stamp(set,k=>metadata.get(k)));
    await stable();
    return receipt.verified_at;
  }finally{session.close();}
}
module.exports={issue,matches,inspect};
