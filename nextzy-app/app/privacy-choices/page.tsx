import type {Metadata} from "next";
import TextPage from "@/components/text-page";

export const metadata:Metadata={alternates:{canonical:"/privacy-choices"},title:"Do Not Sell or Share My Personal Information | PURE",description:"Privacy choices and requests for PURE visitors."};

export default function PrivacyChoicesPage(){
 return <TextPage title="Do Not Sell or Share My Personal Information">
  <section><h2>PURE privacy practice</h2><p>PURE does not sell personal information for money. Information may be disclosed to service providers that operate payments, hosting, communications, fraud prevention, shipping and support, subject to their service obligations and applicable law.</p></section>
  <section><h2>Submit a request</h2><p>Email <a href="mailto:support@getpurelabs.com?subject=Privacy%20Request">support@getpurelabs.com</a> with the subject “Privacy Request.” State the jurisdiction and the privacy right you want to exercise. Do not include passwords or payment credentials.</p></section>
  <section><h2>Verification</h2><p>PURE may ask for information needed to verify identity and locate the relevant records. A request may be limited or denied where the law permits or requires retention, including records needed for security, fraud prevention, accounting or legal obligations.</p></section>
  <section><h2>Browser signals</h2><p>Where supported by the site, Global Privacy Control and Do Not Track signals prevent optional public-page measurement. Essential processing needed to operate the store, secure accounts and complete requested orders remains active.</p></section>
 </TextPage>;
}
