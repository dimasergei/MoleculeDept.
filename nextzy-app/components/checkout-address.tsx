"use client";

import {useEffect,useId,useRef,useState,type KeyboardEvent} from "react";
import states from "@/lib/us-states.json";

export type Address={line1:string;line2:string;city:string;region:string;postal:string;country:string};
// An address kept with the account, in the shape of this form.
type Saved={[field:string]:string|undefined};
export const fromSaved=(address:Saved):Address=>{
 // Orders ship within the United States, so an address elsewhere is not carried over.
 const saved:Saved=(address.country||"US")==="US"?address:{};
 return {line1:saved.line1||"",line2:saved.line2||"",city:saved.city||"",
  region:Object.hasOwn(states,saved.region||"")?saved.region||"":"",postal:saved.postal_code||"",country:"US"};
};
type Suggestion={placeId:string;text:string};
type AddressProps={value:Address;onChange:(value:Address)=>void;billing?:boolean};

function StreetField({value,onChange,billing}:AddressProps){
 const list=useId();
 const street=useRef<HTMLInputElement>(null);
 const timer=useRef<number|undefined>(undefined);
 const token=useRef("");
 const request=useRef<AbortController|null>(null);
 const [choices,setChoices]=useState<Suggestion[]>([]);
 const [active,setActive]=useState(-1);
 const prefix=billing?"billing":"shipping";

 function cancel(){
  window.clearTimeout(timer.current);
  request.current?.abort();
  request.current=null;
 }
 function close(){
  cancel();
  setChoices([]);setActive(-1);
 }
 useEffect(()=>cancel,[]);

 async function lookup(action:"autocomplete"|"details",params:{input:string}|{placeId:string},sessionToken:string){
  const controller=new AbortController();
  request.current=controller;
  try{
   const response=await fetch("/api/customer-config?places="+action,{
    method:"POST",credentials:"same-origin",cache:"no-store",signal:controller.signal,
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({...params,country:value.country,sessionToken})
   });
   if(!response.ok)return null;
   const data=await response.json();
   if(controller.signal.aborted||!street.current||document.activeElement!==street.current)return null;
   return data;
  }catch{
   // A delayed or unavailable Places response must never prevent manual entry.
   return null;
  }
 }

 function type(line1:string,composing:boolean){
  close();
  onChange({...value,line1});
  const input=line1.trim();
  if(!input)token.current="";
  if(composing||input.length<3||!window.crypto?.randomUUID)return;
  timer.current=window.setTimeout(async()=>{
   if(document.activeElement!==street.current||street.current?.value.trim()!==input)return;
   token.current ||= crypto.randomUUID();
   const result=await lookup("autocomplete",{input},token.current);
   if(Array.isArray(result?.suggestions))setChoices(result.suggestions.filter((row:Suggestion)=>
    typeof row?.placeId==="string"&&typeof row.text==="string"
   ).slice(0,5));
  },350);
 }
 async function choose(row:Suggestion){
  const session=token.current;
  token.current="";
  close();
  const result=await lookup("details",{placeId:row.placeId},session);
  const address=result?.address;
  if(!address?.line1||address.country!==value.country||street.current?.value!==value.line1)return;
  onChange({...value,line1:address.line1,line2:address.line2||value.line2,city:address.city||"",
   region:Object.hasOwn(states,address.region)?address.region:"",postal:address.postalCode||""});
  document.getElementById(prefix+"-line2")?.focus();
 }
 function navigate(event:KeyboardEvent<HTMLInputElement>){
  if(event.nativeEvent.isComposing||!choices.length)return;
  if(event.key==="Escape"){event.preventDefault();event.stopPropagation();close();}
  if(event.key==="Enter"&&active>=0){event.preventDefault();void choose(choices[active]);}
  if(event.key!=="ArrowUp"&&event.key!=="ArrowDown")return;
  event.preventDefault();
  const next=event.key==="ArrowUp"?(active<=0?choices.length-1:active-1):(active+1)%choices.length;
  setActive(next);
  document.getElementById(list+"-"+next)?.scrollIntoView({block:"nearest"});
 }
 return <div className="pure-field pure-street">
  <label htmlFor={prefix+"-line1"}>Address</label>
  <input className="pure-input" id={prefix+"-line1"} autoComplete={prefix+" address-line1"} required maxLength={180}
   value={value.line1} ref={street} role="combobox" aria-autocomplete="list" aria-expanded={choices.length>0}
   aria-controls={choices.length?list:undefined} aria-activedescendant={active>=0?list+"-"+active:undefined}
   onChange={event=>type(event.target.value,(event.nativeEvent as InputEvent).isComposing)}
   onBlur={()=>{close();token.current="";}} onKeyDown={navigate}/>
  {choices.length>0&&<div className="pure-suggestions">
   <ul id={list} role="listbox" aria-label={"Suggested "+prefix+" addresses"}>
    {choices.map((row,i)=><li key={row.placeId} id={list+"-"+i} role="option" aria-selected={i===active}
     onMouseDown={event=>event.preventDefault()} onClick={()=>void choose(row)}>{row.text}</li>)}
   </ul>
   <img src="/assets/google-maps-attribution.svg" alt="Google Maps" height="18"/>
  </div>}
 </div>;
}

// United States addresses only. The billing group names the fields for screen readers.
export function AddressFields({value,onChange,billing=false}:AddressProps){
 const prefix=billing?"billing":"shipping";
 const edit=(patch:Partial<Address>)=>onChange({...value,...patch});
 return <>
  <StreetField value={value} onChange={onChange} billing={billing}/>
  <label className="pure-field"><span>Apartment, suite, floor (optional)</span>
   <input className="pure-input" id={prefix+"-line2"} autoComplete={prefix+" address-line2"} maxLength={180}
    value={value.line2} onChange={event=>edit({line2:event.target.value})}/>
  </label>
  <div className="pure-field-pair pure-field-three">
   <label className="pure-field"><span>City</span>
    <input className="pure-input" autoComplete={prefix+" address-level2"} maxLength={80} required
     value={value.city} onChange={event=>edit({city:event.target.value})}/>
   </label>
   <label className="pure-field"><span>State</span>
    <select className="pure-input" autoComplete={prefix+" address-level1"} required value={value.region} onChange={event=>edit({region:event.target.value})}>
     <option value="">Select</option>
     {Object.entries(states).map(([code,name])=><option key={code} value={code}>{name}</option>)}
    </select>
   </label>
   <label className="pure-field"><span>ZIP code</span>
    <input className="pure-input" autoComplete={prefix+" postal-code"} inputMode="numeric" maxLength={10} required
     pattern="[0-9]{5}(-[0-9]{4})?" title="Enter a 5-digit ZIP code" value={value.postal} onChange={event=>edit({postal:event.target.value})}/>
   </label>
  </div>
 </>;
}

// US numbers only, kept as +1 and ten digits.
export const usPhone=(text="")=>{
 const digits=text.replace(/\D/g,"").replace(/^1(?=\d{10})/,"").slice(0,10);
 return digits&&"+1"+digits;
};
export function PhoneField({value,onChange}:{value:string;onChange:(value:string)=>void}){
 return <label className="pure-field"><span>Phone (optional)</span>
  <input className="pure-input" type="tel" autoComplete="tel-national" pattern="[0-9]{10}" title="Enter a 10-digit US phone number"
   value={value.replace(/^\+1/,"")} onChange={event=>onChange(usPhone(event.target.value))}/>
 </label>;
}
