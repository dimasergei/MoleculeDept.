"use client";

import {useState} from "react";
import vials from "@/lib/variants/vials.json";
import sprays from "@/lib/variants/nasal-sprays.json";
import capsules from "@/lib/variants/capsules.json";
import pens from "@/lib/variants/pens.json";
import creams from "@/lib/variants/creams.json";
import supplies from "@/lib/variants/supplies.json";
import {getProduct} from "@/lib/products";
import {catalogPacks} from "@/lib/catalog-packs";
import PackChoice from "./pack-choice";
import CatalogInquiry,{type Selection} from "./catalog-inquiry";

type Row={name:string;variants:string[];productId?:string;sizes?:Record<string,string|undefined>};
const formats={Products:vials,"Nasal sprays":sprays,Capsules:capsules,Pens:pens,Creams:creams,Supplies:supplies};
export type Format=keyof typeof formats;
export const formatNames=Object.keys(formats) as Format[];
export const labelFor=(key:Format)=>key==="Products"?"Vials":key;

// Omit single units already listed in the PURE grid. Only vetted quantities
// can use the single-unit price. Other sizes remain informational.
function additionalOptions(row:Row){
 const product=row.productId?getProduct(row.productId):undefined;
 return row.variants.filter(label=>!product?.variants.some(item=>item.size===row.sizes?.[label]));
}

export default function FormatVariants({group}:{group:Format}){
 const [selection,setSelection]=useState<Selection|null>(null);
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
    <p role="status">{hasCards?"Packs use regular PURE unit prices. Request a review for other options.":"Select an option to request availability and pricing. No payment is taken."}</p>
    <input type="search" aria-label={"Filter "+labelFor(group)} placeholder="Filter by name, size or pack" value={query} onChange={event=>setQuery(event.target.value)}/>
   </div>
   {visible.map(row=><details key={row.name}>
    <summary>{row.name}<span>{row.choices.length} {row.choices.length===1?"option":"options"}</span></summary>
    <ul>{row.choices.map(label=>{
     const pack=catalogPacks.find(p=>p.name===row.name&&p.label===label);
     return pack?<li className="pure-pack-item" key={label}><PackChoice pack={pack}/></li>:
      <li className="pure-review-item" key={label}><button type="button" onClick={()=>setSelection({format:labelFor(group),product:row.name,option:label})}>
       {label}<small className="block">Request review</small>
      </button></li>;
    })}</ul>
   </details>)}
   {!visible.length&&<p role="status">No matching options. <button type="button" onClick={()=>setQuery("")}>Clear filter</button></p>}
  </>}
  {selection&&<CatalogInquiry selection={selection} close={()=>setSelection(null)}/>}
 </section>;
}
