import type {Metadata} from "next";
import TextPage from "@/components/text-page";

export const metadata:Metadata={alternates:{canonical:"/customer-care"},title:"Customer Care | PURE",description:"Contact PURE about an order, payment or shipment. Find the details to include when you need help with a product label or supplier report."};

export default function CustomerCarePage(){
 return <TextPage title="Customer Care">
  <section><h2>Contact</h2><p>Email <a href="mailto:support@getpurelabs.com">support@getpurelabs.com</a>. Include your order number when contacting us about an existing order.</p></section>
  <section><h2>Orders</h2><p>Orders are processed after payment is confirmed. Requests to change or cancel an order must be sent before dispatch and remain subject to approval.</p></section>
  <section><h2>Shipping</h2><p>Available services, destination-based rates and the current estimated total are shown inside the bag before an order is placed. Carrier timing is an estimate. International duties, taxes and customs processing may apply.</p></section>
  <section><h2>Payment</h2><p>Use only the payment instructions displayed during checkout or in the confirmation sent for your order. Do not send a second payment when a transaction has an uncertain or pending status.</p></section>
  <section><h2>Product support</h2><p>For a question about a product record, supplier document or fulfilled item, include the product name, nominal size and any lot information visible on the package.</p></section>
  <section><h2>Where is my order?</h2><p>Check the latest message for your order number and any tracking link. When a carrier shows only a label creation date, look for a separate acceptance scan before counting days in transit. Our <a href="/research-documentation/dispatch-vs-delivery">guide to dispatch and delivery</a> explains the difference between these events.</p></section>
  <section><h2>What if the contents look different?</h2><p>Compare the item name, size and pack count on your confirmation with the package label. If they differ, keep the packaging and note which line on the order needs review. A close photo of the relevant label can help. Crop out your address, payment details and unrelated items before sending an image. See the <a href="/refund-policy">refund policy</a> for reporting requirements.</p></section>
  <section><h2>Missing documentation</h2><p>Look in the <a href="/coas">supplier report library</a> for the exact material and size. If the lot identifier is absent or differs from the one on your label, include both references in your message so support can check the discrepancy.</p></section>
 </TextPage>;
}
