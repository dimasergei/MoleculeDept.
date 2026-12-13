import Link from "next/link";
import {products} from "@/lib/products";

const origin="https://getpurelabs.com";
const compounds=products.filter(product=>product.group==="Products");
const jsonLd=(value:unknown)=>JSON.stringify(value).replace(/</g,"\\u003c");

type Props={
 country:string;
 countryCode:"US"|"CA";
 locale:"en-US"|"en-CA";
 path:"/buying-in-the-united-states"|"/buying-in-canada";
 alternatePath:"/buying-in-the-united-states"|"/buying-in-canada";
 alternateLabel:string;
 currencyLabel:"USD"|"CAD";
};

export default function MarketGuide({country,countryCode,locale,path,alternatePath,alternateLabel,currencyLabel}:Props){
 const canonical=origin+path;
 const questions=[
  {
   question:`How many research compounds does PURE list for ${country}?`,
   answer:`PURE's current curated storefront contains ${compounds.length} core research compounds. The same canonical product pages are used across markets so product names, listed sizes and documentation links remain consistent.`
  },
  {
   question:`Which currency should ${countryCode==='US'?'US':'Canadian'} researchers review?`,
   answer:`Review the ${currencyLabel} presentation shown for your market and the final currency displayed in checkout. The confirmed checkout quote controls the merchandise, delivery, tax and payable totals.`
  },
  {
   question:"Does a supplier report prove the fulfilled inventory lot?",
   answer:"No. A supplier report describes its named submitted sample. Treat the fulfilled inventory lot as matched only when the product, size and lot identifiers are explicitly connected."
  },
  {
   question:`How are delivery options for ${country} confirmed?`,
   answer:"Enter the complete destination during checkout and review the service actually returned for that address and basket. A catalog page alone does not promise a carrier, rate or delivery date."
  },
  {
   question:"Are PURE research compounds offered for human use?",
   answer:"No. PURE presents the catalog for laboratory research only, not for human or animal use, diagnosis, treatment or prevention."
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
     {"@type":"ListItem",position:2,name:`${country} research guide`,item:canonical}
    ]
   },
   {
    "@type":"CollectionPage",
    "@id":`${canonical}#page`,
    name:`Research peptides in ${country}`,
    description:`A market guide to PURE's curated research-peptide catalog, documentation, currency and destination information for ${country}.`,
    url:canonical,
    isPartOf:{"@id":`${origin}/#website`},
    breadcrumb:{"@id":`${canonical}#breadcrumb`},
    mainEntity:{"@id":`${canonical}#catalog`},
    inLanguage:locale
   },
   {
    "@type":"ItemList",
    "@id":`${canonical}#catalog`,
    name:`PURE research compounds for ${country}`,
    numberOfItems:compounds.length,
    itemListOrder:"https://schema.org/ItemListOrderAscending",
    itemListElement:compounds.map((product,index)=>({
     "@type":"ListItem",
     position:index+1,
     name:product.name,
     url:`${origin}/product/${product.id}`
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
    <Link href="/">PURE</Link><span aria-hidden="true" className="px-2">/</span><span aria-current="page">{country}</span>
   </nav>

   <header className="max-w-4xl pb-14 pt-14">
    <p className="font-mono text-[11px] font-semibold uppercase tracking-[.12em] text-black/50">{countryCode} research ordering guide</p>
    <h1 className="mt-4 text-4xl font-semibold tracking-[-.04em] sm:text-6xl">Research peptides in {country}</h1>
    <p className="mt-6 max-w-3xl text-base leading-7 text-black/65">PURE publishes a focused catalog of {compounds.length} research compounds and eight laboratory supplies. Compare current materials and listed sizes, inspect the documentation path, then confirm the currency and delivery service returned for your {countryCode==='US'?'US':'Canadian'} destination.</p>
    <div className="mt-7 flex flex-wrap gap-x-6 gap-y-3 font-mono text-[11px] font-semibold uppercase tracking-[.06em]">
     <Link href="/shop/research-peptides" className="underline underline-offset-4">Browse the curated catalog</Link>
     <Link href={alternatePath} className="underline underline-offset-4">{alternateLabel}</Link>
    </div>
    <p className="mt-6 font-mono text-[11px] uppercase tracking-[.06em] text-black/45">Laboratory research only · Not for human or animal use</p>
   </header>

   <section aria-labelledby="market-checklist" className="border-y border-black py-10">
    <h2 id="market-checklist" className="font-mono text-sm font-semibold uppercase tracking-[.08em]">What to verify before checkout</h2>
    <div className="mt-8 grid gap-8 md:grid-cols-2 lg:grid-cols-4">
     <article><p className="font-mono text-xs text-black/40">01</p><h3 className="mt-3 text-xl font-semibold">Material and size</h3><p className="mt-3 text-sm leading-6 text-black/60">Open the canonical product page and match the compound name and listed vial size to the research record you intend to maintain.</p></article>
     <article><p className="font-mono text-xs text-black/40">02</p><h3 className="mt-3 text-xl font-semibold">Documentation scope</h3><p className="mt-3 text-sm leading-6 text-black/60">Read the named sample, laboratory, report and lot fields. Do not infer inventory-lot traceability where the connection is absent.</p></article>
     <article><p className="font-mono text-xs text-black/40">03</p><h3 className="mt-3 text-xl font-semibold">{currencyLabel} quote</h3><p className="mt-3 text-sm leading-6 text-black/60">Confirm the market currency, merchandise subtotal, delivery, taxes and final payable total shown in the current checkout quote.</p></article>
     <article><p className="font-mono text-xs text-black/40">04</p><h3 className="mt-3 text-xl font-semibold">Destination service</h3><p className="mt-3 text-sm leading-6 text-black/60">Use the complete receiving address and rely on the carrier service returned for that destination and basket, not a generic page estimate.</p></article>
    </div>
   </section>

   <section aria-labelledby="market-catalog" className="mt-18 pt-16">
    <div className="flex items-end justify-between border-b border-black pb-4">
     <h2 id="market-catalog" className="font-mono text-sm font-semibold uppercase tracking-[.08em]">Current compound index</h2>
     <span className="font-mono text-xs text-black/45">{compounds.length} materials</span>
    </div>
    <div className="grid sm:grid-cols-2 lg:grid-cols-3">
     {compounds.map(product=><Link key={product.id} href={`/product/${product.id}`} className="border-b border-black/15 py-6 sm:border-r sm:px-6 sm:first:pl-0 lg:[&:nth-child(3n)]:border-r-0 lg:[&:nth-child(3n+1)]:pl-0">
      <span className="font-mono text-[11px] uppercase tracking-[.07em] text-black/45">{product.code} · {product.category}</span>
      <strong className="mt-3 block text-xl">{product.name}</strong>
      <span className="mt-3 block text-sm leading-6 text-black/60">{product.variants.map(variant=>variant.sizeLabel??variant.size).join(" · ")}</span>
     </Link>)}
    </div>
   </section>

   <section aria-labelledby="market-docs" className="mt-20 grid gap-8 border-y border-black py-10 lg:grid-cols-[1fr_2fr]">
    <h2 id="market-docs" className="font-mono text-sm font-semibold uppercase tracking-[.08em]">Primary supporting pages</h2>
    <div className="grid gap-5 sm:grid-cols-2">
     <Link href="/coas" className="border border-black p-6"><strong className="block text-lg">Testing library</strong><span className="mt-2 block text-sm leading-6 text-black/60">Search supplier-report references by product, size and laboratory.</span></Link>
     <Link href="/research-documentation" className="border border-black p-6"><strong className="block text-lg">Research library</strong><span className="mt-2 block text-sm leading-6 text-black/60">Read source-linked guidance on report interpretation and traceability.</span></Link>
     <Link href="/shipping-policy" className="border border-black p-6"><strong className="block text-lg">Shipping information</strong><span className="mt-2 block text-sm leading-6 text-black/60">Review the current destination, service, tracking and receiving terms.</span></Link>
     <Link href="/customer-care" className="border border-black p-6"><strong className="block text-lg">Customer care</strong><span className="mt-2 block text-sm leading-6 text-black/60">Ask a factual question about the current catalog or an existing order.</span></Link>
    </div>
   </section>

   <section aria-labelledby="market-faq" className="mt-20 max-w-4xl">
    <h2 id="market-faq" className="font-mono text-sm font-semibold uppercase tracking-[.08em]">{country} research-ordering answers</h2>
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
