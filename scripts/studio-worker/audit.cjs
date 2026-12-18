'use strict';

// Offline by default. The opt-in public OSV lookup sends only dependency
// names, release numbers and two source revisions. No worker config is read.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {bytes}=require('../../lib/studio-response-limit');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
const sha=value=>createHash('sha256').update(value).digest('hex');
function check(ok){if(!ok)throw Error('Incomplete Studio dependency review.');}
function inventory(){
  const seen=new Map(),pins=[];
  function add(component,query){
    const key=JSON.stringify(query);
    if(!seen.has(key))seen.set(key,{query,components:[]});
    const row=seen.get(key);
    if(!row.components.includes(component))row.components.push(component);
  }
  function file(component,name,url,hash){
    check(/^[a-f0-9]{64}$/.test(hash)&&new URL(url).protocol==='https:'&&name&&!name.includes('/'));
    pins.push({component,name,sha256:hash});
    if(!name.endsWith('.whl'))return;
    const [pkg,release]=name.split('-');
    check(/^[\w.]+$/.test(pkg)&&/^[a-z0-9.]+(?:\+[a-z0-9.]+)?$/i.test(release));
    // The public release covers local wheel variants such as +cpu and +cu129.
    add(component,{package:{name:pkg.toLowerCase().replace(/[._]+/g,'-'),ecosystem:'PyPI'},version:release.split('+')[0]});
  }
  for(const component of ['media','vision','voice','sound'])
    for(const [name,url,hash] of JSON.parse(read(component+'/pins.json')))file(component,name,url,hash);
  for(const component of ['comfy','cpu','cu129','queue','gguf-cpu','gguf-cu128']){
    for(const row of read('gateway/'+component+'.lock').trim().split('\n')){
      const [hash,url,...extra]=row.split(' ');
      check(!extra.length);
      file(component,decodeURIComponent(new URL(url).pathname.split('/').pop()),url,hash);
    }
  }
  const comfy=read('gateway/vendor.py').match(/Comfy-Org\/ComfyUI\/tar.gz\/([0-9a-f]{40})"/);
  check(comfy);
  add('comfy',{commit:comfy[1]});
  const llama={'b13304':'2dbf557c41a1969a54e1118c9db61c1617ad84b1'};
  for(const component of ['gguf-cpu','gguf-cu128']){
    const tag=read('gateway/'+component+'.lock').match(/llama\.cpp\/releases\/download\/(b\d+)\//);
    check(tag&&llama[tag[1]]);
    add(component,{commit:llama[tag[1]]});
  }
  for(const component of ['storage','browser','raster']){
    const lock=JSON.parse(read(component==='raster'?'../../package-lock.json':component+'/package-lock.json')).packages;
    // npm may hoist the exact platform pins when the storefront and Studio
    // share a sharp release. Resolve from the alias first, then the root.
    const keys=component==='raster'?['node_modules/studio-sharp',...['@img/colour','detect-libc','semver',
      '@img/sharp-linux-x64','@img/sharp-libvips-linux-x64'].map(name=>{
        const nested='node_modules/studio-sharp/node_modules/'+name;
        const key=Object.hasOwn(lock,nested)?nested:'node_modules/'+name;
        check(lock[key] && (!name.startsWith('@img/sharp-') ||
          lock[key].version===lock['node_modules/studio-sharp']?.optionalDependencies?.[name]));
        return key;
      })]:Object.keys(lock).filter(Boolean);
    for(const key of keys){
      const item=lock[key],name=item?.name||key.split('node_modules/').pop();
      check(/^(@[\w.-]+\/)?[\w.-]+$/.test(name)&&/^[\d][a-zA-Z0-9.+-]*$/.test(item.version)&&
        item.resolved.startsWith('https://registry.npmjs.org/')&&/^sha512-[a-zA-Z0-9+/=]+$/.test(item.integrity));
      pins.push({component,name,version:item.version,integrity:item.integrity});
      add(component,{package:{name,ecosystem:'npm'},version:item.version});
    }
  }
  return {schema:1,lock_sha256:sha(JSON.stringify(pins)),pins,entries:[...seen.values()]};
}
async function scan(list,fetchImpl=fetch){
  const alerts=[];
  for(let i=0;i<list.entries.length;i+=50){
    const group=list.entries.slice(i,i+50);
    const response=await fetchImpl('https://api.osv.dev/v1/querybatch',{method:'POST',redirect:'error',
      signal:AbortSignal.timeout(30000),headers:{'Content-Type':'application/json','Accept':'application/json'},
      body:JSON.stringify({queries:group.map(item=>item.query)})});
    check(response.status===200);
    const {results}=JSON.parse((await bytes(response,2*1024*1024)).toString('utf8'));
    check(Array.isArray(results)&&results.length===group.length);
    for(const [j,row] of results.entries()){
      check(row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).every(k=>k==='vulns')&&
        (row.vulns===undefined||Array.isArray(row.vulns)));
      const ids=(row.vulns||[]).map(x=>x.id);
      check(ids.every(id=>typeof id==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{1,127}$/.test(id)));
      if(ids.length)alerts.push({...group[j],ids});
    }
  }
  return {source:'https://api.osv.dev/v1/querybatch',checked_at:new Date().toISOString(),lock_sha256:list.lock_sha256,
    checked:list.entries.length,alerts};
}
async function main(args){
  const list=inventory();
  if(!args.length)return list;
  check(args.length===1&&args[0]==='--osv');
  const report=await scan(list);
  if(report.alerts.length)process.exitCode=1;
  return report;
}
if(require.main===module)main(process.argv.slice(2)).then(data=>console.log(JSON.stringify(data,null,2))).catch(()=>{
  console.error('Review incomplete. Verify locks and OSV availability. Use no flags for the offline inventory.');
  process.exitCode=2;
});
module.exports={inventory,scan};
