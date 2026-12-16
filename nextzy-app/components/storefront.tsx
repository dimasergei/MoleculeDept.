"use client";

import Image from "next/image";
import {Grid2X2,LayoutGrid} from "lucide-react";
import {useCallback,useEffect,useState} from "react";
import StoreHero from "./store-hero";
import {StoreHeader,StoreFooter} from "./store-shell";
import ProductDrawer,{startingOffer} from "@/components/product-drawer";
import FormatPhoto from "./format-photo";
import {productImage} from "@/lib/product-markup";
import FormatVariants,{type Format,formatNames,labelFor} from "./format-variants";
import {getProduct,products} from "@/lib/products";
import {useLocaleMoney} from "@/lib/use-locale";

type Props={initialProductId?:string|null};
type Density="six"|"four";

export default function Storefront({initialProductId=null}:Props){
 const {currency,convertUsdAmount,ready}=useLocaleMoney();
 const money=new Intl.NumberFormat("en-CA",{style:"currency",currency,currencyDisplay:"narrowSymbol"});
 const initialProduct=initialProductId?getProduct(initialProductId):undefined;
 const [selectedId,setSelectedId]=useState<string|null>(initialProductId);
 // A direct product visit only needs the full grid once the viewer closes.
 // Keep the grid mounted on subsequent visits to preserve filters and scroll.
 const [catalogMounted,setCatalogMounted]=useState(!initialProductId);
 const [featuredSize,setFeaturedSize]=useState<string>();
 const [group,setGroup]=useState<Format>(initialProduct?.group??"Products");
 const [density,setDensity]=useState<Density>("four");
 useEffect(()=>{
  try{if(localStorage.getItem("pure:catalog-density")==="six")setDensity("six");}catch{}
 },[]);
 function toggleDensity(){
  const next=density==="six"?"four":"six";
  setDensity(next);
  try{localStorage.setItem("pure:catalog-density",next);}catch{}
 }
 const [focusId,setFocusId]=useState("");
 const selectedProduct=selectedId?getProduct(selectedId)??null:null;

 useEffect(()=>{
  const revealOption=()=>{
   if(!location.hash.startsWith("#option-format-"))return;
   let id:string;
   try{id=decodeURIComponent(location.hash.slice(1));}catch{return;}
   const item=formatNames.find(name=>id.startsWith("option-format-"+name.toLowerCase().replaceAll(" ","-")+"-"));
   if(!item||!document.getElementById(id))return;
   setGroup(item);
   setFocusId(id);
  };
  revealOption();
  window.addEventListener("hashchange",revealOption);
  return()=>window.removeEventListener("hashchange",revealOption);
 },[]);

 useEffect(()=>{
  if(!focusId)return;
  const card=document.getElementById(focusId);
  card?.closest("article")?.scrollIntoView({block:"center"});
  if(!document.querySelector("dialog[open]"))card?.focus({preventScroll:true});
  setFocusId("");
 },[focusId,group]);

 const openProduct=useCallback((id:string,size?:string)=>{
  const product=getProduct(id);
  if(product)setGroup(product.group);
  setFeaturedSize(size);
  setSelectedId(id);
  const destination=`/product/${id}`+(size?"?size="+encodeURIComponent(size):"");
  if(window.location.pathname+window.location.search!==destination){
   window.history.pushState({pureProductOverlay:true,id},"",destination);
  }
 },[]);

 const closeProduct=useCallback(()=>{
  setCatalogMounted(true);
  setSelectedId(null);
  if(!window.location.pathname.startsWith("/product/"))return;
  if(window.history.state?.pureProductOverlay)window.history.back();
  else window.history.replaceState(null,"","/");
 },[]);

 useEffect(()=>{
  const syncFromLocation=()=>{
   const match=window.location.pathname.match(/^\/product\/([^/]+)\/?$/);
   if(!match){setCatalogMounted(true);setSelectedId(null);return;}
   const id=decodeURIComponent(match[1]);
   const product=getProduct(id);
   if(!product)setCatalogMounted(true);
   const sizes=new URLSearchParams(window.location.search).getAll("size");
   const exact=sizes.length===1?product?.variants.find(v=>v.size===sizes[0]):undefined;
   setFeaturedSize(exact?.size);
   setSelectedId(product?id:null);
   if(product)setGroup(product.group);
  };
  syncFromLocation();
  window.addEventListener("popstate",syncFromLocation);
  return()=>window.removeEventListener("popstate",syncFromLocation);
 },[]);

 useEffect(()=>{
  if(!["/cart","/checkout"].includes(window.location.pathname))return;
  const timer=window.setTimeout(()=>window.dispatchEvent(new Event("pure:open-cart")),0);
  return()=>window.clearTimeout(timer);
 },[]);

 return <div className="pure-page">
  <StoreHeader viewerOnly={!catalogMounted}/>
  {catalogMounted&&<main>
   <StoreHero open={openProduct} productOpen={Boolean(selectedProduct)}/>
   <section id="catalog" aria-label={labelFor(group)+" catalog"}>
    <div className="pure-catalog-controls">
     <nav aria-label="Catalog groups">
      {formatNames.map(item=><button key={item} type="button" onClick={()=>setGroup(item)} aria-pressed={group===item}>{labelFor(item)}</button>)}
     </nav>
     <button type="button" onClick={toggleDensity} aria-label="Compact product grid" aria-pressed={density==="six"}>
      {density==="six"?<Grid2X2/>:<LayoutGrid/>}
     </button>
    </div>
    {formatNames.map(item=><div key={item} className="pure-catalog-grid" hidden={group!==item} data-density={density}>
     {products.filter(product=>product.group===item&&product.id!=="bac-10").map(product=>{
      const offer=startingOffer(product,currency,convertUsdAmount);
      const solution=product.id==="bac-3";
      const price=ready?money.format(offer.cents/100):"—";
      const card=<a aria-haspopup="dialog" key={product.id} href={`/product/${product.id}`} onClick={event=>{
       if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
       event.preventDefault();
       openProduct(product.id);
      }} aria-label={ready?`Open ${product.name}, starting at ${price}`:`Open ${product.name}`}>
       {offer.scheduled?<FormatPhoto group={product.group} name={product.name} selected={offer.size}/>:
        <span className="pure-catalog-photo"><Image src={productImage(product,offer.size)} alt="" fill unoptimized className="object-contain"/></span>}
       <strong>{product.name}</strong>
       <span className="pure-card-price" aria-busy={!ready}>{ready&&(offer.from||solution)?"From ":""}{price}</span>
      </a>;
      return solution?<div key={product.id} className="pure-solution">{card}
       <a className="sr-only focus:not-sr-only" href="/product/bac-10">View 10 mL solution</a>
      </div>:card;
     })}
     <FormatVariants group={item} key={item}/>
    </div>)}
    {!selectedProduct&&<details className="mx-auto mt-8 max-w-2xl text-sm leading-relaxed">
     <summary className="cursor-pointer py-3 font-medium">How do I check a research peptide’s purity?</summary>
     <p>Find the compound and vial size in the <a className="underline" href="/coas">supplier reports</a>.
      {" "}Check the sample ID, test method and lot number where listed. A purity figure describes the sample tested.
      {" "}Without a matching lot number, you cannot link the result to your vial. <a className="underline" href="/research-documentation/reading-a-coa">How to read a certificate of analysis</a></p>
    </details>}
   </section>
  </main>}
  {catalogMounted&&<StoreFooter/>}
  <ProductDrawer onProductChange={id=>{setSelectedId(id);setFeaturedSize(undefined);}} product={selectedProduct} initialSize={featuredSize} open={Boolean(selectedProduct)} onOpenChange={nextOpen=>{if(!nextOpen)closeProduct();}}/>
 </div>;
}
