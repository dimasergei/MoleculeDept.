import type {Metadata} from "next";
import {ResearchNotice} from "./age-gate";
import {Grid2X2,LayoutGrid} from "lucide-react";
import Storefront from "@/components/storefront";

const title = "Pure Labs | U.S. Research Peptides and Laboratory Supplies";
const description = "Browse PURE Labs’ U.S. laboratory catalog in USD. Find research materials, lab supplies, supplier sample reports, lot lookup, and U.S. delivery information. For laboratory research only.";

const preview = {url:"/assets/pure-link-preview.jpeg",width:1024,height:1024,alt:"White PURE wordmark and three-slash logo on black"};
export const metadata: Metadata = {
 title,
 description,
 openGraph: {title, description, siteName:"PURE", locale:"en_US", type:"website", url:"/", images:[preview]},
 twitter: {card:"summary", title, description, images:[preview]}
};

export default function Page(){
 return <>
  {/* Discover the first slide before CSS arrives, without downloading both sizes. */}
  <link rel="preload" as="image" href="/assets/pure-vial-mobile.webp" media="(max-width: 760px)" fetchPriority="high"/>
  <link rel="preload" as="image" href="/assets/pure-vial.webp" media="(min-width: 761px)" fetchPriority="high"/>
  <template id="pure-us-notice"><ResearchNotice/></template>
  <template id="pure-grid-six"><Grid2X2/></template>
  <template id="pure-grid-four"><LayoutGrid/></template>
  <Storefront/>
 </>;
}
