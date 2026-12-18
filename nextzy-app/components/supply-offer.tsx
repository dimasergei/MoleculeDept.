"use client";
import {useState,type FormEvent} from "react";
import {addCartLine,readCart} from "@/lib/cart";
import {useLocaleMoney} from "@/lib/use-locale";
import {expectedSupplyCount} from "@/lib/supply-detail";

export default function SupplyOffer({id,spec}:{id:string;spec:string}){
 const {ready}=useLocaleMoney();
 const [quantity,setQuantity]=useState("1");
 const [status,setStatus]=useState("");
 async function add(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!ready)return;
  try{
   await window.AltaLocale?.countryReady;
   const country=window.AltaLocale?.country;
   if(!country||country==="unknown")throw Error("Your region could not be verified. Refresh and try again.");
   if(country==="US"&&sessionStorage.getItem("pure-us-age-confirmed")!=="1"){
    throw Error("Confirm the existing 21+ requirement to add this item.");
   }
   const lines=readCart();
   const item=lines.find(line=>line.id===id&&line.size===spec);
   const qty=Number(quantity);
   const expected=expectedSupplyCount(qty,lines.length,item?.qty);
   addCartLine(lines,id,spec,qty);
   if(readCart().find(line=>line.id===id&&line.size===spec)?.qty!==expected)
    throw Error("Could not save this selection. Check your bag.");
   setStatus("Added to bag.");
   window.dispatchEvent(new Event("pure:open-cart"));
  }catch(error){setStatus(error instanceof Error?error.message:"Check your bag and try again.");}
 }
 return <form onSubmit={add} className="pure-supply-offer">
  <label htmlFor="supply-quantity">Quantity</label>
  <input id="supply-quantity" type="number" inputMode="numeric" min={1} max={100} step={1} required value={quantity} onChange={event=>setQuantity(event.target.value)}/>
  <button type="submit" disabled={!ready}>Add to bag</button>
  <p role="status" aria-live="polite">{status}</p>
 </form>;
}
