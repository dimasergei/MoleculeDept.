"use client";

import Image from "next/image";
import {useState} from "react";
import {Minus,Plus} from "lucide-react";
import type {CheckoutTotals} from "@/lib/checkout";
import {type CartLine,cartSubtotal,syncCartLine} from "@/lib/cart";
import {getProduct} from "@/lib/products";
import {productImage} from "@/lib/product-markup";
import savings from "../../lib/savings.js";

// The published US rate, shown until the server has priced the order.
export type Delivery={cents:number;freeFrom:number};
type Props={
 lines:CartLine[]; busy?:boolean; monthly?:boolean; changeMonthly?:(monthly:boolean)=>void; totals?:CheckoutTotals|null; delivery?:Delivery;
 coupon?:string; changeCode?:(code:string)=>void; error?:string; retry?:()=>void;
};
export const money=(cents:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(cents/100);

export default function CheckoutSummary({lines,busy=false,monthly=false,changeMonthly,totals,delivery,coupon="",changeCode,error,retry}:Props){
 const [editing,setEditing]=useState(false);
 const [code,setCode]=useState("");
 const units=(id:string)=>lines.reduce((sum,line)=>line.id===id?sum+line.qty:sum,0);
 const listed=(line:CartLine)=>Math.round((line.price??0)*100)*line.qty;
 const reduced=(line:CartLine)=>savings.unitCents(Math.round((line.price??0)*100),savings.rate(units(line.id),monthly))*line.qty;
 const priced=cartSubtotal(lines)!==null;
 const goods=totals?.subtotal_cents??lines.reduce((sum,line)=>sum+reduced(line),0);
 const saved=lines.reduce((sum,line)=>sum+listed(line)-reduced(line),0);
 const paidGoods=goods-(totals?.discount_cents??0);
 const shipping=totals?totals.shipping_cents:delivery?(goods>=delivery.freeFrom?0:delivery.cents):null;
 const due=totals?.total_cents??goods+(shipping??0);
 // The next volume price, offered once per product and only when it beats the price already given.
 function nextTier(line:CartLine){
  if(line.price===null||lines.filter(other=>other.id===line.id).at(-1)!==line)return null;
  const count=units(line.id),tier=savings.config.volume.find(row=>row.units>count&&row.bps>savings.rate(count,monthly));
  return tier&&line.qty+tier.units-count<=100?{add:tier.units-count,percent:tier.bps/100}:null;
 }
 return <aside id="pure-summary" aria-label="Order summary" className="pure-summary"><div>
  <h2>Your bag</h2>
  <ul className="pure-items">
   {lines.map(line=>{
    const product=getProduct(line.id),variant=product?.variants.find(item=>item.size===line.size);
    const name=product?.name||line.name,size=variant?.sizeLabel??line.size,next=nextTier(line);
    return <li key={line.key} className="pure-line">
     <div className="pure-thumb">{product&&variant&&<Image src={productImage(product,line.size)} alt="" width={160} height={320} unoptimized/>}</div>
     <div className="pure-line-name"><strong>{name}</strong><span>{size}</span></div>
     <div className="pure-line-price">{line.price===null?"Not available":<>
      {listed(line)>reduced(line)&&<><span className="sr-only">Regular price </span><s>{money(listed(line))}</s><span className="sr-only">, your price </span></>}
      <strong>{money(reduced(line))}</strong></>}</div>
     <div className="pure-line-edit">
      {line.price!==null&&<div className="pure-qty" role="group" aria-label={`Quantity of ${name} ${size}`}>
       <button type="button" aria-label={`Decrease ${name} quantity`} disabled={busy||line.qty<2} onClick={()=>syncCartLine(lines,line.key,line.qty-1)}><Minus aria-hidden/></button>
       <span aria-live="polite">{line.qty}</span>
       <button type="button" aria-label={`Increase ${name} quantity`} disabled={busy||line.qty>=100} onClick={()=>syncCartLine(lines,line.key,line.qty+1)}><Plus aria-hidden/></button>
      </div>}
      <button type="button" className="pure-link" aria-label={`Remove ${name} ${size}`} disabled={busy} onClick={()=>syncCartLine(lines,line.key,0)}>Remove</button>
     </div>
     {next&&<button type="button" className="pure-more" disabled={busy} onClick={()=>syncCartLine(lines,line.key,line.qty+next.add)}>Add {next.add} more, save {next.percent}% on each</button>}
    </li>;
   })}
  </ul>
  {priced&&changeMonthly&&<label className="pure-check pure-monthly"><input type="checkbox" checked={monthly} disabled={busy} onChange={event=>changeMonthly(event.target.checked)}/>
   <span><strong>Send every month{lines.some(line=>savings.volumeBps(units(line.id))<savings.config.monthly.bps)&&` and save ${savings.config.monthly.bps/100}%`}</strong><small>Skip or cancel anytime. We email you before every charge.</small></span>
  </label>}
  {priced&&<>
   <dl className="pure-totals" aria-live="polite">
    <div><dt>Subtotal</dt><dd>{money(goods)}</dd></div>
    {saved>0&&<div><dt>Savings included</dt><dd>{money(saved)}</dd></div>}
    {!!totals?.discount_cents&&<div><dt>Discount</dt><dd>−{money(totals.discount_cents)}</dd></div>}
    {shipping!==null&&<div><dt>US shipping{delivery&&shipping>0&&paidGoods<delivery.freeFrom&&<small>Add {money(delivery.freeFrom-paidGoods)} to ship free</small>}</dt><dd>{shipping?money(shipping):"Free"}</dd></div>}
    {totals&&<div><dt>Tax</dt><dd>{money(totals.tax_cents)}</dd></div>}
    {!!totals?.credit_redeemed_cents&&<div><dt>Store credit</dt><dd>−{money(totals.credit_redeemed_cents)}</dd></div>}
    <div><dt>Total</dt><dd>{money(due)}</dd></div>
   </dl>
   {/* A code never adds to volume or monthly prices, so it is offered only without them. */}
   {changeCode&&<div className="pure-promo">
    {editing&&!saved||Boolean(error&&coupon)?<form onSubmit={event=>{
     event.preventDefault();
     if(!code.trim()||busy)return;
     if(coupon===code.trim())retry?.();
     else changeCode(code.trim());
     setEditing(false);
    }}>
     <input className="pure-input" aria-label="Discount code" placeholder="Discount code" autoComplete="off" autoCapitalize="characters"
      autoFocus maxLength={64} value={code} disabled={busy} onChange={event=>setCode(event.target.value.toUpperCase())}/>
     <button type="submit" className="pure-button" disabled={!code.trim()||busy}>Apply</button>
     <button type="button" className="pure-link" disabled={busy} onClick={()=>{setEditing(false);setCode("");if(coupon)changeCode("");}}>Cancel</button>
    </form>:coupon?<p>Code {coupon} {totals?"applied. ":"… "}<button type="button" className="pure-link" disabled={busy} onClick={()=>{setCode("");changeCode("");}}>Remove code</button></p>
    :saved?null:<button type="button" className="pure-link" disabled={busy} onClick={()=>setEditing(true)}>Add a discount code</button>}
   </div>}
   {error&&<p className="pure-problem" role="alert">{error}</p>}
  </>}
 </div></aside>;
}
