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
 const records=new Map(),requests=[],commands=[],connects=[],sessions=new Set(),runs=new Map([[RUN,{id:RUN,thread_id:THREAD,status:'running'}]]);let url='about:blank';
 const store={async recordGet({namespace,key}){return records.get(namespace+':'+key)||null;},async recordPut({namespace,key,version,value,expiresAt}){const k=namespace+':'+key,row=records.get(k);if(namespace==='oauth'&&row)throw Object.assign(Error('locked'),{code:'CONFLICT'});assert.equal(row?.version??null,version??null);const next={namespace,key,value,version:(row?.version||0)+1,expires_at:expiresAt}; records.set(k,next);return next;},async recordDelete({namespace,key}){records.delete(namespace+':'+key);},async getRunState({runId}={}){return {run:runs.get(runId)};}};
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
   if(options.lookFails&&number>1)throw network.problem('BROWSER_DISCONNECTED','still offline',409);
   if(method==='Target.getTargets')return {targetInfos:[{type:'page',targetId:'test-page',url}]};
   if(method==='Target.attachToTarget')return {sessionId:'attached'};
   if(method==='Page.navigate'){if(options.disconnectNavigate)throw network.problem('BROWSER_DISCONNECTED','navigation disconnected after dispatch',409);if(/unreachable/.test(params.url))return {errorText:'net::ERR_NAME_NOT_RESOLVED'};url=params.url; handlers.get('Page.domContentEventFired')?.({},session);return {};}
   if(method==='Page.getFrameTree')return {frameTree:{frame:{id:'frame'}}};
   if(method==='Page.createIsolatedWorld')return {executionContextId:1};
   if(method==='Runtime.evaluate'){
     if(params.expression.includes('function collectSnapshot')){const nonce=/"nonce":"([^"]+)"/.exec(params.expression)[1];return {result:{value:{snapshot_id:nonce,controls:[],title:'Example Domain',url,text:'Example Domain',frames:[],publicCandidate:true}}};}
     return {result:{value:true}};
   }return {};
  }};
 };
 const service=core.createCloudBrowser({env,actor:{owner_hash:OWNER},store,request,connect,lookup:async()=>[{address:'8.8.8.8',family:4}]});
 const run=(operation,args={},extra={})=>service.execute({operation,args,run_id:RUN,thread_id:THREAD,idempotency_key:randomUUID(),...extra});
 const start=(args={},key=randomUUID())=>run('browser_start',args,{idempotency_key:key});
 const count=method=>commands.filter(x=>x.method===method).length,posts=()=>requests.filter(x=>x.method==='POST').length;
 return {service,run,start,requests,commands,connects,sessions,records,runs,count,posts};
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
test('disconnect after navigation dispatch is observed once and never replayed',async()=>{
 const f=fixture({disconnectNavigate:true}),key=randomUUID(),result=await f.start({url:'https://example.com/'},key);
 assert.equal(result.content.action_status,'unconfirmed');assert.match(result.content.notice,/connection dropped/);assert.equal(result.content.title,'Example Domain');
 assert.equal(f.connects.length,2);assert.equal(f.connects[0].sessionId,f.connects[1].sessionId);assert.equal(f.count('Page.navigate'),1);assert.equal(f.posts(),1);
 const commands=f.commands.length;assert.equal(JSON.stringify(await f.start({url:'https://example.com/'},key)),JSON.stringify(result));assert.equal(f.commands.length,commands);
});
test('a lost navigation that cannot be observed stays unknown and is never replayed',async()=>{
 const f=fixture({disconnectNavigate:true,lookFails:true}),key=randomUUID();
 await assert.rejects(f.start({url:'https://example.com/'},key),e=>e.code==='BROWSER_DISCONNECTED'&&e.effect_not_started!==true&&e.outcome_unknown===true&&e.recoverable===true);
 const commands=f.commands.length;await assert.rejects(f.start({url:'https://example.com/'},key),e=>e.code==='BROWSER_RESULT_UNCERTAIN'&&e.effect_not_started===true);
 assert.equal(f.commands.length,commands);assert.equal(f.count('Page.navigate'),1);assert.equal(f.posts(),1);
});
test('an address that cannot be opened changes nothing and the next address still opens',async()=>{
 const f=fixture();await assert.rejects(f.start({url:'https://unreachable.example.com/'}),e=>e.code==='BROWSER_NAVIGATION_FAILED'&&e.effect_not_started===true&&/ERR_NAME_NOT_RESOLVED/.test(e.message));
 assert.equal((await f.run('browser_open',{url:'https://example.com/'})).content.title,'Example Domain');assert.equal(f.posts(),1);
});
test('a step without an open page never starts a blank browser',async()=>{
 const f=fixture();await assert.rejects(f.run('browser_click',{ref:'a'.repeat(24)+':1'}),e=>e.code==='BROWSER_NOT_OPEN'&&e.effect_not_started===true);assert.equal(f.posts(),0);
 await f.start({url:'https://example.com/'});f.sessions.clear();
 await assert.rejects(f.run('browser_scroll',{direction:'down',pixels:200},{}).then(()=>f.service.close({thread_id:THREAD})).then(()=>f.run('browser_back')),{code:'BROWSER_NOT_OPEN'});assert.equal(f.posts(),1);
});
test('one authenticated lookup confirms a new session and later steps connect directly',async()=>{
 const f=fixture();await f.start({url:'https://example.com/'});await f.run('browser_snapshot');await f.run('browser_snapshot');
 assert.deepEqual(f.requests.map(x=>x.method),['POST','GET']);assert.equal(f.connects.length,3);
});
test('an action waits for the viewer to finish instead of failing as busy',async()=>{
 const f=fixture();await f.start({url:'https://example.com/'});f.records.set('oauth:cloud-browser:lock',{namespace:'oauth',key:'cloud-browser:lock',version:1,value:{}});
 setTimeout(()=>f.records.delete('oauth:cloud-browser:lock'),200);assert.equal((await f.run('browser_snapshot')).content.title,'Example Domain');
 f.records.set('oauth:cloud-browser:lock',{namespace:'oauth',key:'cloud-browser:lock',version:1,value:{}});await assert.rejects(f.service.frame({thread_id:THREAD}),{code:'BROWSER_BUSY'});
});
test('the next task in a conversation continues on the open page of a finished task',async()=>{
 const f=fixture(),NEXT=randomUUID();await f.start({url:'https://example.com/'});f.runs.set(NEXT,{id:NEXT,thread_id:THREAD,status:'running'});
 await assert.rejects(f.run('browser_snapshot',{},{run_id:NEXT}),{code:'BROWSER_IN_USE'});
 f.runs.get(RUN).status='completed';const seen=await f.run('browser_snapshot',{},{run_id:NEXT});assert.equal(seen.content.url,'https://example.com/');assert.equal(f.posts(),1);assert.equal(f.count('Page.navigate'),1);
 const state=await f.service.status({thread_id:THREAD});assert.equal(state.session.run_id,NEXT);
});
test('another conversation replaces the browser of a finished task but never one still in use',async()=>{
 const f=fixture(),OTHER=randomUUID(),NEXT=randomUUID();await f.start({url:'https://example.com/'});f.runs.set(NEXT,{id:NEXT,thread_id:OTHER,status:'running'});
 const open=()=>f.run('browser_start',{url:'https://example.com/'},{run_id:NEXT,thread_id:OTHER});
 for(const status of ['running','waiting','queued']){f.runs.get(RUN).status=status;await assert.rejects(open(),{code:'BROWSER_IN_USE'});}
 assert.equal(f.sessions.size,1);f.runs.get(RUN).status='cancelled';assert.equal((await open()).content.title,'Example Domain');
 assert.equal(f.posts(),2);assert.equal(f.sessions.size,1);assert.equal(f.requests.filter(x=>x.method==='DELETE').length,1);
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
test('a website event that is answered too late leaves the connection open',async()=>{
 const socket=new EventEmitter(),sent=[];socket.send=data=>sent.push(JSON.parse(data));socket.close=()=>{};socket.terminate=()=>assert.fail('unexpected reset');
 const client=new core.CdpClient(socket);let seen=0;client.on('Fetch.requestPaused',async()=>{seen++;throw Error('Invalid InterceptionId.');});client.on('Page.frameNavigated',()=>{throw Error('listener failed');});
 for(const method of ['Fetch.requestPaused','Page.frameNavigated'])socket.emit('message',JSON.stringify({method,params:{},sessionId:'x'}));await new Promise(resolve=>setTimeout(resolve,5));
 assert.equal(seen,1);assert.equal(client.closed,false);const pending=client.send('Page.enable');socket.emit('message',JSON.stringify({id:sent[0].id,result:{ok:true}}));assert.deepEqual({...await pending},{ok:true});client.close();
});
test('one command can be given longer than the default without delaying the others',async()=>{
 const socket=new EventEmitter();socket.send=()=>{};socket.close=()=>{};const client=new core.CdpClient(socket),slow=client.send('Page.navigate',{},undefined,60);
 const started=Date.now(),alive=setInterval(()=>{},50);const waited=assert.rejects(slow,{code:'BROWSER_COMMAND_TIMEOUT'}).then(()=>Date.now()-started);
 await assert.rejects(client.send('Page.enable',{},undefined,10),{code:'BROWSER_COMMAND_TIMEOUT'});const quick=Date.now()-started;assert.ok(await waited>quick);assert.equal(client.closed,false);client.close();clearInterval(alive);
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
