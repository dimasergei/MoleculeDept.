'use strict';
const {known}=require('../../../lib/studio-compute/gguf');
const {options}=require('./llama.cjs');

// This image has only a standard-input interface, no HTTP listener, mounted
// account configuration or provider credentials. The job packet cannot alter
// the fixed local origin, executable, mount root or device.
function input(profile,binding,job){
  const {id:model,context_length,max_output,license,sha256}=profile.model;
  const {workflow,task,version,seconds}=profile;
  return JSON.stringify({model,context_length,max_output,license,sha256,workflow,task,version,seconds,
    files:binding.files,recipe:binding.library.recipe,job});
}
function manifest(packet){
  const {model,context_length,max_output,license,sha256,workflow,task,version,seconds,files,recipe}=packet;
  if(!known(workflow)||!Number.isSafeInteger(seconds)||seconds<30||seconds>900||
    !Number.isSafeInteger(context_length)||context_length>32768||typeof recipe!=='string')
    throw Error('Invalid local library input.');
  const profile={model,version,license,sha256,seconds,workflow,task,metadata:{context_length,max_output},
    worker:'gateway',id:'image',engine:'compatible',location:'local',max_usd:0};
  const binding={workflow,license_reviewed:true,...options({profile,workflow,stack:'cpu',
    recipe:{files,[require('../../../lib/studio-compute/gguf').chat(task)?'template':'pooling']:recipe}})};
  return {profile,binding,cpu:true};
}
module.exports={input,manifest};
