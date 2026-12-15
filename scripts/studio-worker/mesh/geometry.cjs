'use strict';

// Coordinates are meters, Y up. Each ring has a single shared seam. End
// points on the axis collapse to one vertex so neither cap has zero-area faces.
function surface({width,height,depth,shape}) {
  const points=[],faces=[],rings=[];
  const N=64;
  const ring=(r,y)=>{
    const vertices=[];
    for(let i=0;i<(r===0?1:N);i++){
      const theta=2*Math.PI*i/N;
      vertices.push(points.push([width*r*Math.cos(theta)/2,height*y,depth*r*Math.sin(theta)/2])-1);
    }
    rings.push(vertices);
  };
  if(shape==='sphere'){
    ring(0,0);
    for(let i=1;i<36;i++)ring(Math.sin(Math.PI*i/36),(1-Math.cos(Math.PI*i/36))/2);
    ring(0,1);
  }else if(shape==='torus'){
    for(let i=0;i<32;i++)ring(.75+.25*Math.cos(Math.PI*i/16),.5+.5*Math.sin(Math.PI*i/16));
    rings.push(rings[0]);
  }else if(shape==='cylinder'){
    for(const [r,y] of [[0,0],[.97,0],[1,.015],[1,.985],[.97,1],[0,1]])ring(r,y);
  }else {
    // Outer wall, rounded lip, inner wall and an integral floor.
    const profile=shape==='vase'?[[.58,0],[.63,.01],[.68,.06],[.78,.14],[.94,.25],[.99,.32],
      [1,.38],[.99,.45],[.93,.52],[.78,.61],[.61,.7],[.50,.8],[.46,.87],[.48,.93],[.56,.99]]:
      [[.91,0],[.98,.016],[1,.04],[1,.61],[.98,.65],[.89,.69],[.51,.75],[.44,.78],[.43,.8],
        [.43,.93],[.48,.94],[.48,.98],[.46,.99]];
    const last=profile.at(-1)[0];
    ring(0,0);
    for(const [r,y] of profile)ring(r,y);
    ring(last-.015,1);
    ring(last-.055,1);
    for(const [r,y] of profile.slice(2).reverse())ring(r-.075,Math.max(.06,y));
    ring(0,.06);
  }
  for(let i=1;i<rings.length;i++){
    const lower=rings[i-1],upper=rings[i];
    for(let j=0;j<N;j++){
      const k=(j+1)%N;
      const a=lower[j]??lower[0],b=lower[k]??lower[0],c=upper[j]??upper[0],d=upper[k]??upper[0];
      if(c!==d)faces.push([a,c,d]);
      if(a!==b)faces.push([a,d,b]);
    }
  }
  return {points,faces};
}

function box({width,height,depth}){
  const points=[],faces=[];
  const halves=[width/2,height/2,depth/2];
  for(let axis=0;axis<3;axis++)for(const sign of [-1,1]){
    const i=points.length;
    for(const [u,v] of [[-1,-1],[1,-1],[1,1],[-1,1]]){
      const p=[0,0,0]; p[axis]=sign;p[(axis+1)%3]=u*sign;p[(axis+2)%3]=v;
      points.push(p.map((s,k)=>s*halves[k]+(k===1?height/2:0)));
    }
    faces.push([i,i+1,i+2],[i,i+2,i+3]);
  }
  return {points,faces};
}
async function relief({width,height,invert},input,mime){
  const pipeline=require('sharp')(input,{limitInputPixels:16777216,failOn:'warning'});
  const meta=await pipeline.metadata();
  if(!['png','jpeg','webp'].includes(meta.format)||mime!=='image/'+meta.format||(meta.pages??1)!==1||
     Math.min(meta.width,meta.height)<8||Math.max(meta.width,meta.height)>8192)throw Error('Unsupported image.');
  const {data,info}=await pipeline.autoOrient().flatten({background:'#fff'}).removeAlpha()
    .resize({width:96,height:96,fit:'inside'}).greyscale().raw().toBuffer({resolveWithObject:true});
  const cols=info.width,rows=info.height,layer=cols*rows,depth=width*rows/cols;
  if(Math.min(cols,rows)<4||info.channels!==1||depth>2)throw Error('Unsupported dimensions.');
  const points=[],faces=[];
  for(let y=0;y<2;y++)for(let i=0;i<rows;i++)for(let j=0;j<cols;j++){
    const gray=data[i*cols+j]/255;
    points.push([(j/(cols-1)-.5)*width,y?0:height*(.12+.88*(invert?1-gray:gray)),(i/(rows-1)-.5)*depth]);
  }
  const side=(a,b)=>faces.push([b,a,a+layer],[b,a+layer,b+layer]);
  for(let i=0;i<rows-1;i++)for(let j=0;j<cols-1;j++){
    const a=i*cols+j,b=a+1,c=a+cols,d=c+1;
    faces.push([a,c,d],[a,d,b],[a+layer,d+layer,c+layer],[a+layer,b+layer,d+layer]);
    if(i===0)side(b,a);
    if(i===rows-2)side(c,d);
    if(j===0)side(a,c);
    if(j===cols-2)side(d,b);
  }
  return {points,faces};
}
function normals(points,faces){
  const accum=points.map(()=>[0,0,0]);
  for(const [a,b,c] of faces){
    const [x,y,z]=points[b].map((v,i)=>v-points[a][i]);
    const [u,v,w]=points[c].map((s,i)=>s-points[a][i]);
    const n=[y*w-z*v,z*u-x*w,x*v-y*u],length=Math.hypot(...n);
    if(!(length>1e-15))throw Error('Degenerate triangle.');
    for(const j of [a,b,c])for(let i=0;i<3;i++)accum[j][i]+=n[i]/length;
  }
  return accum.map(n=>{
    const length=Math.hypot(...n);
    if(!(length>0))throw Error('Unused vertex.');
    return n.map(x=>x/length);
  });
}

function encode({points,faces},params){
  const n=points.length,triangles=faces.length;
  if(n>=65536||triangles>50000)throw Error('Geometry too large.');
  const positions=Buffer.alloc(n*12),vectors=Buffer.alloc(n*12),indices=Buffer.alloc(triangles*6);
  const min=[Infinity,Infinity,Infinity],max=min.map(()=>-Infinity);
  const directions=normals(points,faces);
  for(let i=0;i<n;i++)for(let j=0;j<3;j++){
    const value=Math.fround(points[i][j]);
    min[j]=Math.min(min[j],value);
    max[j]=Math.max(max[j],value);
    positions.writeFloatLE(value,i*12+j*4);
    vectors.writeFloatLE(directions[i][j],i*12+j*4);
  }
  for(let i=0;i<triangles;i++)for(let k=0;k<3;k++)indices.writeUInt16LE(faces[i][k],6*i+k*2);
  const rgb=[1,3,5].map(k=>parseInt(params.color.slice(k,k+2),16)/255)
    .map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  const binary=Buffer.concat([positions,vectors,indices]);
  const json={asset:{version:'2.0',generator:'PURE Studio local geometry'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    meshes:[{name:params.shape,primitives:[{attributes:{POSITION:0,NORMAL:1},indices:2,material:0}]}],
    materials:[{pbrMetallicRoughness:{baseColorFactor:[...rgb,1],metallicFactor:.08,roughnessFactor:.46}}],
    buffers:[{byteLength:binary.length}],bufferViews:[
      {buffer:0,byteOffset:0,byteLength:positions.length,target:34962},
      {buffer:0,byteOffset:positions.length,byteLength:vectors.length,target:34962},
      {buffer:0,byteOffset:n*24,byteLength:indices.length,target:34963}],
    accessors:[{bufferView:0,componentType:5126,count:n,type:'VEC3',min,max},
      {bufferView:1,componentType:5126,count:n,type:'VEC3'},
      {bufferView:2,componentType:5123,count:triangles*3,type:'SCALAR'}]};
  const data=Buffer.from(JSON.stringify(json));
  const padded=bytes=>Math.ceil(bytes.length/4)*4;
  const glb=Buffer.alloc(28+padded(data)+padded(binary));
  glb.write('glTF');glb.writeUInt32LE(2,4);glb.writeUInt32LE(glb.length,8);
  glb.writeUInt32LE(padded(data),12);glb.write('JSON',16);data.copy(glb,20);
  const offset=20+padded(data);
  glb.fill(32,20+data.length,offset);
  glb.writeUInt32LE(padded(binary),offset);glb.write('BIN\0',offset+4);
  binary.copy(glb,offset+8);
  return glb;
}
async function build(params,input,mime){
  const mesh=params.shape==='box'?box(params):params.shape==='relief'?await relief(params,input,mime):surface(params);
  return encode(mesh,params);
}
module.exports={build,box,relief,surface,normals};
