import schedule from "./supply-pack-schedule.json" with {type:"json"};

export function supplyPrice(id:string,size:string){
 return schedule.find(row=>row.id===id&&row.size===size);
}

export function packAmount(id:string,size:string,currency:string){
 const pack=supplyPrice(id,size);
 if(!pack)return null;
 return currency==="CAD"?pack.cadCents:pack.usdCents;
}

export function packDisplay(id:string,size:string,currency:string){
 const cents=packAmount(id,size,currency);
 if(cents===null)return null;
 return new Intl.NumberFormat(currency==="CAD"?"en-CA":"en-US",{
  style:"currency",currency:currency==="CAD"?"CAD":"USD",currencyDisplay:"narrowSymbol"
 }).format(cents/100);
}
