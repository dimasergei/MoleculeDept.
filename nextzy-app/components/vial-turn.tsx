import {useLayoutEffect,useRef} from "react";
import styles from "./product-drawer.module.css";

// Square studio frames and label bounds in scripts/generate-yeezy-renders.cjs.
const frame=1254;
const powderLabel={width:538,height:580,top:493};
const waterLabel={width:466,height:490,top:535};

// Recover the ink from the paper using an unprinted row at the top of each
// label. The light and glass reflections stay fixed while the ink travels.
function cylinder(canvas:HTMLCanvasElement,water:boolean){
 const photos=Array.from(canvas.parentElement?.querySelectorAll("img")??[]);
 if(photos.length!==2||photos.some(img=>!img.complete||img.naturalWidth!==frame||img.naturalHeight!==frame))return;
 const {width,height,top}=water?waterLabel:powderLabel;
 const left=(frame-width)/2;
 const y=top+Math.round(height*.05);
 const h=Math.round(height*.9);
 const film=document.createElement("canvas");
 film.width=2*width;
 film.height=h;
 const src=film.getContext("2d",{willReadFrequently:true});
 const ctx=canvas.getContext("2d");
 if(!src||!ctx)return;
 photos.forEach((photo,side)=>src.drawImage(photo,left,y,width,h,side*width,0,width,h));
 let print:Uint8ClampedArray;
 try{
  print=src.getImageData(0,0,film.width,h).data;
 }catch{
  // Some browsers disable canvas reads. The two real photos still work.
  return;
 }
 const lighting=print.slice(0,width*4);
 const stride=film.width;
 // White ink over a matte label has coverage (print - base) / (255 - base).
 // A cached light label uses the same equation with black as the ink colour.
 const pigment=lighting[Math.floor(width/2)*4+1]<128?255:0;
 const ink=new Uint8ClampedArray(stride*h);
 for(let i=0;i<ink.length;i++){
  const base=print[(i%stride)*4+1];
  if(base!==pigment)ink[i]=255*(print[i*4+1]-base)/(pigment-base);
 }
 const radius=width/2;
 const columns=new Uint16Array(width);
 const pixels=ctx.createImageData(width,h);
 const rgb=pixels.data;
 return (angle:number)=>{
  const sin=Math.sin(angle),cos=Math.cos(angle);
  // Orthographic projection. Recover the visible depth at each column and
  // rotate into object space to sample the correct hemisphere.
  for(let i=0;i<width;i++){
   const x=i+.5-radius;
   const z=Math.sqrt(radius*radius-x*x);
   const u=x*cos+z*sin;
   const front=z*cos-x*sin>=0;
   columns[i]=Math.min(stride-1,front?radius+u:width+radius-u);
  }
  // One small raster upload per frame instead of a draw call per column.
  for(let row=0;row<h;row++){
   const start=row*width;
   for(let i=0;i<width;i++){
    const coverage=ink[start*2+columns[i]]/255;
    const offset=(start+i)*4;
    // Reapply the fixed studio lighting at the destination column.
    const col=i*4;
    rgb[offset]=lighting[col]+(pigment-lighting[col])*coverage;
    rgb[offset+1]=lighting[col+1]+(pigment-lighting[col+1])*coverage;
    rgb[offset+2]=lighting[col+2]+(pigment-lighting[col+2])*coverage;
    rgb[offset+3]=255;
   }
  }
  ctx.putImageData(pixels,left,y);
 };
}

export default function VialTurn({halfTurns,water,scale}:{halfTurns:number;water:boolean;scale:number}){
 const layer=useRef<HTMLCanvasElement>(null);
 const cached=useRef<ReturnType<typeof cylinder>>(undefined);
 const position=useRef(halfTurns);
 useLayoutEffect(()=>{
  const canvas=layer.current;
  const from=position.current;
  position.current=halfTurns;
  if(!canvas||from===halfTurns||window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)return;
  if(!cached.current)cached.current=cylinder(canvas,water);
  const paint=cached.current;
  if(!paint)return;
  canvas.width=canvas.height=frame;
  const start=performance.now();
  const duration=520*Math.min(1.6,Math.sqrt(Math.abs(halfTurns-from)));
  let request=0;
  const release=()=>{
   if(canvas.hidden)return;
   canvas.hidden=true;
   canvas.width=canvas.height=1;
  };
  const draw=(now:number)=>{
   const t=Math.max(0,(now-start)/duration);
   if(t>=1){
    position.current=halfTurns;
    release();
    return;
   }
   // Repeated taps continue from the last rendered angle in either direction.
   position.current=from+(halfTurns-from)*t*t*(3-2*t);
   paint(position.current*Math.PI);
   request=window.requestAnimationFrame(draw);
  };
  canvas.hidden=false;
  draw(start);
  return ()=>{
   window.cancelAnimationFrame(request);
   release();
  };
 },[halfTurns,water]);
 return <canvas ref={layer} width={1} height={1} aria-hidden="true" hidden className={styles.turn}
  style={{transform:`scale(${scale})`}}/>;
}
