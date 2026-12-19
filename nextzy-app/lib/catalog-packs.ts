import vials from "./variants/vials.json" with {type:"json"};
import catalog from "../../lib/catalog.json" with {type:"json"};
import availability from "../../config/catalog-availability-20261209.json" with {type:"json"};
import supplies from "./variants/supplies.json" with {type:"json"};

// Only whole multiples of an exact existing item can go through regular checkout.
// The cart and fulfillment services receive ordinary item quantities.
export type Pack={id:string;size:string;qty:number;label:string;name:string};
type Row={productId?:string;name:string;variants:string[];sizes?:Record<string,string|undefined>};
function resolvePacks(rows:Row[]):Pack[]{
 const result:Pack[]=[];
 for(const row of rows){
  for(const label of row.variants){
   if(row.name==="Peptide Syringes"){
    const qty:Record<string,number>={"20 Count":2,"50 Count":5,"100 Count":10};
    if(qty[label])result.push({name:row.name,id:"insulin-syringes",size:"31G · 1mL · 10-Pack",qty:qty[label],label});
    continue;
   }
   if(!row.productId||!row.sizes)continue;
   const match=/^([^ ]+) \/ (3 Vials|5 Vials|10 Pack|3 Bottles|5 Bottles)$/.exec(label);
   if(!match)continue;
   const [,unit,pack]=match;
   const single=unit+(pack.endsWith("Bottles")?" / 1 Bottle":" / 1 Vial");
   const size=row.sizes[single];
   if(size&&row.variants.includes(single)){
    result.push({name:row.name,id:row.productId,size,qty:parseInt(pack,10),label});
   }
  }
 }
 return result;
}
const existing=resolvePacks([...vials,...supplies]);
const confirmed=new Set(availability.variants.map(row=>row.product_id+"|"+row.size));
const key=(id:string,size:string,qty:number)=>JSON.stringify([id,size,qty]);
const indexed=new Map(existing.map(pack=>[key(pack.id,pack.size,pack.qty),pack]));
const vialLabels=[[3,"3 Vials"],[5,"5 Vials"],[10,"10 Pack"]] as const;
for(const product of catalog as {id:string;name:string;category:string;premixed_blend?:boolean;variants:{size:string;price:number;stock_status?:string}[]}[]){
 // Extend ordinary multiples of an approved single vial only; existing compound
 // blends and independently priced formats keep their explicit pack mapping.
 if(product.category!=="injectables"||product.premixed_blend||product.variants.some(variant=>variant.size.includes("/")))continue;
 const name=vials.find(row=>row.productId===product.id)?.name??product.name;
 for(const {size,price,stock_status} of product.variants){
  if(!/^\d+(?:\.\d+)?(?:mg|mcg|IU)$/.test(size)||!confirmed.has(product.id+"|"+size)||
     !Number.isFinite(price)||price<=0||(stock_status&&stock_status!=="in_stock"))continue;
  for(const [qty,suffix] of vialLabels){
   const id=key(product.id,size,qty);
   if(!indexed.has(id))indexed.set(id,{id:product.id,size,qty,label:size+" / "+suffix,name});
  }
 }
}
export const catalogPacks=[...indexed.values()];
