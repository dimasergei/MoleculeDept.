"use client";

import Image from "next/image";
import {useEffect,useRef,useState} from "react";
import {ChevronLeft,ChevronRight,Search} from "lucide-react";
import {StoreNavigation,StoreMobileNavigation} from "./public-store-navigation";
import Bag from "./bag";
import PureMark from "./pure-mark";
import ProductReference from "./product-reference";
import FormatPhoto from "./format-photo";
import VialTurn from "./vial-turn";
import {choicesFor,priceCents,startingOffer,type SizeChoice} from "@/lib/product-offers";
import {addCartLine,addFormatLine,cartCount,readCart} from "@/lib/cart";
import {products,type Product} from "@/lib/products";
import {productImage,productMarkup} from "@/lib/product-markup";
import {productPath,readProductPath,viewerOfferPath} from "@/lib/product-location";
import {useLocaleMoney} from "@/lib/use-locale";
import styles from "./product-drawer.module.css";

export {startingOffer};

const supplyViews:Record<string,readonly [string,string]>={
 "SY-01":["angled","upright"],"VO-01":["front","angled"],"TP-01":["closed","open"],
 "SC-01":["rear","angled"],"VC-01":["top","underside"]
};

// The 30 mL supply has its own route. The 3 mL and 10 mL items share one picker.
const solutions=products.filter(item=>item.id==="bac-3"||item.id==="bac-10");
type PanelMode="sizes"|"information";
type Props={initialSize?:string;product:Product|null;open:boolean;onOpenChange:(open:boolean)=>void;onProductChange?:(id:string)=>void};

export default function ProductDrawer({product,open,...props}:Props){
 if(!open||!product)return null;
 const solution=solutions.some(item=>item.id===product.id);
 return <Viewer key={solution?"solutions":product.id} {...props} product={product} isSolution={solution}/>;
}

function Viewer({product,initialSize,isSolution,onOpenChange,onProductChange}:Omit<Props,"product"|"open">&{product:Product;isSolution:boolean}){
 const {ready,convertUsdAmount,currency}=useLocaleMoney();
 const [selection,setSelection]=useState<{id:string;size:string;pack:number}|null>(null);
 const [halfTurns,setHalfTurns]=useState(0);
 const viewIndex=Math.abs(halfTurns%2);
 const swipe=useRef<{pointerId:number;x:number;y:number}|null>(null);
 const [panel,setPanel]=useState<PanelMode>("sizes");
 const [bagCount,setBagCount]=useState(0);
 const [error,setError]=useState("");
 const [extraInformation,setExtraInformation]=useState("");
 const dialog=useRef<HTMLDivElement>(null);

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
  const previousOverflow=document.body.style.overflow;
  const previousFocus=document.activeElement;
  document.body.style.overflow="hidden";
  if(!document.getElementById("gate-title"))dialog.current?.focus({preventScroll:true});
  return()=>{
   document.body.style.overflow=previousOverflow;
   if(previousFocus instanceof HTMLElement&&previousFocus.isConnected)previousFocus.focus({preventScroll:true});
  };
 },[]);

 const productId=product.id;
 useEffect(()=>{
  const details=document.querySelector<HTMLTemplateElement>(`template[data-viewer-information="${productId}"]`);
  setExtraInformation(details?.innerHTML??"");
 },[productId]);
 const choices=(isSolution?solutions:[product]).flatMap(choicesFor);
 const linkedChoice=initialSize&&(choices.find(item=>item.id===productId&&item.size===initialSize)
  ??choices.find(item=>item.size===initialSize));
 const linked=linkedChoice?{id:linkedChoice.id,size:linkedChoice.size,pack:0}:null;
 const previewed=isSolution&&selection?.id!==productId?null:selection;
 const active=previewed??linked??startingOffer(product,currency,convertUsdAmount).selection;
 const selected=choices.find(item=>item.id===active?.id&&item.size===active?.size)
  ??choices.find(item=>item.id===productId)??choices[0];
 const option=selected.packs[active?.pack??0]??selected.packs[0];
 const scheduled=selected.priceUSD===undefined;
 const views=supplyViews[product.code]??["front","back"];
 const image=productImage(product,selected.size);
 const imageLabel=product.name+" "+selected.label;

 const cents=ready?priceCents(selected,option,currency,convertUsdAmount):null;
 const available=cents!==null&&Number.isSafeInteger(cents)&&cents>0;
 const money=new Intl.NumberFormat("en-CA",{style:"currency",currency,currencyDisplay:"narrowSymbol"});
 const total=!ready?"—":available?money.format(cents/100):"Unavailable";
 const unit=productId==="insulin-syringes"?"syringe":productId==="alcohol-prep-pads"?"pad":product.group==="Products"?"vial":"bottle";
 const canRotate=!scheduled;
 const vial=canRotate&&(product.group==="Products"||isSolution||productId==="bacteriostatic-water");
 const imageScale=product.group==="Products"?0.94:1;
 const rotate=(direction:1|-1)=>setHalfTurns(n=>n+direction);

 useEffect(()=>{
  const onKey=(event:KeyboardEvent)=>{
   if(event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||document.getElementById("gate-title"))return;
   if(event.key==="Tab"&&dialog.current){
    const nodes=Array.from(dialog.current.querySelectorAll<HTMLElement>("a[href],button:not(:disabled),summary")).filter(el=>el.getClientRects().length);
    if(!nodes.length)return;
    const first=nodes[0],last=nodes[nodes.length-1];
    if(document.activeElement===dialog.current||!dialog.current.contains(document.activeElement)||document.activeElement===(event.shiftKey?first:last)){
     event.preventDefault();
     (event.shiftKey?last:first).focus();
    }
   }
   const headerFocus=document.activeElement?.closest(".pure-viewer-header");
   if(canRotate&&!headerFocus&&(event.key==="ArrowLeft"||event.key==="ArrowRight")){
    event.preventDefault();
    setHalfTurns(n=>n+(event.key==="ArrowRight"?1:-1));
   }
   if(event.key==="Escape"){
    const menu=dialog.current?.querySelector<HTMLDetailsElement>(".pure-viewer-header .pure-public-menu[open]");
    if(menu){
     event.preventDefault();
     menu.open=false;
     menu.querySelector("summary")?.focus();
     return;
    }
    if(panel==="information")setPanel("sizes");
    else onOpenChange(false);
   }
  };
  window.addEventListener("keydown",onKey);
  return()=>window.removeEventListener("keydown",onKey);
 },[panel,canRotate,onOpenChange]);

 function preview(choice:SizeChoice,pack=0){
  setError("");
  setSelection({id:choice.id,size:choice.size,pack});
  if(choice.id!==selected.id||choice.size!==selected.size)setHalfTurns(0);
  const changedProduct=isSolution&&choice.id!==productId;
  // Fixed-price pack SKUs belong in the bag, not in the public viewer URL.
  const explicitViewer=viewerOfferPath(window.location.href,changedProduct?choice.id:productId,choice.size);
  if(changedProduct||explicitViewer){
   const href=explicitViewer||productPath(choice.id);
   if(changedProduct&&!onProductChange){window.location.replace(href);return;}
   const state=window.history.state?.pureProductOverlay?{...window.history.state,id:choice.id}:window.history.state;
   window.history.replaceState(state,"",href);
   if(changedProduct)onProductChange?.(choice.id);
  }
 }

 function addVariant(nextSize:string){
  if(!available||nextSize!==option.size)return;
  try{
   if(scheduled)addFormatLine(selected.id,nextSize);
   else{
    const lines=readCart();
    const current=lines.find(line=>line.id===selected.id&&line.size===nextSize);
    const expected=(current?.qty??0)+option.qty;
    if(expected>100||(!current&&lines.length>=60))throw Error("Bag limit reached. Review your quantities before adding more.");
    addCartLine(lines,selected.id,nextSize,option.qty);
    if(readCart().find(line=>line.id===selected.id&&line.size===nextSize)?.qty!==expected)throw Error("Could not save this selection. Check your bag.");
   }
   openBag();
  }catch(reason){setError(reason instanceof Error?reason.message:"Check your bag and try again.");}
 }

 function openBag(){
  if(readProductPath(window.location.pathname)&&!window.history.state?.pureProductOverlay){
   // Cart's route mounts the existing signed checkout after navigation.
   window.location.assign("/cart");
   return;
  }
  onOpenChange(false);
  window.setTimeout(()=>window.dispatchEvent(new Event("pure:open-cart")),0);
 }

 return <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={`viewer-title-${productId}`} className={`pure-viewer fixed inset-0 z-[45] overflow-y-auto ${styles.viewer}`}>
  <script type="application/ld+json" dangerouslySetInnerHTML={{__html:productMarkup(product,currency,convertUsdAmount)}}/>
  <p className="sr-only">Full-screen product viewer with image navigation, size selection, information and checkout controls.</p>
  <header className="pure-header pure-public-header pure-viewer-header">
   <div className="pure-identity">
    <button type="button" onClick={()=>onOpenChange(false)} aria-label="Back to catalog" className="grid size-11 place-items-center"><ChevronLeft size={24} strokeWidth={1.8}/></button>
    <PureMark home/>
   </div>
   <StoreNavigation/>
   <div className="pure-actions">
    <a href="/search" aria-label="Search"><Search/></a>
    <button type="button" onClick={openBag} aria-label={`Open checkout, ${bagCount} item${bagCount===1?"":"s"}`} className="inline-flex h-16 min-w-12 items-center justify-end text-base">
     <Bag count={bagCount}/>
    </button>
    <StoreMobileNavigation/>
   </div>
  </header>

  <section className="relative flex min-h-dvh flex-col items-center justify-center px-4 pb-8 pt-16">
   <div className={`relative w-full max-w-[900px] shrink-0 h-[40vh] min-h-[200px] max-h-[620px] ${styles.stage}`}>
    {canRotate&&<button type="button" onClick={()=>rotate(-1)} aria-label="Previous product image" className={styles.previous}><ChevronLeft size={24} strokeWidth={1.7}/></button>}
    <div key={scheduled?selected.size:image} className={vial?`${styles.photo} ${styles.vial}`:styles.photo}
     onPointerDown={event=>{
      if(!canRotate||!event.isPrimary||event.button!==0){swipe.current=null;return;}
      event.currentTarget.setPointerCapture(event.pointerId);
      swipe.current={pointerId:event.pointerId,x:event.clientX,y:event.clientY};
     }}
     onLostPointerCapture={()=>{swipe.current=null;}}
     onPointerUp={event=>{
      const start=swipe.current;
      swipe.current=null;
      if(!start||start.pointerId!==event.pointerId)return;
      const dx=event.clientX-start.x,dy=Math.abs(event.clientY-start.y);
      if(Math.abs(dx)>=40&&Math.abs(dx)>dy*1.5)rotate(dx<0?1:-1);
     }}>
     {scheduled?<div key={selected.size} className={styles.scheduled} role="img" aria-label={imageLabel}>
      <FormatPhoto name={product.name} group={product.group} selected={option.size}/>
     </div>:views.map((side,index)=><Image key={image+side} src={index===0?image:image.replace(/\.webp$/,"-back.webp")}
      alt={`${imageLabel}, ${side} view`} aria-hidden={index!==viewIndex} fill unoptimized loading="eager" draggable={false}
      sizes="(max-width: 639px) 88vw, 680px" className={styles.view}
      style={{transform:`scale(${imageScale})`}}/>)}
     {vial&&<VialTurn halfTurns={halfTurns} water={product.group==="Supplies"} scale={imageScale}/>}
    </div>
    {canRotate&&<button type="button" onClick={()=>rotate(1)} aria-label="Next product image" className={styles.next}><ChevronRight size={24} strokeWidth={1.7}/></button>}
   </div>

   <div className="flex w-full flex-col items-center text-center">
    <div className="flex h-11 items-center justify-center" role="group" aria-label="Product views">
     {canRotate&&<>
      <span className="sr-only" aria-live="polite">{views[viewIndex]} view, {viewIndex+1} of {views.length}</span>
      {views.map((side,index)=><button key={side} type="button" onClick={()=>{if(index!==viewIndex)rotate(index===1?1:-1);}} aria-label={`Show ${side} view`} aria-pressed={index===viewIndex} className="grid size-11 place-items-center">
       <span className={styles.dot}/>
      </button>)}
     </>}
    </div>

    <h1 id={`viewer-title-${productId}`} className="pure-viewer-title">{product.name}{isSolution?" "+selected.label:""}</h1>
    {!isSolution&&<p className={styles.summary}>{productId==="insulin-syringes"?selected.label.replace(/ · 10-Pack$/,""):selected.label}{selected.packs.length>1?" · "+(productId==="insulin-syringes"?option.label:option.units+" "+unit+(option.units===1?"":"s")):""}</p>}
    <div className={styles.amount} aria-live="polite" aria-atomic="true" aria-busy={!ready}>
     <strong>{total}</strong>
     {available&&option.units>1&&<span>{money.format(Math.round(cents/option.units)/100)} per {unit}</span>}
    </div>
    <div className={styles.options} role="group" aria-label={`Choose ${product.name} option`}>
     {choices.length>1&&<>
      <p className={styles.caption}>Select size</p>
      <div role="group" aria-label="Size" className={styles.choices}>
       {choices.map(choice=><button key={choice.id+":"+choice.size} type="button" onClick={()=>preview(choice,Math.max(0,choice.packs.findIndex(item=>item.units===option.units)))} aria-pressed={selected===choice}>{choice.label}</button>)}
      </div>
     </>}
     {selected.packs.length>1&&<>
      <p className={styles.caption}>{productId==="insulin-syringes"?"Pack quantity":product.group==="Products"?"Vials per pack":"Bottles per pack"}</p>
      <div role="group" aria-label="Pack quantities" className={styles.choices}>
       {selected.packs.map((item,i)=><button type="button" key={item.size+":"+item.qty} aria-pressed={option===item} onClick={()=>preview(selected,i)}>{item.label}</button>)}
      </div>
     </>}
     <button type="button" className="pure-select-size" disabled={!available} onClick={()=>addVariant(option.size)}>Add to bag</button>
     {error&&<p className="mt-3 text-sm text-red-800" role="alert">{error}</p>}
     <button type="button" aria-controls="pure-product-information" aria-label={panel==="information"?"Hide product information":"Show product information"}
      aria-expanded={panel==="information"} onClick={()=>panel==="information"?setPanel("sizes"):setPanel("information")} className={styles.infoLink}>
      {panel==="information"?"Hide product information":"Product information"}
     </button>
     <div id="pure-product-information" hidden={panel!=="information"} className="mx-auto max-w-[620px] px-5 text-sm leading-6">
      <p>{product.description}</p>
      <ProductReference product={product}/>
      {extraInformation&&<div className="pure-record" dangerouslySetInnerHTML={{__html:extraInformation}}/>}
     </div>
    </div>
    <p className="text-[13px] text-neutral-600">For laboratory research only. Not for human or animal use.</p>
   </div>
  </section>
 </div>;
}
