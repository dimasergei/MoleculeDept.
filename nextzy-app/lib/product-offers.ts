import {catalogPacks} from "./catalog-packs";
import {formats,formatId,formatSelection,type Row} from "./format-options";
import {packAmount} from "./supply-prices";
import {products,type Product} from "./products";

type PackOption={size:string;label:string;qty:number;units:number};
export type SizeChoice={id:string;size:string;label:string;priceUSD?:number;packs:PackOption[]};
const readable=(value:string)=>value.replace(/(\d)(mg|mL|mm|mcg|IU)\b/gi,"$1 $2");

function buildChoices(product:Product){
 const syringes=product.id==="insulin-syringes";
 const pads=product.id==="alcohol-prep-pads";
 const choices:SizeChoice[]=product.variants.map(entry=>{
  const packs=catalogPacks.filter(pack=>pack.id===product.id&&pack.size===entry.size);
  const quantityLabel=(qty:number)=>syringes?qty*10+" count":String(qty);
  return {
   id:product.id,size:entry.size,label:readable(entry.sizeLabel??entry.size),priceUSD:entry.priceUSD,
   packs:[1,...packs.map(pack=>pack.qty)].map(qty=>({
    size:entry.size,label:quantityLabel(qty),qty,units:qty*(syringes?10:pads?100:1)
   }))
  };
 });

 // A scheduled pack is one cart line with its own quoted price. Unlike regular
 // multiples above, its printed quantity must never multiply the cart total.
 for(const row of formats[product.group] as Row[]){
  if(row.productId!==product.id)continue;
  const id=formatId(product.group,row.name);
  for(const label of row.variants){
   if(!formatSelection(id,label))continue;
   const [strength,pack]=label.split(" / ");
   const units=parseInt(pack||label,10)||1;
   let choice=choices.find(entry=>entry.id===id&&entry.size===strength);
   if(!choice){
    choice={id,size:strength,label:readable(strength),packs:[]};
    choices.push(choice);
   }
   choice.packs.push({size:label,label:String(units),qty:1,units});
  }
 }
 for(const choice of choices)choice.packs.sort((a,b)=>a.units-b.units);
 if(pads)choices.sort((a,b)=>a.packs[0].units-b.packs[0].units);
 if(product.group==="Products"){
  const strengths=choices.map(choice=>/^(\d+(?:\.\d+)?)\s*(mg|mcg|IU)$/i.exec(choice.size));
  const unit=strengths[0]?.[2].toLowerCase();
  // Do not compare blends or unlike units. Sort all comparable choices, even
  // when one strength is supplied by a separate fixed-price listing.
  if(unit&&strengths.every(match=>match?.[2].toLowerCase()===unit))
   choices.sort((a,b)=>parseFloat(a.size)-parseFloat(b.size));
 }
 return choices;
}

type ConvertUsd=(value:number)=>number;
const catalogChoices=new Map(products.map(product=>[product.id,buildChoices(product)]));
export const choicesFor=(product:Product)=>catalogChoices.get(product.id)??buildChoices(product);

// Checkout rounds the converted unit first. Fixed-price format packs are already
// quoted in regional cents and must not be converted a second time.
export function priceCents(choice:SizeChoice,pack:PackOption,currency:string,convertUsdAmount:ConvertUsd){
 return choice.priceUSD===undefined?packAmount(choice.id,pack.size,currency)
  :Math.round(convertUsdAmount(choice.priceUSD)*100)*pack.qty;
}

export function startingOffer(product:Product,currency:string,convertUsdAmount:ConvertUsd){
 const offers=choicesFor(product).flatMap(choice=>choice.packs.map((option,pack)=>({
  cents:priceCents(choice,option,currency,convertUsdAmount)??0,
  id:choice.id,size:option.size,label:choice.label,scheduled:choice.priceUSD===undefined,
  selection:{id:choice.id,size:choice.size,pack}
 }))).filter(item=>Number.isSafeInteger(item.cents)&&item.cents>0);
 const best=offers.reduce((prior,item)=>item.cents<prior.cents?item:prior,offers[0]);
 // Every catalog item has a regular variant, even when no pack is mapped.
 return {...best,from:offers.length>1||product.id==="bac-3"};
}
