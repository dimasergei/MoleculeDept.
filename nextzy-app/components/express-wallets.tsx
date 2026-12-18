"use client";

import {markCheckoutFunnel} from "@/lib/checkout-funnel";

import {useEffect,useRef,useState} from "react";
import type {StripeExpressCheckoutElement} from "@stripe/stripe-js";
// The bag is already lazy-loaded. Bind the CommonJS export at build time so
// the split browser bundle can call it. Only loadStripe() requests Stripe.js.
import {loadStripe} from "@stripe/stripe-js/pure";
import type {CartLine} from "@/lib/cart";
import {readCart,writeCart} from "@/lib/cart";
import {
 CheckoutMethod,CheckoutTotals,checkoutTotals,totalsMatch,GuestCheckoutPayload,guestPaymentPath,matchesOrder,
 placeGuestOrder,quoteGuestOrder,startCardSession,validQuote
} from "@/lib/checkout";

type Props = {
 lines: CartLine[];
 method: CheckoutMethod;
 country: string;
 totals: CheckoutTotals;
 consent: boolean;
 onConsent: ()=>void;
 preferences: Pick<GuestCheckoutPayload,"email_opt_in"|"sms_opt_in"|"contact_phone">;
 version: string;
 busy: boolean;
 begin: ()=>boolean;
 end: ()=>void;
 recover: (path:string)=>void;
};


export default function ExpressWallets(props:Props){
 const {lines,method,country,totals,version}=props;
 const mount=useRef<HTMLDivElement>(null);
 const current=useRef(props);
 const [ready,setReady]=useState(false);
 const [message,setMessage]=useState("");
 const [processing,setProcessing]=useState(false);
 const [retry,setRetry]=useState(0);
 useEffect(()=>{current.current=props;});

 useEffect(()=>{
  const node=mount.current;
  if(!node)return;
  const controller=new AbortController();
  const {signal}=controller;
  let element:StripeExpressCheckoutElement|undefined;
  let confirming=false;
  let opened=false;
  let revision=0;
  const items=lines.map(({id,size,qty})=>({id,size,qty}));

  const countries=["CA","US"].filter(code=>!method.countries?.length||method.countries.includes(code));
  const sameCart=()=>JSON.stringify(lines)===JSON.stringify(readCart());
  setReady(false);
  setMessage("");

  async function connect(){
   let destination=country;
   let amount=totals;
   if(!totals.publishableKey||!/^pk_(live|test)_[A-Za-z0-9_]{12,240}$/.test(totals.publishableKey))return;
   const stripe=await loadStripe(totals.publishableKey);
   if(!stripe||signal.aborted)return;
   const elements=stripe.elements({
    mode:"payment",amount:amount.total_cents,currency:amount.currency.toLowerCase(),
    appearance:{variables:{borderRadius:"0px"}}
   });
   const rates=()=>[{id:amount.delivery.shipping,displayName:"Shipping",amount:amount.shipping_cents}];
   element=elements.create("expressCheckout",{
    business:{name:"PURE"},buttonHeight:Math.min(55,Math.max(48,Math.round(innerWidth*.033))),layout:{maxColumns:2,maxRows:2,overflow:"auto"},
    paymentMethods:{applePay:"always",googlePay:"always",paypal:"never",link:"never",klarna:"never",amazonPay:"never"},
    paymentMethodOrder:["apple_pay","google_pay"],
    buttonTheme:{applePay:"black",googlePay:"black"},buttonType:{applePay:"plain",googlePay:"plain"},
    emailRequired:true,shippingAddressRequired:true,allowedShippingCountries:countries,shippingRates:rates()
   });
   element.on("ready",({availablePaymentMethods:m})=>{
    if(!signal.aborted)setReady(Boolean(m?.applePay||m?.googlePay));
   });
   element.on("availablepaymentmethodschange",({paymentMethods:m})=>{
    if(!signal.aborted)setReady(Boolean(m?.applePay?.available||m?.googlePay?.available));
   });
   element.on("loaderror",()=>{if(!signal.aborted)setReady(false);});
   element.on("click",event=>{
    if(signal.aborted||confirming||current.current.busy||!sameCart()||!current.current.consent){
     event.reject();
     if(!current.current.consent&&!current.current.busy&&!signal.aborted)current.current.onConsent();
     return;
    }
    setMessage("");
    opened=true;
    markCheckoutFunnel("checkout");
    event.resolve({shippingRates:rates()});
   });
   element.on("shippingaddresschange",async event=>{
    const id=++revision;
    const next=event.address.country;
    try{
     if(next!==destination){
      if(!countries.includes(next))throw Error("Unavailable destination");
      const updated=await checkoutTotals(items,method,next,version,totals.requested_coupon,signal);
      if(signal.aborted||id!==revision||updated.publishableKey!==amount.publishableKey)throw Error("New estimate required");
      amount=updated;destination=next;
      elements.update({amount:amount.total_cents});
     }
     event.resolve({shippingRates:rates()});
    }catch{event.reject();}
   });
   element.on("shippingratechange",event=>{
    if(event.shippingRate.id===amount.delivery.shipping)event.resolve();
    else event.reject();
   });
   element.on("cancel",()=>{
    opened=false;
    revision++;
    if(!confirming&&destination!==country)setRetry(n=>n+1);
   });
   element.on("confirm",async event=>{
    const wallet=event.expressPaymentType;
    const address=event.shippingAddress?.address;
    const name=event.shippingAddress?.name?.trim();
    const email=event.billingDetails?.email?.trim();
    if(confirming)return;
    if(!opened||signal.aborted||!current.current.consent||!sameCart()||
       (wallet!=="apple_pay"&&wallet!=="google_pay")){
     event.paymentFailed({reason:"fail"});return;
    }
    if(!name||!email||!address?.line1||!address.city||!address.postal_code||!address.state||
       address.country!==destination||(event.shippingRate&&event.shippingRate.id!==amount.delivery.shipping)){
     event.paymentFailed({reason:"invalid_shipping_address"});
     setMessage("Check your email and shipping address or use the form below.");return;
    }
    if(!current.current.begin()){event.paymentFailed({reason:"fail"});return;}
    confirming=true;setProcessing(true);
    const request:GuestCheckoutPayload={
     id:crypto.randomUUID(),guest:true,kind:"goods",items,delivery:amount.delivery,email,name,organization:"",
     ...current.current.preferences,billing_same:true,
     address:{line1:address.line1,line2:address.line2||"",city:address.city,region:address.state,
       postal_code:address.postal_code,country:address.country},
     method_id:method.id,checkout_version:version,research_use:true,consent:true,points:0,credit_cents:0,coupon:amount.requested_coupon
    };
    let recovery="";
    let placed=false;
    let error="Unable to verify this wallet. Use the form below.";
    try{
     const submitted=await elements.submit();
     if(submitted.error)throw Error("Incomplete wallet data");
     const quote=await quoteGuestOrder(request);
     if(!validQuote(quote,method)||!totalsMatch(quote,amount)||!sameCart()||signal.aborted||!current.current.consent){
      error="Your total changed. Review the order below before paying.";
      throw Error("Review required");
     }
     const receipt=guestPaymentPath(request.id,method);
     const order=await placeGuestOrder(request,quote).catch(reason=>{
      // An explicit rejection has no receipt. A timeout may have created an order.
      if(reason?.status>=400&&reason.status<500)error="Order declined. Check your details below before trying again.";
      else recovery=receipt;
      throw reason;
     });
     recovery=receipt;
     if(!matchesOrder(order,request.id,quote,method))throw Error("Order mismatch");
     placed=true;
     if(order.replayed)throw Error("Resume the existing invoice");
     const session=await startCardSession(request,quote,method,wallet);
     const details=session.wallet;
     if(!details||details.publishableKey!==amount.publishableKey){
      recovery=session.url;
      throw Error("Resume the hosted payment");
     }
     // Stripe returns to the same server-verified order flow used by hosted cards.
     const url=new URL("/return",session.url);
     url.searchParams.set("pi",details.paymentIntentId);
     const result=await stripe.confirmPayment({
      elements,clientSecret:details.clientSecret,confirmParams:{return_url:url.href},redirect:"if_required"
     });
     if(result.error||result.paymentIntent?.id!==details.paymentIntentId||
        !["succeeded","processing","requires_capture"].includes(result.paymentIntent.status)){
      throw Error("Check the existing invoice");
     }
     if(sameCart())writeCart([]);
     window.location.assign(url.href);
    }catch{
     try{event.paymentFailed({reason:"fail"});}catch{ /* The wallet sheet may already have closed. */ }
     if(recovery){
      if(placed&&sameCart())writeCart([]);
      current.current.recover(recovery);
     }else setMessage(error);
     opened=false;confirming=false;setProcessing(false);current.current.end();
    }
   });
   if(node)element.mount(node);
  }
  const timer=setTimeout(()=>{connect().catch(()=>{if(!signal.aborted)setReady(false);});},160);
  return ()=>{clearTimeout(timer);controller.abort();element?.destroy();};
 },[lines,method,country,totals,version,retry]);

 return <section aria-label="Express checkout" aria-hidden={!ready} className={ready?"pure-express":"invisible absolute inset-x-0 h-0 overflow-hidden"}>
  <h2>Express checkout</h2>
  <div ref={mount} className={props.busy?"pointer-events-none":""}/>
  {processing&&<p role="status" className="pure-note">Verifying payment…</p>}
  {message&&<p role="alert" className="pure-note">{message}</p>}
  <div className="pure-or">Or continue below</div>
 </section>;
}
