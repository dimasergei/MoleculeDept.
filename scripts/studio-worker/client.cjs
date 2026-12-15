'use strict';

const {sign,hash,TOKEN}=require('../../lib/studio-compute/protocol');
const {ID}=require('../../lib/studio-compute/profiles');
const {bytes,metadata}=require('../../lib/studio-response-limit');
const artifacts=require('../../lib/studio-compute/artifacts');
const {setTimeout:delay}=require('node:timers/promises');

function origin(value) {
  const url=new URL(value);
  if ((url.protocol!=='https:' && !(url.protocol==='http:'&&url.hostname==='127.0.0.1'))||
      url.username||url.password||url.pathname!=='/'||url.search||url.hash) throw Error('Expected a trusted HTTPS origin.');
  return url.origin;
}

function client({server,worker,storage_origin},secret,fetchImpl=fetch) {
  if (!ID.test(worker)||!TOKEN.test(secret)) throw Error('Missing worker credentials.');
  const endpoint=origin(server)+'/api/customer-config?studio=compute_worker';
  const storage=storage_origin?origin(storage_origin):null;
  function check(url) {
    if (!storage||new URL(url).origin!==storage||new URL(url).username||new URL(url).password)
      throw Error('Unapproved storage origin.');
  }
  async function request(body,signal) {
    const packet=sign(worker,secret,body);
    const timeout=AbortSignal.timeout(20000);
    const response=await fetchImpl(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
      signal:signal?AbortSignal.any([timeout,signal]):timeout,body:JSON.stringify(packet),redirect:'error',cache:'no-store'});
    if (!response.ok) {
      await response.body?.cancel();
      throw Object.assign(Error('Compute service request failed.'),{status:response.status});
    }
    return metadata(response);
  }
  async function finish(ticket,data) {
    for (let i=0;i<3;i++) {
      try {
        const receipt=await request({...ticket,op:'finish',data});
        if (receipt.state!==data.state) throw Object.assign(Error('Receipt was not accepted.'),{status:409});
        return receipt;
      } catch (error) {
        if (i===2 || (error.status && error.status<500)) throw error;
        await delay(350*2**i);
      }
    }
  }
  async function download(ticket,file,signal) {
    const {url}=await request({...ticket,op:'input'},signal);
    check(url);
    const data=await bytes(await fetchImpl(url,{signal,redirect:'error'}),Math.min(file.bytes,artifacts.limit));
    if (data.length!==file.bytes || hash(data)!==file.sha256) throw Error('Input verification failed.');
    return data;
  }
  async function upload(ticket,route,output,signal) {
    const {data,mime}=output;
    const spec={size:data.length,mime,sha256:hash(data)};
    artifacts.info(ticket.id,route.operation,spec);
    await artifacts.validate(data,mime,route.operation);
    const {file_id,url}=await request({...ticket,op:'output',data:spec},signal);
    if (!file_id) throw Error('Output reservation failed.');
    if (url) {
      check(url);
      const response=await fetchImpl(url,{signal,body:data,method:'PUT',redirect:'error',
        headers:{'content-type':mime,'x-upsert':'false','cache-control':'max-age=0'}});
      await response.body?.cancel();
      if (!response.ok&&response.status!==409) throw Error('Artifact upload failed.');
    }
    return {id:file_id,...spec};
  }
  return {request,finish,download,upload};
}

module.exports={client,origin};
