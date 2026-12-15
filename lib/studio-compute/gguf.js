'use strict';

const {bundle}=require('./weights');
const workflows=Object.freeze({'gguf-chat-v1':['text-generation','reasoning','coding'],'gguf-vision-v1':['vision'],
  'gguf-embed-v1':['embeddings'],'gguf-rank-v1':['reranking']});
const known=value=>Object.hasOwn(workflows,value);
const chat=task=>!['embeddings','reranking'].includes(task);
const integer=(n,a,b)=>Number.isSafeInteger(n)&&n>=a&&n<=b;
function check(ok){if(!ok)throw Error('Verify the GGUF task, model and deployment contract.');}

function profile(row) {
  if(!known(row.workflow))return;
  const context=row.metadata?.context_length,output=row.metadata?.max_output;
  check(workflows[row.workflow].includes(row.task)&&['compatible','runpod'].includes(row.engine)&&
    (row.engine==='compatible'?row.location==='local':row.location==='cloud')&&
    /^[A-Za-z0-9][A-Za-z0-9_.:/+-]{0,127}$/.test(row.model||'')&&/^[a-f0-9]{64}$/.test(row.sha256||'')&&
    integer(context,128,262144)&&(chat(row.task)?integer(output,1,Math.min(8192,context-64)):output==null));
}
function deployment(row,files){
  check(Array.isArray(files)&&files.every(f=>f.license_reviewed===true&&
    Object.keys(f).every(k=>['slot','repository','revision','file','sha256','size','license','license_reviewed'].includes(k))));
  const set=bundle(row.model,row.version,files);
  check(set.files[0].slot==='gguf'&&set.files[0].sha256===row.sha256&&set.files[0].license===row.license&&
    (row.task==='vision'?set.files.length===2&&set.files[1].slot==='projector':set.files.length===1));
  return set;
}
function remote(p,b) {
  if(!known(b.workflow))return;
  const set=deployment({model:p.model.id,task:p.task,version:p.version,license:p.model.license,sha256:p.model.sha256},b.files);
  const w=b.workload;
  check(p.workflow===b.workflow&&set.id===b.volume_set&&b.volume&&b.authorized.every(a=>a.count===1)&&
    w.context===p.model.context_length&&integer(w.weightBytes,set.bytes,4e12)&&
    (integer(w.cacheBytesPerToken,1,1e9)||integer(w.minimumMiB,1,1048576))&&
    b.disk_gb>=Math.ceil(set.bytes/1e9)+5);
}
module.exports={known,chat,profile,deployment,remote};
