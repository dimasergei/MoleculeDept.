'use strict';
const {randomUUID}=require('node:crypto');
const {exchange}=require('../adapter.cjs');
const {decode}=require('../job-format.cjs');

async function synthesize(image,text) {
  const response=await exchange(image,{schema:1,id:randomUUID(),task:'text-to-speech',model:'espeak-ng',
    version:'1.52.0',workflow:'speak-en-us',text},AbortSignal.timeout(60000),{large:true,seconds:45});
  if (response.state!=='completed'||response.artifact?.mime!=='audio/wav')throw Error('Missing audio.');
  return decode(response.artifact.base64);
}
if(require.main===module)synthesize(process.argv[2],'AI generated voice.').then(
  buffer=>process.stdout.write(buffer),()=>{process.exitCode=1;});
module.exports={synthesize};
