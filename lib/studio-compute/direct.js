'use strict';

// A single, explicit Work action can be routed without sending any history,
// attachments, or tool output to a hosted language model. Durable tool pairing,
// owner confirmation, limits and execution still go through studio-agent.
const {configuration,ID}=require('./profiles');
const {classify}=require('./registry');
const {validateInput}=require('./work');
const {problem}=require('../studio-network');
const selected=routing=>routing?.model_id?.startsWith('studio-compute/')===true;

async function resolved(run,ctx,mime){
  const config=await require('./model-library').resolve(ctx);
  return request(run,ctx.env,mime,config);
}

function request(run,env,mime,config) {
  if (!selected(run.routing)) return null;
  if (run.mode!=='work'||run.connection_ids?.length||run.attachment_ids?.length>1)
    throw problem('INVALID_ROUTING','Use Work with at most one current attachment and no account connections.');
  const name=run.routing.model_id.slice('studio-compute/'.length);
  const team=name==='team';
  const auto=team||['auto','local'].includes(name);
  const parts=name.startsWith('profile/')?name.slice(8).split('/'):[''];
  const [id,capability_id]=parts;
  const profiles=(config||configuration(env)).profiles.filter(require('./model-library').allowed);
  const pin=ID.test(id)?profiles.find(x=>x.id===id):undefined;
  if (parts.length>2||!!capability_id!==(pin?.engine==='extension')||(!auto&&!pin)||!profiles.length) throw problem('COMPUTE_UNAVAILABLE','Choose a configured worker in Infrastructure.',409);
  const paid=!!pin?.max_usd;
  if (run.routing.mode!==(paid?'fixed_paid':'fixed_free') || run.routing.allow_paid!==paid ||
      (paid?run.routing.budget_usd!==pin.max_usd:run.routing.budget_usd!==0))
    throw problem('INVALID_ROUTING','Review the selected worker and its exact spending limit.');
  if (team) return {id:'runtime_team_'+run.id.replaceAll('-',''),type:'function',function:{
    name:'delegate_work',arguments:JSON.stringify(require('./specialists').parse(run.text))}};
  const task=pin?.task||(run.attachment_ids?.length&&!mime?'document-analysis':classify(run.text,{mime}));
  const args={task,...(capability_id?{capability_id}:{}),...(pin?{profile:id}:{}),...(name==='local'?{local_only:true}:{}),
    ...(run.attachment_ids?.length?{file_id:run.attachment_ids[0]}:{}),
    ...(!['model-install','model-remove','capability-test'].includes(task)?{text:run.text}:{})};
  validateInput(args);
  return {id:'runtime_compute_'+run.id.replaceAll('-',''),type:'function',function:{
    name:paid?'compute_run_paid':'compute_run',arguments:JSON.stringify(args)}};
}

function answer(result) {
  let value;
  try {value=JSON.parse(result.content);} catch { /* No success without a receipt. */ }
  if (result.receipt?.state==='failed'&&value?.job_id===result.receipt.job_id&&Array.isArray(value.tasks))
    return {ok:false,text:'Some specialist tasks could not finish. Check their receipts before retrying.\n\n'+value.output};
  if (result.receipt?.state!=='completed'||value?.job_id!==result.receipt.job_id)
    return {ok:false,text:'The worker did not complete this task. Check its receipt in Infrastructure.'};
  if (value.output?.trim()) return {ok:true,text:value.output};
  if (result.artifact_ids?.length) return {ok:true,text:'The worker returned a verified file. Open it from this task.'};
  return {ok:false,text:'The worker did not return a verified output.'};
}
module.exports={selected,resolved,request,answer};
