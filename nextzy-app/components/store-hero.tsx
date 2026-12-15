"use client";

import {useState} from "react";
import {ArrowRight,Box,FlaskConical,Headset,ShieldCheck} from "lucide-react";
import {getProduct} from "@/lib/products";

const highlights=[
 {id:"bpc-157",size:"10mg"},
 {id:"tb-500",size:"10mg"},
 {id:"ghk-cu",size:"50mg"}
].map(({id,size})=>{
 const product=getProduct(id);
 if(!product?.variants.some(variant=>variant.size===size))throw new Error("Missing featured variant: "+id+" "+size);
 return {id,name:product.name,size,label:size.replace("mg"," mg")};
});

function Vial({item,hero=false}:{item:typeof highlights[number];hero?:boolean}){
 return <span className="pure-vial" aria-hidden="true">
  <span className="pure-label">
   <strong>Pure</strong>
   <span className="pure-label-details">
    <span className="pure-label-name">{item.name}</span>
    <span className="pure-label-strength">{item.label}{hero&&<i className="pure-label-mark"/>}</span>
   </span>
  </span>
 </span>;
}

export default function StoreHero({open,productOpen}:{open:(id:string,size:string)=>void;productOpen:boolean}){
 const [index,setIndex]=useState(0);
 const current=highlights[index];
 const Heading=productOpen?"p":"h1";
 return <>
  <section className="pure-hero" aria-label="Research peptides">
   <div className="pure-copy">
    <p className="pure-eyebrow">Pure Laboratory</p>
    <Heading className="pure-hero-title">Research<br/>Peptides</Heading>
    <p>High-quality compounds for laboratory research only.</p>
    <div className="pure-hero-links">
     <a href="#catalog">Shop Catalog <ArrowRight aria-hidden="true"/></a>
     <a href="/research-documentation">Research Guides</a>
    </div>
   </div>
   <button type="button" className="pure-vial-link" onClick={()=>open(current.id,current.size)} aria-label={"View "+current.name+" "+current.label}>
    <Vial item={current} hero/>
   </button>
   <div className="pure-slides" role="group" aria-label="Featured products">
    {highlights.map((item,i)=><button key={item.id} type="button" onClick={()=>setIndex(i)} aria-label={"Show "+item.name} aria-pressed={index===i}/>)}
   </div>
  </section>
  <section className="pure-trust" aria-label="Laboratory and service information">
   <a href="/research-use-policy"><FlaskConical/><span><strong>Research Use Only</strong>Not for human or animal use.</span></a>
   <a href="/coas"><ShieldCheck/><span><strong>Lab Reports</strong>View supplier sample COAs.</span></a>
   <a href="/shipping-policy"><Box/><span><strong>Discreet Shipping</strong>Canada &amp; worldwide.</span></a>
   <a href="/customer-care"><Headset/><span><strong>Expert Support</strong>Real, responsive help.</span></a>
  </section>
  <section className="pure-featured" aria-label="Best sellers">
   <div><h2>Best Sellers</h2><a href="#catalog">See All</a></div>
   <div>{highlights.map(item=><button type="button" key={item.id} onClick={()=>open(item.id,item.size)}>
    <Vial item={item}/><strong>{item.name}</strong><span>{item.label}</span>
   </button>)}</div>
  </section>
 </>;
}
