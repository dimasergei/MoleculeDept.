'use strict';

const {UUID}=require('./patterns');
const stages=new Set(['starting','validating','downloading','loading','running','rendering','encoding','checking','uploading','cleanup','stopping']);
const states=new Set(['pending','queued','claimed','running','unresponsive','verifying','completed','failed','uncertain','skipped','cancelled']);

// An independent projection also protects callers using a newer DB or an
// alternate store. Never copy a receipt, payload, filename or remote id.
function project(run){
  const value=run.worker_activity;
  if(run.status!=='waiting'||run.cancel_requested||!UUID.test(value?.step_id)||
    !Array.isArray(value.items)||!value.items.length||value.items.length>6)return {};
  const items=[];
  for(const item of value.items){
    if(!states.has(item?.state))return {};
    const row={state:item.state};
    if(item.state==='running'&&stages.has(item.stage)){
      row.stage=item.stage;
      if(Number.isInteger(item.percent)&&item.percent>=0&&item.percent<=100)row.percent=item.percent;
    }
    items.push(row);
  }
  return {worker_activity:{step_id:value.step_id,items}};
}
module.exports={stages,project};
