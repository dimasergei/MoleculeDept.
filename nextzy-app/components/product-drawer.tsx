"use client";

import Image from "next/image";
import Link from "next/link";
import {useEffect,useRef,useState} from "react";
import {ChevronLeft,ChevronRight,X} from "lucide-react";
import Bag from "./bag";
import {addCartLine,cartCount,readCart} from "@/lib/cart";
import type {Product} from "@/lib/products";
import {useLocaleMoney} from "@/lib/use-locale";

const supplyViews:Record<string,readonly [string,string]>={
 "SY-01":["angled","upright"],
 "VO-01":["front","angled"],
 "TP-01":["closed","open"],
 "SC-01":["rear","angled"],
 "VC-01":["top","underside"]
};

type PanelMode="closed"|"sizes"|"information";
type Props={product:Product|null;open:boolean;onOpenChange:(open:boolean)=>void};

export default function ProductDrawer({product,open,onOpenChange}:Props){
 const {formatMoney}=useLocaleMoney();
 const [activeSize,setActiveSize]=useState("");
 const [viewIndex,setViewIndex]=useState(0);
 const swipe=useRef<{pointerId:number;x:number;y:number}|null>(null);
 const [panel,setPanel]=useState<PanelMode>("closed");
 const [bagCount,setBagCount]=useState(0);

 useEffect(()=>{
  setActiveSize(product?.variants[0]?.size??"");
  setViewIndex(0);
  swipe.current=null;
  setPanel("closed");
 },[open,product?.id]);

 useEffect(()=>{
  const refresh=()=>setBagCount(cartCount(readCart()));
  refresh();
  window.addEventListener("storage",refresh);
  window.addEventListener("pure:cart-change",refresh);
  return()=>{
   window.removeEventListener("storage",refresh);
   window.removeEventListener("pure:cart-change",refresh);
  };
 },[]);

 useEffect(()=>{
  if(!open||!product)return;
  const previousOverflow=document.body.style.overflow;
  document.body.style.overflow="hidden";
  const onKey=(event:KeyboardEvent)=>{
   if(event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey)return;
   if(event.key==="ArrowLeft"||event.key==="ArrowRight"){
    event.preventDefault();
    setViewIndex(index=>1-index);
   }
   if(event.key==="Escape"){
    if(panel!=="closed")setPanel("closed");
    else onOpenChange(false);
   }
  };
  window.addEventListener("keydown",onKey);
  return()=>{
   document.body.style.overflow=previousOverflow;
   window.removeEventListener("keydown",onKey);
  };
 },[open,product,panel,onOpenChange]);

 if(!open||!product)return null;

 const productId=product.id;
 const views=supplyViews[product.code]??["front","back"];
 const size=activeSize||product.variants[0].size;
 const variant=product.variants.find(entry=>entry.size===size)??product.variants[0];
 const imageHeight=panel==="closed"?"h-[56vh] min-h-[340px] max-h-[620px]":"h-[42vh] min-h-[280px] max-h-[470px]";
 const productScale=product.group==="Products" ? 0.94 : 1;

 function addVariant(nextSize:string){
  setActiveSize(nextSize);
  addCartLine(readCart(),productId,nextSize,1);
  setPanel("closed");
 }

 function openBag(){
  onOpenChange(false);
  window.setTimeout(()=>window.dispatchEvent(new Event("pure:open-cart")),0);
 }

 return <div role="dialog" aria-modal="true" aria-labelledby={`viewer-title-${productId}`} className="fixed inset-0 z-[45] overflow-y-auto bg-white text-black">
  <p className="sr-only">Full-screen product viewer with image navigation, size selection, information and checkout controls.</p>

  <header className="fixed inset-x-0 top-0 z-20 flex h-16 items-center justify-between bg-white/95 px-4 backdrop-blur-sm sm:px-5">
   <button type="button" onClick={()=>onOpenChange(false)} aria-label="Back to catalog" className="grid size-10 place-items-center text-black"><ChevronLeft size={24} strokeWidth={1.8}/></button>
   <button type="button" onClick={openBag} aria-label={`Open checkout, ${bagCount} item${bagCount===1?"":"s"}`} className="inline-flex h-16 min-w-12 items-center justify-end text-base text-black">
    <Bag count={bagCount}/>
   </button>
  </header>

  <section className="relative flex min-h-dvh flex-col items-center justify-center px-4 pb-8 pt-16">
   <button type="button" onClick={()=>setViewIndex(index=>1-index)} aria-label="Previous product image" className="absolute left-3 top-[37%] z-10 grid size-12 place-items-center sm:left-[18%] sm:top-[40%]"><ChevronLeft size={29} strokeWidth={1.7}/></button>

   <div className={`relative w-[min(88vw,680px)] select-none overflow-hidden transition-[height] duration-300 ease-out ${imageHeight}`}
    style={{touchAction:"pan-y pinch-zoom"}}
    onPointerDown={event=>{
     if(!event.isPrimary||event.button!==0){swipe.current=null;return;}
     event.currentTarget.setPointerCapture(event.pointerId);
     swipe.current={pointerId:event.pointerId,x:event.clientX,y:event.clientY};
    }}
    onLostPointerCapture={()=>{swipe.current=null;}}
    onPointerUp={event=>{
     const start=swipe.current;
     swipe.current=null;
     if(!start||start.pointerId!==event.pointerId)return;
     const dx=Math.abs(event.clientX-start.x),dy=Math.abs(event.clientY-start.y);
     if(dx>=40&&dx>dy*1.5)setViewIndex(index=>1-index);
    }}>
    {views.map((side,index)=><Image key={side} src={index===0?product.image:product.image.replace(/\.webp$/,"-back.webp")}
     alt={`${product.name}, ${side} view`} fill unoptimized loading="eager" draggable={false}
     sizes="(max-width: 639px) 88vw, 680px" className={`object-contain p-0 ${index===viewIndex?"":"hidden"}`}
     style={{transform:`scale(${productScale})`}}/>)}
   </div>

   <button type="button" onClick={()=>setViewIndex(index=>1-index)} aria-label="Next product image" className="absolute right-3 top-[37%] z-10 grid size-12 place-items-center sm:right-[18%] sm:top-[40%]"><ChevronRight size={29} strokeWidth={1.7}/></button>

   <div className="flex min-h-[230px] w-full flex-col items-center pt-3 text-center">
    <div className="-mt-2 mb-1 flex items-center justify-center" role="group" aria-label="Product views">
     <span className="sr-only" aria-live="polite">{views[viewIndex]} view, {viewIndex+1} of {views.length}</span>
     {views.map((side,index)=><button key={side} type="button" onClick={()=>setViewIndex(index)} aria-label={`Show ${side} view`} aria-pressed={index===viewIndex} className="grid size-7 place-items-center">
      <span className={`size-1.5 rounded-full transition-colors ${index===viewIndex?"bg-black":"bg-black/20"}`}/>
     </button>)}
    </div>

    <p className="font-mono text-[16px] font-semibold uppercase tracking-[.04em]">{product.code}</p>
    <h1 id={`viewer-title-${productId}`} className="mt-1 font-mono text-[12px] font-semibold uppercase tracking-[.06em] text-black/60 sm:text-[14px]">{product.name}</h1>

    {panel==="closed"?<>
     <p className="mt-5 font-mono text-[17px] font-semibold">{formatMoney(variant.priceUSD)}</p>
     <button type="button" onClick={()=>setPanel("sizes")} aria-label={`Choose ${product.name} option`} className="mt-4 grid size-11 place-items-center text-[34px] font-light leading-none">+</button>
    </>:<div className="mt-5 w-[min(94vw,660px)] font-mono uppercase">
     <div className="grid grid-cols-[1fr_auto_1fr] items-center text-[16px] font-semibold tracking-[.03em]">
      <button type="button" onClick={()=>setPanel(panel==="information"?"sizes":"information")} aria-label="Show product information" aria-pressed={panel==="information"} className="justify-self-start px-2 text-[27px] font-normal">?</button>
      <p>{panel==="information"?"Information":"Select size"}</p>
      <button type="button" onClick={()=>setPanel("closed")} aria-label="Close product options" className="grid size-10 place-items-center justify-self-end"><X size={22}/></button>
     </div>

     {panel==="sizes"&&<>
      <p className="mt-5 text-[17px] font-semibold">{formatMoney(variant.priceUSD)}</p>
      <div className="mx-auto mt-8 flex max-w-[560px] items-center justify-around gap-5 px-2">
       {product.variants.map(entry=><button key={entry.size} type="button" onClick={()=>addVariant(entry.size)}
        className={`min-w-20 px-3 py-3 text-[16px] font-semibold tracking-[.03em] underline-offset-4 ${entry.size===size?"underline":""} ${entry.sizeLabel?"normal-case":""}`}>
        {entry.sizeLabel??entry.size}
       </button>)}
      </div>
      <button type="button" onClick={()=>setPanel("information")} className="mt-7 text-[14px] font-semibold tracking-[.04em] underline-offset-4 hover:underline">Information</button>
     </>}

     {panel==="information"&&<div className="mx-auto mt-8 max-w-[620px] px-5 text-[14px] font-medium leading-7 tracking-[.03em]">
      <p>{product.description}</p>
      <nav aria-label={`${product.name} documentation`} className="mt-7 flex flex-wrap items-center justify-center gap-x-7 gap-y-3 text-[12px] font-semibold uppercase tracking-[.05em]">
       <Link href="/research-documentation" className="underline underline-offset-4">Research library</Link>
       <Link href="/coas" className="underline underline-offset-4">Testing</Link>
      </nav>
     </div>}
    </div>}
   </div>
  </section>
 </div>;
}
