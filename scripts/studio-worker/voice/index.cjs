'use strict';
const {executeVoice,localImage}=require('../containers.cjs');
const {packet,unpack}=require('../job-format.cjs');
const {identity,active,authorized,script,disclosed}=require('../../../lib/studio-compute/voice');
const {validPath}=require('./mounts.cjs');

function check(binding){
  if(!validPath(binding.directory)||!localImage(binding.image)||Object.keys(binding).some(
    k=>!['directory','image','authorization','workflow','license_reviewed'].includes(k)))throw Error('Invalid local voice binding.');
}
async function exchange(binding,payload,signal,seconds) {
  check(binding);
  const {stdout,exitCode}=await executeVoice({image:binding.image,input:JSON.stringify(payload),signal,seconds,directory:binding.directory});
  if(exitCode!==0)throw Object.assign(Error('Voice job failed.'),{workerCode:'VOICE_SYNTHESIS_FAILED'});
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(stdout));
}
const voice={
  async probe(p,b,signal){
    if(!active(p))return false;
    const format={schema:1,model:identity.model,task:p.task,version:p.version,workflow:identity.workflow};
    const response=await exchange(b,{...format,action:'describe'},signal,45);
    return response.state==='ready'&&Object.keys(format).every(k=>format[k]===response[k]);
  },
  async run(ctx) {
    const {profile:p,route,args,binding,signal}=ctx;
    if(!authorized(p,route.input)||!route.requires_voice_consent||args.profile!==p.id||
      args.file_id!==route.input.id||binding.authorization.reference_sha256!==route.input.sha256||
      !script(args.text))throw Object.assign(Error('Check authorization.'),{workerCode:'VOICE_AUTHORIZATION_REQUIRED'});
    const {reference_sha256}=require('./reference.cjs').inspect(ctx.input);
    if(reference_sha256!==binding.authorization.reference_sha256)throw Error('Check the authorized reference.');
    await ctx.report({stage:'loading'});
    const response=await exchange(binding,packet(ctx),signal,p.seconds);
    await ctx.report({stage:'checking'});
    const result=await unpack(ctx,response);
    const wav=result.artifact.data;
    if(result.artifact.mime!=='audio/wav'||!disclosed(wav))
      throw Object.assign(Error('Missing voice disclosure.'),{workerCode:'VOICE_DISCLOSURE_MISSING'});
    return {...result,text:'AI-generated voice. The WAV begins with a spoken disclosure.',metrics:{sample_rate:24000}};
  }
};
module.exports={check,voice};
