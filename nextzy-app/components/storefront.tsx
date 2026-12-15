"use client";

import Image from "next/image";
import {Grid2X2,LayoutGrid} from "lucide-react";
import {useCallback,useEffect,useState} from "react";
import StoreHero from "./store-hero";
import {StoreHeader,StoreFooter} from "./store-shell";
import ProductDrawer from "@/components/product-drawer";
import FormatVariants,{type Format,formatNames,labelFor} from "./format-variants";
import {getProduct,productGroups,products} from "@/lib/products";
import {useLocaleMoney} from "@/lib/use-locale";

type Props={initialProductId?:string|null};
type Density="six"|"three";

export default function Storefront({initialProductId=null}:Props){
 const {formatMoney}=useLocaleMoney();
 const initialProduct=initialProductId?getProduct(initialProductId):undefined;
 const [selectedId,setSelectedId]=useState<string|null>(initialProductId);
 // Direct product URLs do not need the entire catalog behind the opaque viewer.
 // Once opened, preserve the catalog across later overlay visits.
 const [catalogMounted,setCatalogMounted]=useState(!initialProductId);
 const [featuredSize,setFeaturedSize]=useState<string>();
 const [group,setGroup]=useState<Format>(initialProduct?.group??"Products");
 const [density,setDensity]=useState<Density>("six");
 const selectedProduct=selectedId?getProduct(selectedId)??null:null;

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
  <StoreHeader/>
  {catalogMounted&&<main>
   <StoreHero open={openProduct} productOpen={Boolean(selectedProduct)}/>
   <section id="catalog" aria-label={labelFor(group)+" catalog"}>
    <div className="pure-catalog-controls">
     <nav aria-label="Catalog groups">
      {formatNames.map(item=><button key={item} type="button" onClick={()=>setGroup(item)} aria-pressed={group===item}>{labelFor(item)}</button>)}
     </nav>
     <button type="button" hidden={group!=="Products"&&group!=="Supplies"} onClick={()=>setDensity(value=>value==="six"?"three":"six")} aria-label={density==="six"?"Switch to three-column view":"Switch to six-column view"} aria-pressed={density==="three"}>
      {density==="six"?<Grid2X2/>:<LayoutGrid/>}
     </button>
    </div>
    {productGroups.map(item=><div key={item} className="pure-catalog-grid" hidden={group!==item} data-density={density}>
     {products.filter(product=>product.group===item&&product.id!=="bac-10").map(product=>{
      const startingPrice=Math.min(...product.variants.map(variant=>variant.priceUSD));
      const solution=product.id==="bac-3";
      const card=<a key={product.id} href={`/product/${product.id}`} onClick={event=>{
       if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
       event.preventDefault();
       openProduct(product.id);
      }} aria-label={`Open ${product.name}, starting at ${formatMoney(startingPrice)}`}>
       <span className="pure-catalog-photo"><Image src={product.image} alt="" fill unoptimized className="object-contain"/></span>
       <strong>{product.name}</strong>
       <span>{product.variants.length>1||solution?"From ":""}{formatMoney(startingPrice)}</span>
      </a>;
      return solution?<div key={product.id} className="pure-solution">{card}
       <div><a href="/product/bac-3">3 mL</a><a href="/product/bac-10">10 mL</a></div>
      </div>:card;
     })}
    </div>)}
    <FormatVariants group={group} key={group}/>
   </section>
  </main>}
  <StoreFooter/>
  <ProductDrawer onProductChange={id=>{setSelectedId(id);setFeaturedSize(undefined);}} product={selectedProduct} initialSize={featuredSize} open={Boolean(selectedProduct)} onOpenChange={nextOpen=>{if(!nextOpen)closeProduct();}}/>
 </div>;
}
