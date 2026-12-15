import type {Product} from "@/lib/products";

// Keep the reviewed material descriptions and references on the canonical
// product page. These sources describe a material, never a fulfilled lot.
const {compoundNotes,productSources}:{
 compoundNotes:Record<string,{identity:string;research:string;sourcing:string;sources:string[]}>;
 productSources:Record<string,{url:string;title:string}>;
}=require("../../lib/product-research-notes.cjs");

export default function ProductReference({product}:{product:Product}){
 const notes=compoundNotes[product.id];
 if(!notes)return null;
 return <details className="mt-4 max-w-xl px-3 text-left text-sm leading-6 text-neutral-700">
  <summary className="cursor-pointer text-center font-semibold text-black">Research notes and documentation</summary>
  <h2 className="mt-4 font-semibold">What is {product.name}?</h2>
  <p>{notes.identity}</p>
  <p className="mt-2">{notes.research}</p>
  <h2 className="mt-4 font-semibold">What does the batch record show?</h2>
  <p>{notes.sourcing}</p>
  <p className="mt-2"><a className="underline underline-offset-4" href={"/coas?product="+encodeURIComponent(product.id)}>View supplier reports</a></p>
  {notes.sources.length>0&&<>
   <h2 className="mt-4 font-semibold">References</h2>
   <ul>{notes.sources.map(key=><li key={key} className="mb-2"><a className="underline underline-offset-4" href={productSources[key].url}>{productSources[key].title}</a></li>)}</ul>
  </>}
 </details>;
}
