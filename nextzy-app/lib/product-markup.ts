import type {Product} from "./products";

const origin="https://getpurelabs.com";

export function productImage(product:Product,size:string){
 if(product.variants.length<2)return product.image;
 const index=product.variants.findIndex(variant=>variant.size===size);
 return index<0?product.image:`/assets/pure-variants/${product.id}-${index}.webp`;
}

// Build from the same selected product and money formatter as the viewer.
// Each variant URL must resolve to its exact size key, including slash-delimited blends.
export function productMarkup(product:Product,currency:string,convertUsdAmount:(price:number)=>number,startsOnPack=false){
 const canonical=origin+"/product/"+product.id;
 const brand={"@type":"Brand",name:"PURE"};
 const grouped=product.variants.length>1;
 const variants=product.variants.map(variant=>{
  const image=origin+productImage(product,variant.size);
  // A single regular size can share its page with a cheaper, separately priced pack.
  const url=grouped||startsOnPack?canonical+"?size="+encodeURIComponent(variant.size):canonical;
  const size=variant.sizeLabel??variant.size;
  const sku=product.id+"-"+variant.size.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
  const price=convertUsdAmount(variant.priceUSD);
  return {
   "@type":"Product",name:product.name+" "+size,
   description:product.description,sku,size,image,brand,url,
   ...(Number.isFinite(price)&&price>0&&/^[A-Z]{3}$/.test(currency)?{
    offers:{"@type":"Offer",price:price.toFixed(2),priceCurrency:currency,url}
   }:{})
  };
 });
 const data=grouped?{
  "@type":"ProductGroup","@id":canonical+"#product-group",name:product.name,
  productGroupID:product.schemaGroupId??product.code,variesBy:["https://schema.org/size"],
  description:product.description,url:canonical,image:variants[0].image,brand,hasVariant:variants
 }:variants[0];
 return JSON.stringify({"@context":"https://schema.org",...data}).replace(/</g,"\\u003c");
}
