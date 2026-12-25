import {checkoutFunnelDay} from "./checkout-funnel";
import {accountClient,type AuthClient} from "./account-client";

export type CheckoutMethod={
 id:string;
 label:string;
 kind:string;
 currency:string;
 native_provider?:string|null;
 payment_kind?:string|null;
 sale_scope?:string|null;
 countries?:string[];
 network_label?:string;
 gateway_origin?:string|null;
};
export type DeliveryOption={id:string;kind:"shipping"|"extra";label:string;price_cents:number;enabled:boolean;description?:string};
export type CheckoutPublicData={
 config:{version:string;shipping_countries:string[]};
 delivery_options:DeliveryOption[];
 shipping_zones:{US:Record<string,number>;CA:Record<string,number>;OTHER:Record<string,number>;unavailable_countries?:string[]};
 capabilities?:{card?:boolean;apple_pay?:boolean;google_pay?:boolean};
 methods:CheckoutMethod[];
 guest_methods:string[];
};
export type CheckoutQuote={
 pricing?:{lines?:{id:string;size:string;gross_cents:number}[]};
 credit_redeemed_cents?:number;
 quote:string;subtotal_cents:number;discount_cents:number;shipping_cents:number;tax_cents:number;total_cents:number;currency:string;
 total_cad_cents?:number|null;estimated_cad?:boolean;fx_quote?:string|null;shipping_fx_quote?:string|null;method_id:string;
};
export type GuestCheckoutPayload={
 guest:true;kind:"goods";id:string;email:string;items:{id:string;size:string;qty:number}[];
 address:{line1:string;line2:string;city:string;region:string;postal_code:string;country:string};
 name:string;organization:string;research_use:true;consent:true;method_id:string;points:0;credit_cents:0;coupon:string;
 contact_phone?:string;email_opt_in?:boolean;sms_opt_in?:boolean;billing_same?:boolean;
 billing_address?:GuestCheckoutPayload["address"];
 delivery:{shipping:string;extras:string[]};checkout_version:string;fx_quote?:string;
};
export type CreditCheckoutPayload=Omit<GuestCheckoutPayload,"guest"|"credit_cents">&{guest:false;use_credit:boolean;credit_cents:number;monthly?:boolean;monthly_consent?:boolean};
type CheckoutPayload=GuestCheckoutPayload|CreditCheckoutPayload;
let account:Promise<AuthClient>|undefined;

// One login client per page. It shares its saved session with the account pages.
export function loginClient(){
 return account??=accountClient().catch(error=>{account=undefined;throw error;});
}
export async function creditHeaders(){
 const token=(await (await loginClient()).auth.getSession()).data.session?.access_token;
 if(!token)throw Object.assign(Error("Sign in to your lab account."),{status:401});
 return {Authorization:"Bearer "+token};
}
export type SavedDetails={full_name?:string;first_name?:string;last_name?:string;phone?:string;
 shipping?:{line1?:string;line2?:string;city?:string;region?:string;postal_code?:string;country?:string}};
// The details the customer saved on the account page.
export async function savedDetails():Promise<SavedDetails>{
 const saved=(await (await loginClient()).auth.getSession()).data.session?.user?.user_metadata;
 return {full_name:saved?.full_name,first_name:saved?.first_name,last_name:saved?.last_name,phone:saved?.alta_profile?.phone,shipping:saved?.alta_profile?.shipping};
}
// After a first order, the account starts the next one with the same details. Saved details are never replaced.
export async function keepDetails({first_name,last_name,phone,shipping}:{first_name:string;last_name:string;phone:string;shipping:GuestCheckoutPayload["address"]}){
 const {auth}=await loginClient();
 const user=(await auth.getSession()).data.session?.user,profile=user?.user_metadata?.alta_profile;
 if(!user||profile?.shipping?.line1)return;
 const full_name=[first_name,last_name].join(" "),place={name:full_name,...shipping};
 await auth.updateUser({data:{full_name,first_name,last_name,alta_profile:{...profile,phone,shipping:place,billing_same_as_shipping:true,billing:place}}});
}
async function creditRequest<T>(body:object,signal?:AbortSignal):Promise<T>{
 return json<T>(await fetch("/api/customer-config?checkout=customer&balance=usd",{
  method:"POST",credentials:"same-origin",cache:"no-store",signal,
  headers:{"Content-Type":"application/json",...await creditHeaders()},body:JSON.stringify(body)
 }));
}
export type LabStatus="signed_out"|"none"|"pending"|"approved"|"declined";
export type LabAccount={status:LabStatus;email?:string};
export async function loadLabAccount():Promise<LabAccount>{
 let headers;
 try{headers=await creditHeaders();}
 catch(reason){if((reason as {status?:number}).status===401)return {status:"signed_out"};throw reason;}
 const response=await fetch("/api/customer-config?lab_account=status",{credentials:"same-origin",cache:"no-store",headers});
 return response.status===401?{status:"signed_out"}:json<LabAccount>(response);
}
export async function applyForLabAccount(application:object):Promise<LabAccount>{
 return json<LabAccount>(await fetch("/api/customer-config?lab_account=apply",{method:"POST",credentials:"same-origin",cache:"no-store",
  headers:{"Content-Type":"application/json",...await creditHeaders()},body:JSON.stringify(application)}));
}
// The first application needs no login. The answer is the same whether or not the address has one.
export async function applyWithoutLogin(application:object):Promise<{status:"sent"}>{
 return json(await fetch("/api/customer-config?lab_account=apply",{method:"POST",credentials:"same-origin",cache:"no-store",
  headers:{"Content-Type":"application/json"},body:JSON.stringify(application)}));
}
export function quoteCreditOrder(payload:CreditCheckoutPayload){
 return creditRequest<CheckoutQuote>({...payload,action:"quote"});
}
export function placeCreditOrder(payload:CreditCheckoutPayload,quote:CheckoutQuote){
 return creditRequest<Record<string,unknown>>({...payload,action:"place",quote:quote.quote,
  shipping_fx_quote:quote.shipping_fx_quote,funnel_day:checkoutFunnelDay()});
}

async function json<T>(response:Response):Promise<T>{
 const body=await response.json().catch(()=>({error:"Checkout returned an unreadable response."}));
 if(!response.ok)throw Object.assign(new Error(typeof body?.error==="string"?body.error:"Checkout could not be completed."),{status:response.status});
 return body as T;
}
export async function loadCheckoutConfig():Promise<CheckoutPublicData>{
 return json<CheckoutPublicData>(await fetch("/api/customer-config?checkout=public&storefront=1",{credentials:"same-origin",cache:"no-store"}));
}
export async function quoteGuestOrder(payload:GuestCheckoutPayload):Promise<CheckoutQuote>{
 return json<CheckoutQuote>(await fetch("/api/customer-config?checkout=guest&storefront=1",{
  method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({...payload,action:"quote"})
 }));
}
export async function placeGuestOrder(payload:GuestCheckoutPayload,quote:CheckoutQuote):Promise<Record<string,unknown>>{
 const funnelDay=checkoutFunnelDay();
 const request={...payload,...(funnelDay?{funnel_day:funnelDay}:{}),...(quote.fx_quote?{fx_quote:quote.fx_quote}:{}),
  ...(quote.shipping_fx_quote?{shipping_fx_quote:quote.shipping_fx_quote}:{})};
 const placed=await json<Record<string,unknown>>(await fetch("/api/customer-config?checkout=guest&storefront=1",{
  method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},
  body:JSON.stringify({...request,action:"place",quote:quote.quote})
 }));
 return placed;
}

export function validQuote(quote:CheckoutQuote,method:CheckoutMethod,credit=0){
 return Boolean(quote.quote && quote.method_id===method.id && quote.currency===method.currency &&
  (quote.currency==="CAD"?quote.fx_quote:quote.currency==="USD"&&quote.shipping_fx_quote) &&
  Number.isSafeInteger(credit)&&credit>=0&&(credit===0||quote.currency==="USD")&&(quote.credit_redeemed_cents??0)===credit&&
  [quote.subtotal_cents,quote.shipping_cents,quote.discount_cents,quote.tax_cents,quote.total_cents]
   .every(cents=>Number.isSafeInteger(cents)&&cents>=0) &&
  (quote.total_cents>=50||credit>0&&quote.total_cents===0) &&
  quote.total_cents===quote.subtotal_cents+quote.shipping_cents+quote.tax_cents-quote.discount_cents-credit);
}

export function matchesOrder(order:Record<string,unknown>,id:string,quote:CheckoutQuote,method:CheckoutMethod){
 const covered=quote.total_cents===0&&(quote.credit_redeemed_cents??0)>0;
 return order.id===id && order.status===(covered?"paid":"accepted") && !order.request_only && !order.cancellation_status &&
  !order.cancellation_requested_at && !order.card_payment_unconfirmed &&
  (order.currency==null||order.currency===quote.currency) &&
  (order.method_id==null||order.method_id===method.id) &&
  (order.total_cents==null||order.total_cents===quote.total_cents) &&
  method.native_provider==="pure_gateway" && !order.manual_transfer;
}

export function guestPaymentPath(invoice:string){
 return "/pay.html?invoice="+encodeURIComponent(invoice)+"&guest=1";
}

export type ExpressWallet = "apple_pay" | "google_pay";
type CardSession = {url:string; wallet?:{clientSecret:string;publishableKey:string;paymentIntentId:string}};

export async function cardPaymentUrl(request:CheckoutPayload,quote:CheckoutQuote,method:CheckoutMethod):Promise<string>{
 return (await startCardSession(request,quote,method)).url;
}

// Opens the payment page of this site for one saved order. A wallet can confirm
// only the same invoice and intent.
export async function startCardSession(request:CheckoutPayload,quote:CheckoutQuote,method:CheckoutMethod,express?:ExpressWallet):Promise<CardSession>{
 if(method.native_provider!=="pure_gateway"||!method.gateway_origin||quote.total_cents<50||
    !validQuote(quote,method,request.credit_cents)||(!request.guest&&express))
  throw new Error("Card payment details changed. Check the saved order.");
 const response=await fetch("/api/checkout?native=customer&invoice="+encodeURIComponent(request.id),{
  method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json",...(request.guest?{}:await creditHeaders())},
  body:JSON.stringify({
   action:"pay",invoice_id:request.id,attempt_id:crypto.randomUUID(),
   confirm_amount_cents:quote.total_cents,confirm_currency:quote.currency,consent:request.consent,
   billing:{country:request.billing_address?.country||request.address.country},...(express?{express_wallet:express}:{})
  })
 });
 const payment=await json<{state?:string;redirect_url?:string;wallet?:CardSession["wallet"]}>(response);
 if(payment.state==="paid")return {url:request.guest?guestPaymentPath(request.id):"/account/purchases?id="+encodeURIComponent(request.id)};
 if(payment.state!=="redirected"||!payment.redirect_url)throw new Error("Check the saved order before paying.");
 const url=new URL(payment.redirect_url);
 if(url.origin!==method.gateway_origin||url.protocol!=="https:"||url.username||url.password||url.hash||
   url.pathname!=="/pay"||!/^\?pi=pi_[A-Za-z0-9_]{6,120}$/.test(url.search))
  throw new Error("Unexpected payment destination.");
 const wallet=payment.wallet;
 if(express&&wallet&&url.searchParams.get("pi")===wallet.paymentIntentId&&
    typeof wallet.clientSecret==="string"&&wallet.clientSecret.startsWith(wallet.paymentIntentId+"_secret_")){
  return {url:url.href,wallet};
 }
 return {url:url.href};
}

export type CheckoutTotals=Omit<CheckoutQuote,"quote">&{
 publishableKey:string|null;
 account_email?:string;
 credit_balance_cents?:number;
 requested_coupon:string;
 delivery:GuestCheckoutPayload["delivery"];
};
export function totalsMatch(a:CheckoutQuote,b:CheckoutTotals){
 return a.method_id===b.method_id&&a.currency===b.currency&&a.total_cents===b.total_cents&&
  (a.credit_redeemed_cents??0)===(b.credit_redeemed_cents??0)&&
  a.subtotal_cents===b.subtotal_cents&&a.shipping_cents===b.shipping_cents&&
  a.discount_cents===b.discount_cents&&a.tax_cents===b.tax_cents;
}

// The preview has no contact or address fields. The signed quote is verified again before placing an order.
export async function checkoutTotals(items:GuestCheckoutPayload["items"],method:CheckoutMethod,country:string,
 version:string,coupon:string,signal:AbortSignal,spendCredit=false,monthly=false):Promise<CheckoutTotals>{
 const result=await creditRequest<CheckoutTotals>({action:"credit-estimate",items,method_id:method.id,country,
  checkout_version:version,coupon,use_credit:spendCredit,monthly},signal);
 const {subtotal_cents,shipping_cents,discount_cents,tax_cents,total_cents}=result;
 const credit=result.credit_redeemed_cents??0;
 if(!result.account_email?.includes("@")||result.currency!=="USD"||!Number.isSafeInteger(credit)||(spendCredit?credit<1:credit!==0)||
   !Number.isSafeInteger(result.credit_balance_cents)||credit>(result.credit_balance_cents??0))
  throw Error("Your gift card balance could not be confirmed. Please retry.");
 if(result.method_id!==method.id||result.currency!==method.currency||!result.delivery?.shipping||
  ![subtotal_cents,shipping_cents,discount_cents,tax_cents,total_cents].every(n=>Number.isSafeInteger(n)&&n>=0)||
  (total_cents<50&&!(spendCredit&&total_cents===0))||total_cents!==subtotal_cents+shipping_cents+tax_cents-discount_cents-credit)
  throw Error("Your total could not be verified. Please retry.");
 if(coupon&&(result.requested_coupon!==coupon||discount_cents<=0))throw Error("This code does not apply to your bag.");
 return result;
}
