import {notFound} from "next/navigation";
import Storefront from "@/components/storefront";
import {getProduct} from "@/lib/products";
import {isStandardSupply,standardSupplyIds} from "@/lib/supply-detail";
import {generateMetadata as productMetadata} from "../page";

export function generateStaticParams(){return standardSupplyIds.map(slug=>({slug}));}

export async function generateMetadata({params}:{params:Promise<{slug:string}>}){
 return {...await productMetadata({params}),robots:{index:false,follow:true}};
}

export default async function SupplyViewer({params}:{params:Promise<{slug:string}>}){
 const {slug}=await params;
 if(!getProduct(slug)||!isStandardSupply(slug))notFound();
 return <Storefront initialProductId={slug}/>;
}
