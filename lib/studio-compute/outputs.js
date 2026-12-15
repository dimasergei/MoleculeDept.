'use strict';
// Use one definition for scheduling, paid preflight and final validation.
// A text-only worker never needs a storage endpoint or a file transfer grant.
const {TASKS}=require('./registry');
function required(route){
  const {operation,model}=route;
  return operation==='browser-automation'||operation==='embeddings'&&require('./semantic').typed(route)||
    require('./visual').known(model)||model===require('./tables').model||model===require('./rows-plan').model||
    operation==='lora-training'||['video','image','audio','mesh'].includes(TASKS[operation]?.[1]);
}
function storage(p){
  return ['image','video','audio','file'].includes(TASKS[p.task]?.[0])||
    required({operation:p.task,model:p.model.id,engine:p.engine,workflow:p.workflow});
}
// Ask only about fixed worker result types. If an operator restricts the
// bucket to certain media, decline a route it cannot accept.
function formats(route){
  if(route.operation==='lora-training')return [require('./lora').mime];
  if(route.image_size||route.operation==='background-removal')return ['image/png'];
  const type=TASKS[route.operation]?.[1];
  if(type==='image')return ['image/png','image/jpeg'];
  if(type==='video')return ['video/mp4'];
  if(type==='audio')return ['audio/wav'];
  if(type==='mesh')return ['model/gltf-binary'];
  if(type==='embedding'||route.model===require('./tables').model)return ['application/json'];
  return ['application/json','text/csv','text/plain'];
}
module.exports={required,storage,formats};
