"use client";

import Image from "next/image";
import Link from "next/link";
import {useCallback,useEffect,useMemo,useState} from "react";
import CartDrawer from "@/components/cart-drawer";
import ProductDrawer from "@/components/product-drawer";
import {getProduct,productGroups,products,type ProductGroup} from "@/lib/products";
import {useLocaleMoney} from "@/lib/use-locale";

type Props={initialProductId?:string|null};
type Density="six"|"three";

export default function Storefront({initialProductId=null}:Props){
 const {formatMoney}=useLocaleMoney();
 const initialProduct=initialProductId?getProduct(initialProductId):undefined;
 const [selectedId,setSelectedId]=useState<string|null>(initialProductId);
 const [group,setGroup]=useState<ProductGroup>(initialProduct?.group??"Products");
 const [density,setDensity]=useState<Density>("six");
 const selectedProduct=selectedId?getProduct(selectedId)??null:null;
 const visibleProducts=useMemo(()=>products.filter(product=>product.group===group),[group]);

 const openProduct=useCallback((id:string)=>{
  const product=getProduct(id);
  if(product)setGroup(product.group);
  setSelectedId(id);
  if(window.location.pathname!==`/product/${id}`)window.history.pushState({pureProductOverlay:true,id},"",`/product/${id}`);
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

 const densityClass=density==="six"
  ?"grid-cols-2 gap-x-4 gap-y-12 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 xl:gap-x-5 xl:gap-y-12"
  :"grid-cols-1 gap-x-10 gap-y-16 sm:grid-cols-2 lg:grid-cols-3 lg:gap-x-14 lg:gap-y-20";
 const imageScale=group==="Products"?"scale-[.94] group-hover:scale-[.98]":"scale-[.95] group-hover:scale-100";

 return <main className="flex min-h-screen flex-col bg-white text-black">
  <header className="sticky top-0 z-40 h-16 bg-white/95 backdrop-blur-md">
   <div className="relative flex h-16 items-center justify-between px-4 sm:px-5">
    <button type="button" onClick={()=>setDensity(value=>value==="six"?"three":"six")} className="grid size-10 place-items-center text-[28px] font-light leading-none" aria-label={density==="six"?"Switch to three-column view":"Switch to six-column view"} aria-pressed={density==="three"}>{density==="six"?"+":"−"}</button>
    <nav aria-label="Catalog groups" className="absolute left-1/2 flex -translate-x-1/2 items-center gap-7 font-mono text-[13px] uppercase tracking-[.08em] sm:gap-9 sm:text-[16px]">
     {productGroups.map(item=><button key={item} type="button" onClick={()=>setGroup(item)} aria-pressed={group===item} className={`whitespace-nowrap underline-offset-4 transition-opacity ${group===item?"underline opacity-100":"opacity-25 hover:opacity-70"}`}>{item}</button>)}
    </nav>
    <CartDrawer/>
   </div>
  </header>

  <section className="px-4 pb-2 pt-5 text-center sm:px-6 sm:pt-7" aria-labelledby="catalog-title">
   <h1 id="catalog-title" className="font-mono text-[11px] font-semibold uppercase tracking-[.12em] sm:text-[13px]">Research peptides and laboratory supplies</h1>
   <p className="mx-auto mt-2 max-w-2xl text-[11px] leading-5 text-black/55 sm:text-[12px]">A curated catalog of research compounds and laboratory supplies with product documentation. For laboratory research only.</p>
  </section>

  <section id="catalog" aria-label={`${group} catalog`} className={`grid px-4 pt-4 sm:px-6 lg:px-8 ${densityClass}`}>
   {visibleProducts.map(product=>{
    const startingPrice=Math.min(...product.variants.map(variant=>variant.priceUSD));
    return <Link key={product.id} href={`/product/${product.id}`} onClick={event=>{
     if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
     event.preventDefault();
     openProduct(product.id);
    }} aria-label={`Open ${product.name}, starting at ${formatMoney(startingPrice)}`} className="group flex min-w-0 flex-col items-center bg-transparent text-center focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-black">
     <span className="relative block aspect-square w-full overflow-hidden"><Image src={product.image} alt={`${product.name} from PURE`} fill unoptimized sizes={density==="six"?"(max-width: 639px) 50vw, (max-width: 767px) 33vw, (max-width: 1279px) 25vw, 17vw":"(max-width: 639px) 100vw, (max-width: 1023px) 50vw, 33vw"} className={`object-contain p-0 transition-transform duration-500 ease-out ${imageScale}`}/></span>
     <span className="mt-1 font-mono text-[13px] uppercase tracking-[.08em] text-black sm:text-[16px]">{product.code}</span>
     <span className="mt-1 font-mono text-[10px] uppercase tracking-[.05em] text-black/55 sm:text-[12px]">{product.name}</span>
     <span className="sr-only">Starting at {formatMoney(startingPrice)}</span>
    </Link>;
   })}
  </section>

  <footer className="mt-auto px-4 pb-8 pt-16 sm:px-5 sm:pb-10 sm:pt-20">
   <nav aria-label="Research and store navigation" className="mx-auto flex max-w-5xl flex-wrap items-center justify-center gap-x-7 gap-y-3 text-center font-mono text-[11px] uppercase tracking-[.08em] sm:gap-x-9 sm:text-[14px]">
    <Link href="/shop/research-peptides">Research Peptides</Link>
    <Link href="/research-documentation">Research Library</Link>
    <Link href="/faq">FAQ</Link>
    <Link href="/coas">Testing</Link>
    <Link href="/buying-in-the-united-states">United States</Link>
    <Link href="/buying-in-canada">Canada</Link>
    <Link href="/bulk-orders">Bulk Orders</Link>
    <Link href="/customer-care">Customer Care</Link>
    <Link href="/store-terms">Terms</Link>
    <Link href="/store-privacy">Privacy</Link>
    <Link href="/privacy-choices">Do Not Sell or Share My Personal Information</Link>
   </nav>
  </footer>

  <ProductDrawer product={selectedProduct} open={Boolean(selectedProduct)} onOpenChange={nextOpen=>{if(!nextOpen)closeProduct();}}/>
 </main>;
}
