"use client";

import CheckoutSummary,{money,type Delivery} from "./checkout-summary";
import {AddressFields,PhoneField,fromSaved,usPhone,type Address} from "./checkout-address";
import * as Dialog from "@radix-ui/react-dialog";
import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {ChevronLeft} from "lucide-react";
import Bag from "./bag";
import PureMark from "./pure-mark";
import {markCheckoutFunnel} from "@/lib/checkout-funnel";
import {type CartLine,cartCount,readCart,readMonthly,writeCart,writeMonthly} from "@/lib/cart";
import {
 type CheckoutPublicData,type CheckoutTotals,type CreditCheckoutPayload,type LabAccount,checkoutTotals,totalsMatch,
 quoteCreditOrder,placeCreditOrder,loadLabAccount,savedDetails,keepDetails,
 loadCheckoutConfig,cardPaymentUrl,matchesOrder,validQuote
} from "@/lib/checkout";

type Props={open?:boolean;onOpenChange?:(open:boolean)=>void;initiallyOpen?:boolean;delivery?:Delivery};
const empty:Address={line1:"",line2:"",city:"",region:"",postal:"",country:"US"};
const initial={firstName:"",lastName:"",phone:"",same:true,consent:false,monthlyConsent:false};
const filled=(a:Address)=>Boolean(a.line1.trim()&&a.city.trim()&&a.region.trim()&&a.postal.trim()&&a.country);
const pack=(a:Address)=>({line1:a.line1.trim(),line2:a.line2.trim(),city:a.city.trim(),region:a.region.trim(),postal_code:a.postal.trim(),country:a.country});
const terms=<a href="/terms-and-conditions" target="_blank" rel="noopener">Terms</a>;
const privacy=<a href="/privacy-policy" target="_blank" rel="noopener">Privacy Policy</a>;
const agreement=<>I agree to the {terms} and {privacy} and confirm this order is for laboratory research only. No human or animal use.</>;

export default function CartDrawer({open:controlledOpen,onOpenChange,initiallyOpen=false,delivery}:Props={}){
 const [internalOpen,setInternalOpen]=useState(initiallyOpen);
 const [lines,setLines]=useState<CartLine[]>(()=>initiallyOpen?readCart():[]);
 const [data,setData]=useState<CheckoutPublicData|null>(null);
 const [form,setForm]=useState(initial);
 const [address,setAddress]=useState(empty);
 const [billing,setBilling]=useState(empty);
 const [lab,setLab]=useState<LabAccount|null>(null);
 const [labError,setLabError]=useState("");
 const [coupon,setCoupon]=useState("");
 const [spendCredit,setSpendCredit]=useState(false);
 const [balance,setBalance]=useState(0);
 const [monthly,setMonthly]=useState(false);
 const [signIn,setSignIn]=useState(false);
 const [refresh,setRefresh]=useState(0);
 const [summary,setSummary]=useState<{key:string;totals:CheckoutTotals}|null>(null);
 const [priceError,setPriceError]=useState("");
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [recovery,setRecovery]=useState("");
 const dialog=useRef<HTMLDivElement>(null);
 const submitting=useRef(false);
 const requestId=useRef("");
 const agreed=useRef(0);
 const open=controlledOpen??internalOpen;
 const hasItems=lines.length>0;
 const unpriced=lines.some(line=>line.price===null);
 useEffect(()=>{
  if(open&&hasItems&&!recovery)markCheckoutFunnel("cart");
 },[open,hasItems,recovery]);
 const setOpen=useCallback((value:boolean)=>{
  if(!value&&submitting.current)return;
  if(controlledOpen===undefined)setInternalOpen(value);
  onOpenChange?.(value);
 },[controlledOpen,onOpenChange]);
 const reset=useCallback(()=>{setError("");requestId.current="";},[]);
 const retry=()=>{setPriceError("");setRefresh(n=>n+1);};
 const reprice=()=>{if(!method)setData(null);retry();};
 useEffect(()=>{
  if(location.pathname==="/checkout"&&new URLSearchParams(location.search).get("balance")==="1"){writeMonthly(false);setMonthly(false);setSpendCredit(true);}
 },[]);
 useEffect(()=>{
  const onCart=(event?:Event)=>{
   if(event instanceof StorageEvent&&event.key&&event.key!=="pp-cart")return;
   const next=readCart();
   setLines(next);
   const repeat=readMonthly();
   setMonthly(repeat);
   if(repeat)setSpendCredit(false);
   if(!next.length){
    setForm(initial);setCoupon("");setData(null);setSignIn(false);
    setAddress(empty);setBilling(empty);setPriceError("");setSummary(null);
   }
   if(!submitting.current)reset();
  };
  const onOpen=()=>{onCart();setOpen(true);};
  onCart();
  window.addEventListener("storage",onCart);
  window.addEventListener("pure:cart-change",onCart);
  window.addEventListener("pure:open-cart",onOpen);
  return()=>{
   window.removeEventListener("storage",onCart);
   window.removeEventListener("pure:cart-change",onCart);
   window.removeEventListener("pure:open-cart",onOpen);
  };
 },[reset,setOpen]);

 // The last quantity control can be far down a phone's checkout page.
 useEffect(()=>{
  if(open&&!hasItems)dialog.current?.scrollTo({top:0,behavior:"instant"});
 },[open,hasItems]);

 // Only an approved lab account can reach the order form. The server checks again.
 useEffect(()=>{
  if(!open||!hasItems)return;
  let active=true;
  setLabError("");
  loadLabAccount().then(next=>{if(active)setLab(next);})
   .catch(()=>{if(active)setLabError("Your account could not be checked. Please try again.");});
  return()=>{active=false;};
 },[open,hasItems,refresh]);
 const approved=lab?.status==="approved";
 useEffect(()=>{
  if(!open||data||recovery||unpriced||!hasItems||!approved)return;
  let active=true;
  setPriceError("");
  loadCheckoutConfig().then(next=>{
   if(!active)return;
   const countries=next.config.shipping_countries;
   setData(next);
   if(!countries.length)setPriceError("Checkout is unavailable. Please try again.");
  }).catch(()=>{if(active)setPriceError("Checkout is unavailable. Please try again.");});
  return()=>{active=false;};
 },[open,data,refresh,hasItems,recovery,unpriced,approved]);
 // Start with the details saved in the account. Anything already typed here stays.
 useEffect(()=>{
  if(!approved)return;
  let active=true;
  savedDetails().then(saved=>{
   if(!active)return;
   const [first="",...rest]=(saved.full_name||"").trim().split(/\s+/),ship=saved.shipping;
   setForm(form=>({...form,firstName:form.firstName||saved.first_name||first,lastName:form.lastName||saved.last_name||rest.join(" "),phone:form.phone||usPhone(saved.phone)}));
   if(ship?.line1&&(!ship.country||ship.country==="US"))setAddress(now=>now.line1||now.city||now.postal?now:fromSaved(ship));
  }).catch(()=>{/* The form is filled in by hand. */});
  return()=>{active=false;};
 },[approved,hasItems]);

 const card=data?.methods.find(m=>m.native_provider==="pure_gateway"&&m.payment_kind==="card"&&
  m.countries?.includes(address.country)&&/^https:\/\/[a-zA-Z0-9.-]+$/.test(m.gateway_origin||""));
 const method=useMemo(()=>card&&{...card,currency:"USD"},[card]);
 const items=useMemo(()=>lines.map(({id,size,qty})=>({id,size,qty})),[lines]);
 const key=JSON.stringify([items,method?.id,address.country,coupon,refresh,spendCredit,monthly]);
 const totals=!unpriced&&summary?.key===key?summary.totals:null;
 const email=totals?.account_email??lab?.email??"";
 const covered=spendCredit&&totals?.total_cents===0;
 useEffect(()=>{
  setSummary(null);
  if(!open||!data||!items.length||recovery||unpriced)return;
  if(!method){setPriceError("Card payment is unavailable for this destination.");return;}
  setPriceError("");setSignIn(false);
  const controller=new AbortController();
  const timer=setTimeout(()=>{
   checkoutTotals(items,method,address.country,data.config.version,coupon,controller.signal,spendCredit,monthly).then(result=>{
    if(controller.signal.aborted)return;
    setSummary({key,totals:result});
    setBalance(result.credit_balance_cents??0);
    // The amount is part of the monthly agreement, so a new amount asks again.
    if(agreed.current!==result.total_cents)setForm(form=>({...form,monthlyConsent:false}));
    agreed.current=result.total_cents;
   }).catch(reason=>{
    if(!controller.signal.aborted){
     setSignIn(reason?.status===401);
     setPriceError(reason instanceof Error?reason.message:"Unable to calculate your order.");
    }
   });
  },225);
  return()=>{clearTimeout(timer);controller.abort();};
 },[address.country,coupon,data,method,items,open,key,recovery,unpriced,spendCredit,monthly]);

 const count=cartCount(lines);
 const phoneOK=!form.phone||/^\+1\d{10}$/.test(form.phone);
 const complete=Boolean(!unpriced&&hasItems&&method&&totals&&email.includes("@")&&form.firstName.trim()&&form.lastName.trim()&&
  filled(address)&&(covered||form.same||filled(billing))&&phoneOK&&form.consent&&(!monthly||form.monthlyConsent));
 function edit(patch:Partial<typeof initial>){setForm(current=>({...current,...patch}));reset();}
 function begin(){
  if(unpriced||!hasItems||submitting.current||!phoneOK)return false;
  submitting.current=true;setBusy(true);setError("");return true;
 }
 function end(){submitting.current=false;setBusy(false);}
 async function submit(){
  if(!complete)return setError("Check your name, address and phone number.");
  if(!data||!method||!totals||!begin())return;
  markCheckoutFunnel("checkout");
  let receipt="";
  let accepted=false;
  try{
   requestId.current ||= crypto.randomUUID();
   const request:CreditCheckoutPayload={
    guest:false,...(monthly?{monthly:true,monthly_consent:true}:{}),use_credit:spendCredit,credit_cents:totals.credit_redeemed_cents??0,
    kind:"goods",id:requestId.current,email,items,address:pack(address),
    name:[form.firstName.trim(),form.lastName.trim()].join(" "),organization:"",research_use:true,consent:true,
    method_id:method.id,points:0,coupon,delivery:totals.delivery,checkout_version:data.config.version,
    contact_phone:form.phone,email_opt_in:false,sms_opt_in:false,billing_same:covered||form.same,...(!covered&&!form.same?{billing_address:pack(billing)}:{})
   };
   const quote=await quoteCreditOrder(request);
   if(!validQuote(quote,method,request.credit_cents)||!totalsMatch(quote,totals)||JSON.stringify(readCart())!==JSON.stringify(lines)){
    retry();
    throw Error("Your order changed. Review the updated total and submit again.");
   }
   const path="/account/purchases?id="+encodeURIComponent(request.id);
   const placed=await placeCreditOrder(request,quote).catch(reason=>{
    if(!(reason?.status>=400&&reason.status<500))receipt=path;
    throw reason;
   });
   receipt=path;
   if(!matchesOrder(placed,request.id,quote,method))throw Error("Check your order status.");
   accepted=true;
   void keepDetails({first_name:form.firstName.trim(),last_name:form.lastName.trim(),phone:form.phone,shipping:pack(address)}).catch(()=>{/* The next order asks again. */});
   const destination=covered||placed.replayed?path:await cardPaymentUrl(request,quote,method);
   if(JSON.stringify(readCart())===JSON.stringify(lines))writeCart([]);
   window.location.assign(destination);
  }catch(reason){
   if(accepted&&JSON.stringify(readCart())===JSON.stringify(lines))writeCart([]);
   if(receipt)setRecovery(receipt);
   else{
    if(spendCredit)retry();
    setError(reason instanceof Error?reason.message:"Checkout could not be completed.");
   }
  }finally{end();}
 }

 const due=totals?money(totals.total_cents):"";
 const bag={lines,delivery,busy,monthly};
 let page;
 if(recovery)page=<main className="pure-message" role="alert">
  <h2>Check your order</h2>
  <p>We could not confirm the payment step. Look at the saved order before you try again.</p>
  <a className="pure-button" href={recovery}>See the order</a>
 </main>;
 else if(!hasItems)page=<main id="pure-summary" className="pure-message">
  <h2 className="pure-empty">Your bag is empty</h2>
  <a className="pure-button" href="/peptides">See all peptides</a>
 </main>;
 else if(unpriced)page=<main className="pure-grid">
  <CheckoutSummary {...bag}/>
  <section id="pure-order">
   <h2>Some items are no longer sold</h2>
   <p role="status">Remove them to see your total and check out.</p>
   <button type="button" className="pure-button" onClick={()=>writeCart(lines.filter(line=>line.price!==null))}>Remove them</button>
  </section>
 </main>;
 else if(!approved)page=<main className="pure-grid">
  <CheckoutSummary {...bag}/>
  <section id="pure-order" aria-live="polite">
   {lab?.status==="pending"?<><h2>Your application is in review</h2>
     <p>We will email {lab.email} when it is decided. Your bag stays saved on this device.</p>
     <Dialog.Close className="pure-button">Back to store</Dialog.Close></>:
    lab?.status==="declined"?<><h2>Your application was not approved</h2>
     <p>Contact support with questions.</p>
     <a className="pure-button" href="/support">Contact support</a></>:
    lab?<><h2>Order with a lab account</h2>
     <p>We sell to approved US laboratories and businesses only. It takes one form. An answer that describes laboratory work is approved on the spot, and a person reads any other first. Your bag stays saved on this device.</p>
     <a className="pure-button" href="/lab-accounts?returnTo=%2Fcheckout#apply">Apply for a lab account</a>
     {lab.status==="signed_out"&&<p>Already approved? <a href="/account/login?returnTo=%2Fcheckout">Sign in</a></p>}</>:
    labError?<><h2>Checkout did not open</h2><p role="alert">{labError}</p><button type="button" className="pure-button" onClick={()=>setRefresh(n=>n+1)}>Try again</button></>:
     <><h2>One moment</h2><p role="status">Checking your lab account…</p></>}
  </section>
 </main>;
 else page=<main className="pure-grid">
  <CheckoutSummary {...bag} changeMonthly={next=>{
    writeMonthly(next);setMonthly(next);if(next)setSpendCredit(false);edit({monthlyConsent:false});
   }} totals={totals} coupon={coupon} changeCode={code=>{setCoupon(code);reset();}} error={coupon?priceError:""} retry={reprice}/>
  <form id="pure-order" onInputCapture={e=>{if(e.nativeEvent.isTrusted&&open&&hasItems&&!recovery)markCheckoutFunnel("checkout");}}
   onSubmit={e=>{e.preventDefault();void submit();}}>
   <fieldset disabled={busy}>
    <section aria-labelledby="shipping-heading">
     <h2 id="shipping-heading">Delivery address</h2>
     <p>Order updates go to {email}.</p>
     <div className="pure-field-pair">
      <label className="pure-field"><span>First name</span><input className="pure-input" required autoComplete="shipping given-name" maxLength={70}
       value={form.firstName} onChange={event=>edit({firstName:event.target.value})}/></label>
      <label className="pure-field"><span>Last name</span><input className="pure-input" required autoComplete="shipping family-name" maxLength={70}
       value={form.lastName} onChange={event=>edit({lastName:event.target.value})}/></label>
     </div>
     <AddressFields value={address} onChange={a=>{setAddress(a);reset();}}/>
     <PhoneField value={form.phone} onChange={phone=>edit({phone})}/>
    </section>
    {!covered&&<section aria-labelledby="billing-heading">
     <h2 id="billing-heading">Billing address</h2>
     <label className="pure-check"><input type="checkbox" checked={form.same} onChange={e=>edit({same:e.target.checked})}/>
      <span>Same as the delivery address</span>
     </label>
     {!form.same&&<AddressFields billing value={billing} onChange={a=>{setBilling(a);reset();}}/>}
    </section>}
    <section aria-labelledby="payment-heading">
     <h2 id="payment-heading">Payment</h2>
     {!monthly&&(balance>0||spendCredit)&&<>
      <label className="pure-check"><input type="checkbox" checked={spendCredit} onChange={e=>{
        setSpendCredit(e.target.checked);setSignIn(false);edit({consent:false});
       }}/><span>Use my store credit{balance>0&&`, ${money(balance)}`}</span></label>
      {spendCredit&&<p aria-live="polite">{signIn?<a href="/account/login?returnTo=%2Fcheckout%3Fbalance%3D1">Sign in to use your store credit</a>:
       totals?`${money((totals.credit_balance_cents??0)-(totals.credit_redeemed_cents??0))} stays in your account after this order.`:priceError||"Checking your balance…"}</p>}
     </>}
     {!covered&&<p>You pay on the next page. We take Visa, Mastercard, American Express and Discover, and Apple Pay or Google Pay on devices that support them.</p>}
     <label className="pure-check"><input type="checkbox" required checked={form.consent} onChange={e=>edit({consent:e.target.checked})}/>
      <span>{agreement}</span>
     </label>
     {monthly&&<label className="pure-check"><input type="checkbox" required checked={form.monthlyConsent} onChange={e=>edit({monthlyConsent:e.target.checked})}/>
      <span>Send this order every month. I agree that Pure Labs charges {due||"the order total, including shipping,"} today, and up to the same amount every month until I cancel. I can skip or cancel anytime <a href="/subscriptions" target="_blank" rel="noopener">in my account</a>. <a href="/commercial-terms#monthly" target="_blank" rel="noopener">Monthly order terms</a></span>
     </label>}
     {error&&<p role="alert" className="pure-problem">{error}</p>}
     {priceError&&!coupon&&!signIn&&<p role="alert" className="pure-problem">{priceError} <button type="button" className="pure-link" onClick={reprice}>Try again</button></p>}
     <button type="submit" disabled={busy||!totals} className="pure-button pure-pay"><span>{busy?"One moment…":covered?"Place order with credit":"Continue to payment"}</span><span>{due}</span></button>
    </section>
   </fieldset>
  </form>
 </main>;

 return <Dialog.Root open={open} onOpenChange={setOpen}>
  <Dialog.Trigger asChild>
   <button type="button" className="inline-flex h-16 min-w-12 items-center justify-end text-base text-black" aria-label={`Open checkout, ${count} item${count===1?"":"s"}`}>
    <Bag count={count}/>
   </button>
  </Dialog.Trigger>
  <Dialog.Portal>
   <Dialog.Overlay className="pure-overlay"/>
   <Dialog.Content ref={dialog} className="pure-checkout" onOpenAutoFocus={event=>{event.preventDefault();dialog.current?.focus({preventScroll:true});}}
    onEscapeKeyDown={event=>{if(document.activeElement?.matches('[role="combobox"][aria-expanded="true"]'))event.preventDefault();}}>
    <Dialog.Title className="sr-only">Checkout</Dialog.Title>
    <Dialog.Description className="sr-only">Your bag, delivery address and payment.</Dialog.Description>
    <header className="pure-bar">
     <Dialog.Close aria-label="Back to store" disabled={busy}><ChevronLeft aria-hidden/><span>Back</span></Dialog.Close>
     <PureMark/>
     <button type="button" aria-label={`See your bag, ${count} item${count===1?"":"s"}`} onClick={()=>dialog.current?.scrollTo({top:0,behavior:"smooth"})}>
      <Bag count={count}/>
     </button>
    </header>
    {page}
   </Dialog.Content>
  </Dialog.Portal>
 </Dialog.Root>;
}
