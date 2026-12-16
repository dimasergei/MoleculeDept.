"use client";

import {useState} from "react";
import {addFormatLine} from "@/lib/cart";
import {formats,formatId,labelFor,type Row,type Format} from "@/lib/format-options";
export {formatNames,labelFor,type Format} from "@/lib/format-options";
import {getProduct} from "@/lib/products";
import {catalogPacks} from "@/lib/catalog-packs";
import PackChoice from "./pack-choice";
function additionalOptions(row:Row){
 const product=row.productId?getProduct(row.productId):undefined;
 return row.variants.filter(label=>!product?.variants.some(item=>item.size===row.sizes?.[label]));
}

export default function FormatVariants({group}:{group:Format}){
 const [error,setError]=useState("");
 const [selections,setSelections]=useState<Record<string,string>>({});
 function add(name:string,label:string){
  try{
   addFormatLine(formatId(group,name),label);
   setError("");
   window.dispatchEvent(new Event("pure:open-cart"));
  }catch(reason){
   setError(reason instanceof Error?reason.message:"Check your bag and try again.");
  }
 }
 const rows:Row[]=formats[group];
 // Linked products already have an original card; their extra options
 // live in its size picker rather than creating duplicate catalog entries.
 const visible=rows.filter(row=>!row.productId||!getProduct(row.productId))
  .filter(row=>!row.variants.every(label=>catalogPacks.some(p=>p.name===row.name&&p.label===label)))
  .map(row=>({name:row.name,choices:additionalOptions(row)}))
  .filter(row=>row.choices.length).sort((a,b)=>a.name.localeCompare(b.name,"en"));
 return <>
  {visible.map(row=>{
   const selected=row.choices.includes(selections[row.name])?selections[row.name]:row.choices[0];
   const pack=catalogPacks.find(p=>p.name===row.name&&p.label===selected);
   return <article key={row.name} className="pure-format-card">
    <span className="pure-catalog-photo pure-format-photo" aria-hidden="true"><strong>Pure</strong><span>{labelFor(group)}</span></span>
    <h2>{row.name}</h2>
    <label className="sr-only" htmlFor={"option-"+formatId(group,row.name)}>Select size for {row.name}</label>
    <select id={"option-"+formatId(group,row.name)} value={selected} onChange={event=>setSelections(current=>({...current,[row.name]:event.target.value}))}>
     {row.choices.map(label=><option key={label} value={label}>{label}</option>)}
    </select>
    {pack?<PackChoice pack={pack}/>:<><span className="pure-format-price">Price pending</span><button className="pure-format-add" type="button" onClick={()=>add(row.name,selected)} aria-label={"Add "+row.name+" "+selected+" to bag, price pending"}>Add to bag</button></>}
   </article>;
  })}
  {error&&<p role="alert">{error}</p>}
 </>;
}
