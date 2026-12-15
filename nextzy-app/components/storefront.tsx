"use client";

import Image from "next/image";
import {Grid2X2,LayoutGrid} from "lucide-react";
import {useCallback,useEffect,useMemo,useState} from "react";
import StoreHero from "./store-hero";
import {StoreHeader,StoreFooter} from "./store-shell";
import ProductDrawer from "@/components/product-drawer";
import {getProduct,productGroups,products,type ProductGroup} from "@/lib/products";
import {useLocaleMoney} from "@/lib/use-locale";

type Props={initialProductId?:string|null};
type Density="six"|"three";

export default function Storefront({initialProductId=null}:Props){
 const {formatMoney}=useLocaleMoney();
 const initialProduct=initialProductId?getProduct(initialProductId):undefined;
 const [selectedId,setSelectedId]=useState<string|null>(initialProductId);
 const [featuredSize,setFeaturedSize]=useState<string>();
 const [group,setGroup]=useState<ProductGroup>(initialProduct?.group??"Products");
 const [density,setDensity]=useState<Density>("six");
 const selectedProduct=selectedId?getProduct(selectedId)??null:null;
 const visibleProducts=useMemo(()=>products.filter(product=>product.group===group),[group]);

 const openProduct=useCallback((id:string,size?:string)=>{
  const product=getProduct(id);
  if(product)setGroup(product.group);
  setFeaturedSize(size);
  setSelectedId(id);
  if(window.location.pathname!==`/product/${id}`)window.history.pushState({pureProductOverlay:true,id,size},"",`/product/${id}`);
 },[]);

 const closeProduct=useCallback(()=>{
  setSelectedId(null);
  if(!window.location.pathname.startsWith("/product/"))return;
  if(window.history.state?.pureProductOverlay)window.history.back();
  else window.history.replaceState(null,"","/");
 },[]);

 useEffect(()=>{
  const syncFromLocation=()=>{
   const match=window.location.pathname.match(/^\/product\/([^/]+)\/?$/);
   if(!match){setSelectedId(null);return;}
   const id=decodeURIComponent(match[1]);
   const product=getProduct(id);
   setFeaturedSize(window.history.state?.pureProductOverlay?window.history.state.size:undefined);
   setSelectedId(product?id:null);
   if(product)setGroup(product.group);
  };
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
  <main>
   <StoreHero open={openProduct}/>
   <section id="catalog" aria-label={group+" catalog"}>
    <div className="pure-catalog-controls">
     <nav aria-label="Catalog groups">
      {productGroups.map(item=><button key={item} type="button" onClick={()=>setGroup(item)} aria-pressed={group===item}>{item}</button>)}
     </nav>
     <button type="button" onClick={()=>setDensity(value=>value==="six"?"three":"six")} aria-label={density==="six"?"Switch to three-column view":"Switch to six-column view"} aria-pressed={density==="three"}>
      {density==="six"?<Grid2X2/>:<LayoutGrid/>}
     </button>
    </div>
    <div className="pure-catalog-grid" data-density={density}>
     {visibleProducts.map(product=>{
      const startingPrice=Math.min(...product.variants.map(variant=>variant.priceUSD));
      return <button key={product.id} type="button" onClick={()=>openProduct(product.id)} aria-label={`Open ${product.name}, starting at ${formatMoney(startingPrice)}`}>
       <span className="pure-catalog-photo"><Image src={product.image} alt="" fill unoptimized className="object-contain"/></span>
       <strong>{product.name}</strong>
       <span>{product.variants.length>1?"From ":""}{formatMoney(startingPrice)}</span>
      </button>;
     })}
    </div>
   </section>
  </main>
  <StoreFooter/>
  <ProductDrawer product={selectedProduct} initialSize={featuredSize} open={Boolean(selectedProduct)} onOpenChange={nextOpen=>{if(!nextOpen)closeProduct();}}/>
 </div>;
}
