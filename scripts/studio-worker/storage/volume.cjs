'use strict';

const fs=require('node:fs/promises');
const {constants}=require('node:fs');
const path=require('node:path');
const {createHmac,createHash}=require('node:crypto');
const {slug,provider}=require('../../../lib/studio-compute/runpod-api');
const {hash}=require('../../../lib/studio-compute/protocol');
const {SHA,digest}=require('../../../lib/studio-compute/profiles');
const {bundle,publishedFile}=require('../../../lib/studio-compute/weights');
const {readSet}=require('../library.cjs');
const {identity,verifyPath}=require('../weights-file.cjs');
const {acquire}=require('../library-lock.cjs');
const {signed,fail,listing,transfer,regions}=require('./s3.cjs');

const recordKey=(id,pending=false)=>'studio/'+(pending?'retiring/':'versions/')+id+'.json';
const recordBytes=set=>Buffer.from(JSON.stringify({schema:1,...bundle(set.model,set.version,set.files)}));
const sizeOf=files=>files.reduce((n,item)=>n+item.size,0);
const used=entries=>sizeOf([...entries.values()]);
const stamp=entries=>digest([...entries.entries()].filter(([k])=>!k.endsWith('/')).sort(([a],[b])=>a.localeCompare(b,'en')));
const number=(n,a,b)=>Number.isSafeInteger(n)&&n>=a&&n<=b;

function validate(config,env) {
  const {account,region,volume,volume_gb,tier,set,transfer_limit,storage_limit,seconds}=config;
  if(!slug(account)||!regions.has(region)||!slug(volume)||!number(volume_gb,10,4096)||
    !['STANDARD','HIGH_PERFORMANCE'].includes(tier)||!number(transfer_limit,1,2**44)||
    !number(storage_limit,1,volume_gb*1e9)||!number(seconds,10,86400)||
    !path.isAbsolute(config.model_directory)||!SHA.test(set||'')||
    !env.RUNPOD_API_KEY||hash(env.RUNPOD_API_KEY)!==config.key_sha256||
    config.dedicated_single_writer!==true||config.license_reviewed_for_cloud!==true)fail('INVALID_VOLUME_CONFIG');
}
async function confirm(client,config,signal) {
  const actor=await client.account(signal);
  if(actor?.id!==config.account)fail('ACCOUNT_CHANGED');
  const info=await client.volume(config.volume,signal);
  if(info.id!==config.volume||info.dataCenter!==config.region||info.size!==config.volume_gb||info.type!==config.tier)
    fail('VOLUME_CHANGED');
}

// All Studio version records in this dedicated volume participate in the
// reference check. ETags detect inventory changes but never prove integrity.
async function catalogue(entries,io,config) {
  const sets=[],versions=new Set();
  let retiring;
  for(const [key,{size}] of entries) {
    if(!key.startsWith('studio/')||key.endsWith('/'))continue;
    if(sets.length>=512||size<=0||size>65536)fail('INVALID_MANIFEST');
    const bytes=await io.verify(key,size);
    const row=JSON.parse(bytes.toString('utf8'));
    const set=bundle(row.model,row.version,row.files);
    if(!recordBytes(set).equals(bytes))fail('INVALID_MANIFEST');
    if(key===recordKey(set.id,true)&&set.id===config.set){retiring=set;continue;}
    if(key!==recordKey(set.id))fail('VOLUME_REVIEW');
    const name=JSON.stringify([set.model,set.version]);
    if(versions.has(name))fail('VERSION_CONFLICT');
    versions.add(name);
    sets.push(set);
    for(const file of set.files)if(entries.get(publishedFile(file).key)?.size!==file.size)fail('VOLUME_INCOMPLETE');
  }
  return {sets,retiring};
}

async function upload(io,root,file,expected) {
  const {key,filename}=publishedFile(file);
  const handle=await fs.open(path.join(root,filename),constants.O_RDONLY|constants.O_NOFOLLOW);
  const sha=createHash('sha256');
  try {
    if(identity(await handle.stat({bigint:true}))!==expected)fail('MODEL_CHANGED');
    await io.put(key,file.size,async(offset,len)=>{
      const out=Buffer.alloc(len);
      for(let start=0;start<len;) {
        const {bytesRead}=await handle.read(out,start,len-start,offset+start);
        if(!bytesRead)fail('MODEL_CHANGED');
        start+=bytesRead;
      }
      sha.update(out);
      if(offset+len===file.size&&(sha.digest('hex')!==file.sha256||
        identity(await handle.stat({bigint:true}))!==expected))fail('MODEL_CHANGED');
      return out;
    });
  } finally {await handle.close();}
}

function ticket(env,config,summary,issued) {
  return issued+'-'+createHmac('sha256',env.STUDIO_RUNPOD_S3_SECRET).update('studio-volume-approval-v1\n'+
    digest([config,summary,issued])).digest('hex');
}

async function manage(root,command,approval,config,client,call,env,signal,now) {
  const writing=command.endsWith('-approved');
  const action=command.split('-').find(s=>['publish','retire','check'].includes(s));
  const io=transfer(call,config.transfer_limit,signal);
  const before=await listing(call,signal);
  const {sets,retiring}=await catalogue(before,io,config);
  const present=sets.find(s=>s.id===config.set);
  const set=action==='publish'?await readSet(root,config.set):present||retiring;
  if(!set||action==='publish'&&!set.current||retiring&&action!=='retire')fail('INVALID_MANIFEST');
  if(sets.some(s=>s.model===set.model&&s.version===set.version&&s.id!==set.id))fail('VERSION_CONFLICT');
  const key=recordKey(set.id),marker=recordKey(set.id,true);
  const record=recordBytes(set);
  const shared=new Set(sets.filter(s=>s!==present).flatMap(s=>s.files.map(f=>publishedFile(f).key)));
  const info=set.files.map(file=>({...file,key:publishedFile(file).key}));
  const available=info.filter(f=>before.has(f.key)),missing=info.filter(f=>!before.has(f.key));
  if(available.some(f=>before.get(f.key).size!==f.size))fail('VOLUME_CHANGED');
  const drop=action==='retire'?available.filter(f=>!shared.has(f.key)):[];
  const add=action==='publish'?missing:[];
  const writeRecord=action==='publish'&&!present||action==='retire'&&!retiring;
  const current=used(before);
  const uploadBytes=sizeOf(add)+(writeRecord?record.length:0);
  const peak=current+uploadBytes+Math.max(0,...add.map(f=>f.size));
  const projected=current+uploadBytes-sizeOf(drop)-(action==='retire'?(present?2:1)*record.length:0);
  if(action==='publish'&&(projected>config.storage_limit||peak>config.volume_gb*1e9))fail('VOLUME_LIMIT');
  if(action==='retire'&&(current+uploadBytes>config.volume_gb*1e9||config.detached_for_retirement!==true))
    fail('RETIREMENT_UNAPPROVED');
  const downloadBytes=io.usage().downloaded_bytes+sizeOf(available)+sizeOf(add)+(writeRecord?record.length:0);
  if(downloadBytes+uploadBytes>config.transfer_limit)fail('TRANSFER_LIMIT');
  const summary={action,account:config.account,volume:config.volume,region:config.region,tier:config.tier,
    capacity_gb:config.volume_gb,storage_limit:config.storage_limit,model:set.model,version:set.version,id:set.id,
    inventory:stamp(before),storage_bytes:current,projected_bytes:projected,download_bytes:downloadBytes,
    upload_bytes:uploadBytes,publish:add.map(f=>f.key),remove:drop.map(f=>f.key),
    preserved:available.filter(f=>shared.has(f.key)).map(f=>f.key),dependencies:info};
  if(command.startsWith('review-'))return {...summary,approval:ticket(env,config,summary,now()),expires_in_seconds:600};
  if(writing){
    const issued=Number(approval?.split('-')[0]);
    if(!number(issued,now()-600000,now())||approval!==ticket(env,config,summary,issued))fail('APPROVAL_CHANGED');
  }
  // No mutating command until the complete source set and any existing
  // destinations have passed cryptographic verification.
  const stamps=new Map();
  if(action==='publish')for(const file of info)
    stamps.set(file.key,await verifyPath(path.join(root,publishedFile(file).filename),file,signal));
  for(const file of available)await io.verify(file.key,file.size,file.sha256);
  const expected=new Map(before);
  const requireUnchanged=async()=>{
    if(stamp(expected)!==stamp(await listing(call,signal)))fail('VOLUME_CHANGED');
  };
  async function register(name,size,sha256) {
    await io.verify(name,size,sha256);
    const head=await call('HeadObject',{Key:name},signal);
    if(head?.ContentLength!==size||!head.ETag)fail('VOLUME_UNCERTAIN');
    expected.set(name,{size,etag:head.ETag});
  }
  async function commit(name) {
    await io.put(name,record.length,async()=>record);
    await register(name,record.length,hash(record));
  }
  async function erase(name) {
    signal.throwIfAborted();
    const head=await call('HeadObject',{Key:name},signal),prior=expected.get(name);
    if(!head||!prior||head.ContentLength!==prior.size||head.ETag!==prior.etag)fail('VOLUME_CHANGED');
    await call('DeleteObject',{Key:name},signal);
    if(await call('HeadObject',{Key:name},signal))fail('VOLUME_UNCERTAIN');
    expected.delete(name);
  }
  if(writing)await confirm(client,config,signal);
  await requireUnchanged();
  if(action==='publish'&&!present) {
    for(const file of add){
      await upload(io,root,file,stamps.get(file.key));
      await register(file.key,file.size,file.sha256);
    }
    await requireUnchanged();
    await commit(key);
  }
  if(action==='retire') {
    // Leave an exact recovery record until deletion is confirmed. Interrupted
    // retirements require a new review of the remaining files and references.
    if(!retiring)await commit(marker);
    await requireUnchanged();
    if(present)await erase(key);
    for(const file of drop){await requireUnchanged();await erase(file.key);}
    await requireUnchanged();
    await erase(marker);
  }
  await requireUnchanged();
  if(used(expected)!==projected)fail('VOLUME_UNCERTAIN');
  return {action,volume:config.volume,set:set.id,verified_at:new Date(now()).toISOString(),storage_bytes:projected,
    stored:action!=='retire',...io.usage()};
}

async function operate(config,command,approval,{env=process.env,fetchImpl=fetch,handler,
    open=signed,now=Date.now,signal:cancel}={}) {
  validate(config,env);
  if(!['review-publish','review-retire','publish-approved','retire-approved','check','billing'].includes(command))
    fail('INVALID_VOLUME_OPERATION');
  const timer=AbortSignal.timeout(config.seconds*1000);
  const signal=cancel?AbortSignal.any([cancel,timer]):timer;
  const client=provider({key:env.RUNPOD_API_KEY,fetchImpl,now});
  await confirm(client,config,signal);
  if(command==='billing')return charges(config,client,signal,now());
  const root=await fs.realpath(config.model_directory),release=await acquire(root);
  let session;
  try{
    session=open(config,env,handler);
    return await manage(root,command,approval,config,client,session.call,env,signal,now);
  }finally{session?.close();await release();}
}

async function charges(config,client,signal,now) {
  const hour=3600000;
  const to=Math.floor(now/hour)*hour,from=to-24*hour;
  const rows=await client.billing('network-volumes',signal,{resourceId:config.volume,from,to});
  const seen=new Set();
  let amount=0;
  for(const row of rows){
    const time=Date.parse(row.startTime);
    if(!number(time,from,to-hour)||time%hour!==0||Date.parse(row.endTime)!==time+hour||seen.has(time)||
      !number(row.timeBilledMs,0,hour)||!number(row.diskSpaceBilledGb,0,4096)||
      ![row.standardAmount,row.highPerformanceAmount].every(x=>Number.isFinite(x)&&x>=0)||
      Math.abs(row.totalAmount-row.standardAmount-row.highPerformanceAmount)>1e-6)fail('INVALID_BILL');
    seen.add(time);amount+=row.totalAmount;
  }
  return {volume:config.volume,tier:config.tier,from:new Date(from).toISOString(),to:new Date(to).toISOString(),
    reported_storage_usd:rows.length?Number(amount.toFixed(8)):null,hourly_records:seen.size,complete:seen.size===24};
}

module.exports={operate,recordKey,recordBytes,charges};
