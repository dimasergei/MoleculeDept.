import {getProduct,type Product} from "@/lib/products";
import {supplyDetails} from "@/lib/supply-details";

// These descriptions concern a named material. An order, lot and
// laboratory sample have separate identifiers.
const {compoundNotes,productSources}:{
 compoundNotes:Record<string,{identity:string;research:string;sourcing:string;sources:string[];related:string[]}>;
 productSources:Record<string,{url:string;title:string}>;
}=require("../../lib/product-research-notes.cjs");

const sizeText=(size:string)=>size.replace(/(\d)(mg|mL|mm|mcg|IU)\b/gi,"$1 $2");
const listSizes=(item:Product)=>item.variants.map(v=>sizeText(v.sizeLabel??v.size)).join(", ");

function reading(id:string,accessory:boolean){
 if(accessory)return ["cold-chain","How to read a storage record","/research-documentation/storage-records-for-research-peptides"];
 if(["retatrutide","tirzepatide","semaglutide"].includes(id))return ["metabolic-architecture","Three GLP-1 labels, side by side","/research-documentation/semaglutide-tirzepatide-retatrutide-comparison"];
 if(["ghk-cu","ahk-cu","snap8"].includes(id))return ["cellular-longevity","Measuring changes in skin","/guides/cellular-longevity"];
 if(["glow","klow"].includes(id))return ["cellular-longevity","Inside GLOW and KLOW","/research-documentation/glow-vs-klow"];
 if(["bpc-157","tb-500","bpc-tb-500"].includes(id))return ["recovery-protocol","Reading BPC-157 and TB-500 records","/research-documentation/bpc-157-vs-tb-500"];
 if(["semax","selank","semax-selank","adamax"].includes(id))return ["focus-stack","Semax and Selank in the literature","/research-documentation/selank-and-semax-research-records"];
 if(["cjc-ipamorelin","tesa-ipa"].includes(id))return ["recovery-protocol","One material or a blend?","/research-documentation/single-materials-and-blends"];
 if(id==="kpv")return ["gut-inflammation","From a dish of cells to a human study","/guides/gut-inflammation"];
 if(id.startsWith("cjc-")||id.startsWith("melanotan"))return ["micro-dosing","The suffix on the label","/research-documentation/reading-peptide-names-and-suffixes"];
 return ["reading-coa","Inside a certificate of analysis","/research-documentation/reading-a-coa"];
}

export function highlights(product:Product){
 const notes=compoundNotes[product.id],item=supplyDetails[product.id];
 const topics=notes?[["Identity",notes.identity],["Research",notes.research],["Records",notes.sourcing]]:
  item?[["Specs",item.comparison],["Receiving",item.receiving],["Questions",item.question||item.comparisonNote||"Ask Pure about "+product.name+" using catalog code "+product.code+"."]]:[];
 return {topics,article:reading(product.id,product.group==="Supplies")};
}

function Related({ids}:{ids:string[]}){
 const rows=ids.map(getProduct).filter((p):p is Product=>!!p);
 if(!rows.length)return null;
 return <>
  <h3>Compare catalog entries</h3>
  <ul>{rows.map(p=><li key={p.id}><a href={"/product/"+p.id}>{p.name}</a>{" · "}{listSizes(p)}</li>)}</ul>
 </>;
}

function AccessoryDetails({product}:{product:Product}){
 const detail=supplyDetails[product.id];
 if(!detail)return null;
 return <section className="pure-record">
  <h2>{detail.heading}</h2>
  {detail.comparisonNote&&<p>{detail.comparisonNote}</p>}
  <h3>{detail.question?"Example question for customer care":"Questions about this item"}</h3>
  {detail.question&&<blockquote className="mb-3">“{detail.question}”</blockquote>}
  <p>When asking <a href="/customer-care">customer care</a> about {product.name}, include the catalog code {product.code} and the option shown in your bag. For a delivery question, give the order number and describe any difference between your confirmation and the package you received.</p>
  <p>If a measurement or specification matters for your order, ask for that exact detail before checkout. Product photos show the item from different angles and may appear at different scales on your screen.</p>
  <Related ids={[detail.related]}/>
 </section>;
}

function RecordGuide({product}:{product:Product}){
 const solution=product.group==="Supplies";
 const unit=solution?"container":"vial";
 const blend=product.category==="Research blends";
 const multiple=product.variants.length>1;
 const size=sizeText(product.variants[0].size);
 const reports=product.reports;
 return <>
  <h3>Matching {product.name} to an order</h3>
  <p>The Pure catalog code for {product.name} is {product.code}. {solution
    ? <>This entry covers the {size} volume. Each volume has its own product code. Keep the container size and the number of containers in separate fields when comparing a packing slip with your order.</>
    : blend
    ? <>The listed {multiple?"sizes are":"size is"} {listSizes(product)}. {size.includes("/")
      ?"A slash separates the amounts of the two components in a single vial. Copy both amounts in their printed order when requesting a report."
      :"The label gives a combined mass for the blend. Check the component list and individual amounts in the supplier record before comparing two blends with similar names."}</>
    : multiple
    ? <>The individual vial sizes on the <a href={"/ca/product/"+product.id}>Canadian listing</a> are {listSizes(product)}. When several vials appear on one order line, compare the mass printed on each vial with the size in the report. Keep the pack count separate.</>
    : <>The <a href={"/ca/product/"+product.id}>Canadian listing</a> identifies the individual vial as {size}. When several items arrive together, record the size from each label. If two vials carry different lot numbers, give each lot a separate entry even when the name and size match.</>}</p>
  {reports.length>0?<><h3>Selected supplier sample references</h3>
   <ul>{reports.map(r=><li key={r.reportId}>{sizeText(r.size)} · {r.lab} · {r.reportId} · {r.reportDate}</li>)}</ul>
   <p>Look up the identifier in the <a href={"/coas/search?product="+encodeURIComponent(product.id)}>supplier report library</a> and compare the report date and sample description with the original. These references describe submitted samples. None of these records establishes which lot was supplied with an order.</p>
  </>:<p>Start with the <a href={"/coas/search?product="+encodeURIComponent(product.id)}>supplier report library</a>. Look for the precise name on the {unit}, then check the size and lot identifier. If the report lists only a laboratory sample number, ask for the record connecting that sample to the lot you received.</p>}
  <h3>Which number should I keep?</h3>
  <p>The order number identifies the purchase. The lot number groups items from a production batch. A laboratory report number identifies a document that may cover just one submitted sample. Keep a copy of the original report with a photo of the label so the link between them can be checked later.</p>
  <p>If any of these fields disagree, <a href="/research-documentation/investigating-mismatched-peptide-records">review the mismatch</a> before assigning a result to {product.name}. Send <a href="/customer-care">customer care</a> the exact identifiers and the field that differs.</p>
 </>;
}

export default function ProductReference({product}:{product:Product}){
 const notes=compoundNotes[product.id];
 if(!notes)return <AccessoryDetails product={product}/>;
 return <section className="pure-record">
  <h2>{product.name} records and references</h2>
  {product.id==="kpv"&&<p>For a KPV record, distinguish the single material from the BPC-157, TB-500 and KPV stack. The stack lists three separate amounts. Check which entry the supplier sampled before attaching a report to the single KPV listing.</p>}
  <RecordGuide product={product}/>
  {notes.sources.length>0&&<>
   <h3>References</h3>
   <ul>{notes.sources.map(key=><li key={key}><a href={productSources[key].url}>{productSources[key].title}</a></li>)}</ul>
  </>}
  <Related ids={notes.related}/>
 </section>;
}
