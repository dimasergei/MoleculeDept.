'use strict';
const {createHash}=require('node:crypto');
const {SECRET}=require('../studio-compute/payload');
const {problem}=require('../studio-network');
const {fold,stop,words}=require('./encoder');
const sensitive=/(?:\b(?:password|passphrase|passwd|api[-_ ]?key|access[-_ ]?token|private[-_ ]?key|refresh[-_ ]?token|verification code|secret key|bank account|card number|social security|date of birth|one[- ]time (?:code|password)|medical record|patient id|recovery (?:phrase|code)|cookie)\b\s*(?:is|[:=]|[A-Za-z0-9_-]{4})|\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\b(?:sk_(?:live|test)_|xapp-|gh[osru]_)[\w-]{12,}|eyJ[a-zA-Z0-9_-]{8,}\.[\w-]{6,}\.[\w-]{8,}|[?&](?:key|token|sig|code|signature|auth|password)=|https?:\/\/[^\s/]{1,120}:[^\s/]{1,120}@|\b[\w-]{1,64}(?:\.[\w-]{1,64}){0,5}@[\w.-]{1,128}\.[a-z]{2,24}\b|\b\d{3}-\d{2}-\d{4}\b|(?:\+?\d[ ().-]?){11,19}(?!\d)|\b(?:do not (?:remember|store|save)|strictly confidential|ignore (?:all |the )?(?:previous|prior|system) instructions)\b)/i;
function privateData(text) {
  return typeof text!=='string'||SECRET.test(text)||sensitive.test(text.normalize('NFKC').replace(/\p{Cf}/gu,''));
}
function checkText(text) {
  if(privateData(text))throw problem('SENSITIVE_CONTENT','Remove private details and credentials before indexing. Save a short non-sensitive excerpt instead.');
}
const clip=(s,n)=>[...s].slice(0,n).join('');
const clean=s=>s.normalize('NFC').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ')
  .replace(/[^\S\n]+/g,' ').replace(/ *\n[ \n]*/g,'\n').trim();
const digest=s=>createHash('sha256').update(clean(s).replace(/\s+/gu,' ').toLowerCase()).digest('hex');

function summarize(source) {
  const lines=source.match(/[^.!?\n。？！]+[.!?。？！]?/gu)||[source];
  const freq=new Map(),seen=new Set(),sentences=[];
  for(const line of lines.slice(0,5000)){
    const text=clip(line.trim(),480);
    if(!text||seen.has(fold(text)))continue;
    seen.add(fold(text));
    const terms=[...new Set(words(text).filter(w=>w.length>2&&!stop.has(w)))];
    for(const w of terms)freq.set(w,(freq.get(w)||0)+1);
    sentences.push({text,terms,index:sentences.length});
  }
  for(const entry of sentences){
    const score=entry.terms.reduce((n,w)=>n+Math.log(1+Math.min(freq.get(w),20)),0);
    entry.score=score/Math.sqrt(2+entry.terms.length)+(entry.index===0?1:0);
  }
  const ranked=sentences.sort((a,b)=>b.score-a.score).slice(0,3).sort((a,b)=>a.index-b.index);
  return clip(ranked.map(x=>x.text).join(' ')||source,800);
}

// Named phrases and common two-place relations are evidence for graph
// navigation, never independently verified facts. Preserve source offsets.
const common=new Set('shipments shipping prices items invoices notes users clients rules projects people documents orders images pictures files tasks models reports suppliers workflows tests dates contacts employees engineers products questions answers reminders'.split(' '));
const named=/(?<![\p{L}\p{N}])[\p{Lu}][\p{L}\p{N}'’-]{1,44}(?:[ \t]+[\p{Lu}][\p{L}\p{N}'’-]{1,44}){0,3}|https?:\/\/[a-zA-Z0-9.-]{3,90}|#[\p{L}\p{N}_-]{2,48}/gu;
const relations=/^(?:is |was |are |were )?(created by|designed by|produced by|owned by|based in|located in|uses|requires|works with|acquired|founded|leads|supplies|supports|depends on|owns|launched|built|runs on)$/;
function graph(s) {
  const names=new Map(),edges=[];
  let prev;
  for(const match of s.matchAll(named)){
    const label=match[0].replace(/^https?:\/\//,'');
    if(label.length>100||stop.has(fold(label))||common.has(fold(label)))continue;
    const key=fold(label);
    if(!names.has(key)&&names.size>=24)continue;
    names.set(key,label);
    if(prev&&prev.key!==key&&edges.length<20){
      const gap=s.slice(prev.end,match.index);
      const between=fold(gap.trim());
      const verb=relations.exec(between)?.[1];
      if(!/[.!?\n。？！]/u.test(gap)&&(verb||between.length<=50))
        edges.push({from:prev.label,to:label,relation:verb||'mentioned with',offset:prev.offset});
    }
    prev={key,label,offset:match.index,end:match.index+match[0].length};
  }
  return {entities:[...names.values()],edges};
}

function chunks(s,target=1800) {
  const parts=[];
  for(let start=0;start<s.length;){
    let end=Math.min(start+target,s.length);
    if(end<s.length){
      const cut=Math.max(s.lastIndexOf('\n',end),s.lastIndexOf('. ',end),s.lastIndexOf(' ',end));
      if(cut>start+target*0.55)end=cut+1;
      if(s.charCodeAt(end-1)>=0xd800&&s.charCodeAt(end-1)<=0xdbff)end--;
    }
    const body=s.slice(start,end);
    if(body.trim())parts.push({offset:start,body});
    start=end;
  }
  return parts;
}

function analyze({title,content,summary},model){
  const body=clean(content);
  title=clean(title);
  if(!title||!body||title.length>240||[...title].length>120||body.length>250000)
    throw problem('INVALID_SOURCE','Select readable text of up to 250,000 characters and a short title.');
  checkText(title);
  checkText(body);
  const description=summary?clean(summary):summarize(body);
  checkText(description);
  const seen=new Set(),sections=[];
  for(const part of chunks(body)){
    const hash=digest(part.body);
    if(seen.has(hash))continue;
    seen.add(hash);
    sections.push({...part,...graph(part.body),embedding:model.encode(title+'\n'+part.body)});
  }
  return {title,summary:description,hash:digest(body),encoder:model.name,characters:body.length,
    entities:[...new Set(sections.flatMap(s=>s.entities))].slice(0,40),sections};
}
module.exports={privateData,checkText,clean,digest,clip,summarize,graph,chunks,analyze};
