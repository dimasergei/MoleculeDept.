import schedule from "./supply-pack-schedule.json" with {type:"json"};

type Price=(typeof schedule)[number];
const prices=new Map<string,Map<string,Price>>();
for(const row of schedule){
 let sizes=prices.get(row.id);
 if(!sizes){
  sizes=new Map<string,Price>();
  prices.set(row.id,sizes);
 }
 // Preserve the first matching price if a schedule repeats a label.
 if(!sizes.has(row.size))sizes.set(row.size,row);
}

export function supplyPrice(id:string,size:string){
 return prices.get(id)?.get(size);
}

export function packAmount(id:string,size:string,currency:string){
 const pack=supplyPrice(id,size);
 if(!pack)return null;
 return currency==="CAD"?pack.cadCents:pack.usdCents;
}

const formatters:Partial<Record<"CAD"|"USD",Intl.NumberFormat>>={};
export function formatPackCents(cents:number,currency:string){
 const code=currency==="CAD"?"CAD":"USD";
 const formatter=formatters[code]??=new Intl.NumberFormat(code==="CAD"?"en-CA":"en-US",{
  style:"currency",currency:code,currencyDisplay:"narrowSymbol"
 });
 return formatter.format(cents/100);
}

export function packDisplay(id:string,size:string,currency:string){
 const cents=packAmount(id,size,currency);
 return cents===null?null:formatPackCents(cents,currency);
}
