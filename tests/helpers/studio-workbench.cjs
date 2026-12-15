'use strict';
const assert=require('node:assert/strict');
const {database}=require('./studio-compute-db.cjs');
const {ownerSession}=require('./studio-worker.cjs');
const knowledge=require('../../lib/studio-knowledge');

async function workbench(api){
  const callbacks=[],f=await database({after:fn=>callbacks.push(fn)});
  const request=await ownerSession(f),original=api.fetch;
  const routes=new Set(['memories','compute_overview',...knowledge.actions,...require('../../lib/studio-research').actions]);
  const dependencies={};
  api.fetch=async(input,options={})=>{
    const action=new URL(input,'https://getpurelabs.com').searchParams.get('studio');
    if(!routes.has(action))return original(input,options);
    const body=options.body?JSON.parse(options.body):undefined;
    api.calls.push({action,body});
    const method=options.method||'GET';
    if(method==='POST')assert.equal(new Headers(options.headers).get('x-pure-admin-csrf'),'fixture');
    const res=await request(body,action,method,false,dependencies);
    return Response.json(res.data,{status:res.code});
  };
  return {...f,dependencies,routes,request,close:async()=>{for(const fn of callbacks)await fn();}};
}
module.exports={workbench};
