import {createRoot} from "react-dom/client";
import {useState} from "react";
import CartDrawer from "@/components/cart-drawer";
import {US} from "../../../config/shipping-zones.json";
import {free_shipping_threshold_cents as freeFrom} from "../../../config/checkout.json";

let show;
function Bag(){
 const [open,setOpen]=useState(true);
 show=()=>setOpen(true);
 return <CartDrawer open={open} delivery={{cents:US.economy,freeFrom}} onOpenChange={value=>{
  // The bag page has nothing under the bag, so closing it goes back to the store.
  if(!value&&location.pathname==="/checkout")return location.assign("/peptides");
  setOpen(value);
  if(!value)requestAnimationFrame(()=>document.querySelector("[data-lab-bag]")?.focus());
 }}/>;
}
export function open(){
 if(show)return show();
 const root=document.createElement("div");
 // The page has its own bag link. The drawer renders into the document body.
 root.hidden=true;
 document.body.append(root);
 createRoot(root).render(<Bag/>);
}
