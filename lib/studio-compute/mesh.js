'use strict';

const model='studio-mesh',version='1.0';
const workflows=Object.freeze({'text-to-3d':'solid-v1','image-to-3d':'relief-v1'});
const shapes=['box','sphere','cylinder','vase','bottle','torus','relief'];
const palette={blue:'#487cbd',white:'#f7f7f4',black:'#232324',green:'#4a9b80',red:'#bc493d',orange:'#dc7d36',
  silver:'#b9c2cc',gold:'#d5a445',pink:'#eb80aa',purple:'#7a57bd',yellow:'#f3cd66',teal:'#259999'};
function profile(p) {
  if(p.model!==model)return;
  if(p.engine!=='container'||p.location!=='local'||p.version!==version||!Object.hasOwn(workflows,p.task)||
     p.workflow!==workflows[p.task]||p.seconds<30||p.seconds>180) throw Error('Check the geometry profile.');
}
function options(text) {
  if(typeof text!=='string'||!text.trim()||text.length>1200)return null;
  if(text.trimStart().startsWith('{')){
    try{
      const o=JSON.parse(text);
      if(!o||!shapes.includes(o.shape)||!Object.keys(o).every(k=>['shape','color','width_mm','height_mm','depth_mm','invert'].includes(k))||
         text.includes('\\')||text.match(/"[a-z_]*"\s*:/g)?.length!==Object.keys(o).length||
         o.invert!==undefined&&(o.shape!=='relief'||typeof o.invert!=='boolean'))return null;
      return o;
    }catch{return null;}
  }
  const s=text.toLowerCase();
  if(/\b(?:relief|heightmap|height map|emboss(?:ed)?)\b/.test(s))
    return {shape:'relief',invert:/\binvert(?:ed)?\b/.test(s),color:s.match(new RegExp('\\b('+Object.keys(palette).join('|')+')\\b'))?.[0]};
  const matched=[...s.matchAll(/\b(sphere|ball|box|cube|vase|bottle|cylinder|torus|donut)\b/g)];
  if(matched.length!==1||/\d+\s*(?:mm|cm|inches|centimet\w*|millimet\w*)\b/.test(s))return null;
  const name=matched[0][1],shape=({ball:'sphere',cube:'box',donut:'torus'})[name]||name;
  const color=s.match(/#[\da-f]{6}\b/)?.[0]||s.match(new RegExp('\\b('+Object.keys(palette).join('|')+')\\b'))?.[0];
  return {shape,color};
}
function parse(text) {
  const params=options(text);
  if(!params)return null;
  const {shape}=params;
  const width=params.width_mm??100;
  const height=params.height_mm??(shape==='bottle'?2.5*width:shape==='vase'?1.6*width:shape==='torus'?width/4:shape==='relief'?12:width);
  const depth=params.depth_mm??width;
  const color=params.color??'teal';
  if(typeof color!=='string'||!Object.hasOwn(palette,color)&&!/^#[0-9a-fA-F]{6}$/.test(color)||
    [width,height,depth].some(n=>!Number.isFinite(n)||n<2||n>2000)||
    shape==='relief'&&params.depth_mm!==undefined)return null;
  return {shape,width:width/1000,height:height/1000,depth:depth/1000,
    color:Object.hasOwn(palette,color)?palette[color]:color,invert:params.invert===true};
}
function accepts(p,file,text) {
  if(p.model?.id!==model)return true;
  const v=parse(text);
  if(!v)return false;
  if(v.shape==='relief')return p.task==='image-to-3d'&&['image/jpeg','image/png','image/webp'].includes(file?.mime)&&!(file.bytes>12*1024**2);
  return p.task==='text-to-3d'&&!file;
}
module.exports={model,version,workflows,parse,profile,accepts};
