import type {Metadata} from "next";
import {notFound} from "next/navigation";
import Storefront from "@/components/storefront";
import SupplyDetail from "@/components/supply-detail";
import {isStandardSupply} from "@/lib/supply-detail";
import {getProduct,products} from "@/lib/products";
import {productImage} from "@/lib/product-markup";

export function generateStaticParams(){
 return products.map(product=>({slug:product.id}));
}

export async function generateMetadata({params}:{params:Promise<{slug:string}>}):Promise<Metadata>{
 const {slug}=await params;
 const product=getProduct(slug);
 if(!product)return {title:"Product not found | PURE",robots:{index:false,follow:false}};
 const solution=product.id==="bac-3"||product.id==="bac-10";
 const vialCase=product.id==="vial-organizer";
 const title=vialCase?"10-Slot Storage Case for Pure 3 mL Vials | Pure Labs":product.group==="Supplies"?`${product.name}${solution?" "+product.variants[0].size:""} | PURE Labs`:`${product.name} Research Compound | PURE Labs`;
 const canonical=`/product/${product.id}`;
 const hasCanadianPage=product.group==="Products"||solution;
 const sizes=product.variants.map(v=>v.sizeLabel??v.size).join(", ");
 const description=vialCase?product.description:product.description+" · "+sizes;
 const image=new URL(productImage(product,product.variants[0].size),"https://getpurelabs.com").href;
 return {
  title,
  description,
  alternates:{
   canonical,
   ...(hasCanadianPage?{languages:{"en-US":canonical,"en-CA":"/ca"+canonical,"x-default":canonical}}:{})
  },
  openGraph:{title,description,url:canonical,siteName:"PURE Labs",type:"website",images:[{url:image,alt:product.name}]},
  twitter:{card:"summary",title,description,images:[image]},
  robots:{index:true,follow:true}
 };
}

export default async function ProductPage({params}:{params:Promise<{slug:string}>}){
 const {slug}=await params;
 const product=getProduct(slug);
 if(!product)notFound();
 return isStandardSupply(slug)&&process.env.PURE_US_DETAIL_ROLLOUT!=="0"?<SupplyDetail product={product}/>:<Storefront initialProductId={slug}/>;
}
