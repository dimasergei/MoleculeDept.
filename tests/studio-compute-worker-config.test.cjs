'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {gzipSync}=require('node:zlib');
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const os=require('node:os');
const fs=require('node:fs/promises');
const {configuration,encode,decode,catalogue}=require('../lib/studio-compute/worker-config');
const {compile,verify}=require('../scripts/studio-worker/catalogue.cjs');
const {configure}=require('../scripts/studio-worker.cjs');
const {assemble}=require('../scripts/studio-worker/cpu.cjs');
const {policy}=require('./helpers/studio-models.cjs');
const {server}=require('./helpers/studio-worker.cjs');
const key=()=>randomBytes(32).toString('base64url');
const media='sha256:'+'a'.repeat(64);
const local=assemble({worker:'studio',server,images:{media},sandbox:['python','node','shell']},[],true);
const library={worker:'cpu',server,model_directory:'/srv/models',profiles:[],model_library:policy()};
function settings(values,keys={studio:key(),cpu:key()}){
  return {...values,STUDIO_COMPUTE_WORKERS:JSON.stringify(keys)};
}
test('combined allowlist keeps the same effective fingerprints without transmitting any private binding',()=>{
  const {env,report}=compile([local,library]);
  assert.deepEqual(report.workers,['cpu','studio']);
  assert.equal(report.slots,4);
  assert.equal(report.profiles,local.profiles.length);
  assert.match(env.STUDIO_COMPUTE_PROFILES,/^gzip-v1\./);
  assert.ok(report.bytes.STUDIO_COMPUTE_PROFILES<JSON.stringify(configure(local).profiles).length/2);
  const expected=JSON.parse(JSON.stringify(configure(local).profiles));
  assert.deepEqual(decode(env.STUDIO_COMPUTE_PROFILES),expected);
  const pub=JSON.stringify([expected,decode(env.STUDIO_COMPUTE_LIBRARIES)]);
  for(const field of [server,media,'/srv/models','bindings','storage_origin','audio_pack'])assert.ok(!pub.includes(field));
  const active=settings(env);
  assert.equal(verify(active,report.catalogue_sha256).verified,true);
  assert.equal(compile([library,local]).report.catalogue_sha256,report.catalogue_sha256);
  assert.throws(()=>verify(active,'b'.repeat(64)));
  const legacy={...active,STUDIO_COMPUTE_PROFILES:JSON.stringify(expected),STUDIO_COMPUTE_LIBRARIES:JSON.stringify([policy()])};
  assert.deepEqual(configuration(legacy),configuration(active));
  assert.equal(verify(legacy,report.catalogue_sha256).verified,true);
  const changed=structuredClone(local);
  changed.bindings['speak-en-us'].memory_mb=1400;
  assert.notEqual(compile([changed,library]).report.catalogue_sha256,report.catalogue_sha256);
});
test('worker identity, origin, capacity, decoding and per-worker key failures close the catalogue',()=>{
  for(const other of [local,{...local,worker:'collision'},{...library,server:'https://other.example'},
    {...library,worker:'other'},{...library,profiles:[{worker:'other'}]}])
    assert.throws(()=>compile([local,other]));
  const {env}=compile([library,local]);
  const duplicate=key();
  for(const keys of [{studio:duplicate,cpu:duplicate},{studio:key()},{studio:key(),cpu:123},[]]){
    const config=configuration(settings(env,keys));
    assert.equal(config.invalid,true);
    assert.equal(config.configured,false);
  }
  const mixed=configuration(settings(env,{studio:key(),cpu:key(),retired:key()}));
  assert.equal(Object.hasOwn(mixed.keys,'retired'),false);
  const bomb='gzip-v1.'+gzipSync('['+' '.repeat(1048576)+']').toString('base64url');
  for(const value of [bomb,'gzip-v1.','gzip-v1.a-b','gzip-v1.'+Buffer.from('BAD').toString('base64url'),
    env.STUDIO_COMPUTE_PROFILES+'=',env.STUDIO_COMPUTE_PROFILES.slice(0,-10),'{}','null','x'.repeat(1048577)]){
    assert.equal(configuration(settings({...env,STUDIO_COMPUTE_PROFILES:value})).invalid,true);
  }
  assert.throws(()=>catalogue({STUDIO_COMPUTE_PROFILES:encode(Array(81).fill({}))}));
});
test('offline operator command writes new private values and checks configuration without echoing secrets',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-projection-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const targets=[path.join(root,'local'),path.join(root,'library')];
  const destination=path.join(root,'projection');
  for(const [index,value] of [local,library].entries())await fs.writeFile(targets[index],JSON.stringify(value));
  const run=(args,env={})=>spawnSync(process.execPath,[require.resolve('../scripts/studio-worker/catalogue.cjs'),...args],{env,encoding:'utf8'});
  const args=['compile',destination,...targets];
  const compiled=run(args);
  assert.equal(compiled.status,0,compiled.stderr);
  assert.equal(run(args).status,1);
  const summary=JSON.parse(compiled.stdout);
  const keys={studio:key(),cpu:key()};
  const env=settings({},keys);
  for(const name of ['STUDIO_COMPUTE_PROFILES','STUDIO_COMPUTE_LIBRARIES']){
    const file=path.join(destination,name);
    assert.equal((await fs.stat(file)).mode&0o777,0o600);
    env[name]=await fs.readFile(file,'utf8');
    assert.equal(Buffer.byteLength(env[name]),summary.bytes[name]);
  }
  const check=run(['check',summary.catalogue_sha256],env);
  assert.equal(check.status,0,check.stderr);
  assert.equal(JSON.parse(check.stdout).verified,true);
  const failed=run(['check','invalid'],env);
  assert.equal(failed.status,1);
  for(const result of [compiled,check,failed])for(const secret of [keys.studio,keys.cpu,root,server,media,env.STUDIO_COMPUTE_PROFILES])
    assert.ok(!(result.stdout+result.stderr).includes(secret));
});
