"use client";

import {useCallback,useEffect,useState} from "react";
import {usd} from "@/lib/products";

type LocaleState={country:string;currency:string;version:number};

export function useLocaleMoney(){
 const [state,setState]=useState<LocaleState>({country:"US",currency:"USD",version:0});
 useEffect(()=>{
  let active=true,settled=false;
  let off:(()=>void)|void;
  const update=()=>{
   if(!active||!settled)return;
   const locale=window.AltaLocale;
   setState(current=>({
    country:locale?.country||current.country||"US",
    currency:locale?.effectiveCurrency||locale?.currency||current.currency||"USD",
    version:current.version+1
   }));
  };
  const attach=async()=>{
   const locale=window.AltaLocale;
   if(locale){
    try{await (locale.ready||locale.countryReady||Promise.resolve());}catch{}
    if(!active)return;
    off=locale.onChange?.(update);
   }
   settled=true;
   update();
  };
  void attach();
  window.addEventListener("storage",update);
  return()=>{active=false;off?.();window.removeEventListener("storage",update);};
 },[]);
 // The first browser render must use the same prices as the static HTML.
 // Switch to localized prices after the country and exchange rate have loaded.
 const formatMoney=useCallback((amount:number)=>{
  if(!Number.isFinite(amount))return "—";
  const locale=state.version&&typeof window!=="undefined"?window.AltaLocale:undefined;
  return locale?.formatMoney?locale.formatMoney(amount):usd(amount);
 },[state.version]);
 const formatCadMoney=useCallback((amount:number)=>{
  if(!Number.isFinite(amount))return "—";
  const locale=state.version&&typeof window!=="undefined"?window.AltaLocale:undefined;
  return locale?.formatCadMoney?locale.formatCadMoney(amount):new Intl.NumberFormat("en-CA",{style:"currency",currency:"CAD"}).format(amount);
 },[state.version]);
 const convertUsdAmount=useCallback((amount:number)=>{
  if(!Number.isFinite(amount))return 0;
  const locale=state.version&&typeof window!=="undefined"?window.AltaLocale:undefined;
  return locale?.convertUsdCents?locale.convertUsdCents(Math.round(amount*100))/100:amount;
 },[state.version]);
 return {ready:state.version>0,formatMoney,formatCadMoney,convertUsdAmount,currency:state.currency,country:state.country};
}
