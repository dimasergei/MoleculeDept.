'use strict';

// Operator command only. No Studio API, model tool or browser route exposes
// the approval tickets, S3 credentials, local paths or arbitrary object names.
const fs=require('node:fs/promises');
const {operate}=require('./volume.cjs');
async function main([command,file,approval,...extra]) {
  if(!file||extra.length||command.endsWith('-approved')!==!!approval)throw Error('Invalid arguments.');
  const controller=new AbortController();
  for(const name of ['SIGTERM','SIGINT'])process.once(name,()=>controller.abort());
  const config=JSON.parse(await fs.readFile(file,'utf8'));
  const result=await operate(config,command,approval,{signal:controller.signal});
  console.log(JSON.stringify(result,null,2));
}
if(require.main===module)main(process.argv.slice(2)).catch(error=>{
  const code=/^[A-Z_]{2,50}$/.test(error.workerCode||'')?error.workerCode:'VOLUME_UNVERIFIED';
  console.error(JSON.stringify({code,message:'Check the dedicated volume, permissions, pending transfers and version records before retrying.'}));
  process.exitCode=1;
});
