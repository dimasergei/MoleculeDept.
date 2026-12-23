'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {JSDOM}=require('jsdom');
const {productIntro,productTitle,compoundNotes,productReportSummary}=require('../lib/product-static-content.cjs');
const confirmedAvailability=require('../config/catalog-availability-20261209.json');
const supplierReports=require('../data/supplier-coas.json').reports;
const {buildHeadSEO}=require('../seo-build.cjs');
const {site}=require('../config/site.ts');
const pricing=require('../display-pricing.js');
const {buildResearchGuides}=require('../scripts/research-guides-build.cjs');
const catalog=require('../lib/catalog.json'),manifest=require('../assets/products-pure/manifest.json');
const images=new Map(manifest.map(item=>[item.product_id+':'+item.size,item.file]));
const root=path.join(__dirname,'..');

test('every static product starts with USD prices, preserved unit inputs and a descriptive variant image',()=>{
  for(const product of catalog){
    const image=images.get(product.id+':'+product.variants[0].size);
    assert.ok(image,product.id+' has a manifest image');assert.ok(fs.existsSync(path.join(root,image)),product.id+' image exists');
    const dom=new JSDOM(productIntro(product,{image:'/'+image})),doc=dom.window.document;
    const rows=[...doc.querySelectorAll('tbody tr')];assert.equal(rows.length,product.variants.length);
    product.variants.forEach((variant,index)=>{
      assert.equal(rows[index].querySelector('th').textContent,variant.size);
      const usdCents=Math.round(variant.price*100),usdAmount=usdCents/100;
      assert.equal(rows[index].querySelector('td').textContent,new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',currencyDisplay:'narrowSymbol'}).format(usdAmount));
      assert.equal(rows[index].querySelector('[data-usd-cents]').dataset.usdCents,String(usdCents));
      assert.doesNotMatch(rows[index].querySelector('td').textContent,/CA\$|USD/);
      assert.equal(new URL(rows[index].querySelector('a').href,'https://getpurelabs.com').searchParams.get('size'),product.variants.length===1?null:variant.size);
    });
    assert.ok(doc.querySelector('img').alt.includes(product.name));assert.ok(doc.querySelector('img').alt.includes(product.variants[0].size));
    assert.equal(doc.querySelector('caption').textContent,'Catalog prices per unit');
    assert.ok(doc.querySelector('[data-product-reference]'),product.id+' reference content has a stable hydration boundary');
    const availability=doc.querySelector('[data-product-reference] [data-product-availability]');
    const confirmedSizes=confirmedAvailability.variants.filter(row=>row.product_id===product.id).map(row=>row.size);
    if(confirmedSizes.length){
      assert.ok(availability,product.id+' shows the confirmed availability inside the preserved content');
      assert.equal(availability.dataset.availabilityConfirmed,confirmedAvailability.confirmed_on);
      assert.match(availability.textContent,/^Available to order:/);
      assert.deepEqual([...availability.querySelectorAll('[data-available-size]')].map(node=>node.dataset.availableSize),confirmedSizes);
    }else{
      assert.equal(doc.querySelector('[data-product-availability], [data-available-size]'),null,product.id+' has no confirmed availability');
      assert.doesNotMatch(doc.body.textContent,/available to order:/i);
    }
    assert.equal(doc.querySelectorAll('h1').length,1);assert.ok(doc.querySelector('a[href="/shop"]'));assert.ok(doc.querySelector('a[href^="/coas?product="]'));
    assert.doesNotMatch(doc.body.textContent,/in stock|ready to ship|treats|cures/i);dom.window.close();
  }
});

test('visible availability excludes unknown products and newly added sizes',()=>{
  const product=catalog.find(item=>item.id==='bpc-157');
  const extended={...product,variants:[...product.variants,{size:'999mg',price:1}]};
  const known=new JSDOM(productIntro(extended)),unknown=new JSDOM(productIntro({...product,id:'new-research-material'}));
  try{
    const availability=known.window.document.querySelector('[data-product-availability]');
    assert.deepEqual([...availability.querySelectorAll('[data-available-size]')].map(node=>node.textContent),product.variants.map(variant=>variant.size));
    assert.doesNotMatch(availability.textContent,/999mg|same.day|pickup|ready to ship|quantity/i);
    assert.equal(unknown.window.document.querySelector('[data-product-availability]'),null);
  }finally{known.window.close();unknown.window.close();}
});

test('compact product report summaries use exact catalogue matches and original supplier evidence',()=>{
  for(const product of catalog){
    const dom=new JSDOM(productIntro(product)),doc=dom.window.document;
    try{
      const references=[...doc.querySelectorAll('[data-product-report-id]')];
      assert.ok(references.length<=2,product.id+' limits the summary to two references');
      assert.equal(new Set(references.map(node=>node.dataset.productReportId)).size,references.length);
      for(const reference of references){
        const record=supplierReports.find(report=>report.id===reference.dataset.productReportId);
        assert.ok(record);assert.equal(record.product_id,product.id);
        assert.ok(product.variants.some(variant=>variant.size===record.size));
        assert.equal(reference.dataset.productReportSize,record.size);
        for(const value of [record.lab_name,record.report_id,record.lot,record.report_client,record.report_date])if(value)assert.ok(reference.textContent.includes(value));
        if(record.verification_status==='supplier_original_inspected_lab_confirmation_unavailable')assert.match(reference.textContent,/Laboratory verification: Not independently confirmed/);
        const label=record.document_type==='images'?'Open supplier record':'Open original PDF';
        const original=[...reference.querySelectorAll('a')].find(link=>link.textContent===label);
        assert.equal(original.getAttribute('href'),record.document_type==='images'&&record.source_library_url?record.source_library_url:record.document_url);
        const library=reference.querySelector('a[href^="/coas?"]');
        const url=new URL(library.getAttribute('href'),'https://getpurelabs.com');
        assert.equal(url.searchParams.get('product'),product.id);assert.equal(url.searchParams.get('size'),record.size);
        assert.ok(reference.closest('[data-product-reference]'),'summary survives client hydration');
      }
      if(references.length)assert.match(doc.querySelector('[data-product-report-summary]').textContent,/match to the lot supplied with your order is not confirmed/);
    }finally{dom.window.close();}
  }
  const product=catalog.find(item=>item.id==='bpc-157'),source=supplierReports.find(item=>item.product_id==='bpc-157'&&item.size==='5mg');
  assert.equal(productReportSummary(product,[{...source,product_id:'other-product'},{...source,size:'999mg'},{...source,inventory_lot_linked:true},{...source,document_url:'https://untrusted.example/report.pdf'}]),'');
});

test('compound reference sections add factual depth without commerce or medical claims',()=>{
  for(const product of catalog){
    if(product.category==='supplies')continue;
    const dom=new JSDOM(productIntro(product)),doc=dom.window.document;
    const text=doc.body.textContent;
    assert.ok(doc.querySelector('h2#identity-and-characterization, h2'),product.id+' keeps section headings');
    assert.ok(text.split(/\s+/).length>250,product.id+' reference copy exceeds 250 words');
    assert.match(doc.querySelector('h2 + p, h1 + p').textContent||'',/./);
    assert.ok(doc.querySelectorAll('details').length>=3,product.id+' has at least three FAQ details');
    assert.equal([...doc.querySelectorAll('p')].filter(p=>p.textContent===compoundNotes[product.id].identity).length,1);
    const additional = {
      'ghk-cu':['ghk-cu-copper-complex-identity'],
      'tb-500':['tb-500-and-thymosin-naming','bpc-157-vs-tb-500'],
      'bpc-157':['bpc-157-vs-tb-500'],
      glow:['glow-vs-klow'], klow:['glow-vs-klow'],
      tirzepatide:['tirzepatide-vs-retatrutide'], retatrutide:['tirzepatide-vs-retatrutide']
    };
    const expected=['reading-a-coa','supplier-checklist',...(additional[product.id]||[])].sort();
    assert.deepEqual([...doc.querySelectorAll('a[href^="/research-documentation/"]')].map(a=>a.getAttribute('href').split('/').pop()).sort(),expected,product.id);
    assert.doesNotMatch(text,/treats|cures|heals|clinically proven|FDA approved|weight loss miracle|anti-aging cure/i);
    dom.window.close();
  }
  for(const [id,note] of Object.entries(compoundNotes)){
    const product=catalog.find(p=>p.id===id);
    assert.ok(product,'compound note references a catalog product: '+id);
    for(const related of note.related||[]){
      assert.ok(catalog.find(p=>p.id===related),'related link target exists: '+related);
    }
  }
});

test('product titles distinguish peptides, nonpeptide compounds and laboratory supplies',()=>{
  const title=id=>productTitle(catalog.find(product=>product.id===id));
  assert.equal(title('bpc-157'),'BPC-157 Peptide for Research, 5 mg & 10 mg | PURE');
  assert.equal(title('ghk-cu'),'GHK-Cu Peptide for Research, 50 mg & 100 mg | PURE');
  assert.equal(title('tirzepatide'),'Tirzepatide Peptide for Research | PURE');
  for(const id of ['nad','5-amino-1mq','b-12','bac-3','bac-10'])assert.doesNotMatch(title(id),/peptide/i);
  assert.match(title('bac-3'),/3 mL Laboratory Supply/);assert.match(title('bac-10'),/10 mL Laboratory Supply/);
});

test('comparison links survive product rendering and repeated publication only on the paired products', t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pure-comparison-links-'));
  t.after(() => fs.rmSync(out, {recursive: true, force: true}));
  const directory = path.join(out, 'product');
  fs.mkdirSync(directory);
  const pairs = {
    'bpc-157-vs-tb-500': ['bpc-157', 'tb-500'],
    'glow-vs-klow': ['glow', 'klow'],
    'tirzepatide-vs-retatrutide': ['tirzepatide', 'retatrutide']
  };
  const expected = new Map(Object.entries(pairs).flatMap(([slug, ids]) => ids.map(id => [id, '/research-documentation/' + slug])));
  const shell = '<!doctype html><html><body><main id="ap-main">Product detail</main><footer>Footer</footer></body></html>';
  for (const product of catalog) fs.writeFileSync(path.join(directory, product.id + '.html'), shell);
  fs.writeFileSync(path.join(out, 'checkout.html'), shell);
  buildResearchGuides(out, site);
  const first = catalog.map(product => fs.readFileSync(path.join(directory, product.id + '.html'), 'utf8'));
  buildResearchGuides(out, site);
  for (const [index, product] of catalog.entries()) {
    const html = fs.readFileSync(path.join(directory, product.id + '.html'), 'utf8');
    assert.equal(html, first[index], 'rebuilding ' + product.id + ' must be idempotent');
    if (!expected.has(product.id)) {
      assert.equal(html, shell, 'preserve unrelated product ' + product.id);
      continue;
    }
    const dom = new JSDOM(html);
    const doc = dom.window.document;
    const root = doc.getElementById('ap-main');
    const nav = root.nextElementSibling;
    assert.equal(nav.getAttribute('aria-label'), 'Research comparisons', product.id);
    assert.equal(doc.querySelectorAll('a').length, 1);
    const link = nav.querySelector('a');
    assert.equal(link.getAttribute('href'), expected.get(product.id));
    const guide = new JSDOM(fs.readFileSync(path.join(out, expected.get(product.id).slice(1) + '.html'), 'utf8'));
    assert.equal(link.textContent, guide.window.document.querySelector('h1').textContent);
    assert.match(guide.window.document.querySelector('footer').textContent, /materials named in each source/);
    root.innerHTML = '<section>Selected size</section>';
    assert.ok(link.isConnected, 'replacing product details preserves the guide link');
    dom.window.close();
    guide.window.close();
  }
  assert.equal(fs.readFileSync(path.join(out, 'checkout.html'), 'utf8'), shell);
  assert.ok([...expected.keys()].every(id => catalog.some(product => product.id === id)));
});

test('published product metadata matches visible static prices and remains the title after client rendering',async t=>{
  const out=fs.mkdtempSync(path.join(os.tmpdir(),'pure-product-seo-'));t.after(()=>fs.rmSync(out,{recursive:true,force:true}));
  fs.mkdirSync(path.join(out,'assets'),{recursive:true});fs.mkdirSync(path.join(out,'product'),{recursive:true});
  for(const name of ['pure-packaging-studio.webp','pure-link-preview.jpeg'])fs.copyFileSync(path.join(root,'assets',name),path.join(out,'assets',name));
  const product=catalog.find(item=>item.id==='bpc-157');
  for(const variant of product.variants){
    const image=images.get(product.id+':'+variant.size),target=path.join(out,image);
    fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(root,image),target);
  }
  fs.writeFileSync(path.join(out,'product/bpc-157.html'),'<!doctype html><html><head><title>Initial title</title></head><body><main>'+productIntro(product)+'</main></body></html>');
  await buildHeadSEO(out,site);
  const dom=new JSDOM(fs.readFileSync(path.join(out,'product/bpc-157.html'),'utf8'),{url:site.origin+'/product/bpc-157?size=10mg'}),doc=dom.window.document;t.after(()=>dom.window.close());
  assert.equal(doc.title,productTitle(product,site.name));assert.equal(doc.querySelector('meta[property="og:title"]').content,doc.title);
  assert.equal(doc.querySelector('link[rel=canonical]').href,site.origin+'/product/bpc-157');
  const graph=JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent)['@graph'],schema=graph.find(item=>item['@type']==='ProductGroup');
  const offers=schema.hasVariant.map(item=>item.offers);
  assert.deepEqual(schema.variesBy,['https://schema.org/size']);
  assert.equal(new Set(schema.hasVariant.map(item=>item.sku)).size,product.variants.length);
  assert.deepEqual(schema.hasVariant.map(item=>item.size),product.variants.map(item=>item.size));
  assert.deepEqual(schema.hasVariant.map(item=>item.image),product.variants.map(item=>site.origin+'/'+images.get(product.id+':'+item.size)));
  assert.deepEqual(offers.map(item=>Number(item.price)),product.variants.map(item=>item.price));
  assert.ok(offers.every(item=>item.priceCurrency==='USD'));
  assert.ok(offers.every(item=>item.availability==='https://schema.org/InStock'));
  const visiblePrices=[...doc.querySelectorAll('tbody td')].map(node=>Number(node.textContent.replace(/[^\d.]/g,'')));
  assert.deepEqual(offers.map(item=>Number(item.price)),visiblePrices);
  assert.equal(doc.querySelector('[data-pure-offer-source-usd]'),null);
  assert.equal(doc.querySelector('script[src="/product-schema.js"]'),null);
  const expectedTitle=doc.title,detail=require('../reference-ui-functions.cjs').store.detail;
  const rendered=vm.runInNewContext('('+detail.toString()+')('+JSON.stringify(product.id)+')',{product:()=>product,selections:{},URLSearchParams,location:{search:'?size=10mg'},document:doc,catalog:[product],shippingGoal:require('../lib/public-shipping-goal.cjs').shippingGoalMarkup,esc:value=>String(value),image:()=>'/image.svg',priceMarkup:value=>String(value)});
  assert.match(rendered,/10mg/);assert.equal(doc.title,expectedTitle);
  assert.match(rendered,/USD<\/span>.*?\$100/);
});
