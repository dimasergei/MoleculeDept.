'use strict';

// An explicit Work request can be routed without sending any history,
// attachments, or tool output to a hosted language model. Durable tool pairing,
// owner confirmation, limits and execution still go through studio-agent.
const {configuration,ID}=require('./profiles');
const {classify}=require('./registry');
const {validateInput}=require('./work');
const {problem}=require('../studio-network');
const selected=routing=>routing?.model_id?.startsWith('studio-compute/')===true;

async function resolved(run,ctx,mime){
  const config=await require('./model-library').resolve(ctx);
  const workflows=require('./workflows');
  if(workflows.selected(run.routing))return workflows.call(run,ctx,config);
  const lookup=['studio-compute/local','studio-compute/auto'].includes(run.routing?.model_id)&&
    !run.attachment_ids?.length&&!run.connection_ids?.length&&run.mode==='work'&&
    require('../studio-capabilities/intent').parse(run.text);
  const data=lookup&&!lookup.issue?await require('./work').overview(ctx):null;
  return request(run,ctx.env,mime,config,data);
}

function request(run,env,mime,config,data) {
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
  // run_start validates the envelope before SQL binds a file to this run.
  // Only executeSlice has trustworthy MIME data for classifying a handoff.
  const adapter=!team&&auto&&require('../studio-capabilities/intent').parse(run.text);
  if(adapter){
    if(mime||run.attachment_ids?.length)throw problem('INVALID_COMPUTE_FILE','Remove attachments before using an offline text adapter.');
    const args=require('../studio-capabilities/intent').action(adapter,data);
    validateInput(args);
    return {id:'runtime_compute_'+run.id.replaceAll('-',''),type:'function',function:{
      name:'compute_run',arguments:JSON.stringify(args)}};
  }
  const pendingFile=!!run.attachment_ids?.length&&!mime;
  const sequence=!team&&auto&&!pendingFile?require('./sequence').draft(run.text,mime):null;
  if (team||sequence) return {id:'runtime_team_'+run.id.replaceAll('-',''),type:'function',function:{
    name:'delegate_work',arguments:JSON.stringify(team?require('./specialists').parse(run.text):require('./sequence').graph(sequence))}};
  const task=pin?.task||(pendingFile?'document-analysis':classify(run.text,{mime}));
  const text=task==='batch-inference'&&mime==='application/json'?
    require('./tables').prediction(run.text)||run.text:run.text;
  const args={task,...(capability_id?{capability_id}:{}),...(pin?{profile:id}:{}),...(name==='local'?{local_only:true}:{}),
    ...(run.attachment_ids?.length?{file_id:run.attachment_ids[0]}:{}),
    ...(!['model-install','model-remove','capability-test'].includes(task)?{text}:{})};
  validateInput(args);
  return {id:'runtime_compute_'+run.id.replaceAll('-',''),type:'function',function:{
    name:paid?'compute_run_paid':'compute_run',arguments:JSON.stringify(args)}};
}

function answer(result) {
  let value;
  try {value=JSON.parse(result.content);} catch { /* No success without a receipt. */ }
  if (result.receipt?.state==='failed'&&value?.job_id===result.receipt.job_id&&Array.isArray(value.tasks))
    return {ok:false,text:'Some specialist tasks could not finish. Check their receipts before retrying.\n\n'+value.output};
  if(result.receipt?.state==='failed'&&value?.job_id&&value.job_id===result.receipt.job_id&&
      result.receipt.billing_source==='not_started'&&result.receipt.cost_usd===0){
    const issue={
      DESTINATION_UNAVAILABLE:'Studio could not verify private output storage. Check the worker’s storage origin and the private Studio bucket.',
      VOLUME_UNVERIFIED:'Studio could not verify the model files on the volume. Check the storage connection and model version in Infrastructure.',
      PROVIDER_PREFLIGHT:'Studio could not confirm the provider settings or capacity. Refresh the worker in Infrastructure.',
      OFFER_CHANGED:'The approved offer is no longer available. Review a new quote in Infrastructure.',
      PROVIDER_REJECTED:'The provider declined the request. Check the account and worker settings.',
      INPUT_TOO_LARGE:'The request exceeds the worker’s transfer limit. Use a smaller input.',
      INPUT_PREFLIGHT:'The input did not pass the model checks. Check the format and size.',
      INVALID_DATASET:'The dataset did not pass the worker checks. Review the input columns and values.'
    };
    if(Object.hasOwn(issue,result.receipt.code))return {ok:false,text:issue[result.receipt.code]+' No GPU job started.'};
  }
  if (result.receipt?.state!=='completed'||value?.job_id!==result.receipt.job_id)
    return {ok:false,text:'The worker did not complete this task. Check its receipt in Infrastructure.'};
  if (result.receipt.model_set) {
    let proof;
    try {proof=JSON.parse(value.output);}catch{ /* Older workers may have no usable set receipt. */ }
    const {operation,model_set,library_version}=result.receipt;
    if(operation==='model-install'&&proof?.installed===model_set&&Number.isSafeInteger(proof.files)){
      const files=proof.files+(proof.files===1?' model file':' model files');
      const message=proof.cached?'Verified '+files+' from local storage. No download was needed.':'Installed and verified '+files+'.';
      return {ok:true,text:message+(library_version?' Check the local model library in Infrastructure for the runtime test and activation status.':'')};
    }
    if(operation==='model-remove'&&proof?.removed===model_set&&Number.isSafeInteger(proof.retained_shared_files)){
      const kept=proof.retained_shared_files;
      return {ok:true,text:'Removed this model version.'+(kept?' Kept '+kept+(kept===1?' shared file.':' shared files.'):'')};
    }
    return {ok:false,text:'The model receipt could not be verified. Check storage in Infrastructure.'};
  }
  if(result.receipt.adapter_test){
    try{
      const {inspected}=require('../studio-capabilities/catalogue').evidence(value.output,result.receipt.adapter_test);
      return {ok:true,text:'Both offline tests passed. The worker inspected '+inspected+(inspected===1?' file.':' files.')+
        ' Review this version in the capability catalogue before enabling it.'};
    }catch{return {ok:false,text:'The adapter test receipt could not be verified.'};}
  }
  if(require('./sound').known(result.receipt)){
    try{return {ok:true,text:require('./sound').describe(value.output)};}
    catch{return {ok:false,text:'Check the sound classification receipt. The model scores could not be verified.'};}
  }
  if (value.output?.trim()) return {ok:true,text:value.output};
  if (result.artifact_ids?.length) return {ok:true,text:'The worker returned a verified file. Open it from this task.'};
  return {ok:false,text:'The worker did not return a verified output.'};
}
module.exports={selected,resolved,request,answer};
