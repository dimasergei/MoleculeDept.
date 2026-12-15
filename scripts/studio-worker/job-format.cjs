'use strict';

const {hash,UUID}=require('../../lib/studio-compute/protocol');
const {info,limit,validate}=require('../../lib/studio-compute/artifacts');
const {TASKS}=require('../../lib/studio-compute/registry');
const {SECRET}=require('../../lib/studio-compute/payload');

function packet({id,profile,args,input,route,binding}) {
  if(!UUID.test(id)||!profile||profile.task!==args.task||route.operation!==profile.task||route.model!==profile.model.id)throw Error('Invalid worker job.');
  const result={schema:1,id,task:profile.task,model:profile.model.id,version:profile.version,workflow:binding.workflow};
  if(binding.manifest_sha256)result.manifest_sha256=binding.manifest_sha256;
  if(binding.volume_set)result.volume_set=binding.volume_set;
  if(args.text)result.text=args.text;
  if(Number.isInteger(args.seed))result.seed=args.seed;
  if(input) {
    if(input.length!==route.input?.bytes||hash(input)!==route.input.sha256) throw Error('Input changed.');
    result.attachment={mime:route.input.mime,sha256:route.input.sha256,base64:input.toString('base64')};
  }
  return result;
}
function decode(value) {
  if (typeof value!=='string'||value.length>Math.ceil(limit/3)*4||value.length%4!==0) throw Error('Invalid output.');
  const data=Buffer.from(value,'base64');
  if (!data.length||data.length>limit||value!==data.toString('base64')) throw Error('Invalid output.');
  return data;
}
async function unpack(ctx,reply) {
  const {id,profile}=ctx;
  if (reply?.schema!==1||reply.id!==id||reply.model!==profile.model.id||reply.task!==profile.task||
      reply.manifest_sha256!==ctx.binding.manifest_sha256||reply.volume_set!==ctx.binding.volume_set||reply.version!==profile.version||reply.workflow!==ctx.binding.workflow||reply.state!=='completed') throw Error('Unexpected execution evidence.');
  const result={state:'completed'};
  const type=TASKS[profile.task][1];
  if(reply.text!=null){
    if (typeof reply.text!=='string'||!reply.text.trim()||Buffer.byteLength(reply.text)>23000||SECRET.test(reply.text))throw Error('Invalid output.');
    result.text=reply.text;
  }
  if (reply.artifact) {
    const {mime,sha256}=reply.artifact;
    const data=decode(reply.artifact.base64);
    if (hash(data)!==sha256) throw Error('Output changed.');
    info(id,profile.task,{mime,size:data.length,sha256});
    await validate(data,mime,profile.task,{model:profile.model.id,text:ctx.args?.text});
    await require('../../lib/studio-compute/image-size').verifyOutput(ctx,data,mime);
    result.artifact={data,mime};
  }
  const route={...ctx.route,model:profile.model.id,operation:profile.task,workflow:ctx.binding.workflow,version:profile.version};
  const semantic=require('../../lib/studio-compute/semantic');
  require('../../lib/studio-compute/sound').validate(route,result.text,result.artifact);
  semantic.embedding(route,result.artifact?.data,result.artifact?.mime);
  semantic.ranked(route,ctx.args?.text,result.text,result.artifact);
  if(route.model===require('../../lib/studio-compute/rows-plan').model)
    require('../../lib/studio-compute/rows').verify(route,ctx.input,ctx.args?.text,result.artifact?.data,result.artifact?.mime,result.text);
  require('../../lib/studio-compute/tables').result(route,result.artifact?.data,result.artifact?.mime);
  require('../../lib/studio-compute/browser').result(route,result.artifact?.data,result.artifact?.mime,ctx.args?.text);
  require('../../lib/studio-compute/visual').result(route,result.artifact?.data,result.artifact?.mime,ctx.args?.text);
  if(profile.task==='lora-training'&&result.artifact)require('../../lib/studio-compute/lora').inspect(result.artifact.data,{base:profile.model.sha256});
  if(!result.artifact&&(!['text','data'].includes(type)||!result.text))throw Error('Missing output.');
  return result;
}
module.exports={packet,decode,unpack};
