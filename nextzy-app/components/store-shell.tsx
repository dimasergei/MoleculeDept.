"use client";

import {ChevronLeft,House,LayoutGrid,Search,ShoppingCart,UserRound} from "lucide-react";
import {useRouter} from "next/navigation";
import CartDrawer from "./cart-drawer";

export function StoreHeader({back=false,viewerOnly=false}:{back?:boolean;viewerOnly?:boolean}){
 const router=useRouter();
 // A direct visit has its own full-screen navigation. Keep the cart mounted
 // across the transition so it can receive the viewer's checkout event.
 return <header className="pure-header" inert={viewerOnly||undefined}>
  {!viewerOnly&&<div className="pure-identity">
   {back&&<button type="button" onClick={()=>router.back()} aria-label="Go back"><ChevronLeft/></button>}
   <a className="pure-wordmark" href="/" aria-label="Pure home">Pure</a>
  </div>}
  {!viewerOnly&&<nav className="pure-links" aria-label="Store">
   <a href="/#catalog">Shop</a>
   <a href="/research-documentation">Science</a>
   <a href="/coas">Testing</a>
   <a href="/customer-care">Support</a>
   <a href="/about">About</a>
  </nav>}
  <div className="pure-actions">
   {!viewerOnly&&<a href="/search" aria-label="Search"><Search/></a>}
   {!viewerOnly&&<a className="pure-account" href="/my-account" aria-label="My account"><UserRound/></a>}
   <CartDrawer/>
  </div>
 </header>;
}

export function StoreFooter(){
 return <>
  <footer className="pure-footer">
   <nav className="flex flex-wrap justify-center" aria-label="Secondary navigation">
    <a className="pure-mobile-link" href="/research-documentation">Science</a>
    <a className="pure-mobile-link" href="/coas">Testing</a>
    <a className="pure-mobile-link" href="/about">About</a>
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
