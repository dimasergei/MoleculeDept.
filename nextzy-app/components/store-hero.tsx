"use client";

import Image from "next/image";
import {productImage} from "@/lib/product-markup";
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
 return {id,name:product.name,size,label:size.replace("mg"," mg"),photo:productImage(product,size)};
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
  <section className="pure-hero" data-scene={index} aria-label="Research peptides">
   <div className="pure-copy">
    <p className="pure-eyebrow">Pure Laboratory</p>
    <Heading className="pure-hero-title">Research{" "}<br/>Peptides</Heading>
    <p>For laboratory research only. Compare sizes and prices.</p>
    <div className="pure-hero-links">
     <a href="#catalog">Shop Catalog <ArrowRight aria-hidden="true"/></a>
     <a href="/research-documentation">Research Guides</a>
    </div>
   </div>
   <button type="button" className="pure-vial-link" onClick={()=>open(current.id,current.size)} aria-label={"View "+current.name+" "+current.label}>
    {highlights.map((item,i)=><span className="pure-scene" key={item.id} data-item={item.id} data-size={item.size} data-label={item.name+" "+item.label} data-active={i===index} aria-hidden="true">
     {i===0?<Vial item={item} hero/>:i===1?<span className="pure-pair">
      <Image alt="" src={item.photo.replace(/\.webp$/,"-back.webp")} width={650} height={650} fetchPriority={i===index?"auto":"low"} unoptimized/>
      <Image alt="" src={item.photo} width={650} height={650} fetchPriority={i===index?"auto":"low"} unoptimized/>
     </span>:<Image className="pure-detail" alt="" src={item.photo} width={900} height={900} fetchPriority={i===index?"auto":"low"} unoptimized/>}
    </span>)}
   </button>
   <span className="sr-only" aria-live="polite">{current.name} {current.label}</span>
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
  <div className="pure-mobile-resources">
   <a href="/coas"><ShieldCheck size={16}/>Lab reports</a>
   <a href="/research-documentation">Research guides<ArrowRight size={15}/></a>
  </div>
  <section className="pure-featured" aria-label="Best sellers">
   <div><h2>Best Sellers</h2><a href="#catalog">See All</a></div>
   <div>{highlights.map(item=><button type="button" key={item.id} data-item={item.id} data-size={item.size} onClick={()=>open(item.id,item.size)}>
    <Vial item={item}/><strong>{item.name}</strong><span>{item.label}</span>
   </button>)}</div>
  </section>
 </>;
}

