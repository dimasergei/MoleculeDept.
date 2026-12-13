import type {Metadata} from "next";
import Script from "next/script";
import {JetBrains_Mono} from "next/font/google";
import ResearchGate from "./age-gate";
import "./globals.css";

const mono=JetBrains_Mono({subsets:["latin"],variable:"--font-mono"});

export const metadata:Metadata={
 metadataBase:new URL("https://getpurelabs.com"),
 title:"Research Peptides & Laboratory Supplies | PURE",
 description:"Browse PURE's curated catalog of research peptides, research compounds and laboratory supplies with product documentation. For laboratory research only.",
 applicationName:"PURE",
 category:"Laboratory research supplies",
 alternates:{canonical:"/"},
 robots:{
  index:true,
  follow:true,
  googleBot:{
   index:true,
   follow:true,
   "max-image-preview":"large",
   "max-snippet":-1,
   "max-video-preview":-1
  }
 },
 verification:{
  google:"8Rk245nSE3kB8VHXMSg16B6aQREsAcG-aNJW8qSuej8",
  other:{
   "msvalidate.01":"3A76B4E48A56BAEF3681EB54C0489960",
   "peptideslookup-site-verification":"plv_c87de800b7268a93e1a62067176dd562"
  }
 },
 icons:{
  icon:[
   {url:"/assets/pure-mark.svg",type:"image/svg+xml"},
   {url:"/assets/pure-mark-32.png",sizes:"32x32",type:"image/png"},
   {url:"/assets/pure-mark-96.png",sizes:"96x96",type:"image/png"}
  ],
  apple:"/assets/pure-mark-96.png"
 },
 openGraph:{
  title:"Research Peptides & Laboratory Supplies | PURE",
  description:"A curated catalog of research peptides, research compounds and laboratory supplies with product documentation.",
  url:"/",
  siteName:"PURE",
  type:"website",
  locale:"en_CA",
  images:[{url:"/assets/pure-link-preview.jpeg",width:1024,height:1024,alt:"PURE research compounds and laboratory supplies"}]
 },
 twitter:{
  card:"summary_large_image",
  title:"Research Peptides & Laboratory Supplies | PURE",
  description:"A curated catalog of research peptides, research compounds and laboratory supplies with product documentation.",
  images:["/assets/pure-link-preview.jpeg"]
 }
};

export default function RootLayout({children}:{children:React.ReactNode}){
 return <html lang="en">
  <head><Script src="/locale.js" strategy="beforeInteractive"/></head>
  <body className={mono.variable}><ResearchGate/>{children}</body>
 </html>;
}
