'use strict';
const assert=require('node:assert/strict');
const {database}=require('./studio-compute-db.cjs');
const {ownerSession}=require('./studio-worker.cjs');
const knowledge=require('../../lib/studio-knowledge');

async function workbench(api,worker){
  const callbacks=[],context={after:fn=>callbacks.push(fn)};
  const f=worker?await require('./studio-worker.cjs').fixture(context,worker.config,worker.options):await database(context);
  const request=await ownerSession(f),original=api.fetch;
  const routes=new Set(['memories','compute_overview','compute_advice',...knowledge.actions,...require('../../lib/studio-research').actions]);
  if(worker) {
    for(const name of ['thread_save','threads','thread',...require('../../lib/studio-agent').ACTIONS])routes.add(name);
    await f.worker.poll({claim:false});
  }
  const dependencies=worker?{provider:{catalog:assert.fail}}:{};
  api.fetch=async(input,options={})=>{
    const action=new URL(input,'https://www.moleculedept.com').searchParams.get('studio');
    if(!routes.has(action))return original(input,options);
    const body=options.body?JSON.parse(options.body):undefined;
    api.calls.push({action,body});
    const method=options.method||'GET';
    if(method==='POST')assert.equal(new Headers(options.headers).get('x-pure-admin-csrf'),'fixture');
    const res=await request(body,new URL(input,'https://www.moleculedept.com').searchParams,method,false,dependencies);
    if(res.frames.length)return new Response(res.frames.join(''),{headers:{'content-type':'text/event-stream'}});
    if(res.code>=400&&worker)api.calls.at(-1).error=res.data?.code;
    return Response.json(res.data,{status:res.code});
  };
  return {...f,dependencies,routes,request,close:async()=>{for(const fn of callbacks)await fn();}};
}
module.exports={workbench};
