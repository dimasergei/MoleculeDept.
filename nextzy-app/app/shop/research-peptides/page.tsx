import type {Metadata} from "next";
import Link from "next/link";
import {products} from "@/lib/products";

const origin="https://getpurelabs.com";
const catalog=products.filter(product=>product.group==="Products");
const jsonLd=(value:unknown)=>JSON.stringify(value).replace(/</g,"\\u003c");

export const metadata:Metadata={
 title:"Research Peptides & Compounds | Curated Catalog | PURE",
 description:"Compare PURE's curated research-peptide and research-compound catalog by material, research category and available vial size. Product documentation is linked from each listing.",
 alternates:{canonical:"/shop/research-peptides"},
 robots:{index:true,follow:true,googleBot:{index:true,follow:true,"max-image-preview":"large","max-snippet":-1}},
 openGraph:{
  title:"Research Peptides & Compounds | PURE",
  description:"A focused catalog of research peptides and compounds with clear sizes and product documentation.",
  url:"/shop/research-peptides",
  siteName:"PURE",
  type:"website",
  images:[{url:"/assets/pure-link-preview.jpeg",alt:"PURE curated research catalog"}]
 },
 twitter:{
  card:"summary_large_image",
  title:"Research Peptides & Compounds | PURE",
  description:"A focused catalog of research peptides and compounds with clear sizes and product documentation.",
  images:["/assets/pure-link-preview.jpeg"]
 }
};

export default function ResearchPeptidesPage(){
 const canonical=`${origin}/shop/research-peptides`;
 const questions=[
  {
   question:"How large is PURE's curated research catalog?",
   answer:`PURE currently presents ${catalog.length} core research compounds on this page. The smaller catalog is intended to make product, size and documentation comparisons direct.`
  },
  {
   question:"Where is product documentation published?",
   answer:"Each product links to its own detail page. PURE also maintains a public testing and documentation library. Supplier reports describe the submitted sample unless a fulfilled inventory lot is explicitly matched."
  },
  {
   question:"What does laboratory research only mean?",
   answer:"The catalog is presented for laboratory research only. Products are not presented for human or animal use, diagnosis, treatment or prevention."
  },
  {
   question:"How can researchers compare available sizes?",
   answer:"Every catalog entry lists its current size options and links to a canonical product page with the corresponding product description and ordering interface."
  }
 ];
 const schema={
  "@context":"https://schema.org",
  "@graph":[
   {
    "@type":"BreadcrumbList",
    "@id":`${canonical}#breadcrumb`,
    itemListElement:[
     {"@type":"ListItem",position:1,name:"PURE",item:`${origin}/`},
     {"@type":"ListItem",position:2,name:"Research peptides",item:canonical}
    ]
   },
   {
    "@type":"CollectionPage",
    "@id":`${canonical}#page`,
    name:"Research Peptides & Compounds",
    description:"A curated catalog of research peptides and research compounds with material descriptions, size options and documentation links.",
    url:canonical,
    isPartOf:{"@id":`${origin}/#website`},
    breadcrumb:{"@id":`${canonical}#breadcrumb`},
    mainEntity:{"@id":`${canonical}#catalog`},
    inLanguage:"en"
   },
   {
    "@type":"ItemList",
    "@id":`${canonical}#catalog`,
    name:"PURE curated research catalog",
    numberOfItems:catalog.length,
    itemListOrder:"https://schema.org/ItemListOrderAscending",
    itemListElement:catalog.map((product,index)=>({
     "@type":"ListItem",
     position:index+1,
     url:`${origin}/product/${product.id}`,
     item:{
      "@type":"Product",
      "@id":`${origin}/product/${product.id}#product`,
      name:product.name,
      sku:product.code,
      category:product.category,
      description:product.description,
      image:`${origin}${product.image}`,
      url:`${origin}/product/${product.id}`,
      brand:{"@type":"Brand",name:"PURE"}
     }
    }))
   },
   {
    "@type":"FAQPage",
    "@id":`${canonical}#faq`,
    mainEntity:questions.map(item=>({
     "@type":"Question",
     name:item.question,
     acceptedAnswer:{"@type":"Answer",text:item.answer}
    }))
   }
  ]
 };

 return <main className="min-h-screen bg-white px-5 pb-20 pt-8 text-black sm:px-8 lg:px-12">
  <script type="application/ld+json" dangerouslySetInnerHTML={{__html:jsonLd(schema)}}/>
  <div className="mx-auto max-w-6xl">
   <nav aria-label="Breadcrumb" className="font-mono text-[11px] uppercase tracking-[.08em] text-black/55">
    <Link href="/">PURE</Link><span aria-hidden="true" className="px-2">/</span><span aria-current="page">Research peptides</span>
   </nav>

   <header className="max-w-3xl pb-12 pt-14">
    <p className="font-mono text-[11px] font-semibold uppercase tracking-[.12em] text-black/50">Curated research catalog</p>
    <h1 className="mt-4 text-4xl font-semibold tracking-[-.04em] sm:text-6xl">Research peptides and compounds</h1>
    <p className="mt-6 max-w-2xl text-base leading-7 text-black/65">PURE is a focused research-peptide supplier catalog. Compare {catalog.length} core compounds by material, research category and listed vial size, then open the canonical product page for documentation and current options.</p>
    <p className="mt-4 font-mono text-[11px] uppercase tracking-[.06em] text-black/45">Laboratory research only · Not for human or animal use</p>
   </header>

   <section aria-labelledby="catalog-heading">
    <div className="flex items-end justify-between border-b border-black pb-4">
     <h2 id="catalog-heading" className="font-mono text-sm font-semibold uppercase tracking-[.08em]">Core catalog</h2>
     <span className="font-mono text-xs text-black/45">{catalog.length} materials</span>
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
     {catalog.map(product=><article key={product.id} className="border-b border-black/15 py-7 sm:border-r sm:px-6 sm:first:pl-0 lg:[&:nth-child(3n)]:border-r-0 lg:[&:nth-child(3n+1)]:pl-0">
      <p className="font-mono text-[11px] uppercase tracking-[.08em] text-black/45">{product.code} · {product.category}</p>
      <h3 className="mt-3 text-2xl font-semibold tracking-[-.03em]"><Link href={`/product/${product.id}`} className="underline-offset-4 hover:underline">{product.name}</Link></h3>
      <p className="mt-3 min-h-12 text-sm leading-6 text-black/60">{product.description}</p>
      <p className="mt-5 font-mono text-[11px] uppercase tracking-[.06em] text-black/55">Sizes: {product.variants.map(variant=>variant.sizeLabel??variant.size).join(" · ")}</p>
      <Link href={`/product/${product.id}`} className="mt-5 inline-block font-mono text-xs font-semibold uppercase tracking-[.06em] underline underline-offset-4">Product details</Link>
     </article>)}
    </div>
   </section>

   <section aria-labelledby="documentation-heading" className="mt-20 grid gap-8 border-y border-black py-10 lg:grid-cols-[1fr_2fr]">
    <h2 id="documentation-heading" className="font-mono text-sm font-semibold uppercase tracking-[.08em]">Documentation path</h2>
    <div className="grid gap-5 sm:grid-cols-2">
     <Link href="/coas" className="border border-black p-6"><strong className="block text-lg">Testing library</strong><span className="mt-2 block text-sm leading-6 text-black/60">Search published supplier-report references and inspect the named sample, report and lot fields.</span></Link>
     <Link href="/research-documentation" className="border border-black p-6"><strong className="block text-lg">Research library</strong><span className="mt-2 block text-sm leading-6 text-black/60">Read source-linked guides on analytical records, terminology, measurements and traceability.</span></Link>
     <Link href="/faq" className="border border-black p-6"><strong className="block text-lg">Direct answers</strong><span className="mt-2 block text-sm leading-6 text-black/60">Open concise answers covering products, reports, shipping information and research-use limits.</span></Link>
     <Link href="/buying-in-the-united-states" className="border border-black p-6"><strong className="block text-lg">United States guide</strong><span className="mt-2 block text-sm leading-6 text-black/60">Review current US currency, destination and shipping information before ordering.</span></Link>
     <Link href="/buying-in-canada" className="border border-black p-6"><strong className="block text-lg">Canada guide</strong><span className="mt-2 block text-sm leading-6 text-black/60">Review current Canadian currency, destination and shipping information before ordering.</span></Link>
    </div>
   </section>

   <section aria-labelledby="faq-heading" className="mt-20 max-w-4xl">
    <h2 id="faq-heading" className="font-mono text-sm font-semibold uppercase tracking-[.08em]">Catalog answers</h2>
    <div className="mt-6 divide-y divide-black/15 border-y border-black/15">
     {questions.map(item=><details key={item.question} className="py-5">
      <summary className="cursor-pointer text-lg font-semibold">{item.question}</summary>
      <p className="max-w-3xl pt-4 text-sm leading-7 text-black/65">{item.answer}</p>
     </details>)}
    </div>
   </section>
  </div>
 </main>;
}
