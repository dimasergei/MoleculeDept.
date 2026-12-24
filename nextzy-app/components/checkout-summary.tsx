"use client";

import Image from "next/image";
import {useState} from "react";
import {Minus,Plus} from "lucide-react";
import type {CheckoutTotals} from "@/lib/checkout";
import {CartLine,cartSubtotal,syncCartLine} from "@/lib/cart";
import {getProduct} from "@/lib/products";
import {productImage} from "@/lib/product-markup";
import {formatNames,formats,labelFor,type Row} from "@/lib/format-options";
import {formatTitle} from "@/lib/format-title";
import {packAmount} from "@/lib/supply-prices";
import {useLocaleMoney} from "@/lib/use-locale";
import savings from "../../lib/savings.js";
import FormatPhoto from "./format-photo";

type Props={
 lines:CartLine[]; busy:boolean; monthly?:boolean; changeMonthly?:(monthly:boolean)=>void; totals:CheckoutTotals|null; showShipping:boolean;
 coupon:string; changeCode:(code:string)=>void; error:string; retry:()=>void;
};

export default function CheckoutSummary({lines,busy,monthly=false,changeMonthly,totals,showShipping,coupon,changeCode,error,retry}:Props){
 const {currency,convertUsdAmount}=useLocaleMoney();
 const [editing,setEditing]=useState(false);
 const [code,setCode]=useState("");
 const hasItems=lines.length>0;
 const units=(id:string)=>lines.reduce((sum,line)=>line.id===id?sum+line.qty:sum,0);
 const listed=(line:CartLine)=>Math.round((line.price??0)*100)*line.qty;
 const reduced=(line:CartLine)=>savings.unitCents(Math.round((line.price??0)*100),savings.rate(units(line.id),monthly))*line.qty;
 const saved=lines.reduce((sum,line)=>sum+listed(line)-reduced(line),0);
 // The next volume price, offered once per product and only when it beats the price already given.
 function nextTier(line:CartLine){
  if(line.price===null||lines.filter(other=>other.id===line.id).at(-1)!==line)return null;
  const count=units(line.id),tier=savings.config.volume.find(row=>row.units>count&&row.bps>savings.rate(count,monthly));
  return tier&&line.qty+tier.units-count<=100?{add:tier.units-count,percent:tier.bps/100}:null;
 }
 const money=(cents:number)=>new Intl.NumberFormat("en-CA",{
  style:"currency",currency:totals?.currency||currency,currencyDisplay:"narrowSymbol"
 }).format(cents/100);
 const cartAmount=cartSubtotal(lines);
 function displayCents(line:CartLine){
  const exact=packAmount(line.id,line.size,totals?.currency||currency);
  return exact==null?Math.round(convertUsdAmount(reduced(line))):exact*line.qty;
 }
 const subtotal=cartAmount===null?"—":!hasItems?money(0):totals?money(totals.subtotal_cents):money(lines.reduce((sum,line)=>sum+displayCents(line),0));
 const due=totals?money(totals.total_cents-(showShipping?0:totals.shipping_cents)):subtotal;
 function linePrice(line:CartLine){
  if(line.price===null)return "Unavailable";
  const item=totals?.pricing?.lines?.find(row=>row.id===line.id&&row.size===line.size);
  if(item&&Number.isSafeInteger(item.gross_cents))return money(item.gross_cents);
  if(lines.length===1)return subtotal;
  return money(displayCents(line));
 }
 return <aside id="pure-summary" aria-label="Order summary" className="pure-summary">
  <h2>Order summary</h2>
  {!hasItems?<p className="pure-empty" role="status">Your cart is empty</p>:<ul className="pure-items">
   {lines.map(line=>{
    const product=getProduct(line.id);
    const variant=product?.variants.find(variant=>variant.size===line.size);
    const sizeLabel=variant?.sizeLabel;
    const group=line.format&&formatNames.find(key=>labelFor(key)===line.format);
    // Scheduled packs keep their full cart labels but print the same name as the product viewer.
    const row:Row|undefined=group?formats[group].find(item=>item.name===line.name):undefined;
    const photoName=(row?.productId&&getProduct(row.productId)?.name)||line.name;
    const title=formatTitle(product?.name||line.name);
    const next=nextTier(line);
    return <li key={line.key} className="pure-line">
     <div className="pure-thumb">
      {group?<FormatPhoto group={group} name={photoName} selected={line.size}/>:
       product&&variant&&<Image src={productImage(product,line.size)} alt={`${title} ${sizeLabel??line.size}`} fill unoptimized className="object-contain"/>}
     </div>
     <div className="min-w-0">
      <div><span>{title}</span><span>{listed(line)>reduced(line)&&<><span className="sr-only">Regular price </span><s>{money(listed(line))}</s> </>}{linePrice(line)}</span></div>
      <div><span>Size</span><span className={sizeLabel?"normal-case":undefined}>{sizeLabel??line.size}</span></div>
      <div><span>{line.price===null?<button className="underline" type="button" disabled={busy} onClick={()=>syncCartLine(lines,line.key,0)}>Remove</button>:"Qty"}</span><div className="pure-qty">
       <button type="button" aria-label={`Decrease ${title} quantity`} disabled={busy} onClick={()=>syncCartLine(lines,line.key,line.qty-1)}><Minus/></button>
       <span>{line.qty}</span>
       <button type="button" aria-label={`Increase ${title} quantity`} disabled={busy||line.qty>=100} onClick={()=>syncCartLine(lines,line.key,line.qty+1)}><Plus/></button>
      </div></div>
     </div>
     {next&&<button type="button" className="pure-more" disabled={busy} onClick={()=>syncCartLine(lines,line.key,line.qty+next.add)}>Add {next.add} more, save {next.percent}% on each</button>}
    </li>;
   })}
  </ul>}
  {hasItems&&cartAmount!==null&&changeMonthly&&<label className="pure-check pure-monthly"><input type="checkbox" checked={monthly} disabled={busy} onChange={event=>changeMonthly(event.target.checked)}/>
   <span><strong>Send every month{lines.some(line=>savings.volumeBps(units(line.id))<savings.config.monthly.bps)&&` and save ${savings.config.monthly.bps/100}%`}</strong><small>Skip or cancel anytime. We email you before every charge.</small></span>
  </label>}
  {cartAmount===null?<p className="pure-note">Remove unavailable items to see your total.</p>:<>
  <dl className="pure-totals" aria-live="polite" aria-busy={hasItems&&!totals&&!error}>
   <div><dt>Subtotal</dt><dd>{subtotal}</dd></div>
   {saved>0&&<div><dt>Savings included</dt><dd>{money(saved)}</dd></div>}
   {totals&&totals.discount_cents>0&&<div><dt>Discount</dt><dd>−{money(totals.discount_cents)}</dd></div>}
   {hasItems&&<div><dt>Shipping</dt><dd>{!showShipping?"Enter address":totals?money(totals.shipping_cents):"—"}</dd></div>}
   <div><dt>Taxes</dt><dd>{!hasItems?money(0):totals?money(totals.tax_cents):"—"}</dd></div>
   {!!totals?.credit_redeemed_cents&&<div><dt>Gift card / store credit</dt><dd>−{money(totals.credit_redeemed_cents)}</dd></div>}
   <div><dt>Total{totals?.currency?" ("+totals.currency+")":""}</dt><dd>{showShipping&&!totals?"—":due}</dd></div>
  </dl>
  {/* A code never adds to volume or monthly prices, so it is offered only without them. */}
  <div className="pure-promo">
   {editing&&!saved||Boolean(error&&coupon)?<form onSubmit={event=>{
    event.preventDefault();
    if(!hasItems||!code.trim()||busy)return;
    if(coupon===code.trim())retry();
    else changeCode(code.trim());
    setEditing(false);
   }}>
    <div className="pure-apply">
     <input className="pure-input" aria-label="Discount code" placeholder="Discount code" autoComplete="off"
      autoFocus maxLength={64} value={code} disabled={busy} onChange={e=>setCode(e.target.value.toUpperCase())}/>
     <button type="submit" className="pure-button" disabled={!hasItems||!code.trim()||busy}>Apply</button>
    </div>
    <button type="button" className="pure-link" disabled={busy} onClick={()=>{setEditing(false);setCode("");if(coupon)changeCode("");}}>Cancel</button>
   </form>:coupon?<div className="pure-note">
    <span>{coupon} {totals?"applied":"…"}</span>{" "}
    <button type="button" disabled={busy} className="underline" onClick={()=>{setCode("");changeCode("");}}>Remove</button>
   </div>:saved?null:<button type="button" className="pure-link" disabled={busy} onClick={()=>setEditing(true)}>Discount code</button>}
   {error&&<p className="pure-note" role="alert">{error} {!coupon&&<button type="button" className="underline" onClick={retry}>Retry</button>}</p>}
  </div>
  </>}
 </aside>;
}
