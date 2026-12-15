'use strict';

// No expressions, file names, SQL or selectors. Every word that affects a
// transformation must parse to one of the operations the owner can review.
const {SECRET}=require('./patterns');
const model='studio-rows',task='data-processing',workflow='rows-v1',version='1.0';
const maxBytes=2*1024**2;
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const exact=(v,required,optional=[])=>object(v)&&required.every(k=>Object.hasOwn(v,k))&&
  Object.keys(v).every(k=>required.includes(k)||optional.includes(k));
const safe=s=>typeof s==='string'&&s.isWellFormed()&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(s)&&!SECRET.test(s);
const column=v=>safe(v)&&v.length<=80&&v.trim()===v&&/^[\p{L}\p{N}][\p{L}\p{N} _./%()-]*$/u.test(v)&&
  !/(?:^|[\s._/-])(?:prototype|constructor|password|passphrase|secret|(?:api|private)[_ -]?key|(?:(?:api|access|refresh|auth)[_ -]?)?token|authorization|cookie)(?:$|[\s._/-])/i.test(v);
const fold=s=>s.normalize('NFC').toLowerCase();
const names=(v,n=12)=>Array.isArray(v)&&v.length>0&&v.length<=n&&v.every(column)&&new Set(v.map(fold)).size===v.length;
const funcs=['count','sum','mean','min','max'];
function check(ok){if(!ok)throw Object.assign(Error('Check the table, column names and row operations.'),{workerCode:'INVALID_DATASET'});}

// Check the shape before JSON.parse. Comparing member counts after parsing
// catches duplicate keys, including escaped spellings of the same key.
function json(text){
  let depth=0,keys=0,strings=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(strings){
      if(c==='\\')i++;
      else if(c==='"')strings=false;
    }else if(c==='"')strings=true;
    else if(c==='{'||c==='[')check(++depth<=8);
    else if(c==='}'||c===']')check(--depth>=0);
    else if(c===':')check(++keys<=160000);
  }
  check(!depth&&!strings);
  const value=JSON.parse(text,(_k,v,ctx)=>{
    if(typeof v==='number'){
      // JSON.parse can round large identifiers or underflow a decimal
      // before the table validator sees it. Require a lossless spelling.
      check(Number.isFinite(v)&&typeof ctx?.source==='string');
      const digits=ctx.source.split(/[Ee]/)[0].replace(/[-.]/g,'').replace(/^0+|0+$/g,'');
      check((!digits||v!==0)&&(digits.length<=15||Number.isSafeInteger(v)&&String(v)===ctx.source));
    }
    return v;
  });
  let members=0;
  function count(v){
    if(Array.isArray(v))v.forEach(count);
    else if(object(v)){
      const keys=Object.keys(v);
      members+=keys.length;
      for(const k of keys)count(v[k]);
    }
  }
  count(value);
  check(keys===members);
  return value;
}

function step(s){
  if(!object(s))return false;
  if(['clean','profile','copy'].includes(s.op))return exact(s,['op']);
  if(s.op==='distinct')return exact(s,['op'],['by'])&&(s.by===undefined||names(s.by));
  if(s.op==='select')return exact(s,['op','columns'])&&names(s.columns,64);
  if(s.op==='limit')return exact(s,['op','count'])&&Number.isInteger(s.count)&&s.count>=1&&s.count<=25000;
  if(s.op==='sort')return exact(s,['op','column','order'])&&column(s.column)&&['asc','desc'].includes(s.order);
  if(s.op==='filter'){
    if(!column(s.column))return false;
    if(['blank','present'].includes(s.test))return exact(s,['op','column','test']);
    if(!exact(s,['op','column','test','value'])||!['eq','ne','lt','le','gt','ge','contains'].includes(s.test))return false;
    return typeof s.value==='string'?safe(s.value)&&s.value.length>0&&s.value.length<=256&&s.value.trim()===s.value:
      Number.isFinite(s.value)&&Math.abs(s.value)<=1e12&&s.test!=='contains';
  }
  if(s.op==='group'){
    if(!exact(s,['op','by','metrics'])||!names(s.by,4)||!Array.isArray(s.metrics)||s.metrics.length<1||s.metrics.length>8)return false;
    return s.metrics.every(m=>funcs.includes(m?.fn)&&
      (m.fn==='count'?exact(m,['fn']):exact(m,['fn','column'])&&column(m.column)));
  }
  return false;
}
const field='("[^"\\r\\n]{1,80}"|[\\p{L}\\p{N}][\\p{L}\\p{N}_.%-]{0,79})';
const cmp={'=':'eq','==':'eq','!=':'ne','<>':'ne','>':'gt','<':'lt','>=':'ge','<=':'le',contains:'contains',is:'eq'};
const command=pattern=>new RegExp('^'+pattern+'$','iu');
const quote=s=>s[0]==='"'?s.slice(1,-1):s;
const list=s=>s.split(/\s*,\s*/).map(quote);
const alias=s=>({average:'mean',avg:'mean',total:'sum',minimum:'min',maximum:'max'})[s.toLowerCase()]||s.toLowerCase();
const metric='(sum|mean|average|avg|total|min|max|minimum|maximum)';
const aggregate=command('group by '+field+'(?:,? (?:and )?(?:count(?: rows)?|'+metric+'(?: of)? '+field+'))?');
const grouped=command('(?:calculate |find )?'+metric+'(?: of)? '+field+' by '+field);
const counted=command('count(?: rows)? by '+field);
const filtered=command('(?:filter |keep )?(?:where )?'+field+' *(>=|<=|==|!=|<>|=|>|<| contains | is ) *(.{1,258})');
const blanks=command('(?:filter |keep )?(?:where )?'+field+' is (blank|empty|present|not empty)');
const sorted=command('sort by '+field+'(?: (asc|ascending|desc|descending))?');
const dedup=command('(?:deduplicate|remove duplicates?|distinct)(?: (?:by|on|based on) '+field+')?');
function phrase(s){
  // Strip a noun only from the command prefix, never from a comparison value.
  const source=s.trim().replace(/^((?:filter|keep|sort|deduplicate|clean|profile|group|summari[zs]e|analy[sz]e|convert|export|select|process|remove duplicate)) (?:(?:this|the|my) )?(?:csv(?: file)?|json(?: file)?|dataset|table|rows|data|file)(?= |$)/i,'$1');
  if(/^clean$/i.test(source))return {op:'clean'};
  if(/^(?:profile|analy[sz]e|summari[sz]e|process|statistics|describe (?:this |the )?(?:table|csv|data))$/i.test(source))return {op:'profile'};
  if(/^(?:convert|export|copy)$/i.test(source))return {op:'copy'};
  let m=source.match(dedup);
  if(m)return {op:'distinct',...(m[1]?{by:[quote(m[1])]}:{})};
  if((m=source.match(sorted)))return {op:'sort',column:quote(m[1]),order:/^desc/i.test(m[2])?'desc':'asc'};
  if((m=source.match(aggregate)))return {op:'group',by:[quote(m[1])],metrics:m[2]?[{fn:alias(m[2]),column:quote(m[3])}]:[{fn:'count'}]};
  if((m=source.match(grouped)))return {op:'group',by:[quote(m[3])],metrics:[{fn:alias(m[1]),column:quote(m[2])}]};
  if((m=source.match(counted)))return {op:'group',by:[quote(m[1])],metrics:[{fn:'count'}]};
  if((m=source.match(/^(?:keep |show )?(?:limit(?: to)?|first|top) (\d{1,5})(?: rows)?$/i)))return {op:'limit',count:Number(m[1])};
  if((m=source.match(/^(?:select|keep|extract) columns? (.+)$/i)))return {op:'select',columns:list(m[1])};
  if((m=source.match(blanks)))return {op:'filter',column:quote(m[1]),test:/^(?:blank|empty)$/i.test(m[2])?'blank':'present'};
  if((m=source.match(filtered))){
    if(!/^(?:filter|keep|where) /i.test(source))return null;
    if(!/^[^"\s]+$|^"[^"]+"$/.test(m[3]))return null;
    return {op:'filter',column:quote(m[1]),test:cmp[m[2].trim().toLowerCase()],value:quote(m[3])};
  }
  return null;
}
function parse(text){
  if(!safe(text)||text.length>8000||!text.trim())return null;
  try{
    let raw=text.trim(),plan;
    if(raw.startsWith('{')){
      plan=json(raw);
      if(!exact(plan,['steps'],['format']))return null;
    }else{
      // Mask quoted values before splitting, preserving significant spaces
      // and separators inside them. JSON plans can carry escaped quotes.
      if(/[\ue000\ue001]/.test(raw))return null;
      const quoted=[];
      raw=raw.replace(/"[^"\n\r]*"/g,s=>'\ue000'+(quoted.push(s)-1)+'\ue001');
      if(raw.includes('"'))return null;
      const restore=s=>s.replace(/\ue000(\d+)\ue001/g,(_,n)=>quoted[n]);
      raw=raw.replace(/\s+/g,' ').replace(/^please /i,'').replace(/\.$/,'');
      const suffix=raw.match(/(?:,? (?:and )?(?:export|save|return))? (?:to|as) (csv|json)$/i);
      if(suffix)raw=raw.slice(0,-suffix[0].length);
      plan={steps:raw.split(/,? (?:and )?then |;\s*/i).map(s=>phrase(restore(s))),format:suffix?.[1].toLowerCase()};
    }
    if(![undefined,'json','csv'].includes(plan.format)||!Array.isArray(plan.steps)||!plan.steps.length||
      plan.steps.length>8||!plan.steps.every(step))return null;
    return {steps:plan.steps,format:plan.format||'json'};
  }catch{return null;}
}
function profile(p){
  if(p.model!==model)return;
  check(p.task===task&&p.engine==='container'&&p.location==='local'&&p.version===version&&p.workflow===workflow&&p.seconds>=30&&p.seconds<=120);
}
function accepts(p,file,text){
  return p.model?.id!==model||p.task===task&&['text/csv','application/json'].includes(file?.mime)&&
    !(file.bytes>maxBytes)&&!!parse(text);
}
function summary(p,text){
  if(p.model?.id!==model)return;
  const plan=parse(text);
  if(!plan)return;
  const verbs={group:'group and aggregate',select:'select columns',copy:'convert format',limit:'limit rows',
    profile:'measure columns',sort:'sort',filter:'filter',clean:'trim cells and remove empty rows',distinct:'keep the first row per key'};
  return 'Offline table operations in order — '+plan.steps.map(s=>verbs[s.op]).join(', ')+
    '. Check against the original file and save a new '+plan.format.toUpperCase()+' file.';
}
module.exports={model,task,workflow,version,maxBytes,safe,check,fold,names,json,profile,parse,accepts,summary};
