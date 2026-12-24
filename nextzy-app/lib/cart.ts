"use client";

import {supplyPrice} from "./supply-prices";
import {formatSelection} from "./format-options";
import {getProduct} from "@/lib/products";
import scope from "../../config/storefront-scope.json" with {type:"json"};

const sold=new Set(Object.values(scope.products).flat());

export type CartLine={
 key:string;
 id:string;
 name:string;
 size:string;
 price:number|null;
 format?:string;
 qty:number;
};

const CART_KEY="pp-cart";
const MONTHLY_KEY="pp-monthly";
const MAX_LINES=60;
const MAX_QTY=100;

// Match only the previous single-option labels in carts saved before the photo update.
const previousSupplySizes:Record<string,string>={
 "vial-organizer":"Clear Plastic · 12-Slot",
 "insulated-travel-pouch":"Thermal Case + Gel Pack",
 "sharps-container":"1-Quart Biohazard Lock",
 "portable-peptide-fridge":"Digital Temp · USB-C Cooler"
};

function asRecord(value:unknown):Record<string,unknown>|null{
 return value!==null&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:null;
}

function normalizeLine(value:unknown):CartLine|null{
 const raw=asRecord(value);
 if(!raw)return null;
 const id=typeof raw.id==="string"?raw.id.trim():"";
 const savedSize=typeof raw.size==="string"?raw.size.trim():"";
 const rawQty=typeof raw.qty==="number"?raw.qty:Number(raw.qty);
 if(!id||!savedSize||!Number.isFinite(rawQty))return null;
 const qty=Math.max(1,Math.min(MAX_QTY,Math.trunc(rawQty)));
 // Keep a retired item from an older bag visible so the buyer can remove it, never price it.
 if(!sold.has(id)){
  const name=typeof raw.name==="string"&&raw.name.trim()?raw.name.trim():id;
  return {key:id+":"+savedSize,id,name,size:savedSize,price:null,qty};
 }
 if(id.startsWith("format-")){
  const option=formatSelection(id,savedSize);
  const pack=supplyPrice(id,savedSize);
  return option?{key:id+":"+savedSize,id,name:option.name,size:savedSize,price:pack?pack.usdCents/100:null,format:option.format,qty}:null;
 }
 const product=getProduct(id);
 const size=product?.variants.length===1&&previousSupplySizes[id]===savedSize
  ?product.variants[0].size:savedSize;
 const variant=product?.variants.find(item=>item.size===size);
 if(product&&variant){
  return {key:id+":"+size,id,name:product.name,size,price:variant.priceUSD,qty};
 }
 const name=typeof raw.name==="string"&&raw.name.trim()?raw.name.trim():id;
 const rawPrice=typeof raw.price==="number"?raw.price:Number(raw.price);
 if(!Number.isFinite(rawPrice)||rawPrice<=0)return null;
 return {key:id+":"+size,id,name,size,price:Math.round(rawPrice*100)/100,qty};
}

export function normalizeCart(value:unknown):CartLine[]{
 if(!Array.isArray(value))return [];
 const merged=new Map<string,CartLine>();
 for(const raw of value.slice(0,MAX_LINES*2)){
  const line=normalizeLine(raw);
  if(!line)continue;
  const prior=merged.get(line.key);
  merged.set(line.key,{...line,qty:Math.min(MAX_QTY,(prior?.qty??0)+line.qty)});
  if(merged.size>=MAX_LINES)break;
 }
 return [...merged.values()];
}

export function readCart():CartLine[]{
 if(typeof window==="undefined")return [];
 try{return normalizeCart(JSON.parse(window.localStorage.getItem(CART_KEY)||"[]"));}
 catch{return [];}
}

// One delivery choice covers the whole bag.
export function readMonthly():boolean{
 try{return window.localStorage.getItem(MONTHLY_KEY)==="1";}catch{return false;}
}
export function writeMonthly(monthly:boolean){
 try{if(monthly)window.localStorage.setItem(MONTHLY_KEY,"1");else window.localStorage.removeItem(MONTHLY_KEY);}catch{}
}

export function writeCart(lines:CartLine[]):CartLine[]{
 const normalized=normalizeCart(lines);
 if(typeof window!=="undefined"){
  try{
   window.localStorage.setItem(CART_KEY,JSON.stringify(normalized));
   if(!normalized.length)window.localStorage.removeItem(MONTHLY_KEY);
  }catch{}
  window.dispatchEvent(new CustomEvent("pure:cart-change",{detail:{count:cartCount(normalized),lines:normalized}}));
 }
 return normalized;
}

export function addFormatLine(id:string,size:string){
 const lines=readCart();
 const addition=normalizeLine({id,size,qty:1});
 if(!addition||!addition.format)throw Error("Unknown option.");
 const existing=lines.find(line=>line.key===addition.key);
 if((!existing&&lines.length>=MAX_LINES)||(existing&&existing.qty>=MAX_QTY))throw Error("Cart limit reached.");
 const next=existing?lines.map(line=>line.key===existing.key?{...line,qty:line.qty+1}:line):[...lines,addition];
 writeCart(next);
 if(readCart().find(line=>line.key===addition.key)?.qty!==(existing?.qty??0)+1)throw Error("Could not save this option. Check your bag.");
}

export function addCartLine(lines:CartLine[],id:string,size:string,qty=1):CartLine[]{
 const product=getProduct(id);
 const variant=product?.variants.find(item=>item.size===size);
 if(!product||!variant||!Number.isInteger(qty)||qty<1)throw new Error("Invalid product selection.");
 const key=id+":"+size;
 const current=normalizeCart(lines);
 const existing=current.find(line=>line.key===key);
 const next=existing
  ?current.map(line=>line.key===key?{...line,qty:Math.min(MAX_QTY,line.qty+qty)}:line)
  :[...current,{key,id,name:product.name,size,price:variant.priceUSD,qty:Math.min(MAX_QTY,qty)}];
 return writeCart(next);
}

export function syncCartLine(lines:CartLine[],key:string,qty:number):CartLine[]{
 if(!Number.isInteger(qty))return normalizeCart(lines);
 if(qty<=0)return removeLine(lines,key);
 return writeCart(normalizeCart(lines).map(line=>line.key===key?{...line,qty:Math.min(MAX_QTY,qty)}:line));
}

export function removeLine(lines:CartLine[],key:string):CartLine[]{
 return writeCart(normalizeCart(lines).filter(line=>line.key!==key));
}

export function cartCount(lines:CartLine[]):number{
 return normalizeCart(lines).reduce((sum,line)=>sum+line.qty,0);
}

export function cartSubtotal(lines:CartLine[]):number|null{
 let subtotal=0;
 for(const line of normalizeCart(lines)){
  if(line.price===null)return null;
  subtotal+=Math.round(line.price*100)*line.qty;
 }
 return subtotal/100;
}
