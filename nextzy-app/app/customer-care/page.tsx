import type {Metadata} from "next";
import TextPage from "@/components/text-page";

export const metadata:Metadata={alternates:{canonical:"/customer-care"},title:"Customer Care | PURE",description:"Customer care and order support for PURE."};

export default function CustomerCarePage(){
 return <TextPage title="Customer Care">
  <section><h2>Contact</h2><p>Email <a href="mailto:support@getpurelabs.com">support@getpurelabs.com</a>. Include your order number when contacting us about an existing order.</p></section>
  <section><h2>Orders</h2><p>Orders are processed after payment is confirmed. Requests to change or cancel an order must be sent before dispatch and remain subject to approval.</p></section>
  <section><h2>Shipping</h2><p>Available services, destination-based rates and the current estimated total are shown inside the bag before an order is placed. Carrier timing is an estimate. International duties, taxes and customs processing may apply.</p></section>
  <section><h2>Payment</h2><p>Use only the payment instructions displayed during checkout or in the confirmation sent for your order. Do not send a second payment when a transaction has an uncertain or pending status.</p></section>
  <section><h2>Product support</h2><p>For a question about a product record, supplier document or fulfilled item, include the product name, nominal size and any lot information visible on the package.</p></section>
 </TextPage>;
}
