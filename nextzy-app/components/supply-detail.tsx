import type {Product} from "@/lib/products";
import {usd} from "@/lib/products";
import {productImage,productMarkup} from "@/lib/product-markup";
import {StoreHeader,StoreFooter} from "./store-shell";
import SupplyOffer from "./supply-offer";

export default function SupplyDetail({product}:{product:Product}){
 if(product.variants.length!==1)throw Error("A standard supply page requires exactly one approved option: "+product.id);
 const offer=product.variants[0];
 const spec=offer.sizeLabel??offer.size;
 return <div className="pure-page">
  <StoreHeader/>
  <main className="pure-supply" data-product-template="standard-us-supply">
   <script type="application/ld+json" dangerouslySetInnerHTML={{__html:productMarkup(product,"USD",price=>price)}}/>
   <nav className="pure-supply-breadcrumbs" aria-label="Breadcrumb"><a href="/">Home</a><span aria-hidden="true">/</span><a href="/shop/supplies">Supplies</a><span aria-hidden="true">/</span><span aria-current="page">{product.name}</span></nav>
   <article className="pure-supply-product">
    <img src={productImage(product,offer.size)} alt={product.name} width={420} height={420} decoding="async"/>
    <div>
     <h1>{product.name}</h1>
     <p>{product.description}</p>
     <dl className="pure-supply-spec"><dt>Specification</dt><dd>{spec}</dd></dl>
     <p><strong className="pure-supply-price">{usd(offer.priceUSD)}</strong> USD</p>
     <SupplyOffer id={product.id} spec={offer.size}/>
     <p><a href={"/product/"+product.id+"/view"}>Open product viewer</a></p>
    </div>
   </article>
   <section aria-labelledby="supply-shipping"><h2 id="supply-shipping">Shipping</h2><p>Review available delivery services and the final total in checkout. <a href="/shipping-policy">Shipping policy</a></p></section>
   <section aria-labelledby="supply-documents"><h2 id="supply-documents">Documentation</h2><p>No item-specific report is published on this page. <a href="/customer-care">Ask customer care</a> if you need documentation for this item.</p></section>
  </main>
  <StoreFooter/>
 </div>;
}
