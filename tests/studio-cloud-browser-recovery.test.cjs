'use strict';
// Real browser core + Cloudflare transport with synthetic provider, CDP and storage boundaries.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{randomUUID,createHash}=require('node:crypto'),{EventEmitter}=require('node:events');
const OWNER='a'.repeat(64),THREAD=randomUUID(),RUN=randomUUID(),ACCOUNT='b'.repeat(32);
const env={CLOUDFLARE_ACCOUNT_ID:ACCOUNT,CLOUDFLARE_BROWSER_API_TOKEN:'synthetic-private-token',STUDIO_CLOUD_BROWSER_PROVIDER:'cloudflare',STUDIO_ENCRYPTION_KEY:'synthetic'};
const digest=v=>createHash('sha256').update(v).digest('hex');
const network={problem:(code,message,status=400)=>Object.assign(Error(message),{code,status,studioSafe:true}),publicAddress:()=>true,publicUrl:()=>{}};
const vault={configured:()=>true,digest,seal:v=>JSON.stringify(v),open:v=>JSON.parse(v)};
const requireLocal=id=>{if(id==='./studio-network')return network;if(id==='./studio-crypto')return vault;if(id==='./studio-cloud-browser-transfer')return {};if(id==='./admin-auth')return {ownerHash:()=>OWNER};if(id==='./studio-cloudflare-browser')return load('studio-cloudflare-browser');if(id.startsWith('node:'))return require(id);throw Error('Unexpected module '+id);};
function load(name){const module={exports:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../lib/'+name+'.js'),'utf8'),{module,require:requireLocal,URL,Buffer,process:{env},AbortController,setTimeout,clearTimeout,console});return module.exports;}
const core=load('studio-cloud-browser');
function fixture(options={}){
 const records=new Map(),requests=[],commands=[],connects=[],sessions=new Set();let url='about:blank';
 const store={async recordGet({namespace,key}){return records.get(namespace+':'+key)||null;},async recordPut({namespace,key,version,value,expiresAt}){const k=namespace+':'+key,row=records.get(k);assert.equal(row?.version??null,version??null);const next={namespace,key,value,version:(row?.version||0)+1,expires_at:expiresAt}; records.set(k,next);return next;},async recordDelete({namespace,key}){records.delete(namespace+':'+key);},async getRun(){return {run:{id:RUN,thread_id:THREAD,status:'running'}};}};
 const request=async(address,{method})=>{const path=new URL(address).pathname;requests.push({method,path});const base='/client/v4/accounts/'+ACCOUNT+'/browser-run/devtools/browser'; assert.equal(new URL(address).hostname,'api.cloudflare.com');
   if(path===base&&method==='POST'){const sessionId=randomUUID();sessions.add(sessionId);url='about:blank';return {status:200,text:JSON.stringify({sessionId})};}
   const sessionId=path.slice(base.length+1).split('/')[0];
   if(!sessions.has(sessionId))return {status:410,text:'{}'};
   if(method==='DELETE'){sessions.delete(sessionId);return {status:200,text:'{"status":"closed"}'};}
   assert.equal(path,base+'/'+sessionId+'/json/list');return {status:200,text:'[]'};
 };
 const connect=async(transport,_deps,_signal,identity)=>{
  connects.push(identity); const handlers=new Map(); const number=connects.length;
  return {on(event,fn){handlers.set(event,fn);},close(){},async send(method,params={},session){
   commands.push({method,params,session});
   if(method==='Browser.setDownloadBehavior'&&(options.alwaysDisconnect||options.disconnect&&number===1)){if(options.gone)sessions.delete(identity.sessionId);throw network.problem('BROWSER_DISCONNECTED','startup disconnect',409);}
   if(method==='Target.getTargets')return {targetInfos:[{type:'page',targetId:'test-page',url}]};
   if(method==='Target.attachToTarget')return {sessionId:'attached'};
   if(method==='Page.navigate'){if(options.disconnectNavigate)throw network.problem('BROWSER_DISCONNECTED','navigation disconnected after dispatch',409);url=params.url; handlers.get('Page.domContentEventFired')?.({},session);return {};}
   if(method==='Page.getFrameTree')return {frameTree:{frame:{id:'frame'}}};
   if(method==='Page.createIsolatedWorld')return {executionContextId:1};
   if(method==='Runtime.evaluate'){
     if(params.expression.includes('function collectSnapshot')){const nonce=/"nonce":"([^"]+)"/.exec(params.expression)[1];return {result:{value:{snapshot_id:nonce,controls:[],title:'Example Domain',url,text:'Example Domain',frames:[],publicCandidate:true}}};}
     return {result:{value:true}};
   }return {};
  }};
 };
 const service=core.createCloudBrowser({env,actor:{owner_hash:OWNER},store,request,connect,lookup:async()=>[{address:'8.8.8.8',family:4}]});
 const start=(args={},key=randomUUID())=>service.execute({operation:'browser_start',args,run_id:RUN,thread_id:THREAD,idempotency_key:key});
 return {service,start,requests,commands,connects,sessions};
}
test('startup reconnects once without recreating an active session or resending navigation',async()=>{
 const f=fixture({disconnect:true});const result=await f.start({url:'https://example.com/'});
 assert.equal(result.content.title,'Example Domain');assert.equal(f.connects.length,2);assert.equal(f.connects[0].sessionId,f.connects[1].sessionId);
 assert.equal(f.requests.filter(x=>x.method==='POST').length,1);assert.equal(f.commands.filter(x=>x.method==='Page.navigate').length,1);
});
test('only a provider-confirmed gone session is replaced before navigation',async()=>{
 const f=fixture({disconnect:true,gone:true});await f.start({url:'https://example.com/'});
 assert.equal(f.connects.length,2);assert.notEqual(f.connects[0].sessionId,f.connects[1].sessionId);
 assert.equal(f.requests.filter(x=>x.method==='POST').length,2);assert.equal(f.commands.filter(x=>x.method==='Page.navigate').length,1);
});
test('persistent startup failure stays bounded and is pre-effect',async()=>{
 const f=fixture({alwaysDisconnect:true});await assert.rejects(f.start({url:'https://example.com/'}),e=>e.code==='BROWSER_DISCONNECTED'&&e.effect_not_started===true);
 assert.equal(f.connects.length,2);assert.equal(f.commands.filter(x=>x.method==='Page.navigate').length,0);
});
test('disconnect after navigation dispatch is uncertain and never replayed',async()=>{
 const f=fixture({disconnectNavigate:true}),key=randomUUID(); await assert.rejects(f.start({url:'https://example.com/'},key),e=>e.code==='BROWSER_DISCONNECTED'&&e.effect_not_started!==true);
 assert.equal(f.connects.length,1);await assert.rejects(f.start({url:'https://example.com/'},key),{code:'BROWSER_RESULT_UNCERTAIN'});
 assert.equal(f.commands.filter(x=>x.method==='Page.navigate').length,1);
});
test('owner-only probe exercises the real page path and releases its dedicated session',async()=>{
 const f=fixture();const result=await f.service.probe({thread_id:THREAD});assert.equal(result.ok,true);assert.equal(result.title,'Example Domain');assert.equal(result.closed,true);
 assert.equal(f.sessions.size,0);assert.equal(f.commands.filter(x=>x.method==='Page.navigate').length,1);
 assert.ok(f.commands.some(x=>x.method==='Fetch.enable'));assert.ok(f.commands.some(x=>x.method==='Browser.setDownloadBehavior'&&x.params.behavior==='deny'));
});
test('probe refuses to replace an existing active browser',async()=>{
 const f=fixture();await f.start();const posts=f.requests.filter(x=>x.method==='POST').length;
 await assert.rejects(f.service.probe({thread_id:THREAD}),{code:'BROWSER_BUSY'});assert.equal(f.requests.filter(x=>x.method==='POST').length,posts);
});
test('diagnostics disclose the failed command and close code without provider secrets',async()=>{
 const socket=new EventEmitter();socket.send=()=>{};socket.terminate=()=>{};const client=new core.CdpClient(socket),pending=client.send('Browser.setDownloadBehavior');socket.emit('close',1008,Buffer.from('private token'));
 await assert.rejects(pending,e=>e.code==='BROWSER_DISCONNECTED'&&/Browser.setDownloadBehavior.*WebSocket 1008/.test(e.message)&&!/private token/.test(e.message));
});
test('ordinary CDP teardown sends a graceful close, not a reset',()=>{
 const socket=new EventEmitter();let closed;socket.close=code=>{closed=code;};socket.terminate=()=>assert.fail('unexpected reset');new core.CdpClient(socket).close();assert.equal(closed,1000);
});

test('diagnostic is owner-only POST and rejects arbitrary URLs',async()=>{
  const module={exports:{}}; const activeActor={method:'session',role:'ADMIN',actor_role:'ADMIN',impersonating:false,owner_hash:OWNER};
  vm.runInNewContext(fs.readFileSync(require.resolve('../lib/studio-cloud-browser-api.js'),'utf8'),{
    module,require:id=>id==='node:crypto'?require(id):id==='./admin-auth'?{ownerHash:()=>OWNER,assertAdmin:async()=>activeActor}:id==='./studio-store'?{}:id==='./studio-cloud-browser'?core:id==='./studio-network'?network:(()=>{throw Error(id);})(),
    URL,URLSearchParams,Buffer,process:{env}
  });
  let called=0; async function call(method,actor,body){const res={setHeader(){},status(code){this.code=code;return this;},json(data){this.data=data;return this;}};
    await module.exports.handle({method,headers:{'content-type':'application/json'},body},res,new URLSearchParams({studio:'browser_probe'}),{env,actor,db:{},browserStore:{},cloudBrowser:{probe:async({thread_id})=>{assert.equal(thread_id,THREAD);called++;return {ok:true};}}});return res;}
  assert.equal((await call('GET',activeActor,{thread_id:THREAD})).code,405);
  assert.equal((await call('POST',{...activeActor,role:'TEAM'},{thread_id:THREAD})).code,403);
  assert.equal((await call('POST',{...activeActor,impersonating:true},{thread_id:THREAD})).code,403);
  assert.equal((await call('POST',activeActor,{thread_id:THREAD,url:'https://untrusted.example/'})).code,400);
  assert.equal((await call('POST',activeActor,{thread_id:THREAD})).code,200);assert.equal(called,1);
});
