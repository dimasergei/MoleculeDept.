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
 function add(name:string,label:string){
  try{
   addFormatLine(formatId(group,name),label);
   setError("");
   window.dispatchEvent(new Event("pure:open-cart"));
  }catch(reason){
   setError(reason instanceof Error?reason.message:"Check your bag and try again.");
  }
 }
 const [query,setQuery]=useState("");
 const [expanded,setExpanded]=useState(false);
 const hasCards=group==="Products"||group==="Supplies";
 const rows:Row[]=formats[group];
 const terms=query.toLowerCase().trim().split(/\s+/);
 const visible=rows.map(row=>({
  name:row.name,
  choices:additionalOptions(row).filter(label=>terms.every(t=>(row.name+" "+label).toLowerCase().includes(t)))
 })).filter(row=>row.choices.length).sort((a,b)=>a.name.localeCompare(b.name,"en"));

 const heading=hasCards?"More "+(group==="Products"?"vials":"supplies")+" and pack sizes":labelFor(group);
 return <section className="pure-formats" aria-label={heading}>
  {hasCards&&<button type="button" className="pure-formats-toggle" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
   {heading}<span aria-hidden="true">{expanded?"−":"+"}</span>
  </button>}
  {(!hasCards||expanded)&&<>
   <div className="pure-formats-top">
    <p role="status">{hasCards?"Packs use regular PURE unit prices. Unpriced options can be saved in the bag.":"Select a size to save it in your bag. Payment is unavailable until pricing is confirmed."}</p>
    <input type="search" aria-label={"Filter "+labelFor(group)} placeholder="Filter by name, size or pack" value={query} onChange={event=>setQuery(event.target.value)}/>
   </div>
   {visible.map(row=><details key={row.name}>
    <summary>{row.name}<span>{row.choices.length} {row.choices.length===1?"option":"options"}</span></summary>
    <ul>{row.choices.map(label=>{
     const pack=catalogPacks.find(p=>p.name===row.name&&p.label===label);
     return pack?<li className="pure-pack-item" key={label}><PackChoice pack={pack}/></li>:
      <li className="pure-format-item" key={label}><button type="button" aria-label={"Add "+row.name+" "+label+" to bag, price pending"} onClick={()=>add(row.name,label)}>
       {label}<small className="block">Add to bag · Price pending</small>
      </button></li>;
    })}</ul>
   </details>)}
   {!visible.length&&<p role="status">No matching options. <button type="button" onClick={()=>setQuery("")}>Clear filter</button></p>}
  </>}
  {error&&<p role="alert">{error}</p>}
 </section>;
}
