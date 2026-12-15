"use client";

import {useEffect,useRef,useState,type FormEvent} from "react";
export type Selection={format:string;product:string;option:string};

// Reuse the customer support inbox. This request has no payment, order or
// stock side effects. Reuse the UUID on retries of an identical request.
export default function CatalogInquiry({selection,close}:{selection:Selection;close:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null);
 const pending=useRef(false);
 const last=useRef({key:"",id:""});
 const [busy,setBusy]=useState(false);
 const [reference,setReference]=useState("");
 const [error,setError]=useState("");
 useEffect(()=>{
  const node=dialog.current;
  node?.showModal();
  return ()=>{node?.close();};
 },[]);
 const {product,option,format}=selection;
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(pending.current||reference)return;
  const fields=new FormData(event.currentTarget);
  const value=(field:string)=>String(fields.get(field)||"").trim();
  const count=Number(value("count"));
  if(!Number.isInteger(count)||count<1||count>100||!value("name")||!value("email")||!value("country")||!fields.has("consent")){
   setError("Check your contact details, quantity and consent.");return;
  }
  const message=["Catalog availability and pricing review",format,product,option,"Number of packs requested: "+count,"No order placed or payment taken."].join("\n");
  const payload={type:"contact",topic:"Catalog review · "+format,message,name:value("name"),email:value("email"),country:value("country"),consent:true,website:value("website")};
  const key=JSON.stringify(payload);
  pending.current=true;setBusy(true);setError("");
  const controller=new AbortController();
  const timer=window.setTimeout(()=>controller.abort(),18000);
  try{
   if(last.current.key!==key)last.current={key,id:crypto.randomUUID()};
   const response=await fetch("/api/customer-config",{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({...payload,request_id:last.current.id}),signal:controller.signal
   });
   const result=await response.json();
   if(response.status!==202||result?.received!==true||result.saved!==true||result.reference!=="REQ-"+last.current.id.toUpperCase())throw Error();
   setReference(result.reference);
  }catch{
   setError("We couldn’t confirm receipt. Retry with the same details or email support@getpurelabs.com.");
  }finally{
   window.clearTimeout(timer);pending.current=false;setBusy(false);
  }
 }
 return <dialog ref={dialog} className="pure-inquiry" aria-labelledby="inquiry-title" onCancel={event=>{event.preventDefault();if(!pending.current)close();}}>
  <header><h2 id="inquiry-title">{reference?"Request received":"Check availability"}</h2>
   <button type="button" aria-label="Close request" disabled={busy} onClick={close}>×</button>
  </header>
  <p>{product} · {option}</p>
  {reference?<div role="status">
   <p>PURE received your request for review. No order was placed or payment taken.</p>
   <p className="break-all">{reference}</p>
  </div>:<form onSubmit={submit}>
   <p>Ask PURE to review availability, pricing and delivery eligibility for laboratory research. This request is free and does not place an order.</p>
   <fieldset disabled={busy}>
    <label>Number of packs<input type="number" name="count" min="1" max="100" step="1" defaultValue="1" required/></label>
    <label>Name<input name="name" autoComplete="name" maxLength={120} required/></label>
    <label>Email<input type="email" name="email" autoComplete="email" maxLength={254} required/></label>
    <label>Destination country<input name="country" autoComplete="country-name" maxLength={80} required/></label>
    <input type="hidden" name="website" value=""/>
    <label className="pure-consent"><input type="checkbox" name="consent" required/>I agree that PURE may use my details to respond to this request.</label>
    {error&&<p role="alert">{error}</p>}
    <button type="submit">{busy?"Sending…":error?"Retry request":"Send request"}</button>
   </fieldset>
  </form>}
 </dialog>;
}
