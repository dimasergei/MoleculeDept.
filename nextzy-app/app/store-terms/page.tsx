import type {Metadata} from "next";
import TextPage from "@/components/text-page";

export const metadata:Metadata={alternates:{canonical:"/store-terms"},title:"Terms | PURE",description:"Terms governing use of the PURE website and checkout."};

export default function TermsPage(){
 return <TextPage title="Terms" updated="December 2026">
  <section><h2>Agreement</h2><p>By accessing this website, creating an account or placing an order, you agree to these terms. Do not use the website if you do not agree.</p></section>
  <section><h2>Eligibility and lawful use</h2><p>You must meet the age and legal requirements that apply in your location. You are responsible for determining whether you may lawfully order, possess, handle and use a listed product in your jurisdiction.</p></section>
  <section><h2>Product use</h2><p>Compounds listed by PURE are supplied for lawful laboratory research. They are not offered as medicines, food, cosmetics, veterinary products or instructions for treatment. Purchasers are responsible for appropriate storage, handling, documentation and disposal.</p></section>
  <section><h2>Orders and payment</h2><ul><li>Prices, discounts, delivery charges and payment currency are confirmed inside checkout.</li><li>An order is accepted only when the checkout records a final invoice.</li><li>Payment must be sent only through the method and instructions linked to that invoice.</li><li>PURE may reject or cancel an order that cannot be lawfully or reliably fulfilled.</li></ul></section>
  <section><h2>Shipping</h2><p>Delivery dates are estimates. Carrier coverage, dispatch timing, customs review, weather and address accuracy can affect delivery. Import duties, taxes and local clearance obligations remain the purchaser’s responsibility unless checkout states otherwise.</p></section>
  <section><h2>Returns, issues and cancellations</h2><p>Contact <a href="mailto:support@getpurelabs.com">support@getpurelabs.com</a> promptly with the order number and relevant evidence. Requests are reviewed according to the condition of the order, dispatch status, product type and applicable law.</p></section>
  <section><h2>Website and intellectual property</h2><p>PURE branding, product renders, interface designs, text and other original site content may not be reproduced or used commercially without permission. You may not interfere with the website, submit false information or attempt unauthorized access.</p></section>
  <section><h2>Liability</h2><p>To the maximum extent permitted by law, PURE is not responsible for losses caused by prohibited use, inaccurate customer information, third-party carrier events or use outside the stated product purpose. Any non-excludable consumer rights remain unaffected.</p></section>
  <section><h2>Changes</h2><p>These terms may be updated. The version shown when an order is submitted governs that order unless applicable law requires otherwise.</p></section>
 </TextPage>;
}
