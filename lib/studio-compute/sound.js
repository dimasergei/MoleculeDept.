'use strict';
const {createHash}=require('node:crypto');
const {problem}=require('../studio-network');
const spec=Object.freeze({
  model:'yamnet',workflow:'sound-events-v1',engine:'audio',task:'audio-classification',location:'local',max_usd:0,
  version:'mediapipe-1',license:'Apache-2.0',source:'https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite',
  sha256:'4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf',bytes:4126810
});
const labelsHash='8e1267a120c1932b7273c0d0e0c5529edbb9a35512b437b1c8982baa59047051';
const known=row=>row?.workflow===spec.workflow;
function verify(row){
  if((known(row)||row?.model===spec.model)&&Object.keys(spec).some(k=>row[k]!==spec[k]))throw Error('Check the reviewed YAMNet workflow and model.');
}
function proof(reply){
  return reply?.weights===spec.sha256&&reply.labels===labelsHash&&reply.classes===521;
}
function profile(image){
  const id='sound-events';
  return {profiles:[{id,...spec,title:'Sound recognition',seconds:120,metadata:{family:'YAMNet',architecture:'MobileNet V1'}}],
    bindings:{[id]:{workflow:spec.workflow,image,license_reviewed:true,memory_mb:1024,cpus:2}}};
}
function check(ok){
  if(!ok)throw problem('INVALID_SOUND_RESULT','The sound scores did not match the approved classifier.',409);
}
const keys=(value,list)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===list.length&&
  list.every(k=>Object.hasOwn(value,k));
function result(raw){
  let doc;
  try{doc=JSON.parse(raw);}catch{check(false);}
  const labels=require('../../scripts/studio-worker/sound/labels.json');
  check(createHash('sha256').update(labels.join('\n')+'\n').digest('hex')===labelsHash);
  check(keys(doc,['schema','weights','labels','samples','rate','windows','window_samples','classes','aggregation','top'])&&
    doc.schema===1&&proof(doc)&&doc.rate===16000&&doc.window_samples===15600&&doc.aggregation==='mean'&&
    Number.isInteger(doc.samples)&&doc.samples>=160&&doc.samples<=16000*480&&
    doc.windows===1+Math.ceil(Math.max(0,doc.samples-15600)/7800)&&Array.isArray(doc.top)&&doc.top.length===5);
  const seen=new Set();
  let last=2,index=-1;
  for(const row of doc.top){
    check(keys(row,['index','label','score'])&&Number.isInteger(row.index)&&row.index>=0&&row.index<labels.length&&
      !seen.has(row.index)&&labels[row.index]===row.label&&Number.isFinite(row.score)&&row.score>=0&&row.score<=1&&
      Number(row.score.toFixed(6))===row.score&&(row.score<last||row.score===last&&row.index>index));
    last=row.score;
    index=row.index;
    seen.add(index);
  }
  return doc;
}

const signalRoute=route=>route?.model==='signal-analysis'&&route.operation===spec.task&&route.version==='dsp-v1';
function measurement(raw){
  let value;
  try{value=JSON.parse(raw);}catch{check(false);}
  check(keys(value,['signal','seconds','rms','clipping_fraction']));
  const {signal,seconds,rms,clipping_fraction:clipped}=value;
  // Compare at the precision returned by the DSP worker. Exactly on a
  // rounding boundary either adjacent label may be consistent.
  check(Number.isFinite(seconds)&&seconds>=0.01&&seconds<=480&&Number(seconds.toFixed(3))===seconds&&
    Number.isFinite(rms)&&rms>=0&&Number(rms.toFixed(6))===rms&&Number.isFinite(clipped)&&
    clipped>=0&&clipped<=1&&Number(clipped.toFixed(6))===clipped&&
    (signal==='near silence'&&rms<=0.001||signal==='audible'&&rms>=0.001&&clipped<=0.01||
      signal==='clipped'&&rms>=0.001&&clipped>=0.01));
  return value;
}
function validate(route,raw,artifact){
  if(!known(route)&&!signalRoute(route))return;
  check(!artifact);
  if(known(route))result(raw);
  else measurement(raw);
}
const meter=/(?:\b(?:silence|silent|audib(?:le|ility)|signal|clipp(?:ing|ed)|levels?|rms|waveform|volume|loudness)\b)/i;
const listen=/\b(?:what (?:(?:is|are) )?(?:the |this |these )?(?:sounds?|noises?)|what (?:can|do) you hear|(?:identify|classify|recogni[sz]e|detect)\b.{0,50}\b(?:it|audio|recording|sounds?|noises?|events?|speech|music|instruments?)|speech or music|music or speech)\b/i;
function intent(text){
  return listen.test(text)||meter.test(text)&&/\b(?:check|identify|classify|detect|measure|is|what|how)\b/i.test(text);
}
function accepts(p,text,explicit){
  if(p.task!==spec.task)return true;
  const semantic=known(p),signal=p.model.id==='signal-analysis';
  if(!semantic&&!signal)return true;
  if(/\b(?:who (?:is|was|sings|sang|spoke)|(?:identify|recogni[sz]e|name|find) (?:the |this |a )?(?:person|speaker|artist|singer|song|track|tune)|(?:which|what) (?:song|artist|track|person)|song title|music key|beats per minute|bpm|diari[sz](?:e|ation))\b/i.test(text))return false;
  if(meter.test(text))return signal;
  // An explicitly selected meter may be run with a generic caption. Never
  // substitute a volume measurement for a request to identify a sound.
  if(signal)return !!explicit&&!listen.test(text)&&!/\b(?:events?|music or speech|speech or music|instruments?|genre)\b/i.test(text);
  return true;
}
function summary(p){
  if(known(p))return 'Rank likely sounds using a local model with 521 categories. Scores are estimates averaged across the recording.';
  if(p.model.id==='signal-analysis')return 'Measure duration, signal level and clipping. Report silence, audible sound or clipping.';
}
function describe(raw){
  const doc=result(raw);
  const seconds=(doc.samples/doc.rate).toFixed(2);
  const rows=doc.top.map(item=>'• '+item.label+' · '+item.score.toFixed(4));
  return 'Top sound estimates for '+seconds+' s\n\n'+rows.join('\n')+
    '\n\nYAMNet averaged scores across '+doc.windows+(doc.windows===1?' window.':' windows.')+
    ' Scores range from 0 to 1. Several sounds can overlap.';
}
module.exports={spec,known,verify,proof,profile,result,measurement,signalRoute,validate,intent,accepts,summary,describe,labelsHash};
