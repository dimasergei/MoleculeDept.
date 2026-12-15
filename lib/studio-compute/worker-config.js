'use strict';

// This codec is used exclusively for server configuration. Never decompress
// caller-supplied data or a credential store. Plain JSON remains supported.
const {gzipSync,gunzipSync}=require('node:zlib');
const prefix='gzip-v1.';
const limit=1024*1024;
const check=ok=>{if(!ok)throw Error('Check the Studio worker catalogue.');};
function encode(rows){
  const raw=Buffer.from(JSON.stringify(rows));
  check(Array.isArray(rows)&&raw.length<=limit);
  const compressed=prefix+gzipSync(raw,{level:9}).toString('base64url');
  return compressed.length<raw.length?compressed:raw.toString('utf8');
}
function decode(value='[]'){
  check(typeof value==='string'&&Buffer.byteLength(value)<=limit);
  let raw=value;
  if(raw.startsWith(prefix)){
    const encoded=raw.slice(prefix.length);
    const data=Buffer.from(encoded,'base64url');
    check(encoded.length>0&&data.toString('base64url')===encoded);
    raw=new TextDecoder('utf8',{fatal:true}).decode(gunzipSync(data,{maxOutputLength:limit}));
  }
  const rows=JSON.parse(raw);
  check(Array.isArray(rows));
  return rows;
}
function catalogue(env) {
  const {profile}=require('./profiles');
  const list=decode(env.STUDIO_COMPUTE_PROFILES||'[]');
  check(list.length<=80);
  const profiles=list.map(row=>{
    require('./tables').profile(row);
    return profile(row);
  });
  check(new Set(profiles.map(p=>p.id)).size===profiles.length);
  const libraries=env.STUDIO_COMPUTE_LIBRARIES?
    require('./library-policy').capacity(decode(env.STUDIO_COMPUTE_LIBRARIES),profiles):[];
  const workers=new Set([...profiles,...libraries].map(p=>p.worker));
  return {profiles,libraries,workers:[...workers].sort()};
}
function configuration(env) {
  try {
    const all=JSON.parse(env.STUDIO_COMPUTE_WORKERS||'{}');
    check(all&&typeof all==='object'&&!Array.isArray(all));
    const {profiles,libraries,workers}=catalogue(env);
    const keys=Object.fromEntries(workers.map(worker=>{
      check(Object.hasOwn(all,worker)&&typeof all[worker]==='string'&&/^[A-Za-z0-9_-]{43}$/.test(all[worker]));
      return [worker,all[worker]];
    }));
    // A worker must not be able to sign as a different active worker.
    check(new Set(Object.values(keys)).size===workers.length);
    return {profiles,keys,configured:workers.length>0,...(libraries.length?{libraries}:{})};
  }catch{return {profiles:[],keys:{},configured:false,invalid:true};}
}
module.exports={encode,decode,catalogue,configuration};
