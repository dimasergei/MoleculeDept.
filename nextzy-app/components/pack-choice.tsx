"use client";

import {useState} from "react";
import {getProduct} from "@/lib/products";
import {addCartLine,readCart} from "@/lib/cart";
import {useLocaleMoney} from "@/lib/use-locale";
import type {Pack} from "@/lib/catalog-packs";

export default function PackChoice({pack,added}:{pack:Pack;added?:()=>void}){
 const [error,setError]=useState("");
 const {formatMoney,convertUsdAmount,currency}=useLocaleMoney();
 const {id,size,qty}=pack;
 const item=getProduct(id)?.variants.find(entry=>entry.size===size);
 if(!item)return null;
 const amount=Math.round(convertUsdAmount(item.priceUSD)*100)*qty/100;
 const total=new Intl.NumberFormat("en-CA",{style:"currency",currency,currencyDisplay:"narrowSymbol"}).format(amount);
 function add(){
  const lines=readCart();
  const current=lines.find(line=>line.id===id&&line.size===size);
  if((current?.qty??0)+qty>100||(!current&&lines.length>=60)){
   setError("This selection exceeds the cart limit. Review your quantities in checkout.");
   return;
  }
  addCartLine(lines,id,size,qty);
  const saved=readCart().find(line=>line.id===id&&line.size===size);
  if(saved?.qty!==(current?.qty??0)+qty){
   setError("Could not save this selection. Check your cart before trying again.");
   return;
  }
  setError("");
  if(added)added();
  else window.dispatchEvent(new Event("pure:open-cart"));
 }
 return <div className="pure-pack">
  <button type="button" onClick={add} aria-label={"Add "+pack.name+" "+pack.label+" for "+total}>
   <span>{pack.label}<small>{qty} × {formatMoney(item.priceUSD)}{id==="insulin-syringes"?" per 10-pack · 31G, 1 mL":""}</small></span>
   <strong>Add · {total}</strong>
  </button>
  {error&&<p role="alert">{error}</p>}
 </div>;
}
