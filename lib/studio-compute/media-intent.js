'use strict';

// The dry comparison and the signed plan must agree about what a fixed
// workflow can do. No quality or language claims inferred from model names.
const voices=Object.freeze({
  'en-us':['english','american english','us english'], 'en-gb':['english','british english','uk english'],
  de:['german'],es:['spanish'],'fr-fr':['french'],it:['italian'],'pt-br':['portuguese','brazilian portuguese'],
  pl:['polish'],nl:['dutch'],uk:['ukrainian'],ru:['russian'],hi:['hindi'],cmn:['mandarin','chinese','mandarin chinese'],
  ja:['japanese'],ko:['korean'],ar:['arabic'],sv:['swedish'],tr:['turkish']
});
const speech=/^\s*(?:please\s+)?(?:narrate(?:\s+this)?|read(?:\s+this)?\s+aloud|speak|text[- ]to[- ]speech|voice[- ]?over)(?:\s+in\s+([\p{L} -]{1,40}))?\s*:\s*([\s\S]*)$/iu;
function narration(text){
  const match=typeof text==='string'&&speech.exec(text);
  if(!match)return null;
  return {language:match[1]?.toLowerCase().replace(/\s+/g,' ').trim(),script:match[2]};
}
function voice(p){return p.engine==='audio'&&p.task==='text-to-speech'&&p.model.id==='espeak-ng'&&p.workflow?.startsWith('speak-');}
function spoken(p,text){
  if(!voice(p))return text;
  const request=narration(text);
  return request?request.script:text;
}
function pitch(text) {
  const up=/\b(?:raise|higher|increase|up)\b/.test(text);
  const down=/\b(?:lower|deeper|deepen|decrease|down)\b/.test(text);
  const size=/\b(\d+(?:\.\d+)?|[a-z]+) semitones?\b/.exec(text);
  if(up&&down||size&&!['3','three'].includes(size[1])||/\b(?:octaves?|cents?)\b/.test(text))return false;
  return up?'pitch-raise-3':down?'pitch-lower-3':null;
}
const pan=/\b(?:(?:camera |slow )?pan(?:ning)?|ken burns|camera move(?:ment)?|slide across)\b/;
const generic=/^(?:please )?(?:animate(?: (?:this|the|my|it|photo|image|picture|still))*(?: into (?:a )?(?:video|clip|animation))?|(?:make|create|turn|convert)(?: (?:the|this|my|it|photo|picture|image|still|a|short|into|to|from|an))* (?:video|clip|animation)(?: from (?:this|the|my)(?: photo| image| picture| still)?)?)[.!? ]*$/;
const resize=/\b(?:resize|reframe|crop|change (?:the )?(?:aspect ratio|resolution)|square format)\b/;
const restyle=/\b(?:restyle|repaint|stylize|stylise|style|cartoon|anime|watercolou?r|painting|painted|reimagine)\b/;
const edit=/\b(?:inpaint|fill (?:in )?(?:the )?(?:mask|transparent|missing)|masked (?:part|area|region))\b/;
function subject(text){return String(text||'').slice(0,16000).toLowerCase().replace(/\s+/g,' ').trim();}
function accepts(p,file,text='',explicit=false){
  const flow=p.workflow,s=subject(text),mime=file?.mime;
  if(mime?.startsWith('video/')&&mime!=='video/mp4')return false;
  if(p.engine==='audio'&&mime?.startsWith('audio/')&&!['audio/wav','audio/mpeg','audio/webm','audio/flac'].includes(mime))return false;
  if(p.task==='audio-classification'&&!require('./sound').accepts(p,s,explicit))return false;
  if(p.task==='voice-conversion'&&p.model.id==='pitch-shift'){
    const target=pitch(s);
    return target===null?explicit:target===flow;
  }
  if(voice(p)){
    const lang=flow.slice(6),request=narration(text),script=spoken(p,text);
    if(!Object.hasOwn(voices,lang)||!script.trim()||[...script].length>4000)return false;
    if(request?.language&&request.language!==lang&&!voices[lang].includes(request.language))return false;
  }
  if((flow==='gguf-vision-v1'||p.task==='vision'&&['ollama','compatible'].includes(p.engine))&&mime&&!['image/png','image/jpeg'].includes(mime))return false;
  if(!['comfy','runpod'].includes(p.engine))return true;
  if((p.engine==='comfy'||p.engine==='runpod'&&['text-to-image','image-to-image','text-to-video','image-to-video','video-to-video','background-removal'].includes(p.task))&&text.length>12000)return false;
  if(mime?.startsWith('image/')&&(p.engine==='comfy'||['wan-v1','pan-v1','train-sd-v1','sd-v1','sdxl-v1','flux-v1','character-v1','product-v1','matte-v1','inpaint-v1'].includes(flow))&&
    !['image/png','image/jpeg'].includes(mime))return false;
  if(!require('./image-size').matches(p.image_size,s))return false;
  if(flow==='inpaint-v1')return (!mime||mime==='image/png')&&(explicit||edit.test(s));
  if(p.task==='image-to-image'&&edit.test(s))return false;
  if(flow==='pan-v1'&&!explicit){
    if(/\b(?:talk|speak|mouth|walk|run|jump|dance|blink|moving|wave|fly|spin|rotate|generative|generate motion|zoom)\w*\b/.test(s))return false;
    return pan.test(s)||generic.test(s);
  }
  if(flow==='sd-loop-v1'&&!explicit)return /\b(?:loop(?:ing)?|morph(?:ing)?|abstract)\b/.test(s);
  if(flow==='sd-restyle-v1'&&!explicit)return restyle.test(s);
  if(flow==='reframe-v1'&&!explicit)return resize.test(s)&&!restyle.test(s);
  if(flow==='interpolate-v1'&&!explicit)return false;
  if(flow==='interpolate-v2'){
    const number=/\b(\d+(?:\.\d+)?)\s*[x×](?![a-z0-9])/.exec(s);
    const factor=/\bdouble\b/.test(s)?2:/\btriple\b/.test(s)?3:/\bquadruple\b/.test(s)?4:undefined;
    if(factor!==undefined&&factor!==p.frame_multiplier||number&&Number(number[1])!==p.frame_multiplier)return false;
    // Absolute fps requires knowledge of the source timebase. Leave the
    // decision to an explicit selection until the file has been decoded.
    if(!explicit&&/\d\s*(?:fps|frames per second)\b/.test(s))return false;
  }
  if(flow==='product-v1'&&!explicit&&!/\b(?:product|commercial|packshot|catalog(?:ue)?|ecommerce)\b/.test(s))return false;
  if(flow==='character-v1'&&!explicit&&!/\b(?:character|consistent|lora)\b/.test(s))return false;
  return true;
}
// Rank only among compatible peers in the same location and spending tier.
function preference(p,text){
  if(p.task==='data-processing'){
    if(p.model?.id===require('./rows-plan').model)return 0;
    if(p.model?.id===require('./tables').model)return /\bnumeric\b/i.test(text)?0:1;
  }
  if(voice(p)&&!narration(text)?.language)return p.workflow==='speak-en-us'?0:p.workflow==='speak-en-gb'?1:2;
  const s=subject(text);
  if(p.task==='text-to-video'&&/\b(?:morph(?:ing)?|abstract loop)\b/.test(s))return p.workflow==='sd-loop-v1'?0:1;
  if(p.task==='image-to-video'){
    if(pan.test(s))return p.workflow==='pan-v1'?0:1;
    return p.workflow==='pan-v1'?1:0;
  }
  if(p.task==='image-to-image'&&/\b(?:product|packshot|commercial|catalog(?:ue)?|ecommerce)\b/.test(s))return p.workflow==='product-v1'?0:1;
  if(['image-to-image','text-to-image'].includes(p.task)&&/\b(?:character|consistent|lora)\b/.test(s))return p.workflow==='character-v1'?0:1;
  return 0;
}
function summary(p,text){
  if(p.model?.id===require('./rows-plan').model)return require('./rows-plan').summary(p,text);
  if(p.task==='training'&&p.model?.id===require('./tables').model)
    return p.workflow==='ridge-v1'?'Fit a ridge regression to the last column and measure errors on held-out rows.':
      'Fit a logistic classifier to the last column and measure accuracy and log loss on held-out rows.';
  if(p.workflow==='predict-v1'&&p.model?.id===require('./tables').model)
    return 'Apply the verified model to the supplied rows in feature order. Predictions are estimates.';
  if(p.task==='data-processing'&&p.model?.id===require('./tables').model)
    return 'Measure the minimum, maximum, mean and standard deviation for each numeric column.';
  if(p.model?.id===require('./mesh').model)return require('./mesh').summary(p,text);
  if(p.task==='audio-classification')return require('./sound').summary(p);
  if(p.image_size)return 'Render a '+p.image_size.width+' × '+p.image_size.height+' PNG and verify its dimensions.';
  if(p.frame_multiplier)return 'Insert frames at '+p.frame_multiplier+'× the original frame rate and keep the playback duration.';
  if(p.workflow==='sd-loop-v1')return 'Generate three images from the prompt and blend their latent representations into a repeating clip.';
  if(p.workflow==='sd-restyle-v1')return 'Restyle each frame with a shared noise pattern. The clip keeps its duration and may show some flicker.';
  if(p.workflow==='pan-v1')return 'Create a camera pan across one still image. The subject stays still.';
  if(p.workflow==='reframe-v1')return 'Resize and center crop the video without changing the visual style.';
  if(voice(p)){
    const name=voices[p.workflow.slice(6)]?.[0];
    if(name)return 'Read the script using the '+name+' voice ('+p.workflow.slice(6)+') without translation.';
  }
  if(p.workflow==='pitch-raise-3'||p.workflow==='pitch-lower-3')return p.workflow==='pitch-raise-3'?
    'Raise the pitch by three semitones.':'Lower the pitch by three semitones.';
}
module.exports={voices,narration,spoken,accepts,preference,summary};
