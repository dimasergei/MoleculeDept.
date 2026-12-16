import {useLayoutEffect,useRef} from "react";
import styles from "./product-drawer.module.css";

// Square studio frames and label bounds in scripts/generate-yeezy-renders.cjs.
const frame=1254;
const powderLabel={width:538,height:580,top:493};
const waterLabel={width:466,height:490,top:535};

// Only the printed surface moves. Extract the ink from both photographs by
// subtracting an unprinted strip of the satin paper. No pixel readback or
// additional product downloads are needed.
function cylinder(canvas:HTMLCanvasElement,water:boolean){
 const photos=Array.from(canvas.parentElement!.querySelectorAll("img"));
 if(photos.length!==2||photos.some(img=>!img.complete||img.naturalWidth!==frame||img.naturalHeight!==frame))return;
 const {width,height,top}=water?waterLabel:powderLabel;
 const left=(frame-width)/2;
 const y=top+Math.round(height*.05);
 const h=Math.round(height*.9);
 const film=document.createElement("canvas");
 film.width=2*width;
 film.height=h;
 const ink=film.getContext("2d");
 const ctx=canvas.getContext("2d");
 if(!ink||!ctx)return;
 photos.forEach((photo,side)=>{
  ink.globalCompositeOperation="source-over";
  ink.drawImage(photo,left,y,width,h,side*width,0,width,h);
  ink.globalCompositeOperation="difference";
  ink.drawImage(photo,left,y,width,1,side*width,0,width,h);
 });
 canvas.width=canvas.height=frame;
 const radius=width/2;
 return (angle:number)=>{
  const sin=Math.sin(angle),cos=Math.cos(angle);
  ctx.globalCompositeOperation="source-over";
  // Orthographic projection of a rotating cylinder. For each visible
  // column recover its depth, rotate into object space, and sample the
  // corresponding hemisphere. The lettering compresses at the silhouette.
  for(let i=0;i<width;i++){
   const x=i+.5-radius;
   const z=Math.sqrt(radius*radius-x*x);
   const u=x*cos+z*sin;
   const front=z*cos-x*sin>=0;
   const column=front?radius+u:width+radius-u;
   ctx.drawImage(film,column-.5,0,1,h,left+i,y,1,h);
  }
  // Restore the stationary lighting, including the two side highlights.
  ctx.globalCompositeOperation="difference";
  ctx.drawImage(photos[0],left,y,width,1,left,y,width,h);
 };
}

export default function VialTurn({halfTurns,water,scale}:{halfTurns:number;water:boolean;scale:number}){
 const layer=useRef<HTMLCanvasElement>(null);
 const position=useRef(halfTurns);
 useLayoutEffect(()=>{
  const canvas=layer.current;
  const from=position.current;
  position.current=halfTurns;
  if(!canvas||from===halfTurns||window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)return;
  const paint=cylinder(canvas,water);
  if(!paint)return;
  const start=performance.now();
  const duration=520*Math.min(1.6,Math.sqrt(Math.abs(halfTurns-from)));
  let request=0;
  function release(){
   canvas!.hidden=true;
   canvas!.width=canvas!.height=1;
  }
  function draw(now:number){
   const t=Math.max(0,(now-start)/duration);
   if(t>=1){
    position.current=halfTurns;
    release();
    return;
   }
   // Repeated taps continue from the last rendered angle in either direction.
   position.current=from+(halfTurns-from)*t*t*(3-2*t);
   paint!(position.current*Math.PI);
   request=window.requestAnimationFrame(draw);
  }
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
