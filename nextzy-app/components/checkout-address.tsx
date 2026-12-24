"use client";

import {useEffect,useId,useMemo,useRef,useState,type KeyboardEvent} from "react";

export type Address={line1:string;line2:string;city:string;region:string;postal:string;country:string};
type Suggestion={placeId:string;text:string};
type AddressProps={value:Address;onChange:(value:Address)=>void;countries:string[];billing?:boolean};

const regions:Record<string,Record<string,string>>={
 CA:{
  AB:"Alberta",BC:"British Columbia",MB:"Manitoba",NB:"New Brunswick",NL:"Newfoundland and Labrador",
  NT:"Northwest Territories",NS:"Nova Scotia",NU:"Nunavut",ON:"Ontario",PE:"Prince Edward Island",
  QC:"Quebec",SK:"Saskatchewan",YT:"Yukon"
 },
 US:{
  AL:"Alabama",AK:"Alaska",AZ:"Arizona",AR:"Arkansas",CA:"California",CO:"Colorado",CT:"Connecticut",
  DE:"Delaware",DC:"District of Columbia",FL:"Florida",GA:"Georgia",HI:"Hawaii",ID:"Idaho",IL:"Illinois",
  IN:"Indiana",IA:"Iowa",KS:"Kansas",KY:"Kentucky",LA:"Louisiana",ME:"Maine",MD:"Maryland",MA:"Massachusetts",
  MI:"Michigan",MN:"Minnesota",MS:"Mississippi",MO:"Missouri",MT:"Montana",NE:"Nebraska",NV:"Nevada",
  NH:"New Hampshire",NJ:"New Jersey",NM:"New Mexico",NY:"New York",NC:"North Carolina",ND:"North Dakota",
  OH:"Ohio",OK:"Oklahoma",OR:"Oregon",PA:"Pennsylvania",RI:"Rhode Island",SC:"South Carolina",SD:"South Dakota",
  TN:"Tennessee",TX:"Texas",UT:"Utah",VT:"Vermont",VA:"Virginia",WA:"Washington",WV:"West Virginia",WI:"Wisconsin",
  WY:"Wyoming",AS:"American Samoa",GU:"Guam",MP:"Northern Mariana Islands",PR:"Puerto Rico",VI:"U.S. Virgin Islands",
  AA:"Armed Forces Americas",AE:"Armed Forces Europe",AP:"Armed Forces Pacific"
 }
};

function StreetField({value,onChange,billing}:Omit<AddressProps,"countries">){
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
 useEffect(()=>{
  token.current="";
  setChoices([]);setActive(-1);
  return cancel;
 },[value.country]);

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
  if(composing||!regions[value.country]||input.length<3||!window.crypto?.randomUUID)return;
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
   region:regions[value.country]?.[address.region]?address.region:"",postal:address.postalCode||""});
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
 return <div className="pure-field relative">
  <span><label htmlFor={prefix+"-line1"}>Address</label></span>
  <input className="pure-input" id={prefix+"-line1"} aria-label={billing?"Billing address":"Address"}
   autoComplete={prefix+" address-line1"} placeholder="Start typing your address..." required maxLength={180}
   value={value.line1} ref={street} role="combobox" aria-autocomplete="list" aria-expanded={choices.length>0}
   aria-controls={choices.length?list:undefined} aria-activedescendant={active>=0?list+"-"+active:undefined}
   onChange={event=>type(event.target.value,(event.nativeEvent as InputEvent).isComposing)}
   onBlur={()=>{close();token.current="";}} onKeyDown={navigate}/>
  {choices.length>0&&<div className="absolute inset-x-0 top-full z-10 border border-t-0 border-black bg-white text-black">
   <ul id={list} role="listbox" aria-label={"Suggested "+prefix+" addresses"} className="max-h-[30dvh] overflow-auto">
    {choices.map((row,i)=><li key={row.placeId} id={list+"-"+i} role="option" aria-selected={i===active}
     className={"cursor-pointer px-3 py-3 text-[14px] leading-5 hover:bg-neutral-100 "+(active===i?"bg-neutral-100":"")}
     onMouseDown={event=>event.preventDefault()} onClick={()=>void choose(row)}>{row.text}</li>)}
   </ul>
   <div className="flex justify-end px-3 py-2"><img src="/assets/google-maps-attribution.svg" alt="Google Maps" height="18" className="h-[18px] w-auto"/></div>
  </div>}
 </div>;
}

export function AddressFields({value,onChange,countries,billing=false}:AddressProps){
 const prefix=billing?"billing":"shipping";
 const label=(text:string)=>billing?"Billing "+text.toLowerCase():text;
 const countryList=useMemo(()=>{
  const names=typeof Intl.DisplayNames==="function"?new Intl.DisplayNames(["en"],{type:"region"}):null;
  return [...new Set(countries)].map(code=>({code,name:names?.of(code)||code})).sort((a,b)=>a.name.localeCompare(b.name));
 },[countries]);
 const subdivisions=regions[value.country];
 const city=<label className="pure-field"><span>City</span>
  <input className="pure-input" aria-label={label("City")} autoComplete={prefix+" address-level2"}
   value={value.city} maxLength={80} required onChange={event=>onChange({...value,city:event.target.value})}/>
 </label>;
 const country=<label className="pure-field"><span>Country</span>
  <select className="pure-input" aria-label={label("Country")} autoComplete={prefix+" country"} value={value.country}
   required onChange={event=>onChange({...value,country:event.target.value,region:"",postal:""})}>
   {!value.country&&<option value="">Select country</option>}
   {countryList.map(({code,name})=><option key={code} value={code}>{name}</option>)}
  </select>
 </label>;
 const us=value.country==="US",regionName=us?"State":"State / Province",postalName=us?"ZIP code":"ZIP / Postal code";
 const regionProps={
  className:"pure-input","aria-label":label(regionName),autoComplete:prefix+" address-level1",
  value:value.region,required:true,
  onChange:(event:React.ChangeEvent<HTMLInputElement|HTMLSelectElement>)=>onChange({...value,region:event.target.value})
 };
 const region=<label className="pure-field"><span>{regionName}</span>
  {subdivisions?<select {...regionProps}>
   <option value="">{value.country==="CA"?"Select province":"Select state"}</option>
   {Object.entries(subdivisions).map(([code,name])=><option key={code} value={code}>{name}</option>)}
  </select>:<input {...regionProps} maxLength={80}/>}
 </label>;
 const postal=<label className="pure-field"><span>{postalName}</span>
  <input className="pure-input" aria-label={label(postalName)} autoComplete={prefix+" postal-code"}
   value={value.postal} required maxLength={20} autoCapitalize="characters"
   onChange={event=>onChange({...value,postal:event.target.value.toUpperCase()})}/>
 </label>;

 return <>
  <StreetField value={value} onChange={onChange} billing={billing}/>
  <label className="pure-field"><span>Apartment, suite, unit, etc. (optional)</span>
   <input className="pure-input" id={prefix+"-line2"} aria-label={label("Apartment, suite, etc.")}
    placeholder="Apartment, suite, unit, floor, etc." autoComplete={prefix+" address-line2"}
    maxLength={180} value={value.line2} onChange={event=>onChange({...value,line2:event.target.value})}/>
  </label>
  <div className="pure-field-pair">{city}{billing?region:country}</div>
  <div className="pure-field-pair">{billing?postal:region}{billing?country:postal}</div>
 </>;
}

// E.164 geographic calling codes, grouped by shared dialing plan.
const plans=(
 `
 1:US,AG,AI,AS,BB,BM,BS,CA,DM,DO,GD,GU,JM,KN,KY,LC,MP,MS,PR,SX,TC,TT,VC,VG,VI 7:RU,KZ 20:EG 27:ZA 30:GR 31:NL 32:BE 33:FR 34:ES 36:HU 39:IT,VA 40:RO
 41:CH 43:AT 44:GB,GG,IM,JE 45:DK 46:SE 47:NO,SJ 48:PL 49:DE 51:PE 52:MX 53:CU 54:AR
 55:BR 56:CL 57:CO 58:VE 60:MY 61:AU,CC,CX 62:ID 63:PH 64:NZ 65:SG 66:TH 81:JP
 82:KR 84:VN 86:CN 90:TR 91:IN 92:PK 93:AF 94:LK 95:MM 98:IR 211:SS 212:MA,EH
 213:DZ 216:TN 218:LY 220:GM 221:SN 222:MR 223:ML 224:GN 225:CI 226:BF 227:NE 228:TG
 229:BJ 230:MU 231:LR 232:SL 233:GH 234:NG 235:TD 236:CF 237:CM 238:CV 239:ST 240:GQ
 241:GA 242:CG 243:CD 244:AO 245:GW 246:IO 247:AC 248:SC 249:SD 250:RW 251:ET 252:SO
 253:DJ 254:KE 255:TZ 256:UG 257:BI 258:MZ 260:ZM 261:MG 262:RE,YT 263:ZW 264:NA 265:MW
 266:LS 267:BW 268:SZ 269:KM 290:SH,TA 291:ER 297:AW 298:FO 299:GL 350:GI 351:PT 352:LU
 353:IE 354:IS 355:AL 356:MT 357:CY 358:FI,AX 359:BG 370:LT 371:LV 372:EE 373:MD 374:AM
 375:BY 376:AD 377:MC 378:SM 380:UA 381:RS 382:ME 383:XK 385:HR 386:SI 387:BA 389:MK
 420:CZ 421:SK 423:LI 500:FK 501:BZ 502:GT 503:SV 504:HN 505:NI 506:CR 507:PA 508:PM
 509:HT 590:GP,BL,MF 591:BO 592:GY 593:EC 594:GF 595:PY 596:MQ 597:SR 598:UY 599:CW,BQ 670:TL
 672:NF 673:BN 674:NR 675:PG 676:TO 677:SB 678:VU 679:FJ 680:PW 681:WF 682:CK 683:NU
 685:WS 686:KI 687:NC 688:TV 689:PF 690:TK 691:FM 692:MH 850:KP 852:HK 853:MO 855:KH
 856:LA 880:BD 886:TW 960:MV 961:LB 962:JO 963:SY 964:IQ 965:KW 966:SA 967:YE 968:OM
 970:PS 971:AE 972:IL 973:BH 974:QA 975:BT 976:MN 977:NP 992:TJ 993:TM 994:AZ 995:GE
 996:KG 998:UZ
`
).trim().split(/\s+/).map(pair=>{
 const [digits,regions]=pair.split(":");
 return {dial:"+"+digits,countries:regions.split(",")};
});

export function PhoneField({value,onChange,country}:{value:string;onChange:(value:string)=>void;country:string}){
 const [choice,setChoice]=useState("");
 const fromNumber=plans.find(plan=>value.startsWith(plan.dial))?.dial;
 const dial=fromNumber||choice||plans.find(plan=>plan.countries.includes(country))?.dial||"+1";
 const local=fromNumber?value.slice(fromNumber.length):value;
 function changeNumber(raw:string){
  const digits=raw.replace(/\D/g,"");
  const pasted=raw.trim().startsWith("+")?plans.find(plan=>("+"+digits).startsWith(plan.dial))?.dial:undefined;
  const code=pasted||dial;
  let number=pasted?digits.slice(code.length-1):digits;
  if(!pasted&&code==="+1"&&number.length===11&&number.startsWith("1"))number=number.slice(1);
  if(pasted)setChoice(code);
  onChange(number?code+number:"");
 }
 return <div className="pure-field">
  <span><label htmlFor="contact-phone">Phone number</label></span>
  <div className="grid grid-cols-[5em_minmax(0,1fr)] gap-2">
   <div className="relative">
    <select className="pure-input appearance-none" autoComplete="tel-country-code" aria-label="Phone country code" value={dial}
     onChange={event=>{setChoice(event.target.value);onChange(local?event.target.value+local:"");}}>
     {plans.map(plan=><option key={plan.dial} value={plan.dial}>{plan.dial}</option>)}
    </select>
    <span aria-hidden className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px]">▼</span>
   </div>
   <input className="pure-input" id="contact-phone" aria-label="Phone number" type="tel" inputMode="tel"
    autoComplete="tel-national" placeholder="123 456 7890" value={local} onChange={event=>changeNumber(event.target.value)}/>
  </div>
 </div>;
}
