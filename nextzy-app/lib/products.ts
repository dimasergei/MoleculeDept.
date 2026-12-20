import catalog from "../../lib/catalog.json" with {type:"json"};
import availability from "../../config/catalog-availability-20261209.json" with {type:"json"};

export type Variant={size:string;sizeLabel?:string;priceUSD:number;bulkListUSD?:number};
export type SupplierReport={size:string;lab:string;reportId:string;reportDate:string;lot:string;pdfUrl:string;supplier:string;reportClient:string;scope:"supplier_reference";inventoryLotLinked:false;purity:string|null};
export type ProductGroup="Products"|"Supplies";
export type Product={
 id:string;
 code:string;
 schemaGroupId?:string;
 name:string;
 group:ProductGroup;
 category:string;
 description:string;
 image:string;
 variants:Variant[];
 volumeTiers:{units:number;discountFromBulkList:number}[];
 reports:SupplierReport[];
};

const tiers=[{units:10,discountFromBulkList:50},{units:50,discountFromBulkList:60}];

const supply=(
 id:string,
 code:string,
 name:string,
 image:string,
 spec:string,
 priceUSD:number,
 description:string,
 sizeLabel?:string
):Product=>({
 id,code,name,group:"Supplies",category:"Supplies",image,
 description,
 // Keep the combined variant key used by saved carts and the pricing API.
 variants:[{size:spec,sizeLabel,priceUSD}],
 volumeTiers:[],
 reports:[]
});

// Retain the existing card order and printed codes. New cards follow the checkout catalog.
const featured:Record<string,Pick<Product,"code"|"category">&Partial<Pick<Product,"reports"|"image"|"description">>>={
 "retatrutide":{code:"RT-01",category:"Metabolic research",reports:[
  {size:"10mg",lab:"Prodigy Labs",reportId:"PL-COA-20260909-C02D",reportDate:"2026-09-09",lot:"Not stated; laboratory sample 202608-LIF-001",pdfUrl:"https://lifelinkresearch.com/wp-content/uploads/2026/06/2026-September-COA-Retatrutide-10mg_1-1.png",supplier:"PeptideDropship / Life Link Research",reportClient:"Life Link Research",scope:"supplier_reference",inventoryLotLinked:false,purity:null},
  {size:"30mg",lab:"Janoshik Analytical",reportId:"#102107",reportDate:"2026-01-27",lot:"WBS20260130",pdfUrl:"https://becky.wbspeptide.com/catalog/COA/102107-RT_30_D14D7EHWHFH9_01.png",supplier:"WBS Peptide",reportClient:"WBS Peptide Manufacturers",scope:"supplier_reference",inventoryLotLinked:false,purity:null}
 ]},
 "tirzepatide":{code:"TZ-01",category:"Metabolic research",reports:[
  {size:"10mg",lab:"Janoshik Analytical",reportId:"#205037",reportDate:"2026-07-28",lot:"WBS410002-9630",pdfUrl:"https://becky.wbspeptide.com/catalog/COA/205037-Tr_10_mg_MDTR34NN18JH.png",supplier:"WBS Peptide",reportClient:"WBS Peptide Manufacturers",scope:"supplier_reference",inventoryLotLinked:false,purity:null}
 ]},
 "semaglutide":{code:"SM-01",category:"Metabolic research"},
 "cagrilintide":{code:"CG-01",category:"Metabolic research",reports:[
  {size:"5mg",lab:"Prime Analytical Laboratories, LLC",reportId:"RP218-17Apr26-1",reportDate:"2026-04-22",lot:"Not Provided (as stated on report)",pdfUrl:"https://lifelinkresearch.com/wp-content/uploads/2025/06/LLR-COA-Cagrilintide-5mg-2026.jpg",supplier:"PeptideDropship / Life Link Research",reportClient:"Life Link Research",scope:"supplier_reference",inventoryLotLinked:false,purity:null},
  {size:"10mg",lab:"Accurate Test Labs",reportId:"ATL-37503",reportDate:"2026-07-14",lot:"FLL-0629",pdfUrl:"https://pub-82f90d490a8048aa9629f0ae3ea6f567.r2.dev/COA/Cagrilintide%2010mg%20FLL-0629.pdf",supplier:"99PurityPeptides",reportClient:"Wholesale Peptide Supply",scope:"supplier_reference",inventoryLotLinked:false,purity:"99.57% total purity"}
 ]},
 "bpc-157":{code:"BP-01",category:"Research compounds",reports:[
  {size:"5mg",lab:"Optiq Health Labs, LLC",reportId:"0327.OPT.260729-R1",reportDate:"2026-08-03",lot:"KIZN072426",pdfUrl:"https://pub-82f90d490a8048aa9629f0ae3ea6f567.r2.dev/COA/BPC-157%205mg%20KIZN072426.pdf",supplier:"99PurityPeptides",reportClient:"Wholesale Peptide Supply",scope:"supplier_reference",inventoryLotLinked:false,purity:"99.23%"},
  {size:"10mg",lab:"Optiq Health Labs, LLC",reportId:"0292.OPT.260727-R1",reportDate:"2026-07-29",lot:"1070-TSBN/TSBN-112A",pdfUrl:"https://pub-82f90d490a8048aa9629f0ae3ea6f567.r2.dev/COA/BPC-157%2010mg%201070-TSBN-TSBN-112A.pdf",supplier:"99PurityPeptides",reportClient:"Wholesale Peptide Supply",scope:"supplier_reference",inventoryLotLinked:false,purity:"99.64%"}
 ]},
 "tb-500":{code:"TB-01",category:"Research compounds",reports:[
  {size:"10mg",lab:"Optiq Health Labs, LLC",reportId:"0320.OPT.260729-R1",reportDate:"2026-08-03",lot:"KIZN072426",pdfUrl:"https://pub-82f90d490a8048aa9629f0ae3ea6f567.r2.dev/COA/TB-500%2010mg%20KIZN072426.pdf",supplier:"99PurityPeptides",reportClient:"Wholesale Peptide Supply",scope:"supplier_reference",inventoryLotLinked:false,purity:"99.06%"}
 ]},
 "bpc-tb-500":{code:"WV-01",category:"Research blends",image:"/assets/yeezy-products/wolverine.webp"},
 "kpv":{code:"KP-01",category:"Research compounds"},
 "ghk-cu":{code:"GH-01",category:"Research compounds",reports:[
  {size:"50mg",lab:"Accurate Test Labs",reportId:"ATL-37542",reportDate:"2026-07-14",lot:"FLL-0629",pdfUrl:"https://pub-82f90d490a8048aa9629f0ae3ea6f567.r2.dev/COA/GHK-Cu%2050mg%20FLL-0629.pdf",supplier:"99PurityPeptides",reportClient:"Wholesale Peptide Supply",scope:"supplier_reference",inventoryLotLinked:false,purity:"99.78% total purity"},
  {size:"100mg",lab:"Accurate Test Labs",reportId:"ATL-37528",reportDate:"2026-07-14",lot:"FLL-0629",pdfUrl:"https://pub-82f90d490a8048aa9629f0ae3ea6f567.r2.dev/COA/GHK-Cu%20100mg%20FLL-0629.pdf",supplier:"99PurityPeptides",reportClient:"Wholesale Peptide Supply",scope:"supplier_reference",inventoryLotLinked:false,purity:"99.99% total purity"}
 ]},
 "glow":{code:"GL-01",category:"Research blends",description:"Three-component research blend supplied in a single vial.",reports:[
  {size:"70mg",lab:"Optiq Health Labs, LLC",reportId:"0324.OPT.260729-R1",reportDate:"2026-08-03",lot:"KIZN072426",pdfUrl:"https://pub-82f90d490a8048aa9629f0ae3ea6f567.r2.dev/COA/GLOW%2070mg%20KIZN072426.pdf",supplier:"99PurityPeptides",reportClient:"Wholesale Peptide Supply",scope:"supplier_reference",inventoryLotLinked:false,purity:"99.91%"}
 ]},
 "cjc-ipamorelin":{code:"CI-01",category:"Research blends"},
 "nad":{code:"ND-01",category:"Research compounds",reports:[
  {size:"500mg",lab:"Optiq Health Labs, LLC",reportId:"0296.OPT.260729-R1",reportDate:"2026-08-03",lot:"KIZN072426",pdfUrl:"https://pub-82f90d490a8048aa9629f0ae3ea6f567.r2.dev/COA/NAD+%20500mg%20KIZN072426.pdf",supplier:"99PurityPeptides",reportClient:"Wholesale Peptide Supply",scope:"supplier_reference",inventoryLotLinked:false,purity:"99.81%"}
 ]},
};

// The dated confirmation covers exact sizes only. An unavailable checkout status takes precedence.
const confirmed=new Set(availability.variants.map(({product_id,size})=>product_id+"|"+size));
type CheckoutVariant={size:string;price:number;bulk_price?:number;stock_status?:string};
function approvedVariants(product:{id:string;variants:CheckoutVariant[]}):Variant[]{
 return product.variants
  .filter(variant=>confirmed.has(product.id+"|"+variant.size)&&
   (!variant.stock_status||variant.stock_status==="in_stock"))
  .map(({size,price,bulk_price})=>({
   size,priceUSD:price,...(bulk_price===undefined?{}:{bulkListUSD:bulk_price})
  }));
}

const compounds:Product[]=[];
const byId=new Map(catalog.map(product=>[product.id,product]));
for(const id of new Set([...Object.keys(featured),...byId.keys()])){
 const product=byId.get(id);
 if(!product||product.category!=="injectables")continue;
 const variants=approvedVariants(product);
 if(!variants.length)continue;
 const card=featured[id];
 const code=card?.code??product.sku_code;
 if(!code)throw Error("Missing product code: "+id);
 const blend=product.premixed_blend||variants.some(variant=>variant.size.includes("/"));
 compounds.push({
  id,code,name:id==="mots-c"?"MOTS-c":product.name,group:"Products",
  // Keep the printed code independent of the catalog ID used by both regions.
  schemaGroupId:product.sku_code&&!/\s/.test(product.sku_code)?product.sku_code:id,
  category:card?.category??(blend?"Research blends":product.group==="GLP-1 & Metabolic"?"Metabolic research":"Research compounds"),
  description:card?.description??product.blurb,
  image:card?.image??"/assets/yeezy-products/"+id+".webp",
  variants,volumeTiers:tiers,
  reports:(card?.reports??[]).filter(report=>variants.some(variant=>variant.size===report.size))
 });
}

// Preserve the original product IDs for both solution volumes in saved carts and at checkout.
function solution(id:"bac-3"|"bac-10",code:string):Product[]{
 const product=byId.get(id);
 if(!product)throw Error("Missing solution: "+id);
 const variants=approvedVariants(product);
 if(!variants.length)return [];
 const {size,priceUSD}=variants[0];
 return [{
  ...supply(id,code,product.name,"/assets/yeezy-products/"+id+".webp",size,priceUSD,
   size+" Recon vial for laboratory research."),
  variants
 }];
}

export const products:Product[]=[
 ...compounds,
 supply("insulin-syringes","SY-01","Syringes","/assets/yeezy-products/syringes.webp","31G · 1mL · 10-Pack",8.95,"Clear syringe with a graduated barrel and black protective caps."),
 supply("alcohol-prep-pads","AP-01","Alcohol Pads","/assets/yeezy-products/alcohol-pads.webp","70% Isopropyl · 100ct",5.95,"Individually wrapped 70% isopropyl alcohol pads."),
 supply("bacteriostatic-water","BW-01","Bac Water","/assets/yeezy-products/bac-water.webp","0.9% Benzyl Alcohol · 30mL",14.95,"0.9% Benzyl Alcohol","30mL"),
 ...solution("bac-3","RS-03"),
 ...solution("bac-10","RS-10"),
 supply("vial-organizer","VO-01","Clear Plastic Multi-Vial Case","/assets/yeezy-products/vial-organizer.webp","Clear Plastic · 10-Slot",22.95,"Clear 10-slot vial storage case with a removable lid. Fits Pure’s 3 mL vials. Case dimensions: 67 × 46 × 41 mm. Vials sold separately."),
 supply("insulated-travel-pouch","TP-01","Vial Travel Case","/assets/yeezy-products/travel-pouch.webp","Black · 9-Slot",24.95,"Zippered case with a mesh pocket and foam insert for six 3 mL vials and three 10 mL vials."),
 supply("sharps-container","SC-01","Sharps Container","/assets/yeezy-products/sharps-container.webp","Black · 1 L",9.95,"Black 1 L sharps container with a translucent split lid and a printed warning label on one side."),
 supply("silicone-vial-caps","VC-01","Silicone Vial Caps","/assets/yeezy-products/silicone-caps.webp","20mm Dust Covers · 10-Pack",6.95,"Black silicone covers that fit over vial tops to keep out dust."),
 supply("portable-peptide-fridge","PF-01","Portable Peptide Fridge","/assets/yeezy-products/portable-fridge.webp","White · 5 L",89.95,"Compact white 5 L fridge with a recessed door latch.")
];

export const productGroups:ProductGroup[]=["Products","Supplies"];
export function getProduct(id:string){return products.find(product=>product.id===id)}
export const usd=(amount:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(amount);
