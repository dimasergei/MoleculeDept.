(() => {
  'use strict';
  const modules=window.PureStudioModules=window.PureStudioModules||{};
  const shapes=['box','sphere','cylinder','bottle','vase','torus','relief'];
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  const supported=ok=>{if(!ok)throw Error('This model cannot be previewed safely. Download it to inspect it locally.');};
  const tuple=(row,n)=>Array.isArray(row)&&row.length===n&&row.every(Number.isFinite);
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

  // Read only the fixed, self-contained position/normal/index layout emitted by
  // Studio's procedural worker. No general scene loader or URL resolver.
  function geometry(buffer){
    const view=new DataView(buffer),size=view.byteLength,word=i=>view.getUint32(i,true);
    supported(size>=48&&size<=2*1024*1024&&word(0)===0x46546c67&&word(4)===2&&word(8)===size);
    const json=word(12),base=json+28;
    supported(json>0&&json<=8192&&json%4===0&&base<size&&word(16)===0x4e4f534a&&
      word(base-8)===size-base&&word(base-4)===0x004e4942&&size%4===0);
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(buffer,20,json));
    const doc=JSON.parse(raw),mesh=doc.meshes[0],material=doc.materials[0].pbrMetallicRoughness;
    const [p,n,t]=doc.accessors;
    const vertices=p.count,total=t.count;
    supported(Number.isInteger(vertices)&&vertices>=3&&vertices<65536&&Number.isInteger(total)&&
      total>=3&&total%3===0&&total<=150000&&shapes.includes(mesh.name));
    const rgb=material.baseColorFactor;
    supported(tuple(rgb,4)&&rgb[3]===1&&rgb.every(f=>f>=0&&f<=1)&&tuple(p.min,3)&&tuple(p.max,3));
    const bytes=24*vertices+total*2;
    supported(size-base===Math.ceil(bytes/4)*4);
    // Require the original metadata, including its generator and one material.
    // Reject any extra fields (including URIs, animation and transforms).
    const generated={asset:{version:'2.0',generator:'PURE Studio local geometry'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
      meshes:[{name:mesh.name,primitives:[{attributes:{POSITION:0,NORMAL:1},indices:2,material:0}]}],
      materials:[{pbrMetallicRoughness:{baseColorFactor:rgb,metallicFactor:.08,roughnessFactor:.46}}],
      buffers:[{byteLength:bytes}],bufferViews:[
        {buffer:0,byteOffset:0,byteLength:vertices*12,target:34962},
        {buffer:0,byteOffset:vertices*12,byteLength:vertices*12,target:34962},
        {buffer:0,byteOffset:vertices*24,byteLength:total*2,target:34963}],
      accessors:[{bufferView:0,componentType:5126,count:vertices,type:'VEC3',min:p.min,max:p.max},
        {bufferView:1,componentType:5126,count:vertices,type:'VEC3'},
        {bufferView:2,componentType:5123,count:total,type:'SCALAR'}]};
    supported(n.count===vertices&&JSON.stringify(generated)===raw.trimEnd());
    const points=new Float32Array(vertices*3),normals=new Float32Array(vertices*3),indices=new Uint16Array(total);
    const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
    for(let i=0;i<points.length;i++){
      const v=view.getFloat32(base+i*4,true),k=i%3;
      supported(Math.abs(v)<=2.001);
      points[i]=v;
      normals[i]=view.getFloat32(base+vertices*12+i*4,true);
      lo[k]=Math.min(lo[k],v);hi[k]=Math.max(hi[k],v);
      if(k===2)supported(Math.abs(1-Math.hypot(normals[i-2],normals[i-1],normals[i]))<.001);
    }
    supported(same(lo,p.min)&&same(hi,p.max));
    const lengths=hi.map((v,k)=>v-lo[k]);
    supported(lengths.every(v=>v>0&&v<=2.001));
    const center=hi.map((v,k)=>(v+lo[k])/2);
    let radius=0;
    for(let i=0;i<points.length;i+=3){
      for(let k=0;k<3;k++)points[i+k]-=center[k];
      radius=Math.max(radius,Math.hypot(points[i],points[i+1],points[i+2]));
    }
    supported(Number.isFinite(radius)&&radius>=.0005);
    for(let i=0;i<total;i++){
      indices[i]=view.getUint16(base+vertices*24+i*2,true);
      supported(indices[i]<vertices);
    }
    return {points,normals,indices,lengths,vertices,radius,rgb,shape:mesh.name};
  }

  function inspect(buffer){
    try{return geometry(buffer);}
    catch{supported(false);}
  }

  // Orthographic rendering with a depth buffer also works in a browser
  // where WebGL is unavailable. Bound both the canvas and triangle work.
  function renderer(mesh,width,height){
    const {points,normals,indices,rgb,radius}=mesh;
    supported(Number.isSafeInteger(width)&&Number.isSafeInteger(height)&&width>=32&&height>=32&&width*height<=480000);
    const xyz=new Float32Array(points.length),color=new Float32Array(points.length);
    const depth=new Float32Array(width*height);
    const srgb=v=>255*(v<=.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-.055);
    function draw(pixels,yaw,pitch,zoom){
      supported(pixels.length===width*height*4&&[yaw,pitch,zoom].every(Number.isFinite));
      const a=Math.cos(yaw),b=Math.sin(yaw),s=Math.sin(pitch),c=Math.cos(pitch);
      const scale=clamp(zoom,.55,2.5)*.425*Math.min(width,height)/radius;
      pixels.fill(0);depth.fill(-Infinity);
      for(let i=0;i<points.length;i+=3){
        const x=points[i],y=points[i+1],z=points[i+2],dz=a*z-b*x;
        xyz[i]=width*.5+(a*x+b*z)*scale;
        xyz[i+1]=height*.495-(c*y-s*dz)*scale;
        xyz[i+2]=c*dz+s*y;
        const u=normals[i],v=normals[i+1],w=normals[i+2],q=a*w-b*u;
        const X=a*u+b*w,Y=c*v-s*q,Z=c*q+s*v;
        const light=Math.max(0,-.54*X+.66*Y+.52*Z);
        const fill=Math.max(0,.85*X+.28*Y+.44*Z);
        const sky=.26+.10*Y+.07*y/radius;
        const spec=.36*Math.pow(Math.max(0,-.31*X+.38*Y+.87*Z),40);
        const edge=.11*Math.pow(1-clamp(Z,0,1),3);
        for(let k=0;k<3;k++){
          const diffuse=sky+(.85-.035*k)*light+(.13+.035*k)*fill;
          color[i+k]=srgb(Math.max(0,rgb[k]*diffuse+spec+edge+.009));
        }
      }
      let budget=20000000,visible=false;
      for(let i=0;i<indices.length;i+=3){
        const A=indices[i]*3,B=indices[i+1]*3,C=indices[i+2]*3;
        const x=xyz[A],y=xyz[A+1],bx=xyz[B]-x,by=xyz[B+1]-y,cx=xyz[C]-x,cy=xyz[C+1]-y;
        const area=bx*cy-by*cx;
        if(area>=-1e-6)continue;
        const left=Math.max(0,Math.floor(x+Math.min(0,bx,cx))),right=Math.min(width-1,Math.ceil(x+Math.max(0,bx,cx)));
        const top=Math.max(0,Math.floor(y+Math.min(0,by,cy))),bottom=Math.min(height-1,Math.ceil(y+Math.max(0,by,cy)));
        if(top>bottom||left>right)continue;
        budget-=(bottom-top+1)*(right-left+1);
        supported(budget>=0);
        const inv=1/area,z=xyz[A+2],bz=xyz[B+2]-z,cz=xyz[C+2]-z;
        for(let py=top;py<=bottom;py++){
          const dy=py+.5-y;
          for(let px=left,at=py*width+left;px<=right;px++,at++){
            const dx=px+.5-x;
            const g=(dx*cy-dy*cx)*inv,h=(dy*bx-dx*by)*inv,f=1-g-h;
            if(g<0||h<0||f<0)continue;
            const d=z+g*bz+h*cz;
            if(d<=depth[at])continue;
            depth[at]=d;
            visible=true;
            for(let k=0;k<3;k++)pixels[at*4+k]=color[A+k]*f+color[B+k]*g+color[C+k]*h;
            pixels[at*4+3]=255;
          }
        }
      }
      return visible;
    }
    return draw;
  }

  function preview({content,node,button,buffer}){
    const mesh=inspect(buffer);
    const panel=node('section','st-mesh-preview'),canvas=node('canvas','st-mesh-canvas');
    const w=720,h=576;
    canvas.width=w;canvas.height=h;
    canvas.tabIndex=0;
    const context=canvas.getContext('2d',{alpha:true});
    supported(context);
    const image=context.createImageData(w,h),draw=renderer(mesh,w,h);
    const extent=mesh.lengths.map(v=>Number((v*1000).toFixed(2))).join(' × ');
    const subject=mesh.shape==='relief'?'Image relief':mesh.shape[0].toUpperCase()+mesh.shape.slice(1);
    canvas.setAttribute('role','img');
    canvas.setAttribute('aria-label',subject+' in 3D. Drag or use arrow keys to rotate, plus and minus to zoom, Home to reset.');
    const title=node('strong',null,subject+' · '+extent+' mm');
    const info=node('p','st-muted','Width × height × depth · '+(mesh.indices.length/3).toLocaleString()+' triangles');
    const tools=node('div','st-mesh-tools');
    const hint=node('p','st-muted','Drag or use the arrow keys to rotate.');
    const report=node('span','st-mesh-zoom');
    const initial=mesh.shape==='relief'?[.35,1.09,1]:[-.54,.32,1];
    let [yaw,pitch,zoom]=initial,request=null,drag=null,closed=false;
    function paint(){
      supported(draw(image.data,yaw,pitch,zoom));
      context.putImageData(image,0,0);
      report.textContent=Math.round(zoom*100)+'%';
      minus.disabled=zoom<=.6;plus.disabled=zoom>=2.4;
    }
    function update(y,p,z){
      if(closed)return;
      yaw=y%(2*Math.PI);pitch=clamp(p,-Math.PI/2,Math.PI/2);zoom=clamp(z,.6,2.4);
      if(request!==null)return;
      request=requestAnimationFrame(()=>{
        request=null;
        if(!closed&&canvas.isConnected){
          try{paint();hint.textContent='Drag or use the arrow keys to rotate.';}
          catch{hint.textContent='This view is unavailable. Reset the view or download the model.';}
        }
      });
    }
    function control(text,label,action){
      const el=button(text,'st-button',action);
      el.type='button';el.setAttribute('aria-label',label);el.title=label;
      return el;
    }
    const minus=control('−','Zoom out',()=>update(yaw,pitch,zoom-.2));
    const plus=control('+','Zoom in',()=>update(yaw,pitch,zoom+.2));
    const reset=control('Reset','Reset view',()=>update(...initial));
    const top=control('Top','View from above',()=>update(0,Math.PI/2,1));
    tools.append(minus,report,plus,top,reset);
    canvas.addEventListener('keydown',e=>{
      if(e.altKey||e.metaKey||e.ctrlKey)return;
      const key=e.key,delta=Math.PI/12;
      if(key==='ArrowLeft')update(yaw-delta,pitch,zoom);
      else if(key==='ArrowRight')update(yaw+delta,pitch,zoom);
      else if(key==='ArrowDown')update(yaw,pitch-delta,zoom);
      else if(key==='ArrowUp')update(yaw,pitch+delta,zoom);
      else if(key==='+'||key==='=')plus.click();
      else if(key==='-')minus.click();
      else if(key==='Home')reset.click();
      else return;
      e.preventDefault();
    });
    canvas.addEventListener('pointerdown',e=>{
      if(e.button!==0||drag||closed)return;
      canvas.setPointerCapture(e.pointerId);
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,yaw,pitch};
      canvas.classList.add('is-dragging');
    });
    canvas.addEventListener('pointermove',e=>{
      if(!drag||drag.id!==e.pointerId)return;
      const speed=Math.PI/Math.max(120,canvas.clientWidth);
      update(drag.yaw+speed*(e.clientX-drag.x),drag.pitch+speed*(e.clientY-drag.y),zoom);
    });
    const end=e=>{
      if(drag?.id===e.pointerId){drag=null;canvas.classList.remove('is-dragging');}
    };
    for(const key of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(key,end);
    paint();
    panel.append(title,info,canvas,tools,hint);
    content.append(panel);
    return ()=>{
      closed=true;
      if(request!==null)cancelAnimationFrame(request);
      if(drag&&canvas.hasPointerCapture(drag.id))canvas.releasePointerCapture(drag.id);
      panel.remove();
      canvas.width=canvas.height=0;
    };
  }
  modules.mesh=Object.freeze({inspect,renderer,preview});
})();
