import type {Metadata} from "next";
import MarketGuide from "@/components/market-guide";

export const metadata:Metadata={
 title:"Research Peptides Canada | Canadian Research Supplier Guide | PURE",
 description:"Browse PURE's curated research-peptide catalog for Canadian laboratory research, compare current sizes and documentation, and review CAD, shipping and receiving information.",
 alternates:{
  canonical:"/buying-in-canada",
  languages:{
   "en-CA":"/buying-in-canada",
   "en-US":"/buying-in-the-united-states",
   "x-default":"/buying-in-the-united-states"
  }
 },
 robots:{index:true,follow:true,googleBot:{index:true,follow:true,"max-image-preview":"large","max-snippet":-1}},
 openGraph:{
  title:"Research Peptides Canada | PURE",
  description:"A focused Canadian guide to PURE's current research-peptide catalog, documentation, currency and destination checks.",
  url:"/buying-in-canada",
  siteName:"PURE",
  type:"website",
  locale:"en_CA",
  images:[{url:"/assets/pure-link-preview.jpeg",alt:"PURE Canadian research catalog guide"}]
 },
 twitter:{
  card:"summary_large_image",
  title:"Research Peptides Canada | PURE",
  description:"A focused Canadian guide to PURE's current research-peptide catalog, documentation, currency and destination checks.",
  images:["/assets/pure-link-preview.jpeg"]
 }
};

export default function CanadaGuide(){
 return <MarketGuide
  country="Canada"
  countryCode="CA"
  locale="en-CA"
  path="/buying-in-canada"
  alternatePath="/buying-in-the-united-states"
  alternateLabel="United States research guide"
  currencyLabel="CAD"
 />;
}
