import Storefront from "@/components/storefront";
import {products} from "@/lib/products";

const origin="https://getpurelabs.com";
const absolute=(value:string)=>value.startsWith("http")?value:`${origin}${value}`;
const jsonLd=(value:unknown)=>JSON.stringify(value).replace(/</g,"\\u003c");

export default function Page(){
 const catalogId=`${origin}/#catalog`;
 const schema={
  "@context":"https://schema.org",
  "@graph":[
   {
    "@type":"OnlineStore",
    "@id":`${origin}/#organization`,
    name:"PURE",
    url:`${origin}/`,
    logo:absolute("/assets/pure-mark-96.png"),
    image:absolute("/assets/pure-link-preview.jpeg"),
    description:"A curated catalog of research peptides, research compounds and laboratory supplies for laboratory research.",
    email:"support@getpurelabs.com",
    telephone:"+1-647-792-9074",
    contactPoint:{
     "@type":"ContactPoint",
     contactType:"customer support",
     email:"support@getpurelabs.com",
     telephone:"+1-647-792-9074",
     url:`${origin}/customer-care`
    }
   },
   {
    "@type":"WebSite",
    "@id":`${origin}/#website`,
    name:"PURE",
    alternateName:"getpurelabs.com",
    url:`${origin}/`,
    publisher:{"@id":`${origin}/#organization`},
    inLanguage:"en"
   },
   {
    "@type":"CollectionPage",
    "@id":`${origin}/#webpage`,
    name:"Research Peptides & Laboratory Supplies | PURE",
    description:"Browse PURE's curated catalog of research peptides, research compounds and laboratory supplies with product documentation.",
    url:`${origin}/`,
    isPartOf:{"@id":`${origin}/#website`},
    about:{"@id":`${origin}/#organization`},
    mainEntity:{"@id":catalogId},
    inLanguage:"en"
   },
   {
    "@type":"ItemList",
    "@id":catalogId,
    name:"PURE curated research catalog",
    numberOfItems:products.length,
    itemListOrder:"https://schema.org/ItemListOrderAscending",
    itemListElement:products.map((product,index)=>({
     "@type":"ListItem",
     position:index+1,
     url:`${origin}/product/${product.id}`,
     item:{
      "@type":"Product",
      "@id":`${origin}/product/${product.id}#product`,
      name:product.name,
      sku:product.code,
      category:product.category,
      description:product.description,
      image:absolute(product.image),
      url:`${origin}/product/${product.id}`,
      brand:{"@type":"Brand",name:"PURE"}
     }
    }))
   }
  ]
 };

 return <>
  <script type="application/ld+json" dangerouslySetInnerHTML={{__html:jsonLd(schema)}}/>
  <Storefront/>
 </>;
}
