'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {build}=require('../scripts/studio-worker/mesh/geometry.cjs');
const {parse}=require('../lib/studio-compute/mesh');
const {inspect}=require('../lib/studio-compute/glb');
const {hash}=require('../lib/studio-compute/protocol');
const scope={window:{},TextDecoder};
vm.runInNewContext(fs.readFileSync(require.resolve('../admin-studio-mesh.js'),'utf8'),scope,{timeout:1000});
const {inspect:preview,renderer}=scope.window.PureStudioModules.mesh;
const storage=bytes=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length);
const visible=data=>data.filter((v,i)=>i%4===3&&v===255).length;

test('all seven Studio meshes produce bounded, shaded views whose measurements match the real GLB',async()=>{
  const picture=await require('studio-sharp')({create:{width:96,height:96,channels:3,background:'#fff'}})
    .composite([{input:Buffer.from('<svg width="96" height="96"><circle cx="48" cy="48" r="28"/></svg>')}]).png().toBuffer();
  for(const shape of ['box','bottle','sphere','cylinder','torus','vase','relief']){
    const config=parse(JSON.stringify({shape,color:'blue',width_mm:86}));
    const file=await build(config,picture,'image/png');
    const model=preview(storage(file));
    const report=inspect(file);
    assert.equal(model.shape,shape);
    assert.equal(model.vertices,report.vertices);
    assert.equal(model.indices.length,report.triangles*3);
    assert.equal(Math.round(model.lengths[0]*1000),86);
    assert.equal(Math.round(model.lengths[1]*1000),Math.round(config.height*1000));
    const w=224,h=184,pixels=new Uint8ClampedArray(w*h*4);
    const paint=renderer(model,w,h);
    assert.equal(paint(pixels,-.5,.6,1),true);
    const v=visible(pixels),first=hash(Buffer.from(pixels));
    assert.ok(v>1500&&v<w*h*.8,shape+' '+v);
    assert.equal(paint(pixels,.1,1.4,1.1),true);
    assert.notEqual(hash(Buffer.from(pixels)),first);
    assert.equal(paint(pixels,-.5,.6,1),true);
    assert.equal(hash(Buffer.from(pixels)),first);
    assert.throws(()=>paint(pixels,0,NaN,1));
    assert.throws(()=>renderer(model,1920,1080));
  }
});

test('the browser preview rejects external references, unsupported layouts and corrupt indices, coordinates and normals',async()=>{
  const file=await build(parse('Make a 3D vase'));
  const count=file.readUInt32LE(12),base=28+count;
  const doc=()=>JSON.parse(file.subarray(20,20+count).toString());
  const n=doc().accessors[0].count;
  for(const mutate of [m=>m.buffers[0].uri='https://example.com/model',m=>m.scenes[0].nodes=[1],
    m=>m.meshes[0].name='<img>',m=>m.accessors[0].min[0]=-13,m=>m.accessors[2].count=2**29,
    m=>m.meshes[0].primitives[0].indices=99,m=>m.nodes[0].scale=[1,2,1],m=>m.materials[0].pbrMetallicRoughness.baseColorFactor[0]=-1]){
    const meta=doc();mutate(meta);
    const encoded=Buffer.from(JSON.stringify(meta));
    const length=Math.ceil(encoded.length/4)*4;
    const copy=Buffer.concat([file.subarray(0,20),encoded,Buffer.alloc(length-encoded.length,32),file.subarray(20+count)]);
    copy.writeUInt32LE(copy.length,8);copy.writeUInt32LE(length,12);
    assert.throws(()=>preview(storage(copy)),/cannot be previewed/);
  }
  for(const change of [b=>b.writeUInt16LE(n,base+24*n),b=>b.writeFloatLE(NaN,base),
    b=>b.writeFloatLE(8,base+12*n),b=>b.writeUInt32LE(0,4)]){
    const copy=Buffer.from(file);change(copy);
    assert.throws(()=>preview(storage(copy)),/cannot be previewed/);
  }
  assert.throws(()=>preview(storage(file.subarray(0,35))),/cannot be previewed/);
});
