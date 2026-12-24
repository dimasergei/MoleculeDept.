'use strict';
// Volume and monthly prices. Every size of one product counts toward its volume price. An order gets the better of
// the two savings, never both, and never a code on top. The lower unit price is the price of the order line.
const config=require('../config/savings.json');
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const volumeBps=units=>config.volume.reduce((best,tier)=>units>=tier.units?tier.bps:best,0);
const rate=(units,monthly)=>Math.max(volumeBps(units),monthly?config.monthly.bps:0);
const unitCents=(cents,bps)=>Math.round(cents*(10000-bps)/10000);
function apply(request){
 const units=new Map();
 for(const item of request.items)units.set(item.id,(units.get(item.id)||0)+item.qty);
 let saved=false;
 request.items=request.items.map(item=>{
  const bps=rate(units.get(item.id),!!request.monthly);
  saved||=bps>0;
  return bps?{...item,unit_price_usd_cents:unitCents(item.unit_price_usd_cents,bps)}:item;
 });
 if(!saved)return;
 if(request.checkout.coupon||request.checkout.affiliate_code)
  fail(400,'Codes cannot be added to volume or monthly prices. Remove the code to keep your savings.');
 request.savings=config.version;
}
module.exports={config,volumeBps,rate,unitCents,apply};
