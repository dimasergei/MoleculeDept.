'use strict';

// Explicit, ordered requests can use the existing specialist plan without a
// planning model. This grammar never turns user text or a previous result into
// code, a profile id, a tool name, an account, or permission to use a service.
const {TASKS,classify}=require('./registry');
const {narration}=require('./media-intent');
const {SECRET}=require('./payload');
const {problem}=require('../studio-network');
const role={
  'text-to-image':'image','image-to-image':'image','background-removal':'image',
  'image-classification':'image',vision:'research',ocr:'research','document-analysis':'research',
  'text-to-video':'video','image-to-video':'video','video-to-video':'video',
  'video-upscale':'video','frame-interpolation':'video','image-to-3d':'design',
  'text-to-audio':'audio','audio-cleanup':'audio','audio-enhancement':'audio','audio-classification':'audio',
  'speaker-separation':'audio','voice-conversion':'audio',transcription:'audio',
  'text-generation':'research'
};
const media={image:'image/png',audio:'audio/wav',video:'video/mp4'};
const first=/^(?:(?:please|first|can you|could you)[ ,]+)*(?:train|fit|sort|deduplicate|filter|group|convert|select|analy[sz]e|animate|classify|clean|compose|create|crop|denoise|describe|design|detect|double|draw|edit|enhance|erase|extract|generate|identify|illustrate|inpaint|interpolate|isolate|lower|make|normalize|ocr|paint|pan|produce|raise|read|reframe|remove|render|repaint|resize|restyle|retouch|separate|sketch|smooth|split|transcribe|transform|triple|upscale)\b/i;
const prose=/^(?:please\s+)?(?:summari[sz]e|condense|translate|rewrite|rephrase|outline|explain|analy[sz]e|extract|list|write a summary|give me a summary)\b/i;
const request=/^(?:please\s+)?(?:animate|classify|clean|convert|crop|cut|deepen|denoise|describe|detect|double|edit|enhance|erase|extract|identify|increase|inpaint|interpolate|isolate|lower|make|normalize|ocr|pan|quadruple|raise|read|reframe|remove|repaint|resize|restyle|retouch|separate|smooth|split|transcribe|transform|triple|turn|upscale)\b/i;

function clauses(text){
  // Respect literal labels and dialogue in a prompt. Apostrophes inside
  // words are not quotation marks. Leave scripts, JSON and narration alone.
  if(!first.test(text)||!/\bthen\b/i.test(text)||narration(text)||text.includes('~~~')||text.includes('\x60\x60\x60'))return;
  const pairs={'"':'"',"'":"'",'“':'”','‘':'’','\x60':'\x60'};
  const result=[];
  let start=0,end='';
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='\\'){i++;continue;}
    if(end){
      if(c===end&&!(end==="'"&&/\w/.test(text[i-1])&&/\w/.test(text[i+1])))end='';
      continue;
    }
    if(Object.hasOwn(pairs,c)&&(c!=="'"||!i||!/\w/.test(text[i-1]))){end=pairs[c];continue;}
    if(!/[tT]/.test(c)||!i||!/[\s.,;]/.test(text[i-1])||!/^then\s/i.test(text.slice(i,i+5)))continue;
    const value=text.slice(start,i).trim().replace(/\band$/i,'').trim().replace(/[,;]$/,'').trim();
    result.push(value);
    if(result.length>6)return result;
    i+=4;
    start=i+1;
  }
  if(!result.length)return;
  result.push(text.slice(start).trim());
  return result;
}

function draft(value,mime){
  if(typeof value!=='string'||value.length>16000)return;
  const parts=clauses(value.trim());
  if(!parts)return;
  const ordered=require('./data-flow').sequence(parts,mime);
  if(ordered){
    if(SECRET.test(value)||Buffer.byteLength(JSON.stringify(ordered.steps||[]))>22000)return {issue:'invalid_sequence',source:'file',step:1,output:null};
    return ordered;
  }
  const initial=classify(parts[0],{mime});
  if(initial==='text-generation'||!Object.hasOwn(role,initial))return;
  const source=TASKS[initial][0];
  const stop=(issue,step=1)=>({issue,source,step,output:null});
  if(parts.length>6||parts.some(s=>!s||s.length>8000)||SECRET.test(value)||value.includes('\0'))return stop('invalid_sequence');
  if(!mime&&source!=='text')return stop('attachment_required');
  if(mime&&(source==='text'||source!=='file'&&!mime.startsWith(source+'/')))return stop('attachment_mismatch');
  const steps=[];
  let prior;
  for(const [i,text] of parts.entries()){
    const id='step'+(i+1),previous='step'+i;
    let task=initial,link=mime?{attachment:true}:{};
    if(i>0){
      if(prior==='text'&&prose.test(text)){
        // Fail closed on oversized results. No silent truncation of a source.
        task='text-generation';
        link={read:[previous],max_handoff_bytes:2048};
      }else{
        if(!Object.hasOwn(media,prior)||!request.test(text))return stop('unsupported_handoff',i+1);
        task=classify(text,{mime:media[prior]});
        if(!Object.hasOwn(role,task)||TASKS[task][0]!==prior||
          task==='vision'&&!/^(?:please\s+)?(?:describe|identify|read|classify)\b/i.test(text))
          return stop('unsupported_handoff',i+1);
        link={file_from:previous};
      }
    }
    steps.push({id,task,role:role[task],text,...link});
    prior=TASKS[task][1];
  }
  if(Buffer.byteLength(JSON.stringify({steps}))>22000)return stop('invalid_sequence');
  return {source,output:prior,steps};
}
function graph(sequence){
  if(sequence.issue||!sequence.steps)throw problem('INVALID_DELEGATION',
    'Review the steps and their inputs in Specialist workflows before running this request.');
  return {steps:sequence.steps};
}
const labels={
  'text-to-image':'Image generation','image-to-image':'Image editing','background-removal':'Background removal',
  'image-classification':'Image classification',vision:'Image description',ocr:'Text recognition','document-analysis':'Document analysis',
  'text-to-video':'Video generation','image-to-video':'Image animation','video-to-video':'Video editing',
  'video-upscale':'Video upscaling','frame-interpolation':'Frame interpolation','image-to-3d':'3D model',
  'text-to-audio':'Sound generation','audio-cleanup':'Audio cleanup','audio-enhancement':'Audio enhancement',
  'audio-classification':'Sound analysis','speaker-separation':'Speaker separation','voice-conversion':'Voice processing',
  'data-processing':'Table processing','browser-automation':'Saved page',training:'Model training','batch-inference':'Prediction',
  transcription:'Transcription','text-generation':'Writing'
};
const label=task=>Object.hasOwn(labels,task)?labels[task]:'Local task';
function output(route,row){
  if(!row.output?.trim()){
    const type=TASKS[route.operation]?.[1];
    return ({image:'Verified image file',audio:'Verified audio file',video:'Verified video file',mesh:'Verified 3D file'})[type]||'Verified file';
  }
  const sound=require('./sound');
  if(sound.known(route))return sound.describe(row.output);
  if(sound.signalRoute(route)){
    const {signal,seconds,rms,clipping_fraction}=sound.measurement(row.output);
    return 'Signal is '+signal+' over '+seconds+' s. RMS '+rms+', clipping '+Number((clipping_fraction*100).toFixed(3))+'%.';
  }
  return row.output;
}
module.exports={draft,graph,media,label,output};
