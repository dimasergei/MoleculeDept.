'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const geometry=require('../scripts/studio-worker/mesh/geometry.cjs');
const {profiles}=require('../scripts/studio-worker/mesh/pack.cjs');
const {classify}=require('../lib/studio-compute/registry');
const {parse,accepts,model}=require('../lib/studio-compute/mesh');
const {inspect}=require('../lib/studio-compute/glb');
const {validate}=require('../lib/studio-compute/artifacts');
const {fixture,server}=require('./helpers/studio-worker.cjs');
const mime='model/gltf-binary';
const image=process.env.STUDIO_MESH_IMAGE;
async function letters(){
  const svg=Buffer.from('<svg width="200" height="100" xmlns="http://www.w3.org/2000/svg">'+
    '<rect width="200" height="100" fill="white"/><path d="M25 75 L100 20 L175 75Z"/></svg>');
  return require('sharp')(svg).png().toBuffer();
}
test('bounded procedural model distinguishes 3D solid dimensions, image relief and unsupported shapes',()=>{
  assert.equal(classify('Create a teal 3D vase'),'text-to-3d');
  assert.equal(classify('Turn this into a 3D relief',{mime:'image/png'}),'image-to-3d');
  assert.equal(classify('{"shape":"sphere"}'),'text-to-3d');
  assert.deepEqual(parse('{"shape":"box","width_mm":45,"height_mm":80,"depth_mm":30,"color":"#ef8964"}'),
    {shape:'box',width:0.045,height:0.08,depth:0.03,color:'#ef8964',invert:false});
  for(const input of ['3D cottage','box with a cylinder','vase 25 mm','{"shape":"box","width_mm":0}',
    '{"shape":"bottle","depth_mm":999999}', '{"shape":"box","mount":"x"}','{"shape":"torus","shape":"vase"}',
    '{"shape":"box","color":"url(here)"}','{"shape":"__proto__"}'])
    assert.equal(parse(input),null);
  const p={model:{id:model},task:'image-to-3d'};
  assert.equal(accepts(p,{mime:'image/webp',bytes:100},'height map'),true);
  assert.equal(accepts(p,{mime:'application/pdf'},'height map'),false);
});
if(image)test('signed Work creates self-contained solid and embossed GLBs with no hosted inference or access to ambient data',async t=>{
  const f=await fixture(t,{worker:'geometry',server,...profiles(image,true)},{telemetry:m=>t.diagnostic(JSON.stringify(m))});
  const perform=async(text,task,file)=>{
    const pending=await f.start(text,{file,auto:'local'});
    assert.equal(pending.pending.route.operation,task);
    const {job,run,output}=await pending.execute();
    assert.equal(run.status,'completed',JSON.stringify(job));
    assert.equal(run.spent_usd,0);assert.equal(run.model_calls,0);
    const bytes=[...f.storage.objects.values()].at(-1);
    assert.equal(bytes.length,job.metrics.uploaded_bytes);
    assert.equal(job.artifact_ids.length,1);
    const data=inspect(bytes);
    assert.ok(output.includes(String(data.triangles)));
    t.diagnostic(JSON.stringify({task,...data,bytes:bytes.length,ms:job.metrics.runtime_ms}));
  };
  await perform('Create a teal 3D vase','text-to-3d');
  await perform('Make a 3D relief','image-to-3d',await f.attachment('input.png','image/png',await letters()));
});

function topology({points,faces}){
  const edges=new Map();
  let volume=0;
  const vertex=i=>points[i].join(',');
  for(const [a,b,c] of faces){
    for(const [u,v] of [[a,b],[b,c],[c,a]]){
      const p=vertex(u),q=vertex(v),key=[p,q].sort().join(':');
      const existing=edges.get(key)||[];
      existing.push(p<q?1:-1);edges.set(key,existing);
    }
    const [x,y,z]=points[a],[r,s,u]=points[b],[l,m,n]=points[c];
    volume+=x*(s*n-u*m)+y*(u*l-r*n)+z*(r*m-s*l);
  }
  assert.ok(volume/6>0,'Expected outward winding and positive volume');
  for(const pair of edges.values()){
    assert.equal(pair.length,2,'Expected each edge to be shared');
    assert.equal(pair[0]+pair[1],0,'Expected consistent winding');
  }
}
test('every mesh recipe is closed, consistently oriented, non-degenerate and loads as a GLB',async t=>{
  const png=await letters();
  for(const shape of ['vase','sphere','torus','cylinder','bottle','box','relief']){
    const params=parse(JSON.stringify({shape}));
    const mesh=shape==='box'?geometry.box(params):shape==='relief'?await geometry.relief(params,png,'image/png'):geometry.surface(params);
    topology(mesh);
    const bytes=await geometry.build(params,png,'image/png');
    assert.equal(inspect(bytes).triangles,mesh.faces.length);
    await validate(bytes,mime);
    if(process.env.STUDIO_GLTF_TEST==='1'){
      const report=await require('gltf-validator').validateBytes(new Uint8Array(bytes));
      assert.equal(report.issues.numErrors,0);
      assert.equal(report.issues.numWarnings,0);
      t.diagnostic(JSON.stringify({shape,triangles:report.info.totalTriangleCount,errors:0,warnings:0}));
    }
  }
});
test('GLB validation rejects corrupt payloads, external resources, scene cycles, bad indices and invalid floats',async()=>{
  const data=await geometry.build(parse('Make a 3D box'));
  const size=data.readUInt32LE(12),base=28+size;
  const json=()=>JSON.parse(data.subarray(20,20+size).toString());
  const changed=fn=>{
    const doc=json();
    fn(doc);
    const encoded=Buffer.from(JSON.stringify(doc));
    const padded=Buffer.alloc(Math.ceil(encoded.length/4)*4,32);
    encoded.copy(padded);
    const updated=Buffer.concat([data.subarray(0,20),padded,data.subarray(20+size)]);
    updated.writeUInt32LE(updated.length,8);updated.writeUInt32LE(padded.length,12);
    return updated;
  };
  for(const fn of [
    doc=>doc.buffers[0].uri='https://external.fixture.com/a.bin',
    doc=>doc.images=[{uri:'file:///tmp/file'}],
    doc=>doc.accessors[0].count=Number.MAX_SAFE_INTEGER,
    doc=>doc.accessors[1].componentType=5122,
    doc=>doc.accessors[0].min[0]=-999,
    doc=>doc.nodes[0].children=[0],
    doc=>doc.scenes[0].nodes=[],
    doc=>doc.meshes[0].primitives[0].indices=900,
    doc=>doc.bufferViews[2].byteOffset+=4
  ])await assert.rejects(validate(changed(fn),mime),{code:'INVALID_ARTIFACT'});
  for(const fn of [
    b=>b.writeFloatLE(NaN,base),
    b=>b.writeUInt16LE(65535,base+json().bufferViews[2].byteOffset),
    b=>b.fill(0,base+json().bufferViews[2].byteOffset),
    b=>b.writeUInt32LE(0xffffffff,12),
    b=>b.writeUInt32LE(48,8)
  ]){
    const bytes=Buffer.from(data);
    fn(bytes);
    await assert.rejects(validate(bytes,mime),{code:'INVALID_ARTIFACT'});
  }
});
