import vials from "./variants/vials.json";
import sprays from "./variants/nasal-sprays.json";
import capsules from "./variants/capsules.json";
import pens from "./variants/pens.json";
import creams from "./variants/creams.json";
import supplies from "./variants/supplies.json";
import {catalogPacks} from "./catalog-packs";
export type Row={name:string;variants:string[];productId?:string;sizes?:Record<string,string|undefined>};
export const formats={Products:vials,"Nasal sprays":sprays,Capsules:capsules,Pens:pens,Creams:creams,Supplies:supplies};
export type Format=keyof typeof formats;
export const formatNames=Object.keys(formats) as Format[];
export const labelFor=(key:Format)=>key==="Products"?"Vials":key;

// Rebuild identity from the catalog on each read. An unmatched selection has
// no quoted amount and must never inherit a price from browser storage.
export function formatId(group:Format,name:string){
 return "format-"+group.toLowerCase().replaceAll(" ","-")+"-"+encodeURIComponent(name);
}
const additional=new Map<string,{name:string;format:string;sizes:Set<string>}>();
for(const group of formatNames){
 const rows:Row[]=formats[group];
 for(const row of rows){
  const sizes=new Set(row.variants.filter(label=>!row.sizes?.[label]&&!catalogPacks.some(p=>p.name===row.name&&p.label===label)));
  if(sizes.size)additional.set(formatId(group,row.name),{name:row.name,format:labelFor(group),sizes});
 }
}
export function formatSelection(id:string,size:string){
 const record=additional.get(id);
 return record?.sizes.has(size)?record:undefined;
}
