'use strict';

// Dedicated RunPod network volumes only. RunPod maps object names to paths
// on a mounted filesystem. Never derive keys from a prompt or an S3 URL.
const {createHash}=require('node:crypto');
const {slug}=require('../../../lib/studio-compute/runpod-api');
const {hash}=require('../../../lib/studio-compute/protocol');
const regions=new Set(['EU-CZ-1','EU-RO-1','EUR-IS-1','EUR-NO-1','US-CA-2','US-GA-2','US-IL-1','US-KS-2',
  'US-MD-1','US-MO-1','US-MO-2','US-NC-1','US-NC-2','US-NE-1','US-WA-1']);
const chunk=32*1024**2;
const validName=key=>/^(?:models\/[a-z_]{2,40}\/[a-f0-9]{64}\.(?:safetensors|gguf)|studio\/(?:versions|retiring)\/[a-f0-9]{64}\.json)$/.test(key);
function fail(workerCode) {
  throw Object.assign(Error('Volume verification failed.'),{workerCode});
}

const operations=new Set(['ListMultipartUploads','ListObjectsV2','HeadObject','GetObject','PutObject',
  'CreateMultipartUpload','UploadPart','CompleteMultipartUpload','AbortMultipartUpload','DeleteObject']);
function signed(config,env,handler) {
  const review=config.inspection_key;
  const inspecting=review!==undefined;
  if(inspecting&&(typeof review!=='string'||!/^studio\/versions\/[a-f0-9]{64}\.json$/.test(review)))fail('INVALID_VOLUME_KEY');
  const {region,volume,access_sha256,secret_sha256}=config;
  const accessKeyId=env.STUDIO_RUNPOD_S3_ACCESS_ID,secretAccessKey=env.STUDIO_RUNPOD_S3_SECRET;
  if(!regions.has(region)||!slug(volume)||typeof accessKeyId!=='string'||!/^user_[A-Za-z0-9_-]{5,120}$/.test(accessKeyId)||
    typeof secretAccessKey!=='string'||!/^rps_[\x21-\x7e]{12,4096}$/.test(secretAccessKey)||
    hash(accessKeyId)!==access_sha256||hash(secretAccessKey)!==secret_sha256)fail('VOLUME_CREDENTIALS');
  const sdk=require('@aws-sdk/client-s3');
  const hostname='s3api-'+region.toLowerCase()+'.runpod.io';
  const client=new sdk.S3Client({region,endpoint:'https://'+hostname,forcePathStyle:true,
    credentials:{accessKeyId,secretAccessKey},maxAttempts:1,followRegionRedirects:false,
    requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED',
    useDualstackEndpoint:false,useFipsEndpoint:false,useAccelerateEndpoint:false,
    requestHandler:handler||{connectionTimeout:10000,requestTimeout:180000,throwOnRequestTimeout:true}});
  client.middlewareStack.add(next=>async args=>{
    const request=args.request;
    if(inspecting&&!['GET','HEAD'].includes(request.method))fail('INVALID_VOLUME_OPERATION');
    if(request.hostname!==hostname||request.protocol!=='https:'||request.port&&request.port!==443||
       ![('/'+volume),('/'+volume+'/')].includes(request.path)&&!request.path.startsWith('/'+volume+'/'))
      fail('VOLUME_ADDRESS_CHANGED');
    return next(args);
  },{step:'finalizeRequest',name:'checkRunPodHost',priority:'low'});
  return {
    async call(operation,input,signal) {
      signal.throwIfAborted();
      if(!operations.has(operation)||inspecting&&!(operation==='ListMultipartUploads'||operation==='HeadObject'||
         operation==='GetObject'&&input.Key===review))fail('INVALID_VOLUME_OPERATION');
      if(input.Key!==undefined&&!validName(input.Key))fail('INVALID_VOLUME_KEY');
      try{
        const reply=await client.send(new sdk[operation+'Command']({...input,Bucket:volume}),{abortSignal:signal});
        const status=reply.$metadata.httpStatusCode;
        if(!(status>=200&&status<300))fail('VOLUME_UNCERTAIN');
        return reply;
      } catch(e) {
        if(operation==='HeadObject'&&e.$metadata?.httpStatusCode===404)return null;
        fail('VOLUME_'+(operation.match(/^(List|Get|Head)/)?'UNAVAILABLE':'UNCERTAIN'));
      }
    },
    close:()=>client.destroy()
  };
}

async function listing(call,signal) {
  const pending=await call('ListMultipartUploads',{MaxUploads:1},signal);
  if(pending.IsTruncated!==false||pending.Uploads?.length)fail('VOLUME_PENDING_UPLOAD');
  const entries=new Map(),tokens=new Set();
  let marker;
  for(let page=0;page<40;page++) {
    const result=await call('ListObjectsV2',{MaxKeys:500,...(marker?{ContinuationToken:marker}:{})},signal);
    if(!Array.isArray(result.Contents||[])||result.Contents?.length>500||result.CommonPrefixes?.length||
      result.KeyCount!==(result.Contents?.length||0))fail('VOLUME_INCOMPLETE');
    for(const {Key,Size,ETag} of result.Contents||[]) {
      if(typeof Key!=='string'||entries.has(Key)||!Number.isSafeInteger(Size)||Size<0||
        !(validName(Key)||Size===0&&/^(?:models\/(?:[a-z_]{2,40}\/)?|studio\/(?:(?:versions|retiring)\/)?)$/.test(Key))||
        typeof ETag!=='string'||!ETag||ETag.length>160)fail('VOLUME_CONFLICT');
      entries.set(Key,{size:Size,etag:ETag});
    }
    if(result.IsTruncated===false)return entries;
    marker=result.NextContinuationToken;
    if(result.IsTruncated!==true||typeof marker!=='string'||!marker||marker.length>8192||tokens.has(marker))break;
    tokens.add(marker);
  }
  fail('VOLUME_INCOMPLETE');
}

// Account for application-level object payloads in both directions, including
// read-back and manifest checks. A bounded check prevents oversized responses.
function transfer(call,limit,signal) {
  let downloaded=0,uploaded=0;
  function reserve(n,write=false) {
    if(!Number.isSafeInteger(n)||n<1||downloaded+uploaded+n>limit)fail('TRANSFER_LIMIT');
    if(write)uploaded+=n;
    else downloaded+=n;
  }
  async function verify(key,size,expected) {
    if(!expected&&size>65536)fail('INVALID_MANIFEST');
    reserve(size);
    const reply=await call('GetObject',{Key:key},signal);
    const sha=createHash('sha256'),data=[];
    let count=0;
    try {
      if(reply.ContentLength!==size)fail('VOLUME_CHANGED');
      for await(const bytes of reply.Body) {
        signal.throwIfAborted();
        if(!Buffer.isBuffer(bytes)&&!(bytes instanceof Uint8Array))fail('VOLUME_CHANGED');
        count+=bytes.length;
        if(count>size)fail('VOLUME_CHANGED');
        if(!expected)data.push(bytes);
        else sha.update(bytes);
      }
      if(count!==size||expected&&sha.digest('hex')!==expected)fail('VOLUME_CHANGED');
      if(!expected)return Buffer.concat(data,count);
    } finally {reply.Body?.destroy?.();}
  }
  async function put(key,size,read) {
    reserve(size,true);
    if(await call('HeadObject',{Key:key},signal))fail('VOLUME_CONFLICT');
    if(size<=chunk) {
      const body=await read(0,size);
      if(body.length!==size)fail('MODEL_CHANGED');
      await call('PutObject',{Key:key,Body:body,ContentLength:size},signal);
      return;
    }
    const {UploadId}=await call('CreateMultipartUpload',{Key:key},signal);
    if(typeof UploadId!=='string'||!UploadId||UploadId.length>2048)fail('VOLUME_UNCERTAIN');
    try {
      const Parts=[];
      for(let i=0;i<size;i+=chunk) {
        signal.throwIfAborted();
        const len=Math.min(size-i,chunk);
        const body=await read(i,len);
        if(body.length!==len)fail('MODEL_CHANGED');
        const PartNumber=Parts.length+1;
        const {ETag}=await call('UploadPart',{Key:key,UploadId,PartNumber,Body:body,ContentLength:len},signal);
        if(typeof ETag!=='string'||!ETag||ETag.length>160)fail('VOLUME_UNCERTAIN');
        Parts.push({PartNumber,ETag});
      }
      await call('CompleteMultipartUpload',{Key:key,UploadId,MultipartUpload:{Parts}},signal);
    }catch(e) {
      // Best-effort cancellation even if the original deadline already passed.
      await call('AbortMultipartUpload',{Key:key,UploadId},AbortSignal.timeout(20000));
      throw e;
    }
  }
  return {put,verify,usage:()=>({uploaded_bytes:uploaded,downloaded_bytes:downloaded})};
}

module.exports={signed,listing,transfer,fail,regions,chunk};
