import {formatTitle} from "@/lib/format-title";
import {products} from "@/lib/products";
import {formatNames} from "@/lib/format-options";
import {startingOffer} from "@/lib/product-offers";
import {cardsFor,startingOption} from "@/lib/format-cards";
import {packDisplay} from "@/lib/supply-prices";
import {cadCents} from "../../display-pricing.js";

// Publish both labels from the same price rules as the product and pack viewers.
// The browser only has to select its region. Never convert a fixed pack twice.
export function offers(currency:"CAD"|"USD"){
 const result=new Map<string,{text:string;label:string;size:string}>();
 const convert=(usd:number)=>currency==="CAD"?cadCents(Math.round(usd*100))/100:usd;
 const money=new Intl.NumberFormat("en-CA",{currency,style:"currency",currencyDisplay:"narrowSymbol"});
 for(const product of products){
  if(product.id==="bac-10")continue; // 3 mL and 10 mL share one picker.
  const offer=startingOffer(product,currency,convert);
  const value=money.format(offer.cents/100);
  result.set("/product/"+product.id,{
   text:(offer.from?"From ":"")+value,label:"Open "+product.name+", starting at "+value,size:offer.size
  });
 }
 for(const group of formatNames)for(const card of cardsFor(group)){
  const size=startingOption(card,currency);
  const price=packDisplay(card.id,size,currency);
  if(!price)throw Error("No price for "+card.id);
  const text=(card.choices.length>1?"From ":"")+price;
  result.set(card.href,{text,label:formatTitle(card.name)+", "+text,size});
 }
 return result;
}
