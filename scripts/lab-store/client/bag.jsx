import {createRoot} from "react-dom/client";
import {useState} from "react";
import CartDrawer from "@/components/cart-drawer";

let show;
function Bag(){
 const [open,setOpen]=useState(true);
 show=()=>setOpen(true);
 return <CartDrawer open={open} onOpenChange={value=>{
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
