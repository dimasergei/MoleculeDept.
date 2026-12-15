import type {Metadata} from "next";
import TextPage from "@/components/text-page";

export const metadata:Metadata={alternates:{canonical:"/store-privacy"},title:"Privacy | PURE",description:"How PURE collects, uses and protects personal information."};

export default function PrivacyPage(){
 return <TextPage title="Privacy" updated="December 2026">
  <section><h2>Information collected</h2><p>PURE may collect contact details, account information, order and delivery information, support messages, payment status, device and browser information, approximate network location and website interactions needed to operate the store.</p></section>
  <section><h2>How information is used</h2><ul><li>Process orders, payments, delivery and customer support.</li><li>Secure accounts, prevent fraud and enforce site terms.</li><li>Maintain product, checkout and service records.</li><li>Improve public pages using aggregate, privacy-limited analytics.</li><li>Comply with legal obligations and respond to valid requests.</li></ul></section>
  <section><h2>Payment information</h2><p>Payment providers process payment credentials under their own security and privacy practices. PURE receives the status and records needed to reconcile an order, but does not display full card credentials in the storefront.</p></section>
  <section><h2>Service providers</h2><p>Information may be shared with providers that support payments, hosting, fraud prevention, communications, shipping and customer service. They may use the information only for the contracted service or as required by law.</p></section>
  <section><h2>Analytics and preferences</h2><p>Public-page analytics may process technical request information to produce aggregate page, referrer, approximate location and device statistics. Checkout, account and payment pages are excluded from public-page analytics. Global Privacy Control and Do Not Track signals are respected where described by the site implementation.</p></section>
  <section><h2>Sale of personal information</h2><p>PURE does not sell personal information for money. See <a href="/privacy-choices">Do Not Sell or Share My Personal Information</a> for privacy-request options.</p></section>
  <section><h2>Retention and security</h2><p>Records are retained for operational, accounting, security and legal purposes. PURE uses access controls and technical safeguards, but no internet service can guarantee absolute security.</p></section>
  <section><h2>Your choices</h2><p>You may request access, correction or deletion where applicable by emailing <a href="mailto:support@getpurelabs.com">support@getpurelabs.com</a>. Verification may be required before a request is completed.</p></section>
 </TextPage>;
}
