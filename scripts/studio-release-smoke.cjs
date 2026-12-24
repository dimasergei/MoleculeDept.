#!/usr/bin/env node
'use strict';

// Anonymous GETs only. Do not create preview links, follow authentication
// redirects, submit work, contact provider APIs, or print response bodies.
const {createHash}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const http=require('node:http');
const production='https://www.moleculedept.com';
const page='/admin-studio.html';
const manifestName='studio-assets-manifest.json';
function ensure(cond,code){
  if(!cond)throw Object.assign(Error(code),{smoke:code});
}
function checkOrigin(origin){
  ensure(typeof origin==='string'&&(
    origin===production||/^https:\/\/pure-[a-z0-9-]{1,58}\.vercel\.app$/.test(origin)||
    /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin)&&Number(origin.split(':').at(-1))<=65535
  ),'INVALID_SMOKE_ORIGIN');
  return origin;
}
const hash=buf=>createHash('sha256').update(buf).digest('hex');
const directive=(r,key)=>(r.headers.get('cache-control')||'').toLowerCase().split(',').map(s=>s.trim()).includes(key);
async function read(r,n) {
  const chunks=[];let bytes=0;
  ensure(r.body&&!(Number(r.headers.get('content-length'))>n),'INVALID_RESPONSE_LENGTH');
  for await(const chunk of r.body){
    bytes+=chunk.length;
    ensure(bytes<=n,'RESPONSE_TOO_LARGE');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function verify({origin,expected,baseline=false,fetchImpl=fetch}){
  checkOrigin(origin);
  ensure(baseline?expected==null:expected?.version===1&&expected.assets,'MANIFEST_REQUIRED');
  async function get(resource){
    try{
      return await fetchImpl(origin+resource,{method:'GET',credentials:'omit',redirect:'error',
        headers:{'cache-control':'no-cache'},signal:AbortSignal.timeout(20000)});
    }catch{ensure(false,'REQUEST_FAILED');}
  }
  const html=await get(page);
  ensure(html.status===200&&/^text\/html\b/i.test(html.headers.get('content-type')),'STUDIO_HTML_UNAVAILABLE');
  ensure(directive(html,'must-revalidate')&&directive(html,'max-age=0'),'HTML_CACHE_POLICY');
  const text=(await read(html,524288)).toString();
  for(const id of ['st-app','st-model-open','st-composer','st-dialog'])
    ensure(text.includes('id="'+id+'"'),'STUDIO_SHELL_MISSING');
  const result={origin,check:baseline?'baseline':'release',assets:{},signed_out:{}};
  for(const extension of ['css','js']){
    const urls=[...text.matchAll(/(?:src|href)="\/(admin-studio-core\.([a-f0-9]{16})\.(css|js))"/g)].filter(m=>m[3]===extension);
    ensure(urls.length===1,'INVALID_STUDIO_ASSET_COUNT');
    const [,file,short]=urls[0];
    const asset=await get('/'+file);
    const mime=(asset.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
    ensure(asset.status===200&&(extension==='css'?mime==='text/css':['text/javascript','application/javascript'].includes(mime)),'BAD_ASSET_RESPONSE');
    ensure(directive(asset,'immutable')&&directive(asset,'max-age=31536000'),'ASSET_CACHE_POLICY');
    const content=await read(asset,4194304);
    const sha256=hash(content);
    ensure(sha256.startsWith(short),'BAD_ASSET_HASH');
    if(!baseline){
      const record=expected.assets[extension];
      ensure(record?.file===file&&record.sha256===sha256&&record.bytes===content.length,'WRONG_RELEASE');
      if(extension==='js')for(const name of ['routes','registry','infrastructure','library','workflows','specialists','knowledge','research',
        'capabilities','data','mesh','files','openapi','activity','confirmation','ollama','local-work','runs','voice'])
        ensure(content.includes('/* admin-studio-'+name+'.js */'),'MISSING_WORKER_MODULE');
    }
    result.assets[extension]={file,bytes:content.length,sha256};
  }
  const protectedReads=['status','compute_overview','compute_models','compute_usage','model_discovery','gpu_quote','hosted_quote',
    'workflow_catalog','knowledge_library','research_list','compute_worker'];
  for(const action of protectedReads){
    const res=await get('/api/customer-config?studio='+action);
    ensure(res.status===401&&directive(res,'private')&&directive(res,'no-store')&&
      /^application\/json\b/i.test(res.headers.get('content-type')),'PRIVATE_API_GATE');
    let data;
    try{data=JSON.parse((await read(res,4096)).toString());}catch{ensure(false,'INVALID_DENIAL');}
    const worker=action==='compute_worker';
    ensure(data&&typeof data.code==='string'&&Object.keys(data).every(k=>['error','code','retryable'].includes(k))&&
      ['ACCESS_DENIED','SESSION_REQUIRED',...(worker?['WORKER_AUTH_REQUIRED']:[])].includes(data.code),'UNEXPECTED_DENIAL');
    if(worker&&!baseline)ensure(data.code==='WORKER_AUTH_REQUIRED','WORKER_BROKER_MISSING');
    result.signed_out[action]={status:res.status,code:data.code};
  }
  return result;
}
async function local(root,expected){
  const api=require('../api/customer-config');
  const headers=require('../vercel.json').headers;
  const publicFiles=new Map([[page,'text/html']]);
  for(const ext of ['css','js']){
    const file=expected.assets[ext].file;
    ensure(/^admin-studio-core\.[a-f0-9]{16}\.(css|js)$/.test(file),'BAD_MANIFEST_NAME');
    publicFiles.set('/'+file,ext==='js'?'text/javascript':'text/css');
  }
  const server=http.createServer(async(req,res)=>{
    try{
      ensure(req.method==='GET'&&!req.headers.cookie&&!req.headers.authorization,'INVALID_LOCAL_REQUEST');
      if(req.url.startsWith('/api/customer-config?studio=')){
        res.status=n=>{res.statusCode=n;return res;};
        res.json=value=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(value));};
        return await api(req,res);
      }
      const type=publicFiles.get(req.url);
      ensure(type,'BAD_PATH');
      const rules=headers.find(h=>req.url===page?h.source===page:h.source.startsWith('/admin-studio-core.'));
      for(const {key,value} of rules.headers)res.setHeader(key,value);
      res.setHeader('Content-Type',type);
      res.end(await fs.readFile(path.join(root,req.url.slice(1))));
    }catch{res.statusCode=500;res.end();}
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  try{return await verify({origin:'http://127.0.0.1:'+server.address().port,expected});}
  finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
async function main(args){
  const [mode,target,root='public-build']=args;
  if(mode==='--baseline'&&args.length===1)return verify({origin:production,baseline:true});
  ensure(mode==='--local'&&args.length<=2||mode==='--release'&&[2,3].includes(args.length),'USAGE');
  const output=mode==='--local'?target||root:root;
  const expected=JSON.parse(await fs.readFile(path.join(output,manifestName),'utf8'));
  return mode==='--local'?local(output,expected):verify({origin:target,expected});
}
if(require.main===module)main(process.argv.slice(2)).then(value=>console.log(JSON.stringify(value))).catch(e=>{
  console.error(e.smoke||'RELEASE_CHECK_FAILED');
  if(e.smoke==='USAGE')console.error('Use --local [public-build], --baseline or --release ORIGIN [public-build].');
  process.exitCode=1;
});
module.exports={verify,checkOrigin,local};
