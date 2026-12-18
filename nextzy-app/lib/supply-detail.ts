export const standardSupplyIds=[
 "insulin-syringes","alcohol-prep-pads","bacteriostatic-water","vial-organizer",
 "insulated-travel-pouch","sharps-container","silicone-vial-caps","portable-peptide-fridge"
] as const;
const known=new Set<string>(standardSupplyIds);
export function isStandardSupply(id:string){return known.has(id);}

// Use the limit enforced by the original product viewer before it calls the
// existing shared Cart API. Success here is not stock or checkout approval.
export function expectedSupplyCount(qty:number,lines:number,current:number|undefined){
 if(!Number.isSafeInteger(qty)||qty<1||qty>100)throw Error("Choose a quantity from 1 to 100.");
 const expected=(current??0)+qty;
 if(expected>100||(!current&&lines>=60))throw Error("Bag limit reached. Review your quantities before adding more.");
 return expected;
}
