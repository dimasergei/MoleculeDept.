"use client";

import Image from "next/image";
import {useEffect,useRef,useState} from "react";
import {ChevronDown,ChevronLeft,ChevronRight,Search,X,ZoomIn,ZoomOut} from "lucide-react";
import {StoreNavigation,StoreMobileNavigation} from "./public-store-navigation";
import Bag from "./bag";
import publicNavigation from "@/lib/public-navigation.json";
import PureMark from "./pure-mark";
import ProductReference,{highlights} from "./product-reference";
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

function familyFor(item:Product){
 if(item.group==="Supplies")return "Accessories";
 if(["retatrutide","tirzepatide","semaglutide"].includes(item.id))return "GLP-1";
 if(["ghk-cu","glow","klow"].includes(item.id))return "BluCu";
 if(item.category==="Research blends"||["mots-c","tb-500"].includes(item.id))return "Stack";
 return "Peptides";
}

// The 30 mL supply has its own route. The 3 mL and 10 mL items share one picker.
const solutions=products.filter(item=>item.id==="bac-3"||item.id==="bac-10");
type Sample={product_id:string;size:string;report_id:string;lab_name:string;lot:string;report_date:string;document_url:string;document_pages?:string[]};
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
 const [records,setRecords]=useState<Sample[]|null>(null);
 const [chapter,setChapter]=useState("Overview");
 const [closeView,setCloseView]=useState<"label"|"package">("label");
 const chapters=useRef<HTMLDialogElement>(null);
 const verification=useRef<HTMLDialogElement>(null);
 const overview=useRef<HTMLElement>(null);
 const [topic,setTopic]=useState(0);
 const story=useRef<HTMLElement>(null);
 const journal=useRef<HTMLAnchorElement>(null);
 const {topics,article:[poster,headline,href]}=highlights(product);
 const tour=useRef<HTMLElement>(null);
 useEffect(()=>{
  const host=tour.current;
  if(!host)return;
  host.dataset.ptReady="";
  document.dispatchEvent(new Event("pure:turntable"));
  return ()=>{delete host.dataset.ptReady;queueMicrotask(()=>document.dispatchEvent(new Event("pure:turntable")))};
 },[]);
 const closeUp=useRef<HTMLElement>(null);
 const [halfTurns,setHalfTurns]=useState(0);
 const viewIndex=Math.abs(halfTurns%2);
 const swipe=useRef<{pointerId:number;x:number;y:number}|null>(null);
 const [zoomed,setZoomed]=useState(false);
 const chooser=useRef<HTMLDivElement>(null);
 const infoButton=useRef<HTMLButtonElement>(null);
 const infoOrigin=useRef<HTMLButtonElement|null>(null);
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
  if(!details){setExtraInformation("");return;}
  // The published document includes a price for the original URL. Keep the
  // size comparison table, but leave the live offer to the configurator.
  const copy=details.cloneNode(true) as HTMLTemplateElement;
  for(const node of Array.from(copy.content.children)){
   if(node.matches("p")&&(node.querySelector("small")?.textContent==="per unit"||node.textContent?.startsWith("Retail unit price")))node.remove();
  }
  setExtraInformation(copy.innerHTML);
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
 const supply=product.group==="Supplies";
 const family=familyFor(product);
 const familyHref=publicNavigation.find(([name])=>name===family)?.[1]??"/series/shop";
 const related=products.filter(item=>familyFor(item)===family&&item.id!==productId&&!(isSolution&&solutions.includes(item))).slice(0,3);
 const reportLink="/coas/search?product="+encodeURIComponent(productId)+"&size="+encodeURIComponent(selected.size);
 const samples=records?.filter(r=>r.product_id===productId&&r.size===selected.size)??[];
 const supportOnly=supply&&!isSolution;
 const packLabel=selected.packs.length>1?(productId==="insulin-syringes"?option.label:option.units+" "+unit+(option.units===1?"":"s")):"";
 const printed=productId==="insulin-syringes"?selected.label.replace(/ · 10-Pack$/,""):selected.label;
 const choiceLabel=[printed,packLabel].filter(Boolean).join(" · ");
 // The archive includes supplier references for more sizes than the short
 // product description. Never substitute a neighboring size or a lot match.
 useEffect(()=>{
  const json=document.getElementById("pure-matched-reports")?.textContent;
  if(json)try{setRecords(JSON.parse(json))}catch{setRecords(null)}
  const url=new URL(window.location.href);
  const value=url.searchParams.get("size"),units=url.searchParams.get("pack");
  const choice=choices.find(c=>c.size===value&&(!isSolution||c.id===productId));
  if(choice){
   const pack=choice.packs.findIndex(p=>String(p.units)===units);
   setSelection({id:choice.id,size:choice.size,pack:Math.max(0,pack)});
  }
  if(url.hash==="#configure"){
   const frame=requestAnimationFrame(()=>{
    chooser.current?.focus({preventScroll:true});
    chooser.current?.scrollIntoView({block:"start",behavior:"instant"});
   });
   return ()=>cancelAnimationFrame(frame);
  }
 },[productId]);
 useEffect(()=>{
  const container=dialog.current;
  if(!container)return;
  let frame=0;
  const update=()=>{
   frame=0;
   const edge=(container.querySelector("nav[aria-label='Product navigation']")?.getBoundingClientRect().bottom??96)+65;
   const visible=([["Details",infoButton.current],["Journal",journal.current],["Highlights",story.current],["A closer look",closeUp.current],["360° view",tour.current],["Options",chooser.current]] as const)
    .find(([,el])=>el&&el.getBoundingClientRect().top<=edge);
   setChapter(visible?.[0]??"Overview");
  };
  const schedule=()=>{if(!frame)frame=requestAnimationFrame(update)};
  container.addEventListener("scroll",schedule,{passive:true});
  window.addEventListener("resize",schedule);
  schedule();
  return ()=>{container.removeEventListener("scroll",schedule);window.removeEventListener("resize",schedule);cancelAnimationFrame(frame)};
 },[]);
 function openReports(){
  chapters.current?.close();
  verification.current?.showModal();
 }
 function goTo(label:string){
  chapters.current?.close();
  if(label==="Details")setPanel("information");
  jump(label==="360° view"?tour.current:label==="Journal"?journal.current:label==="Highlights"?story.current:label==="Details"?infoButton.current:label==="Options"?chooser.current:label==="A closer look"?closeUp.current:overview.current);
 }
 function jump(node:HTMLElement|null){
  node?.focus({preventScroll:true});
  node?.scrollIntoView({block:"start",behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
 }


 useEffect(()=>{
  const onKey=(event:KeyboardEvent)=>{
   if(event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||document.querySelector("dialog[open], #gate-title"))return;
   if(event.key==="Tab"&&dialog.current){
    const nodes=Array.from(dialog.current.querySelectorAll<HTMLElement>("a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),summary")).filter(el=>el.getClientRects().length);
    if(!nodes.length)return;
    const first=nodes[0],last=nodes[nodes.length-1];
    if(document.activeElement===dialog.current||!dialog.current.contains(document.activeElement)||document.activeElement===(event.shiftKey?first:last)){
     event.preventDefault();
     (event.shiftKey?last:first).focus();
    }
   }
   const focused=document.activeElement;
   const galleryFocus=focused===dialog.current||focused===overview.current||focused?.closest("[data-product-gallery]");
   if(canRotate&&galleryFocus&&(event.key==="ArrowLeft"||event.key==="ArrowRight")){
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
    if(zoomed){setZoomed(false);return;}
    if(panel==="information"){
     setPanel("sizes");
     (infoOrigin.current??infoButton.current)?.focus();
    }else onOpenChange(false);
   }
  };
  window.addEventListener("keydown",onKey);
  return()=>window.removeEventListener("keydown",onKey);
 },[panel,canRotate,zoomed,onOpenChange]);

 function preview(choice:SizeChoice,pack=0){
  setError("");
  setSelection({id:choice.id,size:choice.size,pack});
  if(choice.id!==selected.id||choice.size!==selected.size){setHalfTurns(0);setZoomed(false)}
  const changedProduct=isSolution&&choice.id!==productId;
  // Fixed-price pack SKUs belong in the bag, not in the public viewer URL.
  const explicitViewer=viewerOfferPath(window.location.href,changedProduct?choice.id:productId,choice.size);
  if(changedProduct||explicitViewer){
   const url=new URL(explicitViewer||productPath(choice.id),window.location.origin);
   const option=choice.packs[pack];
   if(pack>0&&option)url.searchParams.set("pack",String(option.units));
   else url.searchParams.delete("pack");
   const href=url.pathname+url.search;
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

  <nav className={styles.local} aria-label="Product navigation">
   <div>
    <button type="button" onClick={()=>goTo("Overview")} className={styles.productJump} aria-label={product.name+" overview"}>{product.name}</button>
    <button className={styles.explore} type="button" aria-label="Explore product" aria-controls="product-chapters" aria-haspopup="dialog" onClick={()=>chapters.current?.showModal()}>Explore <ChevronDown size={15}/></button>
    <button className={styles.wideLink} type="button" onClick={()=>goTo("A closer look")}>A closer look</button>
    <button className={styles.wideLink} type="button" onClick={event=>{infoOrigin.current=event.currentTarget;goTo("Details");}}>Details</button>
    <button type="button" aria-haspopup="dialog" onClick={openReports}>{supportOnly?"Support":"Verify"}</button>
    <button type="button" className={styles.buy} onClick={()=>goTo("Options")}>Buy</button>
   </div>
  </nav>
  <dialog ref={chapters} id="product-chapters" aria-labelledby="chapter-name" className={styles.sheet} onClick={e=>{if(e.target===e.currentTarget)chapters.current?.close()}}>
   <div>
    <button type="button" className={styles.closeSheet} onClick={()=>chapters.current?.close()} aria-label="Close chapters"><X size={19}/></button>
    <h2 id="chapter-name">{product.name}</h2>
    <p>{choiceLabel}{available?" · "+total+" "+currency:""}</p>
    <nav aria-label="Product chapters" className={styles.chapters}>
     {["Overview","Options","360° view","A closer look","Highlights","Journal","Details"].map(label=><button key={label} type="button" aria-current={chapter===label?"location":undefined} onClick={()=>goTo(label)}>{label}</button>)}
    </nav>
    <button type="button" className={styles.inlineLink} onClick={openReports}>{supportOnly?"Product support":"Verify this size"} <ChevronRight size={15}/></button>
    <a className={styles.inlineLink} href={familyHref}>Explore {family} <ChevronRight size={15}/></a>
   </div>
  </dialog>
  <dialog ref={verification} className={styles.sheet} aria-labelledby="record-name" onClick={e=>{if(e.target===e.currentTarget)verification.current?.close()}}>
   <div>
    <button type="button" className={styles.closeSheet} onClick={()=>verification.current?.close()} aria-label="Close product records"><X size={19}/></button>
    <h2 id="record-name">{product.name}</h2>
    <p>{choiceLabel} · {product.code}</p>
    {supportOnly?<p>For questions about this item, include the product code and the package description when you contact Pure.</p>:<>
     <div data-pure-lot="" data-product={productId} data-size={selected.size}/>
     <h3>Supplier reports</h3>
     {samples.length?<>
      <p>Each report covers a submitted sample. Match the lot on your package before relying on a result.</p>
      {samples.map(r=><div key={r.lab_name+r.report_id+r.lot} className={styles.sample}>
       <strong>{r.lab_name}</strong><span>Report {r.report_id} · {r.report_date}</span><span>Lot · {r.lot}</span>{(r.document_pages?.length?r.document_pages:[r.document_url]).map((url,i,pages)=>
        <a key={url} href={url} target="_blank" rel="noopener noreferrer">
         {pages.length===1?"Open original report":"Report page "+(i+1)+" of "+pages.length} ↗
        </a>)}
      </div>)}
     </>:<p>{records?"No supplier report is listed here for this size.":"Check the archive for this exact product and size."}</p>}
     <a href={reportLink} className={styles.inlineLink} target="_blank" rel="noopener noreferrer">Search this size in the archive ↗</a>
     <p>If your lot is missing, unreadable or different, send the order number and a photo of the label to customer care.</p>
    </>}
    <a className={styles.inlineLink} href="/customer-care" target="_blank" rel="noopener noreferrer">Contact Pure ↗</a>
   </div>
  </dialog>

  <section ref={overview} tabIndex={-1} className={styles.layout} data-family={family}>
   <div className={styles.heading}>
    <h1 id={`viewer-title-${productId}`} className="pure-viewer-title">{product.name}{isSolution?" "+selected.label:""}</h1>
    <p>{product.description}</p>
   </div>
   <div className={styles.gallery} data-product-gallery="">
   <div className={`max-h-[620px] ${styles.stage}`} data-zoomed={zoomed}>
    <button type="button" className={styles.zoom} aria-label={zoomed?"Zoom out":"Zoom in"} onClick={()=>setZoomed(value=>!value)}>
     {zoomed?<ZoomOut size={20}/>:<ZoomIn size={20}/>}
    </button>
    {canRotate&&<button type="button" onClick={()=>rotate(-1)} aria-label="Previous product image" className={styles.previous}><ChevronLeft size={24} strokeWidth={1.7}/></button>}
    <div className={styles.window}><div key={scheduled?selected.size:image} className={vial?`${styles.photo} ${styles.vial}`:styles.photo}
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
    </div></div>
    {canRotate&&<button type="button" onClick={()=>rotate(1)} aria-label="Next product image" className={styles.next}><ChevronRight size={24} strokeWidth={1.7}/></button>}
   </div>

    {canRotate&&<div className={styles.views} role="group" aria-label="Product views">
      <span className="sr-only" aria-live="polite">{views[viewIndex]} view, {viewIndex+1} of {views.length}</span>
      {views.map((side,index)=><button key={side} type="button" onClick={()=>{if(index!==viewIndex)rotate(index===1?1:-1);}} aria-label={`Show ${side} view`} aria-pressed={index===viewIndex} className="grid size-11 place-items-center">
       <span className={styles.dot}/>
      </button>)}
    </div>}
    <button type="button" className="pt-link" onClick={()=>goTo("360° view")}>View in 360°</button>
   </div>

   <div ref={chooser} aria-label={product.name+" options"} id="configure" tabIndex={-1} className={styles.configuration}>
    <p className={styles.summary} aria-live="polite">{choiceLabel}</p>
    <div className={styles.amount} aria-live="polite" aria-atomic="true" aria-busy={!ready}>
     <strong>{total}</strong>{available&&<span>{currency}</span>}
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
     <button type="button" className={styles.inlineLink} aria-haspopup="dialog" onClick={openReports}>{supportOnly?"Questions about this item?":"Check reports for this size"} <ChevronRight size={15}/></button>
     <button type="button" className="pure-select-size" disabled={!available} onClick={()=>addVariant(option.size)}>Add to bag</button>
     {error&&<p className="mt-3 text-sm text-red-800" role="alert">{error}</p>}
    </div>
    <p className={styles.notice}>For laboratory research only. Not for human or animal use.</p>
   </div>
  </section>

  <section ref={tour} data-pure-turntable="" data-id={productId} data-name={product.name} data-size={selected.size} data-code={product.code} data-image={scheduled?"":image} id="view-360" aria-label={product.name+" 360° view"} tabIndex={-1}/>

  <section ref={closeUp} data-inspection="" tabIndex={-1} className={styles.inspection} aria-labelledby="close-heading">
   <h2 id="close-heading">A closer look.</h2>
   <div className={styles.inspectStage} data-vial={vial} data-mode={closeView}>
    <div className={styles.macro} aria-hidden="true" key={imageLabel}>
     {scheduled?<div className={styles.scheduled}><FormatPhoto name={product.name} group={product.group} selected={option.size}/></div>:
      <Image loading="lazy" src={image} alt="" width={820} height={820} unoptimized/>}
    </div>
    <div className={styles.inspectText}>
     <div role="group" aria-label="Inspect packaging" className={styles.segment}>
      <button type="button" aria-pressed={closeView==="label"} onClick={()=>setCloseView("label")}>{vial?"Label":"Detail"}</button>
      <button type="button" aria-pressed={closeView==="package"} onClick={()=>setCloseView("package")}>Package</button>
     </div>
     <div key={closeView+imageLabel} aria-live="polite">
      <h3>{closeView==="label"?product.name:printed}</h3>
      <p>{closeView==="label"?printed:packLabel||product.name}</p>
      <p>{closeView==="label"?"Catalog code "+product.code:"Selected format · "+family}</p>
     </div>
     <button type="button" className={styles.inlineLink} onClick={()=>goTo("Options")}>Review options <ChevronRight size={16}/></button>
    </div>
   </div>
  </section>
  <section ref={story} tabIndex={-1} className={styles.story} aria-labelledby="story-heading">
   <h2 id="story-heading">{supply?`Get to know ${product.name}.`:`What is ${product.name}?`}</h2>
   <div className={styles.feature}>
    <div className={styles.focus}>
     <div className={styles.topicNav} role="group" aria-label="Product highlights">
      {topics.map(([name],i)=><button type="button" key={name} onClick={()=>setTopic(i)} aria-pressed={topic===i}>{name}</button>)}
     </div>
     <div aria-live="polite" className={styles.topicText}>
      {topics.map(([name,copy],i)=><p key={name} hidden={topic!==i}>{copy}</p>)}
     </div>
     <button type="button" className={styles.inlineLink} onClick={()=>goTo("Details")}>Product information <ChevronRight size={16}/></button>
    </div>
    <a ref={journal} href={href} className={styles.editorial}>
     <Image unoptimized loading="lazy" alt="" width={1600} height={900} src={"/images/carousel/"+poster+".webp"}/>
     <div><span>Pure Journal</span><h3>{headline}</h3><span>Read the story <ChevronRight size={16}/></span></div>
    </a>
   </div>
  </section>
  <section className={styles.details}>
   <button type="button" ref={infoButton} aria-controls="pure-product-information" aria-label={panel==="information"?"Hide product information":"Show product information"}
      aria-expanded={panel==="information"} onClick={event=>{infoOrigin.current=event.currentTarget;setPanel(panel==="information"?"sizes":"information");}} className={styles.infoLink}>
    Product information <ChevronDown aria-hidden="true"/>
   </button>
   <div id="pure-product-information" hidden={panel!=="information"} className={styles.record}>
    <ProductReference product={product}/>
    {extraInformation&&<div className="pure-record" dangerouslySetInnerHTML={{__html:extraInformation}}/>}
   </div>
   <button type="button" aria-haspopup="dialog" onClick={openReports} className={styles.infoLink}>
    {supportOnly?"Ask about this item":"Find a report"} <ChevronRight aria-hidden="true"/>
   </button>
   <p className={styles.support}>{supportOnly?"For help with specifications, mention catalog code "+product.code+".":"Check the name, size and lot number against the label. A supplier sample alone cannot confirm your lot."}</p>
  </section>

  {related.length>0&&<section className={styles.more} aria-label="Related products">
   <div className={styles.moreHeading}>
    <h2>Explore {family}.</h2>
    <a href={familyHref}>View all <ChevronRight size={16}/></a>
   </div>
   <div className={styles.lineup}>
    {related.map(item=><a href={productPath(item.id)} key={item.id}>
     <div><Image unoptimized loading="lazy" src={productImage(item,item.variants[0].size)} alt="" width={320} height={320}/></div>
     <h3>{item.name}</h3>
     <p>{item.variants.map(v=>v.sizeLabel??v.size).join(" · ")}</p>
     <span>Learn more <ChevronRight size={14}/></span>
    </a>)}
   </div>
  </section>}
 </div>;
}
