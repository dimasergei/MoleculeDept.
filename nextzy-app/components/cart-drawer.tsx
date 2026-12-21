"use client";

import ExpressWallets from "./express-wallets";
import CheckoutSummary from "./checkout-summary";
import {AddressFields,PhoneField,type Address} from "./checkout-address";
import * as Dialog from "@radix-ui/react-dialog";
import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {ChevronLeft,Check,CreditCard} from "lucide-react";
import Bag from "./bag";
import PureMark from "./pure-mark";
import {useLocaleMoney} from "@/lib/use-locale";
import {markCheckoutFunnel} from "@/lib/checkout-funnel";
import {CartLine,cartCount,readCart,writeCart} from "@/lib/cart";
import {
 CheckoutPublicData,CheckoutTotals,GuestCheckoutPayload,CreditCheckoutPayload,checkoutTotals,totalsMatch,
 quoteCreditOrder,placeCreditOrder,
 loadCheckoutConfig,placeGuestOrder,quoteGuestOrder,cardPaymentUrl,guestPaymentPath,matchesOrder,validQuote
} from "@/lib/checkout";

type Props={open?:boolean;onOpenChange?:(open:boolean)=>void;initiallyOpen?:boolean};
const empty:Address={line1:"",line2:"",city:"",region:"",postal:"",country:"CA"};
const initial={email:"",firstName:"",lastName:"",phone:"",emailOpt:false,smsOpt:false,same:false,consent:false};
const filled=(a:Address)=>Boolean(a.line1.trim()&&a.city.trim()&&a.region.trim()&&a.postal.trim()&&a.country);
const pack=(a:Address)=>({line1:a.line1.trim(),line2:a.line2.trim(),city:a.city.trim(),region:a.region.trim(),postal_code:a.postal.trim(),country:a.country});
const terms=<a href="/store-terms" target="_blank" rel="noopener">Terms</a>;
const privacy=<a href="/store-privacy" target="_blank" rel="noopener">Privacy Policy</a>;
const agreement=<>I agree to the {terms} and {privacy} and confirm this order is for laboratory research only. No human or animal use.</>;

export default function CartDrawer({open:controlledOpen,onOpenChange,initiallyOpen=false}:Props={}){
 const [internalOpen,setInternalOpen]=useState(initiallyOpen);
 const [lines,setLines]=useState<CartLine[]>(()=>initiallyOpen?readCart():[]);
 const [data,setData]=useState<CheckoutPublicData|null>(null);
 const [form,setForm]=useState(initial);
 const [address,setAddress]=useState(empty);
 const [billing,setBilling]=useState(empty);
 const [walletPrompt,setWalletPrompt]=useState(false);
 const [coupon,setCoupon]=useState("");
 const [spendCredit,setSpendCredit]=useState(false);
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
 const {country:detectedCountry,ready:localeReady}=useLocaleMoney();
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
 useEffect(()=>{
  if(location.pathname==="/checkout"&&new URLSearchParams(location.search).get("balance")==="1")setSpendCredit(true);
 },[]);
 useEffect(()=>{
  const onCart=(event?:Event)=>{
   if(event instanceof StorageEvent&&event.key&&event.key!=="pp-cart")return;
   const next=readCart();
   setLines(next);
   if(!next.length){
    setForm(initial);setCoupon("");setData(null);setWalletPrompt(false);setSignIn(false);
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

 useEffect(()=>{
  if(!open||data||recovery||unpriced||!localeReady)return;
  if(!hasItems){
   const country=detectedCountry==="US"?"US":"CA";
   setBilling(b=>b.line1||b.region||b.city||b.postal?b:{...b,country});
   return;
  }
  let active=true;
  setPriceError("");
  loadCheckoutConfig().then(next=>{
   if(!active)return;
   const countries=next.config.shipping_countries;
   const detected=window.AltaLocale?.country||detectedCountry;
   const country=countries.includes(detected)?detected:countries[0]||"CA";
   setData(next);
   setAddress(a=>a.line1||a.region||a.city||a.postal?a:{...a,country});
   setBilling(b=>b.line1||b.region||b.city||b.postal?b:{...b,country});
  }).catch(()=>{if(active)setPriceError("Checkout is unavailable. Please try again.");});
  return()=>{active=false;};
 },[open,data,detectedCountry,refresh,hasItems,recovery,unpriced,localeReady]);

 const countries=data?.config.shipping_countries??["CA","US"];
 const card=data?.methods.find(m=>m.native_provider==="pure_gateway"&&m.payment_kind==="card"&&
  data.guest_methods.includes(m.id)&&m.countries?.includes(address.country)&&/^https:\/\/[a-zA-Z0-9.-]+$/.test(m.gateway_origin||""));
 const method=useMemo(()=>card&&spendCredit?{...card,currency:"USD"}:card,[card,spendCredit]);
 const items=useMemo(()=>lines.map(({id,size,qty})=>({id,size,qty})),[lines]);
 const key=JSON.stringify([items,method?.id,address.country,coupon,refresh,spendCredit]);
 const totals=!unpriced&&summary?.key===key?summary.totals:null;
 const email=spendCredit?totals?.account_email??"":form.email.trim();
 const covered=spendCredit&&totals?.total_cents===0;
 useEffect(()=>{
  setSummary(null);
  if(!open||!data||!items.length||recovery||unpriced)return;
  if(!method){setPriceError("Card payment is unavailable for this destination.");return;}
  setPriceError("");setSignIn(false);
  const controller=new AbortController();
  const timer=setTimeout(()=>{
   checkoutTotals(items,method,address.country,data.config.version,coupon,controller.signal,spendCredit).then(result=>{
    if(!controller.signal.aborted)setSummary({key,totals:result});
   }).catch(reason=>{
    if(!controller.signal.aborted){
     setSignIn(spendCredit&&reason?.status===401);
     setPriceError(reason instanceof Error?reason.message:"Unable to calculate your order.");
    }
   });
  },225);
  return()=>{clearTimeout(timer);controller.abort();};
 },[address.country,coupon,data,method,items,open,key,recovery,unpriced,spendCredit]);

 const count=cartCount(lines);
 const phoneOK=form.phone?(form.phone.startsWith("+1")?/^\+1\d{10}$/:/^\+[1-9]\d{6,14}$/).test(form.phone):!form.smsOpt;
 const complete=Boolean(!unpriced&&hasItems&&method&&totals&&email.includes("@")&&form.firstName.trim()&&form.lastName.trim()&&
  filled(address)&&(covered||form.same||filled(billing))&&phoneOK&&form.consent);
 function edit(patch:Partial<typeof initial>){setForm(current=>({...current,...patch}));reset();}
 const preferences={contact_phone:form.phone,email_opt_in:form.emailOpt,sms_opt_in:form.smsOpt};
 function begin(){
  if(unpriced||!hasItems||submitting.current||!phoneOK)return false;
  submitting.current=true;setBusy(true);setError("");return true;
 }
 function end(){submitting.current=false;setBusy(false);}
 async function submit(){
  if(!complete||!data||!method||!totals||!begin())return;
  markCheckoutFunnel("checkout");
  let receipt="";
  let accepted=false;
  try{
   requestId.current ||= crypto.randomUUID();
   const request:GuestCheckoutPayload|CreditCheckoutPayload={
    ...(spendCredit?{guest:false as const,credit_cents:totals.credit_redeemed_cents!}:{guest:true as const,credit_cents:0 as const}),
    kind:"goods",id:requestId.current,email,items,address:pack(address),
    name:[form.firstName.trim(),form.lastName.trim()].join(" "),organization:"",research_use:true,consent:true,
    method_id:method.id,points:0,coupon,delivery:totals.delivery,checkout_version:data.config.version,
    ...preferences,billing_same:covered||form.same,...(!covered&&!form.same?{billing_address:pack(billing)}:{})
   };
   const quote=await (request.guest?quoteGuestOrder(request):quoteCreditOrder(request));
   if(!validQuote(quote,method,request.credit_cents)||!totalsMatch(quote,totals)||JSON.stringify(readCart())!==JSON.stringify(lines)){
    retry();
    throw Error("Your order changed. Review the updated total and submit again.");
   }
   const path=request.guest?guestPaymentPath(request.id,method):"/account/purchases?id="+encodeURIComponent(request.id);
   const placed=await (request.guest?placeGuestOrder(request,quote):placeCreditOrder(request,quote)).catch(reason=>{
    if(!(reason?.status>=400&&reason.status<500))receipt=path;
    throw reason;
   });
   receipt=path;
   if(!matchesOrder(placed,request.id,quote,method))throw Error("Check your order status.");
   accepted=true;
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
 const host=method?.gateway_origin&&new URL(method.gateway_origin).hostname;
 const payment=<section className="pure-payment" aria-labelledby="payment-heading">
  {hasItems&&!filled(address)&&<p className="pure-hint">Enter your shipping address to calculate shipping.</p>}
  <h2 id="payment-heading">Payment details</h2>
  {hasItems&&<div className="mb-5">
   <label className="pure-check">
    <input type="checkbox" checked={spendCredit} onChange={e=>{
     setSpendCredit(e.target.checked);setSignIn(false);reset();edit({consent:false});
    }}/>
    <span>Use gift card or store credit (USD)</span>
   </label>
   {spendCredit&&<div className="mt-2 text-sm leading-relaxed text-neutral-600" aria-live="polite">
    {signIn?<a className="pure-link" href="/account/login?returnTo=%2Fcheckout%3Fbalance%3D1">Sign in to use your balance</a>:
     totals?<p>{covered?"Your balance covers this order. No card needed.":"The remaining amount will be charged in US dollars."}{" "}
     After this order, your balance will be US${(((totals.credit_balance_cents??0)-(totals.credit_redeemed_cents??0))/100).toFixed(2)}.</p>:
     <p>{priceError||"Checking your USD balance…"}</p>}
    <a className="pure-link" href="/gift-cards">Claim a gift card</a>
   </div>}
  </div>}
  {covered?null:!hasItems||method?<div className="pure-card">
   <span><CreditCard aria-hidden/></span>
   <div><strong>Credit / Debit Card</strong><small>Visa, Mastercard, Amex, Discover</small></div>
   <Check aria-hidden strokeWidth={3}/>
  </div>:<p>{data?"Card payment unavailable":"Loading…"}</p>}
 </section>;

 return <Dialog.Root open={open} onOpenChange={setOpen}>
  <Dialog.Trigger asChild>
   <button type="button" className="inline-flex h-16 min-w-12 items-center justify-end text-base text-black" aria-label={`Open checkout, ${count} item${count===1?"":"s"}`}>
    <Bag count={count}/>
   </button>
  </Dialog.Trigger>
  <Dialog.Portal>
   <Dialog.Overlay className="fixed inset-0 z-[60] bg-white"/>
   <Dialog.Content ref={dialog} onOpenAutoFocus={event=>{event.preventDefault();dialog.current?.focus({preventScroll:true});}}
    className="pure-checkout fixed inset-0 z-[61] overflow-y-auto bg-white text-black focus:outline-none"
    onEscapeKeyDown={event=>{if(document.activeElement?.matches('[role="combobox"][aria-expanded="true"]'))event.preventDefault();}}>
    <Dialog.Title className="sr-only">Checkout</Dialog.Title>
    <Dialog.Description className="sr-only">Bag, delivery, payment and order confirmation in one checkout.</Dialog.Description>
    <header className="pure-bar">
     <Dialog.Close aria-label="Back to store" disabled={busy}><ChevronLeft strokeWidth={2.2}/></Dialog.Close>
     <PureMark/>
     <button type="button" className={hasItems?undefined:"pure-bag-empty"} aria-label={`View order summary, ${count} items`} onClick={()=>document.getElementById("pure-summary")?.scrollIntoView({block:"start"})}>
      <Bag count={count}/>
     </button>
    </header>
    {recovery?<main role="alert" className="mx-auto max-w-xl px-6 py-24 text-center">
     <p>Payment could not be verified. Check the saved order before trying again.</p>
     <a className="mt-5 inline-block underline" href={recovery}>Check order status</a>
    </main>:unpriced?<main className="pure-grid" data-empty="false">
     <section id="pure-order">
      <h2>Review your bag</h2>
      <p role="status">Remove unavailable items to continue to checkout.</p>
      <Dialog.Close className="pure-button mt-5">Continue shopping</Dialog.Close>
     </section>
     <CheckoutSummary lines={lines} busy={busy} totals={null} showShipping={false} coupon="" changeCode={()=>{}} error="" retry={()=>{}}/>
    </main>:<main className="pure-grid" data-empty={!hasItems}>
     <form id="pure-order" onInputCapture={e=>{if(e.nativeEvent.isTrusted&&open&&hasItems&&!recovery)markCheckoutFunnel("checkout");}}
      onSubmit={e=>{e.preventDefault();void submit();}}>
      <fieldset disabled={busy} className="relative min-w-0">
       {hasItems&&!spendCredit&&open&&data&&method&&totals?.publishableKey&&<ExpressWallets lines={lines} method={method} country={address.country}
        totals={totals} version={data.config.version} busy={busy} recover={setRecovery} begin={begin} end={end}
        consent={form.consent&&phoneOK} preferences={preferences} onConsent={()=>{
         if(!phoneOK){document.getElementById("contact-phone")?.focus();return;}
         setWalletPrompt(true);
        }}/>}
       <section aria-labelledby="contact-heading">
        <h2 id="contact-heading">Contact information</h2>
        <label className="pure-field"><span>Email address</span>
         <input className="pure-input" type="email" required autoComplete="email" maxLength={254}
          readOnly={spendCredit} value={spendCredit?email:form.email} onChange={event=>edit({email:event.target.value})}/>
        </label>
        <label className="pure-check pure-email"><input type="checkbox" checked={form.emailOpt} onChange={e=>edit({emailOpt:e.target.checked})}/>
         <span>Subscribe to updates and notifications</span>
        </label>
       </section>
       {hasItems&&<section className="pure-shipping" aria-labelledby="shipping-heading">
        <h2 id="shipping-heading">Shipping address</h2>
        <div className="pure-fields">
         <div className="pure-field-pair">
          <label className="pure-field"><span>First name</span><input className="pure-input" required autoComplete="shipping given-name" maxLength={70}
           value={form.firstName} onChange={event=>edit({firstName:event.target.value})}/></label>
          <label className="pure-field"><span>Last name</span><input className="pure-input" required autoComplete="shipping family-name" maxLength={70}
           value={form.lastName} onChange={event=>edit({lastName:event.target.value})}/></label>
         </div>
         <AddressFields value={address} countries={countries} onChange={a=>{
          if(address.country!==a.country&&!billing.line1&&!billing.city&&!billing.postal)setBilling({...empty,country:a.country});
          setAddress(a);reset();
         }}/>
         <PhoneField value={form.phone} country={address.country} onChange={phone=>edit({phone})}/>
        </div>
        {!phoneOK&&<p className="pure-note" role="alert">Enter a valid phone number{form.smsOpt?" for SMS updates":" or leave the field blank"}.</p>}
        <label className="pure-check pure-sms"><input type="checkbox" checked={form.smsOpt} onChange={e=>edit({smsOpt:e.target.checked})}/>
         <span>I consent to receive PURE SMS marketing. Consent is not required for purchase. Read our {privacy} to learn about your rights and our use of your personal information.</span>
        </label>
       </section>}
       {hasItems&&payment}
       {!covered&&<section className="pure-billing" aria-labelledby="billing-heading">
        <h2 id="billing-heading">Billing address</h2>
        {hasItems&&<>
         <p><span aria-hidden>⚠️</span> Must match that on file with your card issuer to successfully proceed</p>
         <label className="pure-check pure-same"><input type="checkbox" checked={form.same} onChange={e=>edit({same:e.target.checked})}/>
          <span>Use shipping address as billing address</span>
         </label>
        </>}
        {(!hasItems||!form.same)&&<div className="pure-fields"><AddressFields billing value={billing} countries={countries} onChange={a=>{setBilling(a);reset();}}/></div>}
       </section>}
       {!hasItems&&payment}
      </fieldset>
     </form>
     <CheckoutSummary lines={lines} busy={busy} totals={totals} showShipping={spendCredit||filled(address)}
      coupon={coupon} changeCode={code=>{setCoupon(code);reset();}} error={priceError} retry={()=>{
       if(!method)setData(null);retry();
      }}/>
     <section className="pure-submit">
      {hasItems&&<label className="pure-check"><input type="checkbox" required form="pure-order" disabled={busy} checked={form.consent} onChange={e=>edit({consent:e.target.checked})}/>
       <span>{agreement} {!covered&&host&&<>Card payment opens on {host}.</>}</span>
      </label>}
      {error&&<p role="alert" className="pure-note">{error}</p>}
      <button form="pure-order" type="submit" disabled={!complete||busy} className="pure-button">{busy?"Processing…":covered?"Place order with credit":"Submit order"}</button>
      <div>{terms}</div>
     </section>
     <Dialog.Root open={walletPrompt} onOpenChange={setWalletPrompt}>
      <Dialog.Portal>
       <Dialog.Overlay className="fixed inset-0 z-[70] bg-black/30"/>
       <Dialog.Content className="pure-approval">
        <Dialog.Title>Confirm express checkout</Dialog.Title>
        <Dialog.Description>{agreement} Payment returns through {host}. Select your wallet again after confirming.</Dialog.Description>
        <button className="pure-button" type="button" onClick={()=>{edit({consent:true});setWalletPrompt(false);}}>Agree and continue</button>
        <Dialog.Close className="pure-link">Cancel</Dialog.Close>
       </Dialog.Content>
      </Dialog.Portal>
     </Dialog.Root>
    </main>}
   </Dialog.Content>
  </Dialog.Portal>
 </Dialog.Root>;
}
