import type {Metadata} from "next";
import MarketGuide from "@/components/market-guide";

export const metadata:Metadata={
 title:"Research Peptides USA | US Research Supplier Guide | PURE",
 description:"Browse PURE's curated research-peptide catalog for US laboratory research, compare current sizes and documentation, and review USD, shipping and receiving information.",
 alternates:{
  canonical:"/buying-in-the-united-states",
  languages:{
   "en-US":"/buying-in-the-united-states",
   "en-CA":"/buying-in-canada",
   "x-default":"/buying-in-the-united-states"
  }
 },
 robots:{index:true,follow:true,googleBot:{index:true,follow:true,"max-image-preview":"large","max-snippet":-1}},
 openGraph:{
  title:"Research Peptides USA | PURE",
  description:"A focused US guide to PURE's current research-peptide catalog, documentation, currency and destination checks.",
  url:"/buying-in-the-united-states",
  siteName:"PURE",
  type:"website",
  locale:"en_US",
  images:[{url:"/assets/pure-link-preview.jpeg",alt:"PURE US research catalog guide"}]
 },
 twitter:{
  card:"summary_large_image",
  title:"Research Peptides USA | PURE",
  description:"A focused US guide to PURE's current research-peptide catalog, documentation, currency and destination checks.",
  images:["/assets/pure-link-preview.jpeg"]
 }
};

export default function UnitedStatesGuide(){
 return <MarketGuide
  country="the United States"
  countryCode="US"
  locale="en-US"
  path="/buying-in-the-united-states"
  alternatePath="/buying-in-canada"
  alternateLabel="Canada research guide"
  currencyLabel="USD"
 />;
}
