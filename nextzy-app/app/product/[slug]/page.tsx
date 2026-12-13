import type {Metadata} from "next";
import {notFound} from "next/navigation";
import Storefront from "@/components/storefront";
import {getProduct,products,type Product} from "@/lib/products";

const origin="https://getpurelabs.com";
const nonPeptideCompounds=new Set(["nad"]);
const jsonLd=(value:unknown)=>JSON.stringify(value).replace(/</g,"\\u003c");

function descriptor(product:Product){
 if(product.group==="Supplies")return "Laboratory Supply";
 return nonPeptideCompounds.has(product.id)?"Research Compound":"Research Peptide";
}

function titleFor(product:Product){
 return `${product.name} ${descriptor(product)} | PURE`;
}

function descriptionFor(product:Product){
 return `${product.description} Browse available sizes and product documentation from PURE. For laboratory research only.`;
}

function schemaFor(product:Product){
 const canonical=`${origin}/product/${product.id}`;
 const variants=product.variants.map(variant=>({
  "@type":"Product",
  "@id":`${canonical}#${encodeURIComponent(variant.size)}`,
  name:`${product.name} ${variant.sizeLabel??variant.size}`,
  sku:`${product.code}-${variant.size}`,
  size:variant.sizeLabel??variant.size,
  description:product.description,
  category:product.category,
  image:`${origin}${product.image}`,
  url:canonical,
  brand:{"@type":"Brand",name:"PURE"},
  audience:{"@type":"Audience",audienceType:"Laboratory researchers"},
  additionalProperty:[
   {"@type":"PropertyValue",name:"Intended use",value:"Laboratory research only"},
   {"@type":"PropertyValue",name:"Catalog group",value:product.group}
  ],
  offers:{
   "@type":"Offer",
   url:canonical,
   price:variant.priceUSD.toFixed(2),
   priceCurrency:"USD",
   itemCondition:"https://schema.org/NewCondition",
   seller:{"@id":`${origin}/#organization`}
  }
 }));
 const productEntity=variants.length===1?variants[0]:{
  "@type":"ProductGroup",
  "@id":`${canonical}#product`,
  name:product.name,
  productGroupID:product.code,
  description:product.description,
  category:product.category,
  image:`${origin}${product.image}`,
  url:canonical,
  brand:{"@type":"Brand",name:"PURE"},
  variesBy:["https://schema.org/size"],
  hasVariant:variants
 };
 const primaryEntityId=variants.length===1?(variants[0]?.["@id"]??`${canonical}#product`):`${canonical}#product`;
 return {
  "@context":"https://schema.org",
  "@graph":[
   {
    "@type":"BreadcrumbList",
    "@id":`${canonical}#breadcrumb`,
    itemListElement:[
     {"@type":"ListItem",position:1,name:"PURE",item:`${origin}/`},
     {"@type":"ListItem",position:2,name:product.group,item:`${origin}/#catalog`},
     {"@type":"ListItem",position:3,name:product.name,item:canonical}
    ]
   },
   {
    "@type":"WebPage",
    "@id":`${canonical}#webpage`,
    name:titleFor(product),
    description:descriptionFor(product),
    url:canonical,
    isPartOf:{"@id":`${origin}/#website`},
    breadcrumb:{"@id":`${canonical}#breadcrumb`},
    mainEntity:{"@id":primaryEntityId},
    inLanguage:"en"
   },
   productEntity
  ]
 };
}

export function generateStaticParams(){
 return products.map(product=>({slug:product.id}));
}

export async function generateMetadata({params}:{params:Promise<{slug:string}>}):Promise<Metadata>{
 const {slug}=await params;
 const product=getProduct(slug);
 if(!product)return {title:"Product not found | PURE",robots:{index:false,follow:false}};
 const title=titleFor(product);
 const description=descriptionFor(product);
 const canonical=`/product/${product.id}`;
 return {
  title,
  description,
  alternates:{canonical},
  robots:{index:true,follow:true,googleBot:{index:true,follow:true,"max-image-preview":"large","max-snippet":-1}},
  openGraph:{
   title,
   description,
   url:canonical,
   siteName:"PURE",
   type:"website",
   images:[{url:product.image,alt:`${product.name} from PURE`}]
  },
  twitter:{card:"summary_large_image",title,description,images:[product.image]}
 };
}

export default async function ProductPage({params}:{params:Promise<{slug:string}>}){
 const {slug}=await params;
 const product=getProduct(slug);
 if(!product)notFound();
 return <>
  <script type="application/ld+json" dangerouslySetInnerHTML={{__html:jsonLd(schemaFor(product))}}/>
  <Storefront initialProductId={slug}/>
 </>;
}
