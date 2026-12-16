"use client";

import Image from "next/image";
import {useEffect,useRef,useState} from "react";
import {ChevronLeft,ChevronRight} from "lucide-react";
import Bag from "./bag";
import ProductReference from "./product-reference";
import FormatPhoto from "./format-photo";
import {catalogPacks} from "@/lib/catalog-packs";
import {formats,formatId,formatSelection,type Row} from "@/lib/format-options";
import {packAmount} from "@/lib/supply-prices";
import {addCartLine,addFormatLine,cartCount,readCart} from "@/lib/cart";
import {products,type Product} from "@/lib/products";
import {productImage,productMarkup} from "@/lib/product-markup";
import {useLocaleMoney} from "@/lib/use-locale";
import styles from "./product-drawer.module.css";

const supplyViews:Record<string,readonly [string,string]>={
 "SY-01":["angled","upright"],"VO-01":["front","angled"],"TP-01":["closed","open"],
 "SC-01":["rear","angled"],"VC-01":["top","underside"]
};

// The 30 mL supply has its own route. The 3 mL and 10 mL items share one picker.
const solutions=products.filter(item=>item.id==="bac-3"||item.id==="bac-10");
type PanelMode="sizes"|"information";
type Props={initialSize?:string;product:Product|null;open:boolean;onOpenChange:(open:boolean)=>void;onProductChange?:(id:string)=>void};
type PackOption={size:string;label:string;qty:number;units:number};
type SizeChoice={id:string;size:string;label:string;priceUSD?:number;packs:PackOption[]};
const readable=(value:string)=>value.replace(/(\d)(mg|mL|mm|mcg|IU)\b/gi,"$1 $2");

function buildChoices(product:Product){
 const syringes=product.id==="insulin-syringes";
 const pads=product.id==="alcohol-prep-pads";
 const choices:SizeChoice[]=product.variants.map(entry=>{
  const packs=catalogPacks.filter(pack=>pack.id===product.id&&pack.size===entry.size);
  const quantityLabel=(qty:number)=>syringes?qty*10+" count":String(qty);
  return {
   id:product.id,size:entry.size,label:readable(entry.sizeLabel??entry.size),priceUSD:entry.priceUSD,
   packs:[1,...packs.map(pack=>pack.qty)].map(qty=>({
    size:entry.size,label:quantityLabel(qty),qty,units:qty*(syringes?10:pads?100:1)
   }))
  };
 });

 // A scheduled pack is one cart line with its own quoted price. Unlike regular
 // multiples above, its printed quantity must never multiply the cart total.
 for(const row of formats[product.group] as Row[]){
  if(row.productId!==product.id)continue;
  const id=formatId(product.group,row.name);
  for(const label of row.variants){
   if(!formatSelection(id,label))continue;
   const [strength,pack]=label.split(" / ");
   const units=parseInt(pack||label,10)||1;
   let choice=choices.find(entry=>entry.id===id&&entry.size===strength);
   if(!choice){
    choice={id,size:strength,label:readable(strength),packs:[]};
    choices.push(choice);
   }
   choice.packs.push({size:label,label:String(units),qty:1,units});
  }
 }
 for(const choice of choices)choice.packs.sort((a,b)=>a.units-b.units);
 if(pads)choices.sort((a,b)=>a.packs[0].units-b.packs[0].units);
 return choices;
}

type ConvertUsd=(value:number)=>number;
const catalogChoices=new Map(products.map(product=>[product.id,buildChoices(product)]));
const choicesFor=(product:Product)=>catalogChoices.get(product.id)??buildChoices(product);

// Checkout rounds the converted unit first. Fixed-price format packs are already
// quoted in regional cents and must not be converted a second time.
function priceCents(choice:SizeChoice,pack:PackOption,currency:string,convertUsdAmount:ConvertUsd){
 return choice.priceUSD===undefined?packAmount(choice.id,pack.size,currency)
  :Math.round(convertUsdAmount(choice.priceUSD)*100)*pack.qty;
}

export function startingOffer(product:Product,currency:string,convertUsdAmount:ConvertUsd){
 const offers=choicesFor(product).flatMap(choice=>choice.packs.map((option,pack)=>({
  cents:priceCents(choice,option,currency,convertUsdAmount)??0,
  id:choice.id,size:option.size,label:choice.label,scheduled:choice.priceUSD===undefined,
  selection:{id:choice.id,size:choice.size,pack}
 }))).filter(item=>Number.isSafeInteger(item.cents)&&item.cents>0);
 const best=offers.reduce((prior,item)=>item.cents<prior.cents?item:prior,offers[0]);
 // Every catalog item has a regular variant, even when no pack is mapped.
 return {...best,from:offers.length>1||product.id==="bac-3"};
}

export default function ProductDrawer({product,open,...props}:Props){
 if(!open||!product)return null;
 const solution=solutions.some(item=>item.id===product.id);
 return <Viewer key={solution?"solutions":product.id} {...props} product={product} isSolution={solution}/>;
}

function Viewer({product,initialSize,isSolution,onOpenChange,onProductChange}:Omit<Props,"product"|"open">&{product:Product;isSolution:boolean}){
 const {ready,convertUsdAmount,currency}=useLocaleMoney();
 const [selection,setSelection]=useState<{id:string;size:string;pack:number}|null>(null);
 const [viewIndex,setViewIndex]=useState(0);
 const swipe=useRef<{pointerId:number;x:number;y:number}|null>(null);
 const [panel,setPanel]=useState<PanelMode>("sizes");
 const [bagCount,setBagCount]=useState(0);
 const [error,setError]=useState("");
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
 const choices=(isSolution?solutions:[product]).flatMap(choicesFor);
 const linked=initialSize&&product.variants.some(item=>item.size===initialSize)
  ?{id:productId,size:initialSize,pack:0}:null;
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

 const rotate=()=>setViewIndex(index=>1-index);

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
   if(canRotate&&(event.key==="ArrowLeft"||event.key==="ArrowRight")){
    event.preventDefault();
    setViewIndex(index=>1-index);
   }
   if(event.key==="Escape"){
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
  if(choice.id!==selected.id||choice.size!==selected.size)setViewIndex(0);
  if(isSolution&&choice.id!==productId){
   if(!onProductChange){window.location.replace("/product/"+choice.id);return;}
   const state=window.history.state?.pureProductOverlay?{...window.history.state,id:choice.id}:window.history.state;
   window.history.replaceState(state,"","/product/"+choice.id);
   onProductChange(choice.id);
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
  onOpenChange(false);
  window.setTimeout(()=>window.dispatchEvent(new Event("pure:open-cart")),0);
 }

 return <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={`viewer-title-${productId}`} className={`pure-viewer fixed inset-0 z-[45] overflow-y-auto ${styles.viewer}`}>
  <script type="application/ld+json" dangerouslySetInnerHTML={{__html:productMarkup(product,currency,convertUsdAmount)}}/>
  <p className="sr-only">Full-screen product viewer with image navigation, size selection, information and checkout controls.</p>
  <header className="fixed inset-x-0 top-0 z-20 flex h-16 items-center justify-between">
   <button type="button" onClick={()=>onOpenChange(false)} aria-label="Back to catalog" className="grid size-11 place-items-center"><ChevronLeft size={24} strokeWidth={1.8}/></button>
   <a className="pure-wordmark" href="/">Pure</a>
   <button type="button" onClick={openBag} aria-label={`Open checkout, ${bagCount} item${bagCount===1?"":"s"}`} className="inline-flex h-16 min-w-12 items-center justify-end text-base">
    <Bag count={bagCount}/>
   </button>
  </header>

  <section className="relative flex min-h-dvh flex-col items-center justify-center px-4 pb-8 pt-16">
   <div className={`relative w-full max-w-[900px] shrink-0 h-[40vh] min-h-[200px] max-h-[620px] ${styles.stage}`}>
    {canRotate&&<button type="button" onClick={rotate} aria-label="Previous product image" className={styles.previous}><ChevronLeft size={24} strokeWidth={1.7}/></button>}
    <div key={scheduled?selected.size:image} className={styles.photo}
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
      const dx=Math.abs(event.clientX-start.x),dy=Math.abs(event.clientY-start.y);
      if(dx>=40&&dx>dy*1.5)rotate();
     }}>
     {scheduled?<div key={selected.size} className={styles.scheduled} role="img" aria-label={imageLabel}>
      <FormatPhoto name={product.name} group={product.group} selected={option.size}/>
     </div>:views.map((side,index)=><Image key={image+side} src={index===0?image:image.replace(/\.webp$/,"-back.webp")}
      alt={`${imageLabel}, ${side} view`} aria-hidden={index!==viewIndex} fill unoptimized loading="eager" draggable={false}
      sizes="(max-width: 639px) 88vw, 680px" className={styles.view}
      style={{transform:`scale(${product.group==="Products"?0.94:1})`}}/>)}
    </div>
    {canRotate&&<button type="button" onClick={rotate} aria-label="Next product image" className={styles.next}><ChevronRight size={24} strokeWidth={1.7}/></button>}
   </div>

   <div className="flex w-full flex-col items-center text-center">
    <div className="flex h-11 items-center justify-center" role="group" aria-label="Product views">
     {canRotate&&<>
      <span className="sr-only" aria-live="polite">{views[viewIndex]} view, {viewIndex+1} of {views.length}</span>
      {views.map((side,index)=><button key={side} type="button" onClick={()=>setViewIndex(index)} aria-label={`Show ${side} view`} aria-pressed={index===viewIndex} className="grid size-11 place-items-center">
       <span className={`size-1.5 rounded-full ${index===viewIndex?"bg-black":"bg-black/20"}`}/>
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
     </div>
    </div>
    <p className="text-[13px] text-neutral-600">For laboratory research only. Not for human or animal use.</p>
   </div>
  </section>
 </div>;
}
