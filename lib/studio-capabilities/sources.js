'use strict';

// This transport has no account key support. Do not forward any of Studio's
// headers, the chat text, search cookies or a model-supplied URL.
const {bytes}=require('../studio-response-limit');
const {problem}=require('../studio-network');
const {SECRET}=require('../studio-compute/payload');
const {privateData}=require('../studio-knowledge/extract');
const {hash}=require('../studio-compute/protocol');
const sources=Object.freeze(['github','huggingface','pypi','npm','mcp']);
const hosts=new Set(['api.github.com','huggingface.co','pypi.org','registry.npmjs.org',
  'registry.modelcontextprotocol.io','files.pythonhosted.org','api.osv.dev']);
const terms=Object.freeze({
  creative:'image processing',comfyui:'ComfyUI custom nodes',speech:'speech recognition',
  agents:'agent framework',models:'open weights',browser:'browser automation',research:'research data',
  data:'data processing',mcp:'MCP server',api:'OpenAPI',training:'LoRA training',developer:'software testing'
});
const pkg=/^[a-z0-9](?:[a-z0-9._-]{0,94}[a-z0-9])?$/;
const repo=/^[\w-][\w.-]{0,95}\/[\w-][\w.-]{0,95}$/;
const rev=/^[a-f0-9]{40}$/;
const version=/^\d+(?:\.\d+){1,3}(?:[a-z][a-z0-9.-]{0,18})?$/;
const clean=(value,n=220)=>typeof value==='string'&&!SECRET.test(value)?
  value.replace(/[\x00-\x1f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g,' ').replace(/\s+/g,' ').trim().slice(0,n):'';
const license=value=>typeof value==='string'&&!SECRET.test(value)&&/^[\w.+-]{1,64}$/.test(value)&&!['UNKNOWN','NOASSERTION','other','unknown'].includes(value)?value:null;
const validate=(value,message='Review the public source and version.')=>{
  if(!value)throw problem('INVALID_CAPABILITY',message);
};

async function request(url,{fetchImpl=fetch,signal}={},options={}) {
  const u=new URL(url);
  validate(u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&!u.hash&&hosts.has(u.hostname));
  const stop=AbortSignal.timeout(10000);
  const json=options.json;
  validate(!json||u.href==='https://api.osv.dev/v1/query');
  const res=await fetchImpl(u.href,{redirect:'error',credentials:'omit',cache:'no-store',
    signal:signal?AbortSignal.any([signal,stop]):stop,
    headers:{'User-Agent':'PURE-Studio-Registry/1.0',Accept:options.accept||'application/json',
      ...(json?{'Content-Type':'application/json'}:{})},
    ...(json?{method:'POST',body:JSON.stringify(json)}:{})});
  if(!res.ok){await res.body?.cancel();throw problem('SOURCE_UNAVAILABLE','The public registry did not provide this item.',502);}
  const data=await bytes(res,options.limit||2097152);
  return options.raw?data:JSON.parse(data.toString('utf8'));
}
const link=(base,params)=>base+'?'+new URLSearchParams(params);
function hfLicense(row) {
  const values=(Array.isArray(row.tags)?row.tags:[]).filter(t=>typeof t==='string'&&t.startsWith('license:'));
  return values.length===1?license(values[0].slice(8)):license(row.cardData?.license);
}
const publicModel=r=>typeof r?.id==='string'&&repo.test(r.id)&&typeof r.sha==='string'&&rev.test(r.sha)&&r.private===false&&r.gated===false&&!r.disabled;
async function searchOne(source,q,deps) {
  if(source==='github') {
    const rows=await request(link('https://api.github.com/search/repositories',{q:q+' archived:false fork:false',sort:'stars',per_page:8}),deps);
    return rows.items.filter(r=>repo.test(r?.full_name||'')&&!r.disabled&&!r.archived&&r.private===false)
      .map(r=>({id:r.full_name,description:r.description,url:'https://github.com/'+r.full_name,license:r.license?.spdx_id}));
  }
  if(source==='huggingface') {
    const rows=await request(link('https://huggingface.co/api/models',{search:q,sort:'downloads',direction:-1,limit:10,full:true}),deps);
    return rows.filter(publicModel).map(r=>({id:r.id,revision:r.sha,description:r.pipeline_tag,
      url:'https://huggingface.co/'+r.id+'/tree/'+r.sha,license:hfLicense(r)}));
  }
  if(source==='mcp') {
    const rows=await request(link('https://registry.modelcontextprotocol.io/v0.1/servers',{search:q,limit:10}),deps);
    return rows.servers.map(r=>r.server).filter(s=>repo.test(s?.name||'')).map(s=>({id:s.name,
      description:s.description,version:s.version,url:'https://registry.modelcontextprotocol.io/v0.1/servers/'+
        encodeURIComponent(s.name)+'/versions/latest'}));
  }
  if(source==='npm') {
    const rows=await request(link('https://registry.npmjs.org/-/v1/search',{text:q,size:10}),deps);
    return rows.objects.map(r=>r.package).filter(r=>pkg.test(r?.name||'')).map(r=>({id:r.name,version:r.version,
      url:'https://www.npmjs.com/package/'+r.name,description:r.description,license:r.license}));
  }
  // PyPI has an exact-name JSON API. Do not scrape its search page.
  if(!pkg.test(q))return [];
  const info=(await request('https://pypi.org/pypi/'+q+'/json',deps)).info;
  return [{id:q,version:info.version,description:info.summary,license:info.license,url:'https://pypi.org/project/'+q+'/'}];
}
async function search({query,category,source},deps) {
  validate(!category||Object.hasOwn(terms,category));
  const q=query||terms[category];
  validate(typeof q==='string'&&/^[a-z0-9][a-z0-9 +._-]{1,74}$/i.test(q)&&!privateData(q),
    'Use a short public search term without account details.');
  validate(!source||sources.includes(source));
  const results=await Promise.all((source?[source]:sources).map(async name=>{
    if(name==='pypi'&&!pkg.test(q))return {source:name,status:'exact_name_required',items:[]};
    try {
      const rows=await searchOne(name,q,deps);
      const items=rows.slice(0,8).filter(row=>typeof row.id==='string'&&!privateData(row.id)).map(row=>({
        id:row.id,source:name,link:row.url,version:clean(row.version,64)||null,revision:row.revision||null,
        license:license(row.license),description:clean(row.description),state:'catalogue',trusted:false
      }));
      return {source:name,status:'checked',items};
    }catch{return {source:name,status:'unavailable',items:[]};}
  }));
  return {results,category:category||null,query:q,untrusted:true};
}

async function inspectSource({source,id,revision},deps,preferred=[]) {
  validate(['github','huggingface','mcp'].includes(source)&&typeof id==='string'&&repo.test(id)&&!privateData(id));
  if(source==='github') {
    const base='https://api.github.com/repos/'+id;
    const data=await request(base,deps);
    validate(data.full_name===id&&data.private===false&&!data.disabled&&!data.archived&&typeof data.default_branch==='string'&&data.default_branch.length<=255&&!/^\.{1,2}$/.test(data.default_branch));
    const commit=await request(base+'/commits/'+encodeURIComponent(data.default_branch),deps);
    validate(typeof commit.sha==='string'&&rev.test(commit.sha));
    const doc=await request(link(base+'/readme',{ref:commit.sha}),deps,{raw:true,accept:'application/vnd.github.raw+json',limit:524288});
    const tree=await request(base+'/git/trees/'+commit.sha,deps);
    const files=tree.tree.filter(f=>f.type==='blob'&&/^(?:package(?:-lock)?\.json|pyproject\.toml|requirements\.txt|Dockerfile|LICENSE(?:\.md)?|openapi\.(json|yaml))$/i.test(f.path));
    return {source,id,revision:commit.sha,license:license(data.license?.spdx_id),state:'review_required',untrusted:true,
      documentation:clean(doc.toString('utf8'),1200),document_sha256:hash(doc),
      manifests:files.slice(0,16).map(f=>({file:f.path,blob:clean(f.sha,40)})),link:'https://github.com/'+id+'/tree/'+commit.sha,
      integration:'Review dependencies, built images, node permissions and the pinned source before binding a container or MCP server.'};
  }
  if(source==='huggingface') {
    validate(typeof revision==='string'&&rev.test(revision));
    const data=await request(link('https://huggingface.co/api/models/'+id+'/revision/'+revision,{blobs:true}),deps);
    validate(publicModel(data)&&data.sha===revision&&data.id===id);
    const files=data.siblings.filter(f=>typeof f?.rfilename==='string'&&!SECRET.test(f.rfilename)&&
      /^(?:[\w-][\w.-]{0,95}\/){0,4}[\w-][\w.-]{0,150}\.(?:gguf|safetensors)$/.test(f.rfilename)&&typeof f.lfs?.sha256==='string'&&
      /^[0-9a-f]{64}$/.test(f.lfs?.sha256||'')&&f.size===f.lfs.size&&Number.isSafeInteger(f.size)&&f.size>0);
    // Keep reviewed paths visible in a large model repository. Only the
    // public repository and revision go to the registry. The preferred
    // names are matched locally, never treated as download destinations.
    const names=new Set(preferred);
    files.sort((a,b)=>Number(names.has(b.rfilename))-Number(names.has(a.rfilename)));
    const card=await request('https://huggingface.co/'+id+'/raw/'+revision+'/README.md',deps,{raw:true,limit:524288});
    return {source,id,revision,license:hfLicense(data),state:'review_required',untrusted:true,task:clean(data.pipeline_tag,64),
      documentation:clean(card.toString('utf8'),1200),document_sha256:hash(card),link:'https://huggingface.co/'+id+'/tree/'+revision,
      weights:files.slice(0,25).map(f=>({repository:id,revision,file:f.rfilename,size:f.size,sha256:f.lfs.sha256})),
      integration:'Check the model card, license, full dependency set, disk, memory and hardware before approving a cache profile.'};
  }
  const url='https://registry.modelcontextprotocol.io/v0.1/servers/'+encodeURIComponent(id)+'/versions/latest';
  const {server}=await request(url,deps);
  validate(server?.name===id);
  return {source,id,version:clean(server.version,64),state:'review_required',untrusted:true,documentation:clean(server.description,500),
    link:url,transports:[...new Set((server.remotes||[]).map(r=>r.type).filter(k=>['streamable-http','sse'].includes(k)))],
    integration:'Use Plugins to authorize the reviewed server. Discovery never grants permissions.'};
}
module.exports={search,inspectSource,terms,sources,request,license,clean,pkg,version,validate};
