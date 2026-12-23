"use client";

import {Grid2X2,LayoutGrid} from "lucide-react";
import {memo,useCallback,useEffect,useMemo,useState} from "react";
import StoreHero from "./store-hero";
import {StoreHeader,StoreFooter} from "./store-shell";
import ProductDrawer,{startingOffer} from "@/components/product-drawer";
import FormatPhoto from "./format-photo";
import {productImage} from "@/lib/product-markup";
import FormatVariants,{type Format,formatNames,labelFor} from "./format-variants";
import {getProduct,products} from "@/lib/products";
import {useLocaleMoney} from "@/lib/use-locale";
import {productPath,readProductPath} from "@/lib/product-location";
import {choicesFor} from "@/lib/product-offers";

type Props={initialProductId?:string|null};
type Density="six"|"four";

// Keep the full server-rendered catalog available to links and search engines.
// Keep price updates local to the cards, without rerendering the whole page.
const FormatCards=memo(FormatVariants);
const ProductCards=memo(function ProductCards({item}:{item:"Products"|"Supplies"}){
 const {currency,convertUsdAmount,ready}=useLocaleMoney();
 const money=useMemo(()=>new Intl.NumberFormat("en-CA",{style:"currency",currency,currencyDisplay:"narrowSymbol"}),[currency]);
 return <>{products.filter(product=>product.group===item&&product.id!=="bac-10").map(product=>{
  const offer=startingOffer(product,currency,convertUsdAmount);
  const solution=product.id==="bac-3";
  const price=ready?money.format(offer.cents/100):"—";
  const card=<a key={product.id} href={productPath(product.id)} aria-label={ready?`Open ${product.name}, starting at ${price}`:undefined}>
   {offer.scheduled?<FormatPhoto group={product.group} name={product.name} selected={offer.size}/>:
    <span className="pure-catalog-photo"><img src={productImage(product,offer.size)} alt="" loading="lazy" decoding="async"/></span>}
   <strong>{product.name}</strong>
   <span className="pure-card-price" aria-busy={!ready}>{ready&&(offer.from||solution)?"From ":""}{price}</span>
  </a>;
  return solution?<div key={product.id} className="pure-solution">{card}
   <a className="sr-only focus:not-sr-only" href="/product/bac-10">View 10 mL solution</a>
  </div>:card;
 })}</>;
});

export default function Storefront({initialProductId=null}:Props){
 const initialProduct=initialProductId?getProduct(initialProductId):undefined;
 const [selectedId,setSelectedId]=useState<string|null>(initialProductId);
 // A direct product visit only needs the full grid once the viewer closes.
 // Keep the grid mounted on subsequent visits to preserve filters and scroll.
 const [catalogMounted,setCatalogMounted]=useState(!initialProductId);
 const [featuredSize,setFeaturedSize]=useState<string>();
 const [group,setGroup]=useState<Format>(initialProduct?.group??"Products");
 const [density,setDensity]=useState<Density>("four");
 useEffect(()=>{
  try{if(localStorage.getItem("pure:catalog-density")==="six")setDensity("six");}catch{}
 },[]);
 function toggleDensity(){
  const next=density==="six"?"four":"six";
  setDensity(next);
  try{localStorage.setItem("pure:catalog-density",next);}catch{}
 }
 const [focusId,setFocusId]=useState("");
 const selectedProduct=selectedId?getProduct(selectedId)??null:null;

 useEffect(()=>{
  const revealOption=()=>{
   if(!location.hash.startsWith("#option-format-"))return;
   let id:string;
   try{id=decodeURIComponent(location.hash.slice(1));}catch{return;}
   const item=formatNames.find(name=>id.startsWith("option-format-"+name.toLowerCase().replaceAll(" ","-")+"-"));
   if(!item||!document.getElementById(id))return;
   setGroup(item);
   setFocusId(id);
  };
  revealOption();
  window.addEventListener("hashchange",revealOption);
  return()=>window.removeEventListener("hashchange",revealOption);
 },[]);

 useEffect(()=>{
  if(!focusId)return;
  const card=document.getElementById(focusId);
  card?.closest("article")?.scrollIntoView({block:"center"});
  if(!document.querySelector("dialog[open]"))card?.focus({preventScroll:true});
  setFocusId("");
 },[focusId,group]);

 const closeProduct=useCallback(()=>{
  setCatalogMounted(true);
  setSelectedId(null);
  if(!window.location.pathname.startsWith("/product/"))return;
  if(window.history.state?.pureProductOverlay)window.history.back();
  else window.location.replace("/#catalog");
 },[]);

 useEffect(()=>{
  const syncFromLocation=()=>{
   const route=readProductPath(window.location.pathname);
   if(!route){setCatalogMounted(true);setSelectedId(null);return;}
   const id=route.slug;
   const product=getProduct(id);
   if(!product)setCatalogMounted(true);
   const sizes=new URLSearchParams(window.location.search).getAll("size");
   const exact=sizes.length===1&&product?choicesFor(product).find(v=>v.size===sizes[0]):undefined;
   setFeaturedSize(exact?.size);
   setSelectedId(product?id:null);
   if(product)setGroup(product.group);
  };
  syncFromLocation();
  window.addEventListener("popstate",syncFromLocation);
  return()=>window.removeEventListener("popstate",syncFromLocation);
 },[]);

 useEffect(()=>{
  if(!["/cart","/checkout"].includes(window.location.pathname))return;
  const timer=window.setTimeout(()=>window.dispatchEvent(new Event("pure:open-cart")),0);
  return()=>window.clearTimeout(timer);
 },[]);

 return <div className="pure-page">
  <StoreHeader viewerOnly={!catalogMounted}/>
  {catalogMounted&&<main>
   <StoreHero productOpen={Boolean(selectedProduct)}/>
   <section id="catalog" aria-label={labelFor(group)+" catalog"}>
    <div className="pure-catalog-controls">
     <nav aria-label="Catalog groups">
      {formatNames.map(item=><button key={item} type="button" onClick={()=>setGroup(item)} aria-pressed={group===item}>{labelFor(item)}</button>)}
     </nav>
     <button type="button" onClick={toggleDensity} aria-label="Compact product grid" aria-pressed={density==="six"}>
      {density==="six"?<Grid2X2/>:<LayoutGrid/>}
     </button>
    </div>
    {formatNames.map(item=><div key={item} className="pure-catalog-grid" hidden={group!==item} data-density={density}>
     {(item==="Products"||item==="Supplies")&&<ProductCards item={item}/>}
     <FormatCards group={item}/>
    </div>)}
   </section>
    {!selectedProduct&&<section className="pure-catalog-help" aria-label="Catalog questions">
    <details>
     <summary>How does U.S. delivery work?</summary>
     <p>U.S. orders ship from within the United States. No import charges apply to those domestic shipments. Enter your address at checkout to see available services and shipping charges. Carrier transit starts after dispatch. See <a href="/delivery">U.S. delivery and tracking</a>.</p>
    </details>
    <details>
     <summary>What currency does the U.S. catalog use?</summary>
     <p>The U.S. catalog displays prices in USD. The bag shows the currency and merchandise total; enter your delivery address at checkout to see available shipping options and charges.</p>
    </details>
    <details>
     <summary>Where can I find the catalog code for a vial?</summary>
     <p>Open the product and choose a size. Use either arrow beside the photo to see the back label. The catalog code identifies the product. Several sizes can share a code, so record the strength shown below the name as well.</p>
     <p>To check a particular batch, use the lot number on the packaging you received. The example photo in the catalog cannot identify the batch in your order. In our <a href="/research-documentation/report-traceability#repeated-lot-codes">review of 87 supplier reports</a>, 34 shared a lot code with another record. Check the material, labelled amount and report number together.</p>
    </details>
    <details>
     <summary>How do I check a lot number or read a COA?</summary>
     <p>Search <a href="/coas">Testing &amp; COA Reports</a> for the compound and lot number printed on the package. Compare the listed material, lot and report identifiers. A supplier sample report describes the sample tested; it does not verify your order unless the documentation matches the lot you received. See <a href="/research-documentation/reading-a-coa">How to read a certificate of analysis</a>.</p>
     <p>Look at the heading immediately above the result. A percentage of peak area and a measured amount per vial answer different questions. If a report gives only one of those figures, record the other as unknown. The <a href="/research-documentation/purity-identity-and-assay">guide to purity, identity and assay</a> shows where to find each result.</p>
    </details>
    <details>
     <summary>Which size and pack count am I looking at?</summary>
     <p>Start with the format at the top of the catalog. A name can appear under more than one tab. The same search may bring up a vial, a capsule bottle and a premixed blend. Open the listing to see which unit the price covers.</p>
     <p>For example, the <a href="/product/bpc-157-capsules">BPC-157 capsule listing</a> gives a count per bottle and a separate number of bottles. Five bottles of one hundred and twenty contain the same number of capsules as ten bottles of sixty. The package sizes differ, which matters if your purchase request specifies a particular bottle size. Check both fields against the request before comparing totals.</p>
     <p>With equipment, the count can describe capacity. The ten slots in the <a href="/product/vial-organizer">clear organizer</a> describe one case. The vials are sold separately.</p>
    </details>
    <details>
     <summary>How do I tell a blend from a set of separate items?</summary>
     <p>A plus sign tells you which names appear together. Look at the container description to see how they are packaged. For example, <a href="/product/bpc-tb-500">Wolverine</a> lists two amounts for one premixed vial. The <a href="/product/bpc-157-tb-500-kpv">BPC-157, TB-500 and KPV stack</a> groups three separate entries under a single price.</p>
     <p>For a blend, compare the complete name and each listed component with the sample description. A report for one component cannot establish the composition of the finished blend. For a set, keep each label with its own documentation. A single order confirmation can cover several different lot numbers.</p>
    </details>
    <details>
     <summary>How do pack prices compare with volume pricing?</summary>
     <p>The product page shows the total for the selected pack. When comparing two pack sizes, use the same strength and currency. Divide each total by the number of items it covers. A displayed unit price can be rounded, so use the original pack total for a purchase order.</p>
     <p>The <a href="/volume-pricing">volume pricing tool</a> uses a separate bulk list. It counts different strengths of one compound together. Six vials of one strength and four of another reach the ten-unit tier for that compound. A request for six vials of one compound and four of a different compound leaves each below the threshold.</p>
     <p>Compare the two merchandise totals for the exact quantities you need. Applying a bulk percentage to the regular catalog price can give a different figure from the amount in the builder.</p>
    </details>
    <details>
     <summary>What should I check for delivery to a laboratory?</summary>
     <p>Confirm the U.S. street address and ZIP code that accept carrier deliveries. For a campus or shared facility, verify the building, department, and central receiving instructions. See the <a href="/delivery">U.S. delivery hub</a>.</p>
     <p>Enter the delivery address in the bag to see available services. Check the currency, shipping charge and order total together. The <a href="/shipping-policy">shipping policy</a> explains the available service levels. Carrier transit starts after dispatch. If a deadline matters, allow time for processing and for the handoff from the receiving desk to the intended recipient.</p>
    </details>
    <details>
     <summary>What if a label or report differs from my order?</summary>
     <p>Keep the original packaging and compare one line at a time. The order number identifies the purchase, the lot number identifies the batch and the report number identifies the document. Copy the full identifiers, including letters, punctuation and leading zeros. Small differences can distinguish two records with the same product name.</p>
     <p>Send <a href="/customer-care">customer care</a> the product name, selected size, order number and the exact field that differs. If you include a photograph, crop it to the label and leave out personal or payment information. Our <a href="/research-documentation/investigating-mismatched-peptide-records">record comparison guide</a> explains how to document an unresolved match.</p>
    </details>
    <details>
     <summary>When is shipping free?</summary>
     <p>Economy and standard shipping in the U.S. and Canada, plus U.S. express, are free on eligible merchandise from US$100 or CA$150 after discounts. Points and store credit do not reduce the amount that counts. Checkout shows the services and rates for your address.</p>
     <p>Canadian orders are prepared in Waterloo, Ontario, typically within 1–3 business days after payment is confirmed. Transit is estimated at 3–7 business days after dispatch. Weekends, holidays and carrier delays can affect timing.</p>
    </details>
    <details>
     <summary>What does shipping cost below the free threshold?</summary>
     <p>Domestic economy shipping is $7.95 in the United States and $14.95 in Canada. Standard is $11.95 or $24.95, express is $29.95 or $49.95, and next-day service is $59.95 or $64.95. These rates are in U.S. dollars. Next-day refers to the business day after dispatch and depends on the destination and carrier. Optional protection and applicable taxes are separate.</p>
     <p>Orders to other countries use international rates, which checkout confirms for your address. Import duties, customs and local charges may apply. The <a href="/shipping-policy">shipping policy</a> lists the current rates.</p>
    </details>
    <details>
     <summary>How do I track my order?</summary>
     <p>After dispatch, check your shipment email for tracking details when the carrier supplies them. If you ordered while signed in, you can also find them under Track Order. If a shipment is damaged or missing, send customer support the order reference, the tracking details and photographs.</p>
    </details>
    <details>
     <summary>Can I return an order?</summary>
     <p>Request a refund within 7 calendar days of receipt for unused, unopened products in their original packaging. Sale items are among the exclusions. If something arrives damaged or incorrect, contact us within 48 hours of receiving it. The <a href="/refund-policy">refund policy</a> lists the steps and exclusions.</p>
     <p>Send your order number and the reason for the request to customer support, with photos if we ask for them. We review requests within 3–5 business days. Approved refunds go to the original payment method or to store credit, and can take up to 10 business days to process. Return shipping is at your cost unless the product arrived damaged or we sent the wrong item.</p>
    </details>
    <details>
     <summary>How do Pure Gift Cards work?</summary>
     <p>Choose an amount from $25 to $1,000 USD, pick a design and add a message. The <a href="/gift-cards">gift card</a> is sent by email after payment is confirmed, or on the delivery date you select. The recipient signs in with that email and claims it as store credit for eligible checkouts in U.S. dollars. Any unused balance stays in the account.</p>
    </details>
    </section>}
  </main>}
  {catalogMounted&&<StoreFooter/>}
  <ProductDrawer onProductChange={id=>{setSelectedId(id);setFeaturedSize(undefined);}} product={selectedProduct} initialSize={featuredSize} open={Boolean(selectedProduct)} onOpenChange={nextOpen=>{if(!nextOpen)closeProduct();}}/>
 </div>;
}
