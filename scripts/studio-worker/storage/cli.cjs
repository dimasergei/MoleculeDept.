'use strict';

// Operator command only. No Studio API, model tool or browser route exposes
// the approval tickets, S3 credentials, local paths or arbitrary object names.
const fs=require('node:fs/promises');
const {operate}=require('./volume.cjs');
// Keep the short-lived grant out of shell history and process listings.
// Read only one ticket. Never interpret a full review as an approval.
async function approvalTicket(input){
  if(input.isTTY)throw Error('Use a private pipe.');
  let text='';
  for await(const value of input){
    const bytes=Buffer.from(value);
    if(text.length+bytes.length>96||bytes.some(n=>n>127))throw Error('Invalid ticket.');
    text+=bytes.toString();
  }
  if(!/^[0-9]{13}-[a-f0-9]{64}(?:\r?\n)?$/.test(text))throw Error('Invalid ticket.');
  return text.trimEnd();
}
async function main([command,file,approval,...extra]) {
  if(!file||extra.length||(command.endsWith('-approved')?approval!=='--approval-stdin':approval!==undefined))
    throw Error('Invalid arguments.');
  if(approval==='--approval-stdin')approval=await approvalTicket(process.stdin);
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
module.exports={approvalTicket,main};
