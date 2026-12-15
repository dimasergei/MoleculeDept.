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
  return describe(text);
}

// Parse only measurements with explicit units. Consume each measurement
// exactly once. Never silently drop one side of a range or an unknown unit.
const unit='(?:mm|millimet(?:re|er)s?|cm|centimet(?:re|er)s?|m|met(?:re|er)s?|in|inch(?:es)?)';
const amount='(?:\\d{1,5}(?:\\.\\d{1,4})?|\\.\\d{1,4})';
const measured='('+amount+')\\s*('+unit+')\\b';
const label='(width|height|depth|diameter|radius|side)';
const axes={width:'width_mm',wide:'width_mm',height:'height_mm',tall:'height_mm',high:'height_mm',depth:'depth_mm',deep:'depth_mm'};
const at='(?<![\\w+./−-])';
const triple=new RegExp(at+'('+amount+')\\s*('+unit+')?\\s*[x×]\\s*('+amount+')\\s*('+unit+')?\\s*[x×]\\s*'+measured,'g');
const leading=new RegExp('\\b'+label+'\\s*(?:of|is|=|:)?\\s*'+measured,'g');
const trailing=new RegExp(at+measured+'\\s+(?:in\\s+)?(wide|high|tall|deep|diameter|radius|width|height|depth|side)\\b','g');
const single=new RegExp(at+measured,'g');
const colors=new RegExp('#[a-f0-9]{6}\\b|\\b(?:'+Object.keys(palette).join('|')+')\\b','g');
function mm(size,unit){
  const scale=unit.startsWith('in')?25.4:unit.startsWith('c')?10:unit==='m'||unit.startsWith('me')?1000:1;
  return Number((Number(size)*scale).toFixed(6));
}
function describe(text) {
  let s=text.toLowerCase().replace(/\b3d\b/g,' ');
  const names=s.match(/\b(?:sphere|ball|box|cube|vase|bottle|cylinder|torus|donut|relief|height ?map|emboss(?:ed)?)\b/g)||[];
  const isRelief=names.some(n=>/^(?:relief|height|emboss)/.test(n));
  if(isRelief&&names.some(n=>!/^(?:relief|height|emboss)/.test(n))||!isRelief&&names.length!==1)return null;
  const name=names[0],shape=isRelief?'relief':({ball:'sphere',cube:'box',donut:'torus'})[name]||name;
  const result={shape};
  if(isRelief)result.invert=/\binvert(?:ed)?\b/.test(s);
  const matches=s.match(colors)||[];
  if(matches.length>1)return null;
  if(matches.length)result.color=matches[0];
  s=s.replace(colors,' ');
  if(/#|\b(?:not|except|without|instead|minus|plus|negative)\b/.test(s))return null;
  let valid=true;
  function assign(key,value){
    if(Object.hasOwn(result,key))valid=false;
    else result[key]=value;
  }
  function put(key,size,unit){
    const n=mm(size,unit);
    if(key==='diameter'||key==='radius'){
      if(!['sphere','cylinder','vase','bottle','torus'].includes(shape))valid=false;
      const diameter=key==='radius'?n*2:n;
      assign('width_mm',diameter);
      assign('depth_mm',diameter);
      if(shape==='sphere')assign('height_mm',diameter);
    }else if(key==='side'){
      if(name!=='cube')valid=false;
      assign('width_mm',n);
    }else assign(axes[key],n);
    return ' ';
  }
  s=s.replace(triple,(_,a,x,b,y,c,z)=>{
    // An omitted unit inherits the last one only in a single-unit triple.
    if((!x||!y)&&(x&&x!==z||y&&y!==z))valid=false;
    put('width',a,x||z);put('height',b,y||z);put('depth',c,z);
    return ' ';
  }).replace(leading,(_,key,n,u)=>put(key,n,u)).replace(trailing,(_,n,u,key)=>put(key,n,u));
  if(name==='cube')s=s.replace(single,(_,n,u)=>put('side',n,u));
  if(!valid||/\d|[×±]|\b(?:width|height(?! ?map)|depth|radius|diameter|side|tall|wide|deep|high)\b/.test(s))return null;
  if(name==='cube'||shape==='sphere'){
    const lengths=Object.values(axes).map(k=>result[k]).filter(n=>n!==undefined);
    if(new Set(lengths).size>1)return null;
    if(lengths.length)result.width_mm=lengths[0];
  }
  return result;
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
// Keep the original draft on the approved job. The pinned worker image
// receives only the existing numeric v1 contract, never free-form text.
function canonical(text){
  if(!parse(text))throw Error('Invalid geometry request.');
  return JSON.stringify(options(text));
}
function summary(p,text){
  if(p.model?.id!==model)return;
  const v=parse(text);
  if(!v)return;
  const size=n=>Number((n*1000).toFixed(6));
  if(v.shape==='relief')return 'Image relief in '+v.color+', '+size(v.width)+' mm wide and up to '+
    size(v.height)+' mm high. '+(v.invert?'Dark':'Bright')+' pixels rise. Depth follows the image.';
  return 'Single-color '+v.shape+' in '+v.color+', '+[v.width,v.height,v.depth].map(size).join(' × ')+
    ' mm (width × height × depth). The worker creates a GLB file.';
}
module.exports={model,version,workflows,parse,canonical,summary,profile,accepts};
