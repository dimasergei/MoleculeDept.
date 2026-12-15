import vials from "./variants/vials.json" with {type:"json"};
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
export const catalogPacks=resolvePacks([...vials,...supplies]);
