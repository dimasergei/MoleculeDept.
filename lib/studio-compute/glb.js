'use strict';

// Studio accepts self-contained GLB 2 triangle scenes. Resolve declared ranges
// before reading a single accessor. Nothing in an asset may initiate a fetch.
function check(ok) {if(!ok)throw Error('Invalid self-contained GLB geometry.');}
const int=(value,max)=>Number.isSafeInteger(value)&&value>=0&&value<=max;
const list=(rows,max)=>Array.isArray(rows)&&rows.length>0&&rows.length<=max;
const numbers=(row,size,max=1e7)=>Array.isArray(row)&&row.length===size&&row.every(v=>Number.isFinite(v)&&Math.abs(v)<=max);
// The first-party v1 generator uses one untransformed mesh in meters. A
// syntactically valid GLB for a different job is still a failed result.
const solidCounts={box:[24,12],bottle:[1666,3328],cylinder:[258,512],sphere:[2242,4480],torus:[2048,4096],vase:[1922,3840]};
function measured(doc,vertices,faces,plan){
  const {shape,color,width,height,depth}=plan;
  const mesh=doc.meshes[0],piece=mesh.primitives[0],pos=doc.accessors[0];
  check(doc.asset.generator==='PURE Studio local geometry'&&doc.scenes.length===1&&
    doc.nodes.length===1&&Object.keys(doc.nodes[0]).length===1&&doc.nodes[0].mesh===0&&
    doc.meshes.length===1&&mesh.name===shape&&mesh.primitives.length===1&&
    piece.attributes.POSITION===0&&piece.attributes.NORMAL===1&&piece.material===0&&piece.indices===2&&
    doc.materials?.length===1&&doc.accessors.length===3&&vertices===pos.count&&doc.accessors[2].count===faces*3&&
    !doc.animations&&!doc.skins&&!piece.targets&&!mesh.weights&&!doc.textures&&!doc.images);
  const pbr=doc.materials[0].pbrMetallicRoughness,rgb=pbr.baseColorFactor;
  check(Object.keys(doc.materials[0]).length===1&&Object.keys(pbr).length===3&&pbr.metallicFactor===.08&&pbr.roughnessFactor===.46&&
    numbers(rgb,4,1)&&rgb[3]===1&&rgb.slice(0,3).every((v,i)=>{
      const srgb=parseInt(color.slice(1+i*2,3+i*2),16)/255;
      return Math.abs(v-(srgb<=.04045?srgb/12.92:((srgb+.055)/1.055)**2.4))<1e-7;
    }));
  const [x,y,z]=pos.max.map((n,i)=>n-pos.min[i]);
  const same=(a,b)=>Math.abs(a-b)<=b*1e-6;
  check(pos.min[1]===0&&pos.min[0]===-pos.max[0]&&pos.min[2]===-pos.max[2]&&same(x,width));
  if(shape==='relief'){
    // The longer side of the sampling grid is 96. The source determines
    // the other side, and luminance determines the peak above the base.
    const short=vertices/(2*96);
    check(int(short,96)&&short>=4&&faces===vertices*2-4&&
      (same(z,width*short/96)||same(z,width*96/short))&&z<=2.000001&&
      y>=height*.119999&&y<=height*1.000001);
  }else{
    const [v,f]=solidCounts[shape];
    check(vertices===v&&faces===f&&same(y,height)&&same(z,depth));
  }
}
function inspect(bytes,expected) {
  check(Buffer.isBuffer(bytes)&&bytes.length>=48&&bytes.length<=20*1024**2&&bytes.readUInt32LE(0)===0x46546c67&&
    bytes.readUInt32LE(4)===2&&bytes.readUInt32LE(8)===bytes.length);
  const size=bytes.readUInt32LE(12),offset=28+size;
  check(size>=4&&size<=2*1024**2&&size%4===0&&offset<bytes.length&&bytes.readUInt32LE(16)===0x4e4f534a);
  const length=bytes.readUInt32LE(offset-8);
  check(bytes.readUInt32LE(offset-4)===0x004e4942&&length%4===0&&length===bytes.length-offset);
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(20,20+size));
  const doc=JSON.parse(raw);
  let visits=0;
  function walk(o,level) {
    check(level<32&&++visits<=100000);
    if(o&&typeof o==='object'){
      for(const [key,value] of Object.entries(o)){
        check(!['uri','url','__proto__','constructor','prototype','extensions'].includes(key.toLowerCase()));
        walk(value,level+1);
      }
    }else if(typeof o==='number')check(Number.isFinite(o));
    else if(typeof o==='string')check(o.length<=4096&&!/[\x00-\x1f\u202a-\u202e]/.test(o));
  }
  walk(doc,0);
  check(doc.asset?.version==='2.0'&&!doc.extensionsRequired?.length&&doc.buffers?.length===1&&
    list(doc.bufferViews,4096)&&list(doc.accessors,8192)&&list(doc.meshes,1024)&&
    list(doc.nodes,4096)&&list(doc.scenes,128)&&int(doc.scene??0,doc.scenes.length-1));
  const data=doc.buffers[0].byteLength;
  check(int(data,length)&&length-data<=3);
  for(const v of doc.bufferViews){
    const at=v.byteOffset??0;
    check(v.buffer===0&&int(at,data)&&int(v.byteLength,data-at)&&v.byteLength>0&&
      (v.byteStride===undefined||int(v.byteStride,252)&&v.byteStride>=4&&v.byteStride%4===0));
  }
  let budget=32*1024**2;
  const layouts=doc.accessors.map(a=>{
    check(!a.sparse&&int(a.bufferView,doc.bufferViews.length-1)&&int(a.count,3000000)&&a.count>0);
    const view=doc.bufferViews[a.bufferView],off=a.byteOffset??0;
    const parts={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}[a.type];
    const size=({5120:1,5121:1,5122:2,5123:2,5125:4,5126:4})[a.componentType];
    const stride=view.byteStride??parts*size;
    const base=(view.byteOffset??0)+off;
    check(Number.isInteger(parts)&&Number.isInteger(size)&&int(off,view.byteLength)&&base%size===0&&off%size===0&&
      stride>=parts*size&&off+(a.count-1)*stride+parts*size<=view.byteLength);
    budget-=a.count*parts*size;
    check(budget>=0);
    if(a.componentType===5126){
      for(let i=0;i<a.count;i++)for(let j=0;j<parts;j++)
        check(Math.abs(bytes.readFloatLE(offset+base+i*stride+j*4))<=1e7);
    }
    return {a,base:offset+base,stride,parts,size};
  });
  const layout=i=>{check(int(i,layouts.length-1));return layouts[i];};
  if(doc.images!==undefined){
    check(list(doc.images,128));
    for(const image of doc.images)check(['image/png','image/jpeg'].includes(image.mimeType)&&int(image.bufferView,doc.bufferViews.length-1));
  }
  let faces=0,positions=0,units=0;
  const used=new Set();
  for(const mesh of doc.meshes){
    check(list(mesh.primitives,512));
    for(const p of mesh.primitives){
      check(++units<=2048&&(p.mode??4)===4&&p.attributes);
      const pos=layout(p.attributes.POSITION);
      const n=pos.a.count;
      check(pos.a.componentType===5126&&pos.parts===3&&n>=3&&numbers(pos.a.min,3)&&numbers(pos.a.max,3)&&
        pos.a.min.every((v,i)=>v<=pos.a.max[i]));
      check(new Set([0,1,2].filter(i=>pos.a.max[i]>pos.a.min[i])).size>=2);
      if(p.material!==undefined)check(list(doc.materials,1024)&&int(p.material,doc.materials.length-1));
      for(const [name,key] of Object.entries(p.attributes)){
        const attr=layout(key);
        check(attr.a.count===n);
        if(name==='NORMAL')check(attr.parts===3&&attr.a.componentType===5126);
      }
      const indices=p.indices===undefined?null:layout(p.indices);
      const count=indices?indices.a.count:n;
      check(count%3===0&&count>=3&&(!indices||indices.parts===1&&[5121,5123,5125].includes(indices.a.componentType)));
      faces+=count/3;positions+=n;
      check(faces<=1000000&&positions<=1500000);
      if(!used.has(pos)){
        used.add(pos);
        const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
        for(let i=0;i<n;i++)for(let k=0;k<3;k++){
          const value=bytes.readFloatLE(pos.base+i*pos.stride+k*4);
          lo[k]=Math.min(lo[k],value);hi[k]=Math.max(hi[k],value);
        }
        for(let k=0;k<3;k++)check(Math.fround(pos.a.min[k])===lo[k]&&Math.fround(pos.a.max[k])===hi[k]);
      }
      const at=k=>indices?bytes.readUIntLE(indices.base+indices.stride*k,indices.size):k;
      let area=false;
      for(let i=0;i<count;i+=3){
        const a=at(i),b=at(i+1),c=at(i+2);
        check(a<n&&b<n&&c<n);
        if(area||a===b||a===c||b===c)continue;
        const delta=(j,k)=>bytes.readFloatLE(pos.base+j*pos.stride+4*k)-bytes.readFloatLE(pos.base+a*pos.stride+4*k);
        const x=delta(b,0),y=delta(b,1),z=delta(b,2),u=delta(c,0),v=delta(c,1),w=delta(c,2);
        area=!!(y*w-z*v||z*u-x*w||x*v-y*u);
      }
      check(area);
    }
  }
  const parent=new Set(),reachable=new Set();
  for(const node of doc.nodes){
    if(node.mesh!==undefined)check(int(node.mesh,doc.meshes.length-1));
    if(node.children!==undefined){
      check(list(node.children,doc.nodes.length));
      for(const i of node.children){check(int(i,doc.nodes.length-1)&&!parent.has(i));parent.add(i);}
    }
    for(const [key,n] of [['translation',3],['rotation',4],['scale',3],['matrix',16]])if(node[key]!==undefined)check(numbers(node[key],n));
  }
  function visit(id,depth){
    check(depth<=128&&!reachable.has(id)&&int(id,doc.nodes.length-1));
    reachable.add(id);
    for(const child of doc.nodes[id].children||[])visit(child,depth+1);
  }
  for(let i=0;i<doc.nodes.length;i++)if(!parent.has(i))visit(i,0);
  check(reachable.size===doc.nodes.length);
  for(const [i,scene] of doc.scenes.entries()){
    check(list(scene.nodes,doc.nodes.length));
    reachable.clear();
    for(const root of scene.nodes){check(!parent.has(root));visit(root,0);}
    if(i===(doc.scene??0))check([...reachable].some(id=>doc.nodes[id].mesh!==undefined));
  }
  if(expected)measured(doc,positions,faces,expected);
  return {meshes:doc.meshes.length,vertices:positions,triangles:faces};
}
module.exports={inspect};
