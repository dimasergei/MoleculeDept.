"use client";
import {useEffect,useState} from "react";
import {usePathname} from "next/navigation";

export default function ResearchGate(){
 const pathname=usePathname();
 const [visible,setVisible]=useState(false);
 const [checked,setChecked]=useState(false);
 const storefront=pathname==="/"||pathname==="/shop"||pathname==="/cart"||pathname==="/checkout"||pathname.startsWith("/product/");
 useEffect(()=>{
  if(!storefront){setChecked(true);setVisible(false);return;}
  let active=true;
  const check=async()=>{
   try{await window.AltaLocale?.countryReady;}catch{}
   if(!active)return;
   const required=window.AltaLocale?.country==="US";
   setVisible(required&&!sessionStorage.getItem("pure-us-age-confirmed"));
   setChecked(true);
  };
  void check();
  return()=>{active=false;};
 },[storefront]);
 if(!checked||!visible)return null;
 return <ResearchNotice onConfirm={()=>{sessionStorage.setItem("pure-us-age-confirmed","1");setVisible(false)}}/>;
}

// The static home and the direct product viewer share the same notice.
export function ResearchNotice({onConfirm}:{onConfirm?:()=>void}){
 return <div role="dialog" aria-modal="true" aria-labelledby="gate-title" className="fixed inset-0 z-[100] grid place-items-center bg-black/20 p-5 backdrop-blur-[2px]">
  <div className="w-full max-w-md bg-white p-8 text-center text-black">
   <p className="font-mono text-[9px] uppercase tracking-[.18em] text-black/40">PURE / RESEARCH ACCESS</p>
   <h2 id="gate-title" className="mt-4 text-2xl font-semibold">21+ · Research use only</h2>
   <p className="mt-4 text-sm leading-6 text-black/60">I confirm that I am at least 21 years old and accessing this catalog solely for lawful laboratory research. Products are not for human or animal use.</p>
   <button onClick={onConfirm} className="mt-7 w-full bg-black py-3 font-mono text-[10px] font-semibold uppercase tracking-[.16em] text-white">Confirm and enter</button>
  </div>
 </div>;
}
