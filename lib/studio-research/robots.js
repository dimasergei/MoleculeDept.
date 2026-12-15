'use strict';
const {problem}=require('../studio-network');
const product='PureStudioResearch';
const agent=product+'/1.0';
const denied=()=>problem('RESEARCH_RESTRICTED','The publisher does not permit this collection, or access could not be verified.',403);
function normalize(value) {
  // Compare UTF-8 encoded octets, unescaping only unreserved ASCII.
  return value.replace(/[^\x21-\x7E]/gu,c=>encodeURIComponent(c)).replace(/%([0-9a-f]{2})/gi,(s,x)=>{
    const c=String.fromCharCode(parseInt(x,16));
    return /^[A-Za-z0-9._~-]$/.test(c)?c:s.toUpperCase();
  });
}
function glob(input,pattern){
  // Anchored wildcard matching. Never build a RegExp from site data.
  const exact=pattern.endsWith('$');
  if(exact)pattern=pattern.slice(0,-1);
  const parts=pattern.split('*');
  if(!input.startsWith(parts[0]))return false;
  if(parts.length===1)return !exact||input===parts[0];
  let start=parts[0].length;
  for(let i=1;i<parts.length;i++){
    const word=parts[i];
    if(i===parts.length-1&&exact)return input.length>=start+word.length&&input.endsWith(word);
    start=input.indexOf(word,start);
    if(start<0)return false;
    start+=word.length;
  }
  return true;
}
function policy(text) {
  if(typeof text!=='string'||text.includes('\ufffd')||/<(?:!doctype|html|body)\b/i.test(text))throw denied();
  const groups=[],maps=[];
  let group=null;
  for(const raw of text.split(/\r\n?|\n/)){
    const line=raw.replace(/#.*/,'').trim();
    const colon=line.indexOf(':');
    if(colon<1)continue;
    const key=line.slice(0,colon).trim().toLowerCase(),value=line.slice(colon+1).trim();
    if(key==='sitemap'&&value.length<2048)maps.push(value);
    if(key==='user-agent'){
      if(!group||group.started){group={agents:[],rules:[],delay:0,started:false};groups.push(group);}
      if(value)group.agents.push(value.toLowerCase());
    }else if(group&&['allow','disallow','crawl-delay','request-rate'].includes(key)){
      group.started=true;
      if(!value)continue;
      if(key==='crawl-delay'||key==='request-rate'){
        const parts=value.split('/');
        const seconds=key==='crawl-delay'?Number(value):Number(parts[1])/Number(parts[0]);
        if(!Number.isFinite(seconds)||seconds<0)throw denied();
        group.delay=Math.max(group.delay,Math.ceil(seconds*1000));
      }else if(value.startsWith('/')||value.startsWith('*')){
        if(value.length>2048||group.rules.length>8192)throw denied();
        const pattern=normalize(value);
        group.rules.push({pattern,allow:key==='allow',size:pattern.replace(/\*|\$$/g,'').length});
      }
    }
  }
  const own=groups.filter(g=>g.agents.includes(product.toLowerCase()));
  const active=own.length?own:groups.filter(g=>g.agents.includes('*'));
  const rules=active.flatMap(g=>g.rules).sort((a,b)=>b.size-a.size||Number(b.allow)-Number(a.allow));
  let delay=1200;
  for(const group of active)delay=Math.max(delay,group.delay);
  return {delay,maps:maps.slice(0,10),allowed(url){
    const path=normalize(url.pathname+url.search);
    return rules.find(r=>glob(path,r.pattern))?.allow!==false;
  }};
}
function directives(values) {
  const raw=values.map(v=>String(v||'').toLowerCase()).join(', ');
  if(/\b(?:none|noindex|noarchive|nocache|nosnippet|noai|noimageai|notrain|no-train|no-?tdm|unavailable_after)\b|(?:max-snippet|tdm-reservation)\s*:\s*(?!-1\b)\d+/i.test(raw))throw denied();
  return {follow:!/\bnofollow\b/i.test(raw)};
}
module.exports={policy,directives,glob,normalize,denied,agent,product};
