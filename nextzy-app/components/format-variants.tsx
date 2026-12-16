"use client";

import {useEffect,useMemo,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {ChevronLeft} from "lucide-react";
import {addFormatLine,cartCount,readCart} from "@/lib/cart";
import {formats,formatId,type Row,type Format} from "@/lib/format-options";
export {formatNames,labelFor,type Format} from "@/lib/format-options";
import {getProduct} from "@/lib/products";
import {catalogPacks} from "@/lib/catalog-packs";
import {useLocaleMoney} from "@/lib/use-locale";
import {packAmount,packDisplay} from "@/lib/supply-prices";
import FormatPhoto from "./format-photo";
import PackChoice from "./pack-choice";
import Bag from "./bag";
import styles from "./format-viewer.module.css";

const natural=new Intl.Collator("en",{numeric:true});
function cardsFor(group:Format){
 const rows:Row[]=formats[group];
 // Products with existing viewers retain their own pack pickers and cart keys.
 return rows.filter(row=>!row.productId||!getProduct(row.productId))
  .filter(row=>!row.variants.every(label=>catalogPacks.some(p=>p.name===row.name&&p.label===label)))
  .map(({name,variants})=>{
   const id=formatId(group,name);
   const slug=name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
   const href="/product/format-"+group.toLowerCase().replaceAll(" ","-")+"-"+slug;
   return {id,name,group,href,target:"option-"+id,choices:variants.slice().sort(natural.compare)};
  }).sort((a,b)=>natural.compare(a.name,b.name));
}
type Card=ReturnType<typeof cardsFor>[number];
type Preview={card:Card;size?:string};

function startingOption(card:Card,currency:string){
 const amount=(label:string)=>packAmount(card.id,label,currency)??Infinity;
 return card.choices.reduce((best,next)=>amount(next)<amount(best)?next:best);
}

// Keep the full, original labels as the identity throughout selection and checkout.
// For example, changing quantity must not silently change the selected bottle size.
function PackPicker({choices,selected,choose}:{choices:string[];selected:string;choose:(label:string)=>void}){
 const [size,pack]=selected.split(" / ");
 const sizes=Array.from(new Set(choices.map(label=>label.split(" / ")[0])));
 const quantities=choices.filter(label=>label.split(" / ")[0]===size);
 return <>
  {sizes.length>1&&<fieldset className={styles.picker}>
   <legend>Size</legend>
   {sizes.map(value=>{
    const options=choices.filter(label=>label.split(" / ")[0]===value);
    const matching=options.find(label=>label.split(" / ")[1]===pack);
    return <button key={value} type="button" aria-pressed={value===size} onClick={()=>choose(matching??options[0])}>{value}</button>;
   })}
  </fieldset>}
  {quantities.length>1&&<fieldset className={styles.picker}>
   <legend>Pack quantity</legend>
   {quantities.map(label=><button key={label} type="button" aria-pressed={label===selected}
    onClick={()=>choose(label)}>{label.split(" / ")[1]}</button>)}
  </fieldset>}
 </>;
}

function FormatViewer({card,selected,choose,close,ready,currency}:{
 card:Card;selected:string;choose:(label:string)=>void;close:()=>void;ready:boolean;currency:string;
}){
 const dialog=useRef<HTMLDialogElement>(null);
 const [error,setError]=useState("");
 const [count,setCount]=useState(0);
 const pack=catalogPacks.find(p=>p.name===card.name&&p.label===selected);
 const price=packDisplay(card.id,selected,currency);
 const cents=packAmount(card.id,selected,currency);
 const quantity=parseInt(selected.split(" / ")[1]??(card.group==="Supplies"?selected:"1"),10);
 const each=cents&&quantity>1?new Intl.NumberFormat(currency==="CAD"?"en-CA":"en-US",{
  style:"currency",currency:currency==="CAD"?"CAD":"USD",currencyDisplay:"narrowSymbol"
 }).format(cents/quantity/100):null;

 useEffect(()=>{
  if(!ready)return;
  const el=dialog.current!;
  const originalOverflow=document.body.style.overflow;
  const refresh=()=>setCount(cartCount(readCart()));
  refresh();
  window.addEventListener("storage",refresh);
  window.addEventListener("pure:cart-change",refresh);
  // A native dialog would otherwise sit above the separate US research gate.
  const showWhenAllowed=()=>{
   if(document.getElementById("gate-title")){if(el.open)el.close();}
   else if(!el.open)el.showModal();
  };
  const observer=new MutationObserver(showWhenAllowed);
  observer.observe(document.body,{childList:true});
  showWhenAllowed();
  document.body.style.overflow="hidden";
  return()=>{
   window.removeEventListener("storage",refresh);
   window.removeEventListener("pure:cart-change",refresh);
   observer.disconnect();
   el.close();
   document.body.style.overflow=originalOverflow;
   document.getElementById(card.target)?.focus({preventScroll:true});
  };
 },[card.target,ready]);
 function openBag(){
  close();
  window.setTimeout(()=>window.dispatchEvent(new Event("pure:open-cart")),0);
 }
 function add(){
  if(!ready||!price)return;
  try{addFormatLine(card.id,selected);}
  catch(reason){setError(reason instanceof Error?reason.message:"Check your bag and try again.");return;}
  openBag();
 }

 return createPortal(<dialog ref={dialog} className={"pure-viewer "+styles.viewer}
  aria-labelledby="format-title" onCancel={event=>{event.preventDefault();close();}}>
  <header className={styles.bar}>
   <button type="button" onClick={close} aria-label="Back to catalog"><ChevronLeft size={24} strokeWidth={1.8}/></button>
   <a className="pure-wordmark" href="/">Pure</a>
   <button type="button" onClick={openBag} aria-label={`Open checkout, ${count} item${count===1?"":"s"}`}><Bag count={count}/></button>
  </header>
  <section className={styles.content}>
   <div className={styles.art} role="img" aria-label={card.name+" "+selected}>
    <FormatPhoto key={selected.split(" / ")[0]} name={card.name} group={card.group} selected={selected}/>
   </div>
   <h2 className="pure-viewer-title" id="format-title">{card.name}</h2>
   <div aria-live="polite" aria-atomic="true">
    <p className={styles.summary}>{selected}</p>
    {!pack&&<p className={styles.price}>{ready?price??"Unavailable":"—"}
     {ready&&each&&<span> · {each} each</span>}
    </p>}
   </div>
   <PackPicker choices={card.choices} selected={selected} choose={label=>{setError("");choose(label);}}/>
   {pack&&ready?<PackChoice key={selected} pack={pack} added={openBag}/>:
    <button className="pure-select-size" type="button" disabled={!ready||!price} onClick={add}>Add to bag</button>}
   {error&&<p role="alert">{error}</p>}
   <a className={styles.details} href={card.href+"?size="+encodeURIComponent(selected)}>View pack details</a>
   <p className={styles.notice}>For laboratory research only. Not for human or animal use.</p>
  </section>
 </dialog>,document.body);
}

export default function FormatVariants({group}:{group:Format}){
 const {currency,ready}=useLocaleMoney();
 const [preview,setPreview]=useState<Preview|null>(null);
 const cards=useMemo(()=>cardsFor(group),[group]);
 const tiles=useMemo(()=>cards.map(card=>{
  const selected=startingOption(card,currency);
  const price=packDisplay(card.id,selected,currency);
  const text=ready?price?(card.choices.length>1?"From ":"")+price:"Unavailable":"—";
  return {card,selected,text};
 }),[cards,currency,ready]);

 useEffect(()=>{
  // Pack detail pages and shared links target the same catalog anchor.
  const restore=()=>{
   let target="";
   try{target=decodeURIComponent(location.hash.slice(1));}catch{/* Ignore malformed external links. */}
   const card=cards.find(item=>item.target===target);
   if(!card){setPreview(null);return;}
   const sizes=new URLSearchParams(location.search).getAll("size");
   const size=sizes.length===1&&card.choices.includes(sizes[0])?sizes[0]:undefined;
   setPreview({card,size});
  };
  restore();
  window.addEventListener("popstate",restore);
  window.addEventListener("hashchange",restore);
  return()=>{
   window.removeEventListener("popstate",restore);
   window.removeEventListener("hashchange",restore);
  };
 },[cards]);

 function open(card:Card){
  const url=new URL(location.href);
  url.searchParams.delete("size");
  url.hash=encodeURIComponent(card.target);
  history.pushState({pureFormatOverlay:card.target},"",url);
  setPreview({card});
 }
 function choose(size:string){
  if(!preview)return;
  const url=new URL(location.href);
  url.searchParams.set("size",size);
  history.replaceState(history.state,"",url);
  setPreview({card:preview.card,size});
 }
 function close(){
  if(!preview)return;
  setPreview(null);
  if(history.state?.pureFormatOverlay===preview.card.target)history.back();
  else {
   const url=new URL(location.href);
   url.searchParams.delete("size");
   url.hash="catalog";
   history.replaceState(history.state,"",url);
  }
 }

 return <>
  {tiles.map(({card,selected,text})=><article key={card.id} className={"pure-format-card "+styles.card}>
    <FormatPhoto name={card.name} group={group} selected={selected}/>
    <h2><a id={card.target} href={card.href} aria-haspopup="dialog" aria-label={ready?card.name+", "+text:undefined} onClick={event=>{
     if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
     event.preventDefault();
     open(card);
    }}>{card.name}</a></h2>
    <span className="pure-format-price">{text}</span>
   </article>)}
  {preview&&<FormatViewer key={preview.card.id} card={preview.card}
   selected={preview.size??startingOption(preview.card,currency)} ready={ready} currency={currency}
   close={close} choose={choose}/>}
 </>;
}
