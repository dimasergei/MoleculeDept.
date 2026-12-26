'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {createHash}=require('node:crypto');
const companion=require('../companion/companion.cjs');
async function fixture(t,capabilities=['files']){const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'pure-companion-'))),root=path.join(directory,'work'),outside=path.join(directory,'outside');await fs.mkdir(root);await fs.mkdir(outside);t.after(()=>fs.rm(directory,{recursive:true,force:true}));return {directory,root,outside,config:{roots:[root],capabilities}};}
test('companion scopes paths by resolved folders and rejects traversal and escaping symlinks',async t=>{
  const {root,outside,config}=await fixture(t);await fs.writeFile(path.join(root,'plan.txt'),'inside');await fs.writeFile(path.join(outside,'secret.txt'),'outside');await fs.symlink(outside,path.join(root,'external'),'dir');
  assert.equal(await companion.scoped(config,'plan.txt'),path.join(root,'plan.txt'));
  await assert.rejects(companion.scoped(config,'../outside/secret.txt'),/outside the paired/);
  await assert.rejects(companion.scoped(config,'external/secret.txt'),/outside the paired/);
  await assert.rejects(companion.scoped(config,'external/new.txt',{create:true}),/outside the paired/);
  assert.equal(companion.within(root,root+'-other'),false);
});
test('companion writes require the current file hash and new-file writes never overwrite',async t=>{
  const {root,config}=await fixture(t),filename=path.join(root,'plan.txt');
  await companion.execute(config,'write_file',{path:'plan.txt',content:'first',expected_sha256:null});
  const read=await companion.execute(config,'read_file',{path:'plan.txt'});assert.equal(read.result.content,'first');
  await assert.rejects(companion.execute(config,'write_file',{path:'plan.txt',content:'bad',expected_sha256:null}),/file changed/);
  await fs.writeFile(filename,'human edit');
  await assert.rejects(companion.execute(config,'write_file',{path:'plan.txt',content:'stale',expected_sha256:read.result.sha256}),/file changed/);
  const latest=await companion.execute(config,'read_file',{path:'plan.txt'});
  await companion.execute(config,'write_file',{path:'plan.txt',content:'updated',expected_sha256:latest.result.sha256});
  assert.equal(await fs.readFile(filename,'utf8'),'updated');assert.deepEqual((await fs.readdir(root)).sort(),['plan.txt']);
});
test('companion rejects disabled capabilities and aborts a running process without rerunning it',async t=>{
  const {config,root}=await fixture(t);await assert.rejects(companion.execute(config,'run_command',{command:'echo blocked'}),/not enabled/);
  await assert.rejects(companion.execute({roots:[root],capabilities:[]},'read_file',{path:'x'}),/not enabled/);
  await assert.rejects(companion.execute(config,'browser_snapshot',{}),/not enabled/);
  const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),150);t.after(()=>clearTimeout(timer));
  const result=await companion.shell({...config,capabilities:['shell']},{command:'node -e "setTimeout(()=>{},30000)"',cwd:'.'},controller.signal);
  assert.equal(result.stopped,true);assert.notEqual(result.exit_code,0);
});
test('companion retains bounded command output and reports truncation',async t=>{
  const {config}=await fixture(t,['shell']);const result=await companion.shell(config,{command:'node -e "process.stdout.write(\'x\'.repeat(40000))"'},new AbortController().signal);
  assert.equal(result.exit_code,0);assert.equal(result.output.length,30000);assert.equal(result.truncated,true);
});
test('browser actions accept only controls issued in the current snapshot and reject replaced elements',async()=>{
  let connected=true;const handle={dispose:async()=>{},isVisible:async()=>true,evaluate:async(fn,args)=>args?{ref:args.ref,tag:'button',label:'Submit'}:connected};
  const page={url:()=> 'https://example.com/',title:async()=> 'Fixture',locator:selector=>selector==='body'?{innerText:async()=> 'Visible fixture'}:{elementHandles:async()=>[handle]}};
  await assert.rejects(companion.targetFor(page,'[data-pure-studio-ref="0"]'),/fresh snapshot/);
  const snapshot=await companion.snapshot(page);assert.equal(snapshot.elements[0].label,'Submit');assert.equal(await companion.targetFor(page,'[data-pure-studio-ref="0"]'),handle);
  await assert.rejects(companion.targetFor(page,'body > button'),/fresh snapshot/);
  connected=false;await assert.rejects(companion.targetFor(page,'[data-pure-studio-ref="0"]'),/fresh snapshot/);
});
test('download package is deterministic, complete, and its manifest matches every source file',async t=>{
  const out=await fs.mkdtemp(path.join(os.tmpdir(),'pure-companion-build-'));t.after(()=>fs.rm(out,{recursive:true,force:true}));
  const {build}=require('../studio-build.cjs'),root=path.resolve(__dirname,'..');await build({root,out});
  const bytes=await fs.readFile(path.join(out,'downloads/pure-studio-companion.zip')),manifest=JSON.parse(await fs.readFile(path.join(out,'downloads/pure-studio-companion-manifest.json'),'utf8'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),manifest.archive_sha256);
  const zip=await require('jszip').loadAsync(bytes);assert.equal(Object.keys(zip.files).length,16);assert.ok(zip.file('pure-studio-companion/suite-tools.cjs'));
  for(const [file,info]of Object.entries(manifest.files)){const content=await zip.file('pure-studio-companion/'+file).async('nodebuffer');assert.equal(content.length,info.bytes);assert.equal(createHash('sha256').update(content).digest('hex'),info.sha256);assert.deepEqual(content,await fs.readFile(path.join(root,file.startsWith('admin-studio-')?'':'companion',file)));}
  const iosBytes=await fs.readFile(path.join(out,'downloads/pure-ios.zip')),iosManifest=JSON.parse(await fs.readFile(path.join(out,'downloads/pure-ios-manifest.json'),'utf8'));
  assert.equal(createHash('sha256').update(iosBytes).digest('hex'),iosManifest.archive_sha256);
  const iosZip=await require('jszip').loadAsync(iosBytes);
  for(const [file,info]of Object.entries(iosManifest.files)){const content=await iosZip.file('pure-ios/'+file).async('nodebuffer');assert.equal(content.length,info.bytes);assert.equal(createHash('sha256').update(content).digest('hex'),info.sha256);assert.deepEqual(content,await fs.readFile(path.join(root,'ios',file)));}
  assert.ok(iosZip.file('pure-ios/PureStudio.xcodeproj/project.pbxproj'));assert.ok(iosZip.file('pure-ios/PureStudio.xcodeproj/xcshareddata/xcschemes/PureStudio.xcscheme'));
  await build({root,out});assert.deepEqual(await fs.readFile(path.join(out,'downloads/pure-studio-companion.zip')),bytes);assert.deepEqual(await fs.readFile(path.join(out,'downloads/pure-ios.zip')),iosBytes);
});

test('the packaged companion loads from its extracted archive and prints help',async t=>{
  const out=await fs.mkdtemp(path.join(os.tmpdir(),'pure-companion-pack-'));t.after(()=>fs.rm(out,{recursive:true,force:true}));
  const {build}=require('../studio-build.cjs');await build({root:path.resolve(__dirname,'..'),out:path.join(out,'build')});
  const zip=await require('jszip').loadAsync(await fs.readFile(path.join(out,'build/downloads/pure-studio-companion.zip'))),directory=path.join(out,'extracted');
  await fs.mkdir(directory);
  // The archive is flat: every module the companion requires must sit beside it.
  for(const [name,entry]of Object.entries(zip.files)){assert.match(name,/^pure-studio-companion\/[^/]+$/);await fs.writeFile(path.join(directory,path.basename(name)),await entry.async('nodebuffer'));}
  for(const name of await fs.readdir(directory)){if(!name.startsWith('harness-'))continue;const source=await fs.readFile(path.join(directory,name),'utf8');for(const [,required]of source.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)){if(required.startsWith('node:'))continue;assert.match(required,/^\.\/harness-[a-z-]+\.cjs$/,name+' requires '+required);await fs.access(path.join(directory,required));}}
  const run=require('node:child_process').spawnSync(process.execPath,['companion.cjs'],{cwd:directory,encoding:'utf8',timeout:20000,env:{PATH:process.env.PATH,HOME:out}});
  assert.equal(run.status,0,run.stderr);assert.equal(run.stderr,'');
  assert.match(run.stdout,/^PURE Studio companion\n/);assert.match(run.stdout,/ssh-enable/);assert.match(run.stdout,/edit_file, grep_files, glob_files, read_lines/);
});

test('desktop setup supports all apps and preserves existing narrower grants',()=>{
  assert.deepEqual(companion.desktopSelection([]),['*']);
  assert.deepEqual(companion.desktopSelection(['com.apple.Terminal']),['com.apple.Terminal']);
  assert.throws(()=>companion.desktopSelection(['com.apple.TextEdit','*']));
  assert.deepEqual(companion.desktopSelection(['com.apple.TextEdit','com.apple.TextEdit']),['com.apple.TextEdit']);
});

test('background host reconnects and serves encrypted installed models without a browser',async t=>{
  const name='huihui_ai/gpt-oss-abliterated:20b', digest='a'.repeat(64);
  const runtime=await companion.phoneRuntime(async url=>Response.json(url.endsWith('/api/chat')?{model:name,done:true,message:{role:'assistant',content:'linked'}}:url.endsWith('/api/status')?
    {cloud:{disabled:true}}:{models:[{name,digest,size:12345}]}),path.resolve(__dirname,'..'));
  const boxes=new Map(),models=runtime.PureStudioLocalModels;
  let offline=true;
  async function api(action,{slot,packet}) {
    if(offline){offline=false;throw Error('offline');}
    if(action==='mac_send'){assert.ok(!packet.includes(name));boxes.set(slot,packet);return {ok:true};}
    const result=boxes.get(slot)||null; boxes.delete(slot); return {packet:result};
  }
  const host=runtime.PureStudioMacLink.host({api,models,service:runtime.PureStudioOllama,background:true,resumeCode:'a'.repeat(32)});
  const phone=runtime.PureStudioMacLink.join({api,models,code:host.code});
  t.after(()=>{phone.close();host.close();});
  const [model]=await phone.installed();
  assert.equal(model.id,name);assert.equal(model.digest,digest);assert.equal(phone.supportsWork,true);
  assert.equal(await phone.chat(model,{text:'Test',system:'Answer briefly'}),'linked');
});
