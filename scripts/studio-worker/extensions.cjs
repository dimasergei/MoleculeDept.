'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {inspect,execute}=require('./containers.cjs');
const {inventory}=require('./library.cjs');
const {runtimes}=require('../studio-sandbox.cjs');
const {digest}=require('../../lib/studio-compute/profiles');
const {SECRET}=require('../../lib/studio-compute/payload');
const {check,download,advisories,key}=require('../../lib/studio-capabilities/manifest');
const scripts={scan:'extension-scan.py',python:'extension-python.py',node:'extension-node.cjs'};
const fail=code=>{throw Object.assign(Error('Extension verification failed.'),{workerCode:code});};

async function guest(action,body,signal) {
  const runtime=action==='node'?'node':'python';
  const [image,...command]=runtimes.get(runtime);
  await inspect(image);
  const source=await fs.readFile(path.join(__dirname,scripts[action]),'utf8');
  command.splice(-1,1,runtime==='node'?'-e':'-c',source);
  const {stdout,exitCode}=await execute({image,entrypoint:'/bin/busybox',
    command:['timeout','-s','KILL','10',...command],input:JSON.stringify(body),signal,seconds:14,
    maxBuffer:action==='scan'?5*1024*1024:65536});
  if(exitCode!==0)fail(action==='scan'?'SOURCE_REJECTED':'ADAPTER_FAILED');
  try {return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(stdout));}
  catch{fail('INVALID_ADAPTER_OUTPUT');}
}
async function review(plan,archive,signal) {
  check(plan);
  if(archive.length>plan.archive.max_bytes||createHash(plan.archive.algorithm).update(archive).digest('hex')!==plan.archive.checksum)
    fail('PACKAGE_CHANGED');
  const source=await guest('scan',{archive:archive.toString('base64'),plan},signal);
  if(!Number.isSafeInteger(source?.inspected)||source.inspected<1||!source.files)fail('SOURCE_REJECTED');
  return source;
}
async function invoke(plan,source,value,signal) {
  const {runtime,method}=plan.adapter;
  const result=await guest(runtime,{files:source.files,entry:source.entry,method,value},signal);
  if(typeof result?.text!=='string'||!result.text.trim()||Buffer.byteLength(result.text)>22000||SECRET.test(result.text))fail('INVALID_ADAPTER_OUTPUT');
  return result.text;
}
function reviewed(binding) {
  return binding?.isolation==='offline-v1'&&Array.isArray(binding.packages)&&binding.packages.length>0&&binding.packages.length<=64&&
    binding.packages.every(item=>typeof item==='string'&&/^(pypi|npm):[a-z0-9][a-z0-9_.-]{0,95}$/.test(item));
}
async function cached(file,plan) {
  const info=await fs.lstat(file);
  if(!info.isFile()||info.size>plan.archive.max_bytes||info.size<1)fail('PACKAGE_CHANGED');
  return fs.readFile(file);
}
function extensions(directory,fetchImpl=fetch) {
  return {
    async probe(p,b) {
      if(!reviewed(b)||p.seconds<60||p.location!=='local'||!directory)return false;
      await inventory(directory);
      await inspect(runtimes.get('python')[0]);
      if(b.packages.some(k=>k.startsWith('npm:')))await inspect(runtimes.get('node')[0]);
      return true;
    },
    async run({profile:p,binding:b,route,args,signal,report}) {
      const ref=route.extension;
      const plan=check(ref?.plan);
      const fingerprint=digest(plan);
      if(!reviewed(b)||!b.packages.includes(key(plan.source,plan.id))||ref.digest!==fingerprint||
        args.capability_id!==ref.id||args.task!==p.task||p.location!=='local'||p.max_usd!==0)fail('PACKAGE_DENIED');
      const root=await fs.realpath(directory);
      const file=path.join(root,'.studio-package-'+fingerprint);
      if(p.task==='custom'){
        if(route.download_bytes!==0||!args.text?.trim())fail('PACKAGE_DENIED');
        await report({stage:'checking'});
        const source=await review(plan,await cached(file,plan),signal);
        await report({stage:'running'});
        return {state:'completed',text:await invoke(plan,source,args.text,signal)};
      }
      if(p.task!=='capability-test'||args.text||route.download_bytes!==plan.archive.max_bytes)fail('PACKAGE_DENIED');
      await report({stage:'validating'});
      const warnings=await advisories(plan,{signal,fetchImpl});
      if(warnings.length)fail('PACKAGE_ADVISORY');
      const lock=path.join(root,'.studio-library-lock');
      await fs.mkdir(lock,{mode:0o700});
      try {
        let archive,downloaded=0;
        try {archive=await cached(file,plan);}catch(e){if(e.code!=='ENOENT')throw e;}
        const state=await inventory(root);
        const extra=archive?0:plan.archive.max_bytes;
        if(!Number.isSafeInteger(route.storage_limit)||state.storage_bytes+extra>route.storage_limit||extra>state.available_bytes)
          fail('STORAGE_LIMIT');
        if(!archive) {
          await report({stage:'downloading'});
          archive=await download(plan,{signal,fetchImpl});
          downloaded=archive.length;
        }
        await report({stage:'checking'});
        const source=await review(plan,archive,signal);
        await report({stage:'running'});
        for(let n=0;n<2;n++)if(await invoke(plan,source,plan.example.input,signal)!==plan.example.expected)
          fail('ADAPTER_TEST_FAILED');
        signal.throwIfAborted();
        if(downloaded) {
          const temp=path.join(root,'.verified-'+randomUUID());
          await fs.writeFile(temp,archive,{flag:'wx',mode:0o600});
          try {signal.throwIfAborted();await fs.link(temp,file);}
          finally {await fs.unlink(temp);}
        }
        const actual=await cached(file,plan);
        if(!actual.equals(archive))fail('PACKAGE_CHANGED');
        return {state:'completed',text:JSON.stringify({capability:ref.id,version:plan.version,digest:fingerprint,
          inspected:source.inspected,tests_passed:2,status:'verified'}),
          metrics:{download_bytes:downloaded,storage_bytes:(await inventory(root)).storage_bytes}};
      }finally {await fs.rmdir(lock);}
    }
  };
}
module.exports={review,invoke,extensions,reviewed};
