import formatPublicSlugs from "../../config/format-public-slugs.json";
import {formats,formatId,type Row,type Format} from "./format-options";
import {getProduct} from "./products";
import {catalogPacks} from "./catalog-packs";
import {packAmount} from "./supply-prices";

const natural=new Intl.Collator("en",{numeric:true});
export function cardsFor(group:Format){
 const rows:Row[]=formats[group];
 // Products with existing viewers retain their own pack pickers and cart keys.
 return rows.filter(row=>!row.productId||!getProduct(row.productId))
  .filter(row=>!row.variants.every(label=>catalogPacks.some(p=>p.name===row.name&&p.label===label)))
  .map(({name,variants})=>{
   const id=formatId(group,name);
   const slug=name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
   const identity="format-"+group.toLowerCase().replaceAll(" ","-")+"-"+slug;
   const href="/product/"+((formatPublicSlugs as Record<string,string>)[identity]??identity);
   return {id,name,group,href,target:"option-"+id,choices:variants.slice().sort(natural.compare)};
  }).sort((a,b)=>natural.compare(a.name,b.name));
}
export type Card=ReturnType<typeof cardsFor>[number];

export function startingOption(card:Card,currency:string){
 const amount=(label:string)=>packAmount(card.id,label,currency)??Infinity;
 return card.choices.reduce((best,next)=>amount(next)<amount(best)?next:best);
}
