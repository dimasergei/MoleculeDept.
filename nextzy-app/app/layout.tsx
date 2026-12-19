import type {Metadata} from "next";
import Script from "next/script";
import ResearchGate from "./age-gate";
import "./globals.css";

export const metadata:Metadata={
 metadataBase:new URL("https://getpurelabs.com"),
 title:"PURE — Products & Supplies",
 description:"Browse PURE research compounds and laboratory supplies in a compact product catalog.",
 robots:{index:true,follow:true},
 alternates:{canonical:"/"},
 openGraph:{
  title:"PURE — Products & Supplies",
  description:"Research compounds and laboratory supplies.",
  siteName:"PURE",
  type:"website"
 }
};

export default function RootLayout({children}:{children:React.ReactNode}){
 return <html lang="en-US" data-pure-locale="react">
  <head><link rel="stylesheet" href="/assets/pure-light.css"/><Script src="/display-pricing.js" strategy="beforeInteractive"/><Script src="/locale.js" strategy="beforeInteractive"/><Script src="/mobile-funnel.js" strategy="beforeInteractive"/></head>
  <body><ResearchGate/>{children}</body>
 </html>;
}
