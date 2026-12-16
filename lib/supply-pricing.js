'use strict';

const schedule=require('../nextzy-app/lib/supply-pack-schedule.json');
const {FX_PPM}=require('./storefront-fx');
const products=new Map();
for(const {id,name,size,cadCents,usdCents} of schedule){
 const group=/^format-(products|nasal-sprays|capsules|pens|creams|supplies)-/.exec(id)?.[1];
 const product=products.get(id)||{id,name,category:group,variants:[]};
 if(!group||!name||!size||id!=='format-'+group+'-'+encodeURIComponent(name)||product.name!==name||
    product.variants.some(v=>v.size===size)||!Number.isSafeInteger(cadCents)||cadCents<1||
    !Number.isSafeInteger(usdCents)||usdCents<1||usdCents>1000000||Math.round(cadCents*1000000/FX_PPM)!==usdCents)
  throw Error('Invalid format price schedule.');
 product.variants.push({size,price:usdCents/100,cadCents,usdCents});
 products.set(id,product);
}
function checkedUnit(line,currency,fxPpm){
 const product=products.get(line.id);
 if(!product&&!String(line.id).startsWith('format-'))return null;
 const pack=product?.variants.find(v=>v.size===line.size);
 if(!pack||product.name!==line.name||line.unit_price_usd_cents!==pack.usdCents||
    !Number.isInteger(line.qty)||line.qty<1||line.qty>100||
    (currency==='CAD'?fxPpm!==FX_PPM:currency!=='USD'||fxPpm!==1000000))
  throw Object.assign(Error('Review the pack price and quantity.'),{status:409});
 return currency==='CAD'?pack.cadCents:pack.usdCents;
}
module.exports={product:id=>products.get(id),checkedUnit};
