"use client";

import Image from "next/image";
import {useEffect,useRef,useState} from "react";
import {ChevronLeft,ChevronRight,X} from "lucide-react";
import Bag from "./bag";
import ProductReference from "./product-reference";
import {catalogPacks} from "@/lib/catalog-packs";
import {formats,formatId,type Row} from "@/lib/format-options";
import {packDisplay} from "@/lib/supply-prices";
import PackChoice from "./pack-choice";
import {addCartLine,addFormatLine,cartCount,readCart} from "@/lib/cart";
import {products,type Product} from "@/lib/products";
import {productImage,productMarkup} from "@/lib/product-markup";
import {useLocaleMoney} from "@/lib/use-locale";

const supplyViews:Record<string,readonly [string,string]>={
 "SY-01":["angled","upright"],
 "VO-01":["front","angled"],
 "TP-01":["closed","open"],
 "SC-01":["rear","angled"],
 "VC-01":["top","underside"]
};

// These volumes share a picker, but keep separate images, prices and cart keys.
// The independently catalogued 30 mL supply does not belong to this pair.
const solutions=products.filter(item=>item.id==="bac-3"||item.id==="bac-10");
type PanelMode="closed"|"sizes"|"information";
type Props={initialSize?:string;product:Product|null;open:boolean;onOpenChange:(open:boolean)=>void;onProductChange?:(id:string)=>void};

export default function ProductDrawer({product,initialSize,open,onOpenChange,onProductChange}:Props){
 const {formatMoney,convertUsdAmount,currency}=useLocaleMoney();
 const [activeSize,setActiveSize]=useState("");
 const [viewIndex,setViewIndex]=useState(0);
 const swipe=useRef<{pointerId:number;x:number;y:number}|null>(null);
 const [panel,setPanel]=useState<PanelMode>("closed");
 const [bagCount,setBagCount]=useState(0);
 const [pendingError,setPendingError]=useState("");

 useEffect(()=>{
  setActiveSize(product?.variants.find(v=>v.size===initialSize)?.size??product?.variants[0]?.size??"");
  setViewIndex(0);
  swipe.current=null;
  setPanel("closed");
  setPendingError("");
 },[open,product?.id,initialSize]);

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
 const packs=catalogPacks.filter(pack=>pack.id===productId);
 const pendingRows=(formats[product.group] as Row[]).filter(row=>row.productId===productId);
 const pending=pendingRows.flatMap(row=>row.variants.filter(label=>!row.sizes?.[label]&&!catalogPacks.some(pack=>pack.name===row.name&&pack.label===label)).map(label=>({id:formatId(product.group,row.name),label})));
 const isSolution=solutions.some(item=>item.id===productId);
 const choices=(isSolution?solutions:[product]).flatMap(item=>
  item.variants.map(entry=>({entry,id:item.id}))
 );
 const views=supplyViews[product.code]??["front","back"];
 const size=activeSize||initialSize||product.variants[0].size;
 const selected=product.variants.find(entry=>entry.size===size);
 const variant=selected??product.variants[0];
 const image=productImage(product,size);
 const imageLabel=selected&&product.variants.length>1?`${product.name} ${selected.sizeLabel??selected.size}`:product.name;
 const sizeSummary=choices.map(({entry})=>(entry.sizeLabel??entry.size).replace(/(\d)(mg|mL|mm|mcg|IU)\b/g,"$1 $2")).join(" · ");
 const imageHeight=panel==="closed"?"h-[56vh] min-h-[340px] max-h-[620px]":"h-[42vh] min-h-[280px] max-h-[470px]";
 const productScale=product.group==="Products" ? 0.94 : 1;

 function addVariant(nextSize:string){
  const choice=choices.find(({entry})=>entry.size===nextSize);
  if(!choice)return;
  addCartLine(readCart(),choice.id,nextSize,1);
  if(choice.id!==productId){
   if(!onProductChange){
    window.location.replace("/product/"+choice.id);
    return;
   }
   const state=window.history.state?.pureProductOverlay?{pureProductOverlay:true,id:choice.id}:null;
   window.history.replaceState(state,"","/product/"+choice.id);
   onProductChange(choice.id);
  }
  setActiveSize(nextSize);
  setPanel("closed");
 }

 function openBag(){
  onOpenChange(false);
  window.setTimeout(()=>window.dispatchEvent(new Event("pure:open-cart")),0);
 }

 return <div role="dialog" aria-modal="true" aria-labelledby={`viewer-title-${productId}`} className="pure-viewer fixed inset-0 z-[45] overflow-y-auto bg-white text-black">
  <script type="application/ld+json" dangerouslySetInnerHTML={{__html:productMarkup(product,currency,convertUsdAmount)}}/>
  <p className="sr-only">Full-screen product viewer with image navigation, size selection, information and checkout controls.</p>

  <header className="fixed inset-x-0 top-0 z-20 flex h-16 items-center justify-between bg-white/95 px-4 backdrop-blur-sm sm:px-5">
   <button type="button" onClick={()=>onOpenChange(false)} aria-label="Back to catalog" className="grid size-10 place-items-center text-black"><ChevronLeft size={24} strokeWidth={1.8}/></button>
   <a className="pure-wordmark" href="/">Pure</a>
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
    {views.map((side,index)=><Image key={image+side} src={index===0?image:image.replace(/\.webp$/,"-back.webp")}
     alt={`${imageLabel}, ${side} view`} fill unoptimized loading="eager" draggable={false}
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

    <h1 id={`viewer-title-${productId}`} className={panel==="closed"?"pure-viewer-title":"sr-only"}>{product.name}{isSolution?" "+variant.size:""}</h1>
    {panel==="closed"?<>
     <p className="mt-2 text-[17px] font-semibold">{formatMoney(variant.priceUSD)}</p>
     <button type="button" onClick={()=>setPanel("sizes")} aria-label={`Choose ${product.name} option`} className="pure-select-size">Select size</button>
     <div className="mt-5 max-w-[520px] px-2 text-sm leading-5 text-neutral-700">
      <p className="font-medium">{sizeSummary}</p>
      <p className="mt-1">{product.description}</p>
     </div>
     <ProductReference product={product}/>
    </>:<div className="w-[min(94vw,660px)]">
     <div className="grid grid-cols-[1fr_auto_1fr] items-center text-[16px] font-semibold tracking-[.03em]">
      <button type="button" onClick={()=>setPanel(panel==="information"?"sizes":"information")} aria-label="Show product information" aria-pressed={panel==="information"} className="justify-self-start px-2 text-[27px] font-normal">?</button>
      <p>{panel==="information"?"Information":"Select size"}</p>
      <button type="button" onClick={()=>setPanel("closed")} aria-label="Close product options" className="grid size-10 place-items-center justify-self-end"><X size={22}/></button>
     </div>

     {panel==="sizes"&&<>
      <p className="mt-5 text-[17px] font-semibold">{formatMoney(variant.priceUSD)}</p>
      <div className="pure-sizes mx-auto mt-5 flex max-w-[560px] flex-wrap items-center justify-center gap-3 px-2">
       {choices.map(({entry,id})=><button key={id+":"+entry.size} type="button" onClick={()=>addVariant(entry.size)}
        className={`min-w-20 px-3 py-3 text-[16px] font-semibold tracking-[.03em] underline-offset-4 ${entry.size===size?"underline":""} ${entry.sizeLabel?"normal-case":""}`}>
        {entry.sizeLabel??entry.size}
        {isSolution&&<span className="ml-2 text-sm font-normal">{formatMoney(entry.priceUSD)}</span>}
       </button>)}
      </div>
      {packs.length>0&&<details className="mx-auto mt-4 max-w-lg text-left">
       <summary className="cursor-pointer py-2 text-center font-medium">Pack quantities</summary>
       <p className="mb-2 text-center text-sm text-neutral-600">Individual PURE units at regular prices.</p>
       {packs.map(pack=><PackChoice key={pack.label} pack={pack} added={openBag}/>)}
      </details>}
      {pending.length>0&&<details className="mx-auto mt-4 max-w-lg text-left">
       <summary className="cursor-pointer py-2 text-center font-medium">Additional sizes</summary>
       {pending.map(({id,label})=>{
        const price=packDisplay(id,label,currency);
        return <button disabled={!price} key={id+label} type="button" className="block w-full border-b py-3 text-center" onClick={()=>{try{addFormatLine(id,label);setPendingError("");openBag();}catch(error){setPendingError(error instanceof Error?error.message:"Check your bag and try again.");}}}>{label} · {price??"Unavailable"}</button>;
       })}
       {pendingError&&<p role="alert">{pendingError}</p>}
      </details>}
      <button type="button" onClick={()=>setPanel("information")} className="mt-7 text-[14px] font-semibold tracking-[.04em] underline-offset-4 hover:underline">Information</button>
     </>}

     {panel==="information"&&<div className="mx-auto mt-8 max-w-[620px] px-5 text-[14px] font-medium leading-7 tracking-[.03em]">
      <p>{product.description}</p>
     </div>}
    </div>}
   </div>
  </section>
 </div>;
}
