'use strict';
const assert=require('node:assert/strict');
const {randomUUID,randomBytes,createHmac}=require('node:crypto');
const {database}=require('./studio-compute-db.cjs');
const studio=require('../../lib/admin-studio');
const agent=require('../../lib/studio-agent');
const {createStudioFiles}=require('../../lib/studio-files');
const {configure,build}=require('../../scripts/studio-worker.cjs');
const server='https://studio.example';
// The in-process broker has no live workspace or unreviewed input.
// Simulate the daemon feature flags for functional tests only. Separate
// isolation tests exercise the actual host check and a rejected worker.
const simulatedHost=async()=>({ready:true});

function transport(deps) {
  return async (endpoint,request)=>{
    assert.equal(endpoint,server+'/api/customer-config?studio=compute_worker');
    const res={setHeader(){},status(n){this.statusCode=n;return this;},json(data){this.data=data;return this;}};
    const headers=Object.fromEntries(new Headers(request.headers));
    await studio.handle({...request,headers,url:endpoint},res,new URL(endpoint).searchParams,deps);
    return Response.json(res.data,{status:res.statusCode});
  };
}
async function ownerSession({env,owner,pg,db}) {
  const token=randomBytes(32).toString('base64url');
  const signing=createHmac('sha256',env.ADMIN_AUTH_SIGNING_SECRET).update('PURE admin authentication v1').digest();
  const sessionHash=createHmac('sha256',signing).update('session-v2\n'+token).digest('hex');
  const csrf=createHmac('sha256',signing).update('csrf\n'+token).digest('base64url');
  await pg.query("insert into pure_admin.sessions(session_hash,owner_hash,expires_at) values($1,$2,now()+interval '1 hour')",[sessionHash,owner]);
  return async (body,action='run_approve',method='POST',wrongCsrf=false,deps={})=>{
    const headers={cookie:'__Host-pure_admin='+token,origin:env.SITE_URL,'sec-fetch-site':'same-origin','content-type':'application/json','x-pure-admin-csrf':csrf};
    const res=Object.assign(new (require('node:events').EventEmitter)(),{
      frames:[],code:200,setHeader(){},status(code){this.code=code;return this;},json(data){this.data=data;return this;},
      flushHeaders(){this.headersSent=true;},write(frame){this.frames.push(frame);return true;},end(){this.writableEnded=true;this.emit('finish');}
    });
    if(wrongCsrf)delete headers['x-pure-admin-csrf'];
    const params=action instanceof URLSearchParams?action:new URLSearchParams({studio:action});
    await studio.handle({method,url:'/api/customer-config?'+params,headers,body},res,params,{...deps,env,db});
    return res;
  };
}


const storage_origin='https://bucket.example';
function privateStorage(db,readSeconds=60) {
  const objects=new Map();
  const tickets=new Map();
  function issue(path,method) {
    const token=randomUUID(),signedUrl=storage_origin+'/'+token;
    tickets.set(signedUrl,{path,method});
    return {data:{token,signedUrl}};
  }
  const bucket={
    async createSignedUrl(path,seconds){assert.equal(seconds,readSeconds);return issue(path,'GET');},
    async createSignedUploadUrl(path,{upsert}){assert.equal(upsert,false);return issue(path,'PUT');},
    async info(path){return objects.has(path)?{data:{size:objects.get(path).length}}:{error:{status:404}};},
    async upload(path,data,options){
      assert.equal(options.upsert,false);
      if(objects.has(path))return {error:{status:409}};
      objects.set(path,Buffer.from(data));return {data:{path}};
    },
    async download(path){return {data:new Blob([objects.get(path)])};}
  };
  db.storageUrl=new URL(storage_origin+'/storage/v1');
  db.storage={async getBucket(){return {data:{public:false,file_size_limit:20971520}};},
    from(name){assert.equal(name,'pure-studio-private');return bucket;}};
  return {
    objects,tickets,
    async request(url,opts) {
      assert.equal(opts.redirect,'error');
      assert.equal(new Headers(opts.headers).has('authorization'),false);
      const grant=tickets.get(url);
      if (!grant||grant.method!==(opts.method||'GET')) return new Response('',{status:403});
      if (grant.method==='GET') return new Response(objects.get(grant.path));
      if (objects.has(grant.path)) return new Response('',{status:409});
      objects.set(grant.path,Buffer.from(opts.body));
      return Response.json({});
    }
  };
}

async function fixture(t,input,options={}) {
  const deps=await database(t);
  const {env,db,store,actor}=deps;
  const storage=privateStorage(db,options.testHostedImage?300:60);
  const files=createStudioFiles({store,db});
  const approve=await ownerSession(deps);
  const config=configure({...input,server,storage_origin});
  const secret=randomBytes(32).toString('base64url');
  env.STUDIO_COMPUTE_PROFILES=JSON.stringify(config.profiles);
  if(config.model_library)env.STUDIO_COMPUTE_LIBRARIES=JSON.stringify([config.model_library]);
  env.STUDIO_COMPUTE_WORKERS=JSON.stringify({[config.worker]:secret});
  const post=transport(deps);
  const worker=build(config,{secret,inspectHost:simulatedHost,...options,fetchImpl:(url,init)=>url.startsWith(storage_origin+'/')?storage.request(url,init):post(url,init)});
  const attachment=async(name,mime,data)=>{
    const {upload,file}=await files.beginUpload({name,mime,size:data.length});
    storage.objects.set(upload.path,data);
    return (await files.completeUpload({id:file.id})).file;
  };
  async function start(text,{id=config.profiles[0]?.id,file,auto,spend=0}={}) {
    const routing={provider:'venice',mode:spend?'fixed_paid':'fixed_free',model_id:'studio-compute/'+(auto||'profile/'+id),
      allow_paid:!!spend,budget_usd:spend};
    await worker.poll({claim:false});
    const run=await deps.run({text,routing,attachmentIds:file?[file.id]:[]});
    const slice=()=>agent.executeSlice({run_id:run.id,actor},{env,db,provider:{catalog:assert.fail}});
    const first=await slice();
    assert.equal(first.run.status,'waiting',JSON.stringify(first.error));
    const pending=(await store.getRun({runId:run.id})).checkpoint.pending_approval;
    assert.ok(pending?.route);
    const confirm=async(extra={})=>approve({decision:'approve',step_key:pending.review_key,request_id:randomUUID(),run_id:run.id,...extra});
    const execute=async(extra={})=>{
      const acceptance=await confirm(extra);
      assert.equal(acceptance.code,200,JSON.stringify(acceptance.data));
      const wait=await slice();
      assert.equal(wait.run.status,'waiting',JSON.stringify(wait.error));
      const result=await worker.poll();
      assert.ok(result);
      const last=await slice();
      const {checkpoint}=await store.getRun({runId:run.id});
      const job=(await store.computeOverview()).jobs.find(j=>j.run_id===run.id);
      return {run:last.run,job,output:checkpoint.output_text,result};
    };
    return {run,confirm,pending,execute,slice};
  }
  return {...deps,config,worker,storage,files,start,attachment};
}
module.exports={server,simulatedHost,storage_origin,transport,ownerSession,fixture,privateStorage};
