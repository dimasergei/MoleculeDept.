#!/usr/bin/env node
'use strict';
// Run against the local compiled application, with fresh browser and database
// fixtures each time. Never forward a Studio configuration, provider token,
// Docker endpoint, model location, or opt-in switch for a real inference test.
const fs=require('node:fs/promises');
const path=require('node:path');
const {promisify}=require('node:util');
const execute=promisify(require('node:child_process').execFile);
const root=path.resolve(__dirname,'..');
const suites=['compute','registry','routes','composer','volume','library','specialists','media'];
const additional=['batches','workbench','speech','openapi','paint','sequence','mesh','rows','research','train','layout'];
const media={paint:'PAINT',sequence:'SEQUENCE',mesh:'MESH',rows:'ROWS',research:'RESEARCH',train:'TRAIN'};
const dependencies=['PATH','HOME','USER','TMPDIR','TMP','TEMP','LANG','LC_ALL','TZ','NODE_PATH','LD_LIBRARY_PATH',
  'PLAYWRIGHT_BROWSERS_PATH','PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS','PURE_CHROME_PATH','XDG_RUNTIME_DIR','XDG_CACHE_HOME'];
function plan(browser,folder,build,full,source=process.env){
  if(!['chromium','webkit'].includes(browser)||!folder||!build||typeof full!=='boolean')throw Error('Check browser, output and build.');
  const env=Object.fromEntries(dependencies.filter(k=>!!source[k]).map(k=>[k,source[k]]));
  env.PURE_UI_BROWSER=browser;
  env.PURE_UI_ROOT=path.resolve(build);
  env.PURE_UI_HTTP2='1';
  return [...suites,...(full?additional:[])].map(name=>{
    const flags=Object.hasOwn(media,name)?{['PURE_UI_'+media[name]]:'1'}:{};
    if(name==='research')flags.PURE_UI_ROWS='1';
    const run=Object.hasOwn(media,name)?'media':name;
    return {name,file:path.join(__dirname,'studio-'+run+'-review.cjs'),
      env:{...env,...flags,PURE_UI_OUTPUT:path.resolve(folder,name)}};
  });
}
async function run([browser,folder,build='public-build',option,...extra]){
  if(extra.length||option!==undefined&&option!=='--full')
    throw Error('Use chromium|webkit NEW_DIRECTORY [PUBLIC_BUILD [--full]]');
  const steps=plan(browser,folder,build,option==='--full');
  const manifest=JSON.parse(await fs.readFile(path.join(build,'studio-assets-manifest.json'),'utf8'));
  const output=path.resolve(folder);
  await fs.mkdir(output,{mode:0o700});
  const save=(name,data)=>fs.writeFile(path.join(output,name),data,{flag:'wx',mode:0o600});
  const report={schema:1,started_at:new Date().toISOString(),browser,mode:option?'full':'core',
    transport:'loopback',provider:'simulated',paid_gpu:false,tests:[]};
  // Validate the actual release bytes and anonymous broker denial first.
  const smoke=await execute(process.execPath,[path.join(__dirname,'studio-release-smoke.cjs'),'--local',path.resolve(build)],
    {cwd:root,env:steps[0].env,timeout:60000});
  const checked=JSON.parse(smoke.stdout);
  report.assets=checked.assets;
  report.signed_out=checked.signed_out;
  for(const step of steps){
    const started=Date.now();
    let success=true,log;
    const options={cwd:root,env:step.env,timeout:240000,maxBuffer:2*1024*1024};
    try{
      const {stdout,stderr}=await execute(process.execPath,[step.file],options);
      log=stdout+stderr;
    }catch(error){
      success=false;
      log=(error.stdout||'')+(error.stderr||'')+'\n'+(error.killed?'Test exceeded its time limit.':'Test process failed.');
    }
    await save(step.name+'.log',log);
    const ms=Date.now()-started;
    report.tests.push({name:step.name,success,ms});
    console.log(browser,step.name,success?'passed':'failed',ms+'ms');
  }
  // A rebuild during the tests invalidates the claim that they tested one release.
  const final=JSON.parse(await fs.readFile(path.join(build,'studio-assets-manifest.json'),'utf8'));
  const stable=['css','js'].every(k=>final.assets[k].sha256===manifest.assets[k].sha256&&
    checked.assets[k].sha256===manifest.assets[k].sha256);
  report.finished_at=new Date().toISOString();
  report.stable=stable;
  report.success=stable&&report.tests.every(t=>t.success);
  await save('report.json',JSON.stringify(report,null,2)+'\n');
  if(!report.success)throw Error('Check the failing test logs and build identity in the report directory.');
}
if(require.main===module)run(process.argv.slice(2)).catch(error=>{
  console.error(error.code==='EEXIST'?'Choose a new output directory.':error.message);
  process.exitCode=1;
});
module.exports={plan};
