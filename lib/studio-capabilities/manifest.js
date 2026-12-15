'use strict';

// A manifest can describe a pure, offline, single-argument adapter, never a
// command. The caller supplies a synthetic example and an expected text result.
const {createHash}=require('node:crypto');
const {request,pkg,version,license,validate,clean}=require('./sources');
const {digest}=require('../studio-compute/profiles');
const {SECRET}=require('../studio-compute/payload');
const licenses=new Set(['MIT','ISC','Apache-2.0','BSD-2-Clause','BSD-3-Clause','0BSD','CC0-1.0','Unlicense']);
const maxBytes=1024*1024;
const sampleText=s=>typeof s==='string'&&s.length>0&&s.length<=500&&!/[\x00-\x1f\x7f@]/.test(s)&&!SECRET.test(s);
const key=(source,id)=>source+':'+id;
function identity(source,id,release) {
  validate(['pypi','npm'].includes(source)&&typeof id==='string'&&pkg.test(id)&&
    typeof release==='string'&&version.test(release)&&!require('../studio-knowledge/extract').privateData(id));
}
function className(name) {return typeof name==='string'&&/^[A-Za-z][A-Za-z0-9_]{0,62}$/.test(name)&&
  !['__proto__','constructor','prototype','eval','exec'].includes(name);}
function adapter(source,id,entry) {
  if(source==='pypi'){
    const parts=entry.split(':');
    const [module,method]=parts.length===2?parts:[id.replaceAll('-','_'),entry];
    validate(className(method)&&module.split('.').length<=4&&module.split('.').every(className),
      'Choose a public Python function, for example inflection:underscore.');
    return {runtime:'python',module,method,interface:'text-to-text'};
  }
  validate(className(entry||'default'),'Choose a single named function or default export.');
  return {runtime:'node',method:entry||'default',interface:'text-to-text'};
}

async function advisories({source,id,version:release},deps) {
  identity(source,id,release);
  const data=await request('https://api.osv.dev/v1/query',deps,{json:{
    package:{name:id,ecosystem:source==='pypi'?'PyPI':'npm'},version:release
  }});
  validate(data&&typeof data==='object'&&!Array.isArray(data)&&Object.keys(data).every(k=>k==='vulns')&&
    (!Object.hasOwn(data,'vulns')||Array.isArray(data.vulns)),'Could not verify the vulnerability report.');
  return (data.vulns||[]).slice(0,30).map(item=>clean(item.id,80)||'Unresolved advisory');
}

async function inspectPackage({source,id,version:release},deps) {
  identity(source,id,release);
  const py=source==='pypi';
  const link=py?'https://pypi.org/project/'+id+'/'+release+'/':'https://www.npmjs.com/package/'+id+'/v/'+release;
  const url=py?'https://pypi.org/pypi/'+id+'/'+release+'/json':'https://registry.npmjs.org/'+id+'/'+release;
  const [data,alerts]=await Promise.all([request(url,deps),advisories({source,id,version:release},deps)]);
  const meta=py?data.info:data;
  validate(meta?.version===release&&typeof meta.name==='string'&&(py?
    meta.name.toLowerCase().replace(/[-_.]+/g,'-')===id.replace(/[-_.]+/g,'-'):meta.name===id));
  const spdx=license(meta.license_expression||meta.license);
  const dependencies=py?meta.requires_dist||[]:[...Object.keys(meta.dependencies||{}),...Object.keys(meta.peerDependencies||{}),
    ...Object.keys(meta.optionalDependencies||{}),...(meta.bundleDependencies||[])];
  const blocked=[];
  if(!licenses.has(spdx))blocked.push('License requires further review.');
  if(!Array.isArray(dependencies)||dependencies.length)blocked.push('Requires a separately reviewed dependency set.');
  if(alerts.length)blocked.push('Resolve the published advisories before testing.');
  let archive=null;
  if(py){
    const f=data.urls?.find(item=>item.packagetype==='bdist_wheel'&&!item.yanked&&
      /^[A-Za-z0-9_.+-]+-(?:py2\.)?py3-none-any\.whl$/.test(item.filename));
    if(f&&Number.isInteger(f.size)&&f.size>0&&f.size<=maxBytes)archive={url:f.url,algorithm:'sha256',
      checksum:f.digests?.sha256,max_bytes:f.size};
  }else{
    const d=data.dist;
    const scripts=Object.keys(meta.scripts||{});
    if(scripts.some(k=>/install|prepare|prepublish|prepack/.test(k))||meta.gypfile||meta.bin||meta.type==='module'||
       meta.main&&!/^(?:\.\/)?[a-zA-Z0-9_./-]+\.(?:c?js)$/.test(meta.main))blocked.push('Requires a reviewed Node image or lifecycle scripts.');
    if(d?.integrity?.startsWith('sha512-')&&Number.isSafeInteger(d.unpackedSize)&&d.unpackedSize>0&&d.unpackedSize<=maxBytes-8192) {
      const binary=Buffer.from(d.integrity.slice(7),'base64');
      if(binary.length===64&&'sha512-'+binary.toString('base64')===d.integrity)
        archive={url:d.tarball,algorithm:'sha512',checksum:binary.toString('hex'),max_bytes:d.unpackedSize+8192};
    }
  }
  if(!archive)blocked.push('No compatible small, platform-independent archive was verified.');
  if(archive)verifyArchive(source,id,release,archive);
  const doc=clean(meta.description,1000);
  return {source,id,version:release,description:clean(py?meta.summary:meta.description),documentation:doc,license:spdx,link,
    archive,alerts,dependencies:Array.isArray(dependencies)?dependencies.slice(0,20).map(d=>clean(d,120)):[],
    runtime:clean(py?meta.requires_python:meta.engines?.node,120)||null,blocked,untrusted:true,
    state:blocked.length?'review_required':'candidate'};
}

function verifyArchive(source,id,release,archive) {
  validate(archive&&Number.isSafeInteger(archive.max_bytes)&&archive.max_bytes>0&&archive.max_bytes<=maxBytes&&typeof archive.url==='string');
  if(source==='pypi') {
    validate(archive.algorithm==='sha256'&&/^[0-9a-f]{64}$/.test(archive.checksum)&&
      /^https:\/\/files\.pythonhosted\.org\/packages\/[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9]{40,80}\/[A-Za-z0-9_.+-]{1,200}\.whl$/.test(archive.url));
  } else validate(archive.algorithm==='sha512'&&/^[0-9a-f]{128}$/.test(archive.checksum)&&
    archive.url==='https://registry.npmjs.org/'+id+'/-/'+id+'-'+release+'.tgz');
}
function check(plan) {
  validate(plan?.schema===1&&plan.category==='data'&&plan.cost==='local'&&plan.permission==='offline-only'&&
    plan.dependencies?.length===0&&licenses.has(plan.license)&&sampleText(plan.example?.input)&&sampleText(plan.example?.expected));
  identity(plan.source,plan.id,plan.version);
  verifyArchive(plan.source,plan.id,plan.version,plan.archive);
  const a=plan.adapter;
  const rebuilt=adapter(plan.source,plan.id,plan.source==='pypi'?a.module+':'+a.method:a.method);
  validate(digest(a)===digest(rebuilt)&&plan.key===key(plan.source,plan.id)+':'+[a.module,a.method].filter(Boolean).join('.')&&
    !SECRET.test(JSON.stringify(plan))&&Buffer.byteLength(JSON.stringify(plan))<6144);
  return plan;
}
async function generate({source,id,version,entry='',sample,expected},deps) {
  validate(typeof entry==='string'&&entry.length<=160&&sampleText(sample)&&sampleText(expected),
    'Supply a public function and a short synthetic input with its expected text result.');
  const pkg=await inspectPackage({source,id,version},deps);
  validate(pkg.state==='candidate',pkg.blocked.join(' '));
  const spec=adapter(source,id,entry);
  const plan=check({schema:1,category:'data',key:key(source,id)+':'+[spec.module,spec.method].filter(Boolean).join('.'),
    source,id,version,description:pkg.description,license:pkg.license,link:pkg.link,archive:pkg.archive,adapter:spec,
    model:null,dependencies:[],permission:'offline-only',hardware:{cpu:0.5,memory_mb:256},cost:'local',
    example:{input:sample,expected}});
  return {plan,digest:digest(plan),steps:['Verify package identity and advisories','Inspect the pinned archive in isolation',
    'Generate a text adapter','Check the supplied example twice in fresh containers','Register a passing version for owner activation']};
}
async function download(plan,deps) {
  check(plan);
  const {url,algorithm,checksum,max_bytes}=plan.archive;
  const data=await request(url,deps,{raw:true,accept:'application/octet-stream',limit:max_bytes});
  validate(data.length>0&&createHash(algorithm).update(data).digest('hex')===checksum&&
    (algorithm!=='sha256'||data.length===max_bytes),'The registry file changed.');
  return data;
}
module.exports={inspectPackage,generate,advisories,check,download,key,adapter};
