"use client";

import {ChevronLeft,House,LayoutGrid,Search,ShoppingCart,UserRound} from "lucide-react";
import {useRouter} from "next/navigation";
import {useCallback,useEffect,useRef,useState} from "react";
import {cartCount,readCart} from "@/lib/cart";
import Bag from "./bag";
import PureMark from "./pure-mark";
import "./checkout.css";
import publicNavigation from "@/lib/public-navigation.json";

// Keep the bag available in the static header. The first request opens the
// drawer on mount, then the drawer owns its listeners and form for this visit.
function CheckoutButton(){
 const [Drawer,setDrawer]=useState<typeof import("./cart-drawer").default>();
 const [count,setCount]=useState(0);
 const [status,setStatus]=useState<"idle"|"loading"|"failed">("idle");
 const pending=useRef(false);
 const show=useCallback(()=>{
  if(pending.current)return;
  pending.current=true;
  setStatus("loading");
  import("./cart-drawer").then(({default:CartDrawer})=>setDrawer(()=>CartDrawer),()=>{
   pending.current=false;
   setStatus("failed");
  });
 },[]);
 useEffect(()=>{
  if(Drawer)return;
  const refresh=()=>setCount(cartCount(readCart()));
  refresh();
  window.addEventListener("storage",refresh);
  window.addEventListener("pure:cart-change",refresh);
  window.addEventListener("pure:open-cart",show);
  return()=>{
   window.removeEventListener("storage",refresh);
   window.removeEventListener("pure:cart-change",refresh);
   window.removeEventListener("pure:open-cart",show);
  };
 },[Drawer,show]);
 if(Drawer)return <Drawer initiallyOpen/>;
 return <>
  <button type="button" className="inline-flex h-16 min-w-12 items-center justify-end text-base text-black"
   aria-label={`Open checkout, ${count} item${count===1?"":"s"}`} aria-haspopup="dialog"
   aria-busy={status==="loading"} onClick={show}>
   <Bag count={count}/>
  </button>
  {status==="loading"&&<span className="sr-only" role="status">Opening checkout…</span>}
  {status==="failed"&&<div role="alert" className="absolute right-4 top-full rounded-xl bg-white p-4 text-sm shadow-lg">
   Checkout could not load. <button type="button" className="underline" onClick={show}>Retry</button>
   {" or "}<a className="underline" href="/checkout">reload checkout</a>.
  </div>}
 </>;
}

export function StoreHeader({back=false,viewerOnly=false}:{back?:boolean;viewerOnly?:boolean}){
 const router=useRouter();
 // Keep the bag mounted across the transition from a direct product visit.
 return <header className={viewerOnly?"pure-header":"pure-header pure-public-header"} inert={viewerOnly||undefined}>
  {!viewerOnly&&<div className="pure-identity">
   {back&&<button type="button" onClick={()=>router.back()} aria-label="Go back"><ChevronLeft/></button>}
   <PureMark home/>
  </div>}
  {!viewerOnly&&<nav className="pure-links" aria-label="Store">
   {publicNavigation.map(([label,href])=><a key={href} href={href}>{label}</a>)}
  </nav>}
  <div className="pure-actions">
   {!viewerOnly&&<a href="/search" aria-label="Search"><Search/></a>}
   {!viewerOnly&&<a className="pure-account" href="/my-account" aria-label="My account"><UserRound/></a>}
   <CheckoutButton/>
   {!viewerOnly&&<details className="pure-public-menu">
    <summary aria-label="Open navigation"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round"><path d="M4 9h16M4 15h16"/></svg></summary>
    <nav aria-label="Mobile store navigation">{publicNavigation.map(([label,href])=><a key={href} href={href}>{label}</a>)}</nav>
   </details>}
  </div>
 </header>;
}

export function StoreFooter(){
 return <>
  <footer className="pure-footer">
   <nav className="flex flex-wrap justify-center" aria-label="Secondary navigation">
    <a className="pure-mobile-link" href="/research-documentation">Science</a>
    <a className="pure-mobile-link" href="/coas">Testing</a>
    <a href="/about">About</a><a href="/local">Waterloo Region service</a><a className="pure-mobile-link" href="/research-tools">Calculators</a><a className="pure-mobile-link" href="/delivery">U.S. Shipping</a>
    <a href="/customer-care">Customer Care</a>
    <a href="/store-terms">Terms</a>
    <a href="/store-privacy">Privacy</a>
    <a href="/privacy-choices">Do Not Sell or Share My Personal Information</a>
   </nav>
  </footer>
  <nav aria-label="Quick links" className="pure-dock">
   <a href="/" aria-label="Home"><House/></a>
   <a href="/#catalog" aria-label="Catalog"><LayoutGrid/></a>
   <button type="button" aria-label="Cart" onClick={()=>window.dispatchEvent(new Event("pure:open-cart"))}><ShoppingCart/></button>
   <a href="/my-account" aria-label="My account"><UserRound/></a>
  </nav>
 </>;
}
