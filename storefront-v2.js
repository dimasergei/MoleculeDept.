/* Unified PURE storefront. */
(() => {
 'use strict';
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function homeVialOutline(){
  return '<svg class="ap-vial-clip" width="0" height="0" aria-hidden="true"><defs><clipPath id="ap-vial-outline" clipPathUnits="objectBoundingBox"><path d="M .296 .127 C .296 .094 .409 .079 .499 .079 C .592 .079 .705 .095 .705 .128 L .705 .168 Q .705 .179 .691 .186 L .691 .239 Q .691 .259 .648 .267 L .648 .311 C .696 .328 .713 .342 .720 .372 L .725 .379 L .727 .824 Q .727 .879 .681 .880 L .319 .880 Q .273 .879 .272 .827 L .277 .379 L .283 .373 C .289 .343 .307 .327 .355 .312 L .355 .268 Q .310 .260 .310 .238 L .310 .187 Q .296 .180 .296 .168 Z"/></clipPath></defs></svg>';
 }
 function shippingGoal(){
  if(typeof document==='undefined')return require('./lib/public-shipping-goal.cjs').shippingGoalMarkup();
  const published=document.querySelector('.pure-shipping-slide [data-shipping-goal]');
  if(published)return published.innerHTML;
  const locale=window.AltaLocale;
  if(locale?.currencyCode)return locale.currencyCode()+' <span data-cad-cents="15000" data-shipping-usd-cents="10000" data-price-trim-whole="true">'+(locale.effectiveCurrency==='CAD'?'$150':'$100')+'</span>';
  return '';
 }
 function homeHighlights(reviewSummary){
  const check='<svg class="nl-trust-check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>';
  const goal=shippingGoal();
  const highlights=[
   '<strong title="Applies to qualifying shipments to the U.S. and Canada after discounts">'+(goal?'Free shipping '+goal+'+':'<a href="/shipping-policy">Free shipping details</a>')+'</strong>',
   '<a href="/coas?product=5-amino-1mq&amp;size=50mg" aria-label="99%+ Purity on the linked supplier sample" title="See the purity result for the tested 5-Amino-1MQ sample">99%+<br> Purity</a>',
   '<a href="/coas">Verified Lab Testing</a>'
  ];
  const rating=reviewSummary?'<p class="nl-trust-rating">Storewide · '+reviewSummary.rating.toFixed(1)+'/5 · '+reviewSummary.count+' '+(reviewSummary.count===1?'review':'reviews')+'<small>Review credit offered</small></p>':'';
  return '<div class="nl-trust" aria-label="PURE product and delivery highlights">'+highlights.map(label=>'<div>'+check+'<span>'+label+'</span></div>').join('')+rating+'</div>';
 }
 // Shared by the build and the storefront so the first paint matches the interactive page.
 function renderHomeHero(catalog, image, reviewSummary = null) {
  const ids = ['nad', 'retatrutide', 'bpc-157', 'ghk-cu', 'tirzepatide'];
  const vials = ids.map((id, index) => {
   const product = catalog.find(item => item.id === id);
   const size = product?.variants[0]?.size;
   if (!size) return '';
   const priority = index === 2 ? ' fetchpriority="high"' : '';
   return `<a class="nl-vial nl-vial-${index}" href="/product/${id}"><img src="${esc(image(product, size))}" alt="${esc(product.name + ' ' + size)}" width="1081" height="1455"${priority}></a>`;
  }).join('');
  return `<section class="nl-hero" data-pure-home-hero aria-labelledby="pure-home-heading">
   <div class="ap-container nl-hero-inner">
    <div class="nl-hero-copy"><h1 id="pure-home-heading">CUTTING EDGE<br><em>PURITY</em></h1>
     <p class="nl-hero-description">Research compounds, product documentation, and straightforward ordering for laboratories and research teams.</p>
     <div class="ap-actions"><a class="ap-button nl-primary" href="/shop">SHOP NOW</a></div>
    </div>
    <div class="nl-vial-stage" aria-label="Featured PURE products">${homeVialOutline()}${vials}<span class="nl-stage-word" aria-hidden="true">PURE</span></div>
    ${homeHighlights(reviewSummary)}
   </div>
  </section><section class="ap-container pure-home-canada" aria-labelledby="pure-home-canada-title">
   <h2 id="pure-home-canada-title">Research peptides from Waterloo, Ontario.</h2>
   <p>Compare <a href="/product/bpc-157">BPC-157</a>, <a href="/product/tb-500">TB-500</a>, <a href="/product/tirzepatide">tirzepatide</a> and the full <a href="/shop">research catalog</a> by vial size and price. Review the <a href="/coas">testing records</a> and request documentation for the lot assigned to your order.</p>
   <p>Enter your shipping address at checkout to see available carrier services and rates.</p>
   <nav aria-label="Ordering from PURE"><a href="/volume-pricing">Volume Pricing</a><a href="/buying-in-the-united-states">US buying guide</a><a href="/buying-in-canada">Canadian buying guide</a><a href="/shipping-policy">Shipping policy</a><a href="/research-documentation">Documentation guides</a><a href="/about">About PURE</a></nav>
  </section>`;
 }
 function renderShopShell(cards = '', options = {}) {
  const {query = '', sort = 'popular', group = 'All', prerendered = false, more = true} = options;
  const shopGroups = ['All', 'Peptides', 'Mist Applicators', 'Supplies'];
  return `<div class="pure-shop-page"${prerendered?' data-pure-shop-static':''}>
   <section class="pure-shop-hero"><div class="ap-container pure-shop-hero-inner">
    <span class="pure-shop-kicker">PURE / THE COLLECTION</span>
    <h1><span data-pure-collection-title>Research Materials Catalog</span><span class="pure-shop-period">.</span></h1>
    <p data-pure-collection-intro>Exact strengths. Clear prices. One place.</p>
    <span class="pure-shop-watermark" aria-hidden="true">PURE</span>
   </div></section>
   <section class="ap-container nl-shop">
    <header class="nl-shop-header"><span class="pure-shop-section-label">CURATED RESEARCH CATALOG</span><h2>Find your next compound.</h2><p>Browse research compounds and laboratory supplies by strength.</p><p class="nl-shop-context">Compare <a href="/collections/peptide-blends">research peptide blends</a>, review <a href="/coas">testing reports</a>, or check <a href="/shipping-policy">shipping options</a>.</p></header>
    <div class="ap-toolbar nl-shop-controls"><label class="nl-shop-search"><span class="ap-sr">Search products</span><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.8" cy="10.8" r="6.7"></circle><path d="m16 16 5 5"></path></svg><input id="ap-catalog-query" type="search" placeholder="Search products" value="${esc(query)}" maxlength="120"></label><div class="nl-shop-sort"><label class="nl-shop-sort-label" for="ap-catalog-sort">Sort by:</label><select id="ap-catalog-sort"><option value="popular" ${sort==='popular'?'selected':''}>Catalog order</option><option value="low" ${sort==='low'?'selected':''}>Price: Low to High</option><option value="high" ${sort==='high'?'selected':''}>Price: High to Low</option><option value="name" ${sort==='name'?'selected':''}>Name: A–Z</option></select></div></div>
    <div class="nl-filter-pills" role="group" aria-label="Product categories">${shopGroups.map(g=>`<button type="button" data-filter-group="${esc(g)}" aria-pressed="${group===g}">${esc(g==='Mist Applicators'?'Sprays':g)}</button>`).join('')}</div>
    <div class="ap-grid" id="ap-catalog-grid">${cards}</div>
    <button class="ap-button ap-button-secondary ap-load-more" id="ap-load-more" data-action="more"${more?'':' hidden'}>Show all products</button>
   </section>
  </div>`;
 }
 // One card frame for rendered HTML, filtered search results and legacy cart surfaces.
 function renderProductCard(p, v, {image, price, group, groupUrl, href, controls='', badge='', heading='h3', priority=false, integrated=false, extraClass=''}) {
  const url=href || (typeof window!=='undefined' && window.AltaLocale?.effectiveCurrency==='CAD'?'/ca':'')+'/product/'+encodeURIComponent(p.id)+'?size='+encodeURIComponent(v.size);
  const summary=url.split('#')[0]+'#reviews';
  group ||= p.category === 'supplies' ? 'Laboratory supplies' : p.premixed_blend ? 'Research blend' : 'Research compound';
  const label=groupUrl ? '<a class="product-type" href="'+esc(groupUrl)+'">'+esc(group)+'</a>' : '<span class="product-type">'+esc(group)+'</span>';
  const level=heading==='h2'?'h2':'h3';
  return `<article class="product-card shop-card pure-item-card ${esc(extraClass)}" data-product="${esc(p.id)}" ${integrated?'data-shop-card="'+esc(p.id)+'"':''}>
   <a class="product-image ap-product-image" href="${esc(url)}" tabindex="-1" aria-hidden="true">${badge}<img src="${esc(image)}" alt="${esc(p.name+' '+v.size+' product label')}" width="1081" height="1455" ${priority?'loading="eager" fetchpriority="high"':'loading="lazy"'} decoding="async"></a>
   <div class="product-body nl-featured-meta">${label}<${level}><a href="${esc(url)}">${esc(p.name)}</a></${level}>
   <a class="pure-review-summary" data-product-rating="${esc(p.id)}" href="${esc(summary)}">Product reviews</a>
   <p class="card-desc">${esc(p.blurb)}</p><div class="card-controls"><div class="ap-card-price-line"><strong class="card-money nl-featured-price">${price}</strong></div>${controls}</div></div></article>`;
 }
 function nativeCardAction(p,v,label) {
  const choose=p.variants.length>1;
  const disabled=p.variants.every(x=>x.stock_status && x.stock_status!=='in_stock');
  const url=(typeof window!=='undefined' && window.AltaLocale?.effectiveCurrency==='CAD'?'/ca':'')+'/product/'+encodeURIComponent(p.id)+'?size='+encodeURIComponent(v.size);
  return `<div class="ap-catalog-actions"><a class="ap-button ap-button-secondary ap-catalog-view" href="${url}" aria-label="${esc('View more · '+p.name)}">View More</a>
   <button type="button" class="ap-button ap-catalog-action" ${disabled?'disabled':''} data-action="${choose?'catalog-options':'add'}" data-id="${esc(p.id)}" ${choose?'aria-haspopup="dialog"':`data-size="${esc(v.size)}" data-open-cart`} aria-label="${esc(label+' · '+p.name)}">${esc(label)}</button></div>`;
 }
 function renderShopCatalog(catalog, image, priceMarkup) {
  const cards = catalog.map((p,index) => {
   const v=p.variants[0];
   return renderProductCard(p,v,{image:image(p,v.size),price:priceMarkup(v.price,{trimWhole:true}),
    priority:index===0,controls:nativeCardAction(p,v,'Add to cart'),extraClass:'ap-product-card nl-product nl-featured-product'});
  }).join('');
  return renderShopShell(cards,{prerendered:true,more:false});
 }
 if (typeof module === 'object' && module.exports && typeof document === 'undefined') {
  module.exports = {renderHomeHero,renderShopCatalog,renderProductCard};
  return;
 }
 const catalog=typeof CATALOG==='undefined'?[]:CATALOG;
 const groups=typeof GROUPS==='undefined'?['All']:GROUPS;
 const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>Array.from(r.querySelectorAll(s));
 const age=$('#ap-age-dialog');
 const minimumAge=window.PureSite?.minimumAge??21;
 const welcomeCookie='pure_age='+minimumAge+'-v1';
 let welcomeReady=false,welcomeConfirmed=false;
 function saveWelcome(){
  document.cookie=welcomeCookie+'; Max-Age=2592000; Path=/; SameSite=Lax'+(location.protocol==='https:'?'; Secure':'');
  try{localStorage.removeItem('ap-age-verified');}catch{}
 }
 function closeWelcome(){
  age.close();
  $('[data-pure-home-hero] .nl-primary')?.focus({preventScroll:true});
 }
 const dictionary={
  en:{shop:'Products',categories:'Categories',bulk:'Bulk Orders',coas:'Testing',about:'About',contact:'Contact Us',moreNav:'More',partnerNav:'Partner Program',trackNav:'Track Order',rewardsNav:'Rewards & Credit',searchHint:'Search compounds, sizes, and more',heroA:'CUTTING EDGE',heroB:'PURITY',heroText:'Research compounds, product documentation, and straightforward ordering for laboratories and research teams.',explore:'Explore the catalog',collection:'Featured Compounds',catalogTitle:'Find your next compound.',catalogText:'Compare exact sizes and per-unit prices, then add your selections to your cart.',viewAll:'View all compounds',perUnit:'per unit',add:'Add to cart',saved:'Saved',save:'Save product',compare:'Compare',search:'Search compounds',sortName:'Name: A–Z',sortLow:'Price: low to high',sortHigh:'Price: high to low',loadMore:'Show more compounds',noResults:'No matching compounds.',clear:'Clear filters',cart:'Your cart',cartEmpty:'Your cart is waiting for its first compound.',subtotal:'Subtotal',checkoutPaused:'Instant card checkout is not connected. Reviewed invoices are available.',checkoutNote:'Request an invoice for manual fulfillment. Pay only after the final amount and business receiving method are confirmed.',continueShop:'Continue exploring',export:'Export list',remove:'Remove',documentation:'Documentation',delivery:'Shipping & delivery',overview:'Overview',selectedSize:'Selected size',categoryTitle:'Explore by research area.',workspaceTitle:'Built around the way you research.',qualityTitle:'The details matter. Start with the documentation.',faqTitle:'A little clarity goes a long way.',updatesTitle:'Stay in the research loop.',updatesText:'Request product, catalog, and program updates from the PURE team.',updatesButton:'Request updates',requestSent:'Your request was received by our email service.',unavailable:'That information is not available yet.',added:'Added to your cart',compareLimit:'Choose up to four compounds to compare.',bulkCard:'More units. Less busywork.',bulkLead:'Build a quantity matrix across exact product variants and check out in one order.',quote:'Build Order'},
  fr:{shop:'Produits',moreNav:'Plus',partnerNav:'Partenaires',trackNav:'Suivre une commande',rewardsNav:'Points et crédit',categories:'Catégories',bulk:'Commandes en volume',coas:'Testing',about:'À propos',contact:'Contact',searchHint:'Rechercher un composé, un format…',heroA:'Votre recherche.',heroB:'Tout est connecté.',heroText:'Explorez les composés de recherche, préparez votre prochain projet et rassemblez les détails dans votre espace PURE.',explore:'Explorer le catalogue',collection:'Explorer la collection.',catalogTitle:'Trouvez votre prochain composé.',catalogText:'Comparez les formats et les prix unitaires. Enregistrez ou ajoutez vos sélections à une liste de recherche.',viewAll:'Voir tous les composés',perUnit:'par unité',add:'Ajouter au panier',saved:'Enregistré',save:'Enregistrer',compare:'Comparer',search:'Rechercher des composés',sortName:'Nom : A–Z',sortLow:'Prix croissant',sortHigh:'Prix décroissant',loadMore:'Afficher plus de composés',noResults:'Aucun composé correspondant.',clear:'Effacer les filtres',cart:'Votre panier',cartEmpty:'Votre panier attend son premier composé.',subtotal:'Sous-total',checkoutPaused:'Le paiement instantané par carte est indisponible. Demandez une facture.',checkoutNote:'Préparez et enregistrez votre panier. Aucun paiement ne sera effectué.',continueShop:'Continuer à explorer',export:'Exporter la liste',remove:'Retirer',documentation:'Documentation',delivery:'Expédition et livraison',overview:'Présentation',selectedSize:'Format sélectionné',categoryTitle:'Explorer par domaine de recherche.',workspaceTitle:'Conçu pour votre recherche.',qualityTitle:'Les détails comptent. Commencez par la documentation.',faqTitle:'Des réponses à vos questions.',updatesTitle:'Restez informé.',updatesText:'Demandez les nouvelles du catalogue et des programmes PURE.',updatesButton:'Demander les nouvelles',requestSent:'Votre demande a été reçue par notre service de messagerie.',unavailable:'Ces informations ne sont pas encore disponibles.',added:'Ajouté au panier',compareLimit:'Choisissez jusqu’à quatre composés.',bulkCard:'Plus d’unités. Moins de saisie.',bulkLead:'Préparez les quantités par format et envoyez une demande de devis.',quote:'Créer une demande'},
  es:{shop:'Productos',moreNav:'Más',partnerNav:'Programa de socios',trackNav:'Seguir pedido',rewardsNav:'Puntos y crédito',categories:'Categorías',bulk:'Pedidos al por mayor',coas:'Testing',about:'Acerca de',contact:'Contacto',searchHint:'Buscar compuestos, tamaños y más',heroA:'Su investigación.',heroB:'Todo conectado.',heroText:'Explore compuestos, prepare su próximo proyecto y mantenga los detalles juntos en su espacio PURE.',explore:'Explorar el catálogo',collection:'Explore la colección.',catalogTitle:'Encuentre su próximo compuesto.',catalogText:'Compare tamaños y precios por unidad. Guarde, compare o añada selecciones a su lista de investigación.',viewAll:'Ver todos los compuestos',perUnit:'por unidad',add:'Añadir al carrito',saved:'Guardado',save:'Guardar',compare:'Comparar',search:'Buscar compuestos',sortName:'Nombre: A–Z',sortLow:'Precio: menor a mayor',sortHigh:'Precio: mayor a menor',loadMore:'Mostrar más compuestos',noResults:'No se encontraron compuestos.',clear:'Borrar filtros',cart:'Su carrito',cartEmpty:'Su carrito espera su primer compuesto.',subtotal:'Subtotal',checkoutPaused:'El pago instantáneo con tarjeta no está conectado. Solicite una factura.',checkoutNote:'Puede preparar y guardar su carrito. No se realizará ningún pago.',continueShop:'Seguir explorando',export:'Exportar lista',remove:'Quitar',documentation:'Documentación',delivery:'Envío y entrega',overview:'Descripción',selectedSize:'Tamaño seleccionado',categoryTitle:'Explorar por área de investigación.',workspaceTitle:'Diseñado para su investigación.',qualityTitle:'Los detalles importan. Empiece por la documentación.',faqTitle:'Respuestas para seguir adelante.',updatesTitle:'Manténgase al día.',updatesText:'Solicite novedades de productos, catálogo y programas PURE.',updatesButton:'Solicitar novedades',requestSent:'Nuestro servicio de correo ha recibido su solicitud.',unavailable:'Esta información aún no está disponible.',added:'Añadido al carrito',compareLimit:'Seleccione hasta cuatro compuestos.',bulkCard:'Más unidades. Menos trabajo.',bulkLead:'Prepare cantidades por variante y envíe una solicitud de presupuesto.',quote:'Crear solicitud'}
 };
 const t=(key,fallback)=>dictionary[window.AltaLocale?.language||'en']?.[key]??window.AltaLocale?.t(key,fallback??dictionary.en[key]??key)??fallback??dictionary.en[key]??key;
 const money=value=>window.AltaLocale?.formatMoney(Number(value)||0)??window.PureDisplayPricing?.formatUsdCents(Math.round((Number(value)||0)*100))??'—';
 const priceMarkup=(value,options={})=>{const amount=Number(value)||0,cents=Math.round(amount*100);return window.AltaLocale?.price?window.AltaLocale.price(cents,options):esc(window.PureDisplayPricing?.formatUsdCents(cents,options)??'—');};
 // Quote bulk displays in the payment currency: round the unit before multiplying.
 const bulkCurrency=()=>window.AltaLocale?.effectiveCurrency||window.PureDisplayPricing?.defaultCurrency||'USD';
 function bulkAmounts(price,qty,units=qty){
  const usdCents=Math.round(Number(price)*100),currency=bulkCurrency();
  const unitCents=window.AltaLocale?.convertUsdCents?window.AltaLocale.convertUsdCents(usdCents):currency==='CAD'?window.PureDisplayPricing.cadCents(usdCents):usdCents;
  const grossCents=unitCents*qty,discountCents=window.PureQuantityPricing?.bulkDiscountCents(grossCents,units)||0;
  return {unitCents,grossCents,discountCents,netCents:grossCents-discountCents};
 }
 function bulkMoney(cents,{divisor=1}={}){
  const currency=bulkCurrency();
  const value=new Intl.NumberFormat(currency==='CAD'?'en-CA':'en-US',{style:'currency',currency,currencyDisplay:'narrowSymbol'}).format(cents/divisor/100);
  return '<span class="pure-price pure-bulk-price" data-bulk-cents="'+cents+'" data-bulk-currency="'+currency+'" data-bulk-divisor="'+divisor+'"><span class="pure-price-value">'+esc(value)+'</span></span>';
 }

 const memory=new Map();
 const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key)||'null')??fallback;}catch{return memory.get(key)??fallback;}};
 const write=(key,value)=>{memory.set(key,value);try{localStorage.setItem(key,JSON.stringify(value));return true;}catch{return false;}};
 const product=id=>catalog.find(p=>p.id===id);
 const searchText=p=>[p.name,p.group,...p.variants.map(v=>v.size)].filter(Boolean).join(' ').toLowerCase();
 const image=(p,size)=>{const v=p?.variants.find(v=>v.size===size)||p?.variants[0];const raw=typeof PRODUCT_IMAGES!=='undefined'?PRODUCT_IMAGES[p?.id]?.[v?.size]:null;const fallback=typeof PRODUCT_IMAGE_FALLBACKS!=='undefined'?PRODUCT_IMAGE_FALLBACKS[p?.id]:null;const src=raw||fallback||'/assets/research-vials-pure.webp';return src.startsWith('https://')||src.startsWith('/')?src:'/'+src;};
 function normalizeLines(input,{bulk=false}={}){
  const lines=new Map();
  if(!Array.isArray(input))return[];
  for(const x of input.slice(0,100)){
   const p=product(x?.id),v=p?.variants.find(v=>v.size===x.size);
   if(!v||!Number.isSafeInteger(x.qty)||x.qty<1||x.qty>100)continue;
   const key=p.id+':'+v.size,qty=Math.min(100,(lines.get(key)?.qty||0)+x.qty);
   lines.set(key,{key,id:p.id,name:p.name,size:v.size,price:bulk?(v.bulk_price??v.price):v.price,qty});
  }
  return [...lines.values()];
 }
 let cart=normalizeLines(read('pp-cart',[]));
 let saved=Array.isArray(read('ap-wishlist',[]))?read('ap-wishlist',[]).filter(id=>product(id)):[];
 let compared=[];
 const selections={};
 const route=()=>location.pathname.replace(/\.html$/,'').replace(/\/$/,'')||'/';
 const initialParams=new URLSearchParams(location.search);
 const initialCategory=initialParams.get('offer')==='second-unit'?'Offers':initialParams.get('category')||'All';
 const shopCategories=['All','Peptides','Mist Applicators','Supplies'];
 const categoryOf=p=>p.category==='supplies'?'Supplies':'Peptides';
 const state={query:'',group:initialCategory==='Reconstitution Solution & Supplies'?'Supplies':groups.includes(initialCategory)&&initialCategory!=='All'?'Peptides':initialCategory,sort:'popular',limit:12,maxPrice:Math.ceil(Math.max(0,...catalog.flatMap(p=>p.variants.map(v=>v.price)))),savedOnly:false};
 if(route()==='/shop'&&$('[data-pure-shop-static]'))state.limit=Math.max(state.limit,$$('#ap-catalog-grid > [data-product]').length);
 const productReferences=new Map();
 let reports=[];
 let reviewSummary=null;
 let toastTimer;
 function toast(text){const node=$('#ap-toast');if(!node)return;clearTimeout(toastTimer);node.textContent=text;node.hidden=false;toastTimer=setTimeout(()=>{node.hidden=true;},3400);}
 function cartItemCount(){return cart.reduce((sum,line)=>sum+line.qty,0);}
 function syncCart(modified=false){if(modified)write('ap-research-cart-origin-v1',null);write('pp-cart',cart);const count=cartItemCount();$$('.ap-cart-count').forEach(n=>{n.textContent=String(count);n.hidden=count===0;});if($('#ap-cart-dialog')?.open)renderCart();window.dispatchEvent(new CustomEvent('alta:cart',{detail:{count:cart.length}}));}
 function addItems(input){
  const valid=normalizeLines(input);
  for(const line of valid){
   const selected=product(line.id)?.variants.find(v=>v.size===line.size);
   if(selected?.stock_status && selected.stock_status!=='in_stock')throw Error('This size is currently unavailable.');
  }
  if(!Array.isArray(input)||valid.length!==input.length)throw Error('Invalid product selection.');
  const merged=new Map(cart.map(line=>[line.key,line]));
  for(const line of valid){
   const qty=(merged.get(line.key)?.qty||0)+line.qty;
   if(qty>100)throw Error('A cart line can contain up to 100 units.');
   merged.set(line.key,{...line,qty});
  }
  if(merged.size>60&&merged.size>cart.length)throw Error('A cart can contain up to 60 different items.');
  cart=normalizeLines([...merged.values()]);syncCart(true);toast(t('added'));
  window.dispatchEvent(new CustomEvent('pure:cart-added',{detail:valid.map(({id,name,price,qty})=>({id,name,price,qty}))}));
 }
 function removeItem(key){
  if(typeof key!=='string'||!cart.some(line=>line.key===key))return false;
  cart=cart.filter(line=>line.key!==key);syncCart(true);return true;
 }
 function adjustQuantity(key,delta){
  if(typeof key!=='string'||!Number.isSafeInteger(delta)||Math.abs(delta)!==1)return false;
  const before=cart.find(x=>x.key===key);if(!before)return false;
  cart=normalizeLines(cart.map(x=>x.key===key?{...x,qty:Math.max(0,Math.min(100,x.qty+delta))}:x).filter(x=>x.qty>0));syncCart(true);
  const added=(cart.find(x=>x.key===key)?.qty||0)-before.qty;
  if(added>0)window.dispatchEvent(new CustomEvent('pure:cart-added',{detail:[{id:before.id,name:before.name,price:before.price,qty:added}]}));
  return true;
 }
 function showDialog(id){const d=$(id);if(d&&!d.open)d.showModal();}
 function openCart(){renderCart();showDialog('#ap-cart-dialog');}
 function closeDialog(button){button.closest('dialog')?.close();}
 function exportLines(lines,name='PURE-research-list.csv',options={}){
  const list=normalizeLines(lines,options),currency=window.AltaLocale?.effectiveCurrency||'USD';
  const convert=cents=>{
   const converted=window.AltaLocale?.convertUsdCents?.(cents);
   if(Number.isFinite(converted))return converted;
   if(currency==='CAD')return window.PureDisplayPricing?.cadCents(cents)??null;
   if(currency==='USD')return cents;
   return null;
  };
  const rows=list.map(item=>{
   const source=Math.round(item.price*100);
   const unit=currency==='CAD'&&Number.isSafeInteger(item.cad_cents)?item.cad_cents:convert(source);
   const total=currency==='USD'||currency==='CAD'?(unit===null?null:unit*item.qty):convert(source*item.qty);
   return {item,unit,total};
  });
  if(rows.some(row=>row.unit===null||row.total===null)){toast('Prices are temporarily unavailable. Please try again shortly.');return;}
  const cell=x=>'"'+String(x).replace(/"/g,'""')+'"';
  const csv=['Product,Size,Quantity,Unit price '+currency+',Line total '+currency,...rows.map(({item:x,unit,total})=>[x.name,x.size,x.qty,(unit/100).toFixed(2),(total/100).toFixed(2)].map(cell).join(',')),'','"Planning document only. Shipping, tax, discounts, and payment are not included."'].join('\r\n');
  const url=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');
  a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 function eligibleSizes(p){return p.variants.filter(v=>window.PureCampaign?.eligible?.(p.id,v.size));}
 function cardVariant(p){
  const eligible=eligibleSizes(p);
  const selected=p.variants.find(v=>v.size===selections[p.id]);
  if(state.group==='Offers')return eligible.find(v=>v===selected)||eligible[0]||p.variants[0];
  return selected||eligible[0]||p.variants[0];
 }
 function cardBadge(p,v){
  const holiday=window.PureCampaign?.holiday;
  if(holiday?.eligibleVariants.includes(p.id+':'+v.size)&&['/','/index','/shop'].includes(route())){
   return '<span class="pure-card-sale pure-card-bogo">BOGO</span>';
  }
  if(!window.PureCampaign?.eligible?.(p.id,v.size))return '';
  return '<span class="pure-card-sale">Second unit '+esc(window.PureCampaign.discountPercent)+'% off</span>';
 }
 function purchaseLabel(id){
  return cart.some(line=>line.id===id)?t('addMore','Add more'):t('add');
 }
 window.addEventListener('alta:cart',()=>{
  for(const button of $$('.ap-catalog-action')){
   const p=product(button.dataset.id);
   if(!p)continue;
   const label=purchaseLabel(p.id);
   button.textContent=label;
   button.setAttribute('aria-label',label+' · '+p.name);
  }
 });
 function openCatalogOptions(p){
  if(!p)return;
  const variants=state.group==='Offers'?eligibleSizes(p):p.variants;
  if(!variants.length)return;
  const dialog=document.createElement('dialog');
  dialog.className='ap-dialog ap-catalog-options';
  dialog.setAttribute('aria-labelledby','ap-catalog-options-title');
  dialog.innerHTML=`<div class="ap-dialog-head"><div><h2 id="ap-catalog-options-title">${esc(p.name)}</h2><p>Choose a size</p></div><button type="button" data-action="close-dialog" aria-label="Close options">×</button></div>
   <div class="ap-quick-sizes">${variants.map(v=>`<button type="button" data-quick-size="${esc(v.size)}" ${v.stock_status && v.stock_status!=='in_stock'?'disabled':''} aria-label="${esc('Add '+p.name+' '+v.size+' to cart')}"><span>${esc(v.size)}</span><strong>${priceMarkup(v.price,{trimWhole:true})}</strong><i aria-hidden="true">+</i></button>`).join('')}</div><p role="status" hidden></p>`;
  dialog.addEventListener('click',event=>{
   const choice=event.target.closest('[data-quick-size]');
   if(!choice){
    if(event.target===dialog){
     const bounds=dialog.getBoundingClientRect();
     if(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom)dialog.close();
    }
    return;
   }
   try{addItems([{id:p.id,size:choice.dataset.quickSize,qty:1}]);}
   catch(error){const status=$('[role=status]',dialog);status.textContent=error.message;status.hidden=false;return;}
   dialog.close();
   openCart();
  });
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  document.body.append(dialog);
  dialog.showModal();
 }
 function card(p, options={}) {
  const v=cardVariant(p);
  const select=options.featured?'':`<label class="nl-size-label"><span class="ap-sr">Size for ${esc(p.name)}</span><select class="ap-card-size" data-card-size="${esc(p.id)}">${p.variants.map(x=>`<option value="${esc(x.size)}" ${x===v?'selected':''}>${esc(x.size)}</option>`).join('')}</select></label>`;
  const controls=options.featured&&!options.quickAdd?'':nativeCardAction(p,v,purchaseLabel(p.id));
  return renderProductCard(p,v,{image:image(p,v.size),price:priceMarkup(v.price,{trimWhole:!!options.featured}),
   controls:select+controls,badge:cardBadge(p,v),priority:options.priority,extraClass:'ap-product-card nl-product nl-featured-product'});
 }
 const heading=(eyebrow,title,description='')=>`<div class="ap-container ap-page-intro"><div class="ap-breadcrumbs"><a href="/">PURE</a><span>/</span><span>${esc(eyebrow)}</span></div><span class="ap-eyebrow">${esc(eyebrow)}</span><h1>${title}</h1>${description?'<p>'+description+'</p>':''}</div>`;
 const featureLinks=()=>'';
 const homeBulkSizes=new Map();
 let activeHomeBulkProduct,homeBulkQuantity,homeBulkSubmitting=false;
 window.addEventListener('pageshow',event=>{
  if(!event.persisted||!homeBulkSubmitting)return;
  homeBulkSubmitting=false;
  const checkout=document.querySelector('[data-home-bulk-checkout]');
  if(checkout)checkout.disabled=false;
 });
 function homeBulkVariants(p){
  return p.variants.slice().sort((a,b)=>(parseFloat(a.size)-parseFloat(b.size))||a.size.localeCompare(b.size));
 }
 function homeBulkStrengthOptions(p){
  const selected=homeBulkSizes.get(p.id);
  return homeBulkVariants(p).map(v=>`<option value="${esc(v.size)}"${v.size===selected?' selected':''}>${esc(v.size)}</option>`).join('');
 }
 function homeBulkEstimate(p,size,qty){
  const variant=p.variants.find(v=>v.size===size)||homeBulkVariants(p)[0];
  const amounts=bulkAmounts(variant.bulk_price??variant.price,qty);
  return `<span>Est. subtotal</span><span class="pure-home-express-prices">
   <span class="ap-sr">Bulk list subtotal </span><del>${bulkMoney(amounts.grossCents)}</del>
   <span class="ap-sr">Bulk subtotal </span><strong>${bulkMoney(amounts.netCents)}</strong>
  </span>`;
 }
 function homeBulkPromo(featured){
  const tiers=(window.PureQuantityPricing?.TIERS||[]).filter(tier=>tier.bps>0).slice().reverse();
  const products=featured.filter(p=>p.category!=='supplies'&&p.variants.length).slice(0,3);
  const active=products.find(p=>p.id===activeHomeBulkProduct)||products[0];
  const quantity=tiers.find(tier=>tier.min===homeBulkQuantity)?.min??tiers[0]?.min;
  const browse='<a class="pure-home-express-more" href="/volume-pricing" aria-label="View all bulk products">View all <span aria-hidden="true">→</span></a>';
  return `<div class="pure-home-volume-section">
  <div class="pure-home-volume-kicker"><span class="nl-capsule pure-glow-pill pure-home-dark-pill">VOLUME PRICING</span></div>
  <section class="ap-container pure-home-volume" aria-labelledby="pure-home-volume-title">
    <header class="pure-home-volume-header"><h2 id="pure-home-volume-title">Volume Pricing</h2>${browse}</header>
    ${active&&quantity?`<form class="pure-home-express" data-home-bulk>
      <div class="pure-home-express-fields">
        <label>Compound<select name="compound" data-home-bulk-compound>${products.map(p=>`<option value="${esc(p.id)}"${p===active?' selected':''}>${esc(p.name)}</option>`).join('')}</select></label>
        <label>Strength<select name="strength" data-home-bulk-size>${homeBulkStrengthOptions(active)}</select></label>
      </div>
      <fieldset class="pure-home-volume-tiers">
        <legend>Quantity</legend>
        <div class="pure-home-volume-options">
          ${tiers.map(tier=>`<label><input class="ap-sr" type="radio" name="quantity" value="${tier.min}" data-home-bulk-tier${tier.min===quantity?' checked':''}><span><strong>${tier.min} units</strong><small>${tier.bps/100}% off bulk list</small></span></label>`).join('')}
        </div>
      </fieldset>
      <div class="pure-home-express-footer">
        <p class="pure-home-express-estimate" data-home-bulk-estimate role="status">${homeBulkEstimate(active,homeBulkSizes.get(active.id),quantity)}</p>
        <button class="ap-button ap-button-light" type="submit" data-home-bulk-checkout ${homeBulkSubmitting?'disabled':''}>Bulk Checkout</button>
      </div>
      <p data-home-bulk-notice role="status"></p>
    </form>`:''}
  </section></div>`;
 }
 function refreshHomeBulkEstimate(){
  const builder=$('[data-home-bulk]');if(!builder)return;
  const p=product($('[data-home-bulk-compound]',builder)?.value),size=$('[data-home-bulk-size]',builder)?.value,qty=Number($('[data-home-bulk-tier]:checked',builder)?.value);
  const estimate=$('[data-home-bulk-estimate]',builder);
  if(p&&estimate&&qty)estimate.innerHTML=homeBulkEstimate(p,size,qty);
 }
 function mountHomeBulk(root){
  const builder=root.querySelector('[data-home-bulk]');
  if(!builder)return;
  const compound=builder.querySelector('[data-home-bulk-compound]');
  const strength=builder.querySelector('[data-home-bulk-size]');
  const estimate=builder.querySelector('[data-home-bulk-estimate]');
  const button=builder.querySelector('[data-home-bulk-checkout]');
  const notice=builder.querySelector('[data-home-bulk-notice]');
  const quantity=()=>Number(builder.querySelector('[data-home-bulk-tier]:checked').value);
  builder.addEventListener('change',event=>{
   const active=product(compound.value);
   if(event.target===compound){
    activeHomeBulkProduct=active.id;
    strength.innerHTML=homeBulkStrengthOptions(active);
   }
   if(event.target===strength)homeBulkSizes.set(active.id,strength.value);
   homeBulkQuantity=quantity();
   estimate.innerHTML=homeBulkEstimate(active,strength.value,homeBulkQuantity);
  });
  builder.addEventListener('submit',async event=>{
   event.preventDefault();
   if(homeBulkSubmitting)return;
   const chosen=[{id:compound.value,size:strength.value,qty:quantity()}];
   if(!write('ap-bulk-draft-v2',chosen)){
    notice.textContent='Allow browser storage to carry this order to checkout.';
    return;
   }
   homeBulkSubmitting=true;
   button.disabled=true;
   if(window.PurePartnerVisit){
    let timer;
    await Promise.race([window.PurePartnerVisit,new Promise(resolve=>{timer=setTimeout(resolve,1500);})]).catch(()=>{});
    clearTimeout(timer);
   }
   location.assign('/bulk-orders/checkout');
  });
 }
 function homeResearchCallout(){
  return `<section class="ap-container pure-home-research" aria-labelledby="pure-home-research-title">
    <div>
      <h2 id="pure-home-research-title">Ready to start your research?</h2>
      <p>Browse the full catalog and review available Certificates of Analysis before you order.</p>
    </div>
    <a class="ap-button ap-button-light" href="/shop">Shop All Compounds <span aria-hidden="true">→</span></a>
  </section>`;
 }
 function homeFAQ(){
  const questions=[
   ['Who are PURE products intended for?', 'PURE products are for controlled laboratory research only, with no human or veterinary use. Purchasers must be 21 or older.'],
   ['Where can I find the testing methods?', 'Open the relevant laboratory report on <a href="/coas">Testing</a> to see the methods and results for that sample. The tests reported can vary by product and laboratory.'],
   ['When will my order ship?', 'Processing begins after payment is confirmed. The shipping service depends on your destination. See the <a href="/shipping-policy">shipping policy</a> for processing and transit estimates.'],
   ['How can I pay for my order?', 'Checkout shows eligible payment methods for the order and shipping address. See <a href="/payment-options">Payment Options</a> for details.'],
   ['Is international shipping available?', 'Service and rates depend on the destination. Enter the shipping address at checkout to see available options. Local duties and customs charges may apply.'],
   ['What does shipping protection cover?', 'Optional protection covers qualifying loss or damage in transit. See the <a href="/shipping-protection">shipping protection terms</a> for eligibility and claim instructions.'],
   ['Where can I track my order?', 'Look for the tracking link in your shipment email after dispatch, or use <a href="/track-order">Track Order</a> with your order number and email.']
  ];
  return `<section aria-labelledby="pure-home-faq-title" class="ap-container ap-section ap-faq-layout pure-faq-section pure-home-faq" id="faq">
    <h2 id="pure-home-faq-title">FAQs</h2>
    <div class="ap-faq pure-faq-list">${questions.map(([question,answer])=>`<details><summary>${question}</summary><p>${answer}</p></details>`).join('')}</div>
  </section>`;
 }
 function homePackaging(){
  const check='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>';
  return `<section class="ap-container pure-home-packaging pure-home-subscribe" aria-labelledby="pure-packaging-title">
    <header class="pure-home-packaging-copy">
      <span class="nl-capsule pure-glow-pill pure-home-dark-pill">NEW · SUBSCRIBE &amp; SAVE</span>
      <h2 id="pure-packaging-title">Pick any four. Save 40% every month.</h2>
      <p>Select four compounds from the catalog. We’ll package and ship them to your lab each month, with 40% off each of your three monthly deliveries.</p>
    </header>
    <ul class="pure-home-subscribe-benefits" aria-label="Subscribe and Save benefits">
      <li>${check}<span>Reconstitution solution included at no cost</span></li>
      <li>${check}<span>Free two-day delivery every month</span></li>
      <li>${check}<span>Manage your plan from your account</span></li>
    </ul>
    <p class="pure-home-subscribe-case"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 7 9-4 9 4v10l-9 4-9-4V7Z"/><path d="m3 7 9 4 9-4M12 11v10M7.5 5l9 4"/></svg><strong>Every order ships in a magnetic-close case.</strong></p>
    <img class="pure-home-packaging-media" src="/assets/pure-packaging-display-v5.webp" alt="PURE carton and vial beside an open black magnetic case with a white fitted insert holding Retatrutide, Tirzepatide, BPC-157 and GHK-Cu vials" width="1536" height="1024" loading="lazy" decoding="async">
    <div class="pure-home-subscribe-action"><a class="ap-button" href="/subscribe-and-save">Subscribe &amp; Save</a>
      <p class="pure-home-subscribe-terms">Three monthly deliveries, billed monthly.</p>
    </div>
  </section>`;
 }
 function homeEmailUpdates(){
  return `<section class="ap-container pure-home-email" aria-labelledby="pure-home-email-title">
    <div class="pure-home-email-copy"><span class="pure-home-email-club pure-glow-pill">PURE CLUB</span><h2 id="pure-home-email-title">Get PURE updates.</h2><p>Get new compound releases, restock alerts, and COAs by email.</p></div>
    <form class="ap-newsletter-form">
      <label class="pure-home-email-label" for="pure-home-email-address">Email address</label>
      <div class="pure-home-email-fields"><input id="pure-home-email-address" type="email" name="email" autocomplete="email" maxlength="254" placeholder="you@example.com" required><button class="ap-button ap-button-light" type="submit">Subscribe</button></div>
      <label class="pure-home-email-consent"><input type="checkbox" name="consent" required> I agree to receive email updates from PURE.</label>
      <p class="ap-form-status" role="status" aria-live="polite"></p>
    </form>
  </section>`;
 }
 function homeHero(){
  return renderHomeHero(catalog, image, reviewSummary);
 }
 function home() {
 const featured=['retatrutide','bpc-157','ghk-cu','nad'].map(product).filter(Boolean);
 featured.push(...catalog.filter(x=>!featured.includes(x)).slice(0,10-featured.length));
 return `${homeHero()}<section class="ap-container nl-featured"><div class="ap-section-head"><div><span class="ap-eyebrow">BEST SELLERS</span><h2 class="pure-home-featured-title">Featured Compounds</h2></div><div class="nl-carousel-controls"><button data-carousel="-1" aria-label="Previous products">‹</button><button data-carousel="1" aria-label="Next products">›</button></div></div><div class="nl-carousel" id="nl-featured">${featured.map(p=>card(p,{featured:true,quickAdd:true})).join('')}</div><div class="nl-center"><a class="ap-button" href="/shop">View All Products</a></div></section>${homePackaging()}${homeBulkPromo(featured)}<section class="ap-container nl-editorial"><div><span class="nl-capsule pure-glow-pill">PURE DOCUMENTATION</span><h2>KNOW WHAT’S<br>IN YOUR ORDER.</h2><p>Request the certificate for your fulfilled lot when you order.</p></div><div class="nl-doc-art"><span>PURE</span><strong>Certificate<br>of Analysis</strong><div class="nl-doc-purity"><span class="nl-doc-purity-check" aria-hidden="true">✓</span><span><b>Testing reports</b><small>See available product documentation</small></span></div><div><b>Retatrutide</b> / 60mg</div><hr><div><b>Janoshik</b> / Report ID</div><hr><div><b>PURE</b> / Lot</div><a class="ap-button" href="/coas">View COAS</a></div></section>${homeResearchCallout()}${homeFAQ()}${homeEmailUpdates()}<a class="pure-floating-shop" href="/shop">Shop Now</a>`;
}
 function catalogResults(){
  const lowest=p=>Math.min(...(state.group==='Offers'?eligibleSizes(p):p.variants).map(v=>v.price));
  const list=catalog.filter(p=>(state.group==='All'||(state.group==='Offers'?eligibleSizes(p).length>0:categoryOf(p)===state.group))
   &&(!state.savedOnly||saved.includes(p.id))&&lowest(p)<=state.maxPrice&&searchText(p).includes(state.query.toLowerCase()));
  if(state.sort!=='popular')list.sort((a,b)=>state.sort==='low'?lowest(a)-lowest(b):state.sort==='high'?lowest(b)-lowest(a):a.name.localeCompare(b.name));
  return list;
 }
 function renderCatalogResults({preserveInitial=false}={}){
  const grid=$('#ap-catalog-grid');
  if(!grid)return;
  const active=window.PureCampaign?.status==='active',filters=$('.nl-filter-pills');
  const offerView=active&&state.group==='Offers';
  for(const [selector,offerCopy] of [['[data-pure-collection-title]','SECOND-UNIT OFFERS'],['[data-pure-collection-intro]','Buy two of the same eligible variant and save on the second unit. One merchandise offer applies per order.']]){
   const node=$(selector);
   if(node){node.dataset.defaultText??=node.textContent;node.textContent=offerView?offerCopy:node.dataset.defaultText;}
  }
  let offerButton=filters?.querySelector('[data-filter-group="Offers"]');
  if(active&&filters&&!offerButton){
   offerButton=document.createElement('button');
   offerButton.type='button';offerButton.dataset.filterGroup='Offers';offerButton.textContent='Second-unit offers';
   filters.firstElementChild?.after(offerButton);
  }else if(!active)offerButton?.remove();
  const list=catalogResults(),more=$('#ap-load-more');
  if(state.group==='Offers'&&!active){
   const status=window.PureCampaign?.status;
   const title=status==='loading'?'Loading offers…':status==='inactive'?'No active second-unit offers':'Offers are temporarily unavailable';
   grid.innerHTML='<div class="ap-empty" role="status"><h3>'+title+'</h3><a class="ap-button ap-button-secondary" href="/shop">View all products</a></div>';
   delete grid.dataset.pureCatalogKey;
  }else{
   const links=state.query.trim()?pageSearchLinks(state.query):'';
   const visible=list.slice(0,state.limit);
   const key=JSON.stringify([state.query,window.AltaLocale?.language||'en',visible.map(p=>{const v=cardVariant(p);return [p.id,v.size,v.price,cardBadge(p,v)];})]);
   if(grid.dataset.pureCatalogKey!==key){
    const initialCards=$$(':scope > .ap-product-card',grid);
    const matchesInitial=preserveInitial&&!grid.dataset.pureCatalogKey&&!links&&initialCards.length===visible.length&&visible.every((p,i)=>{
     const v=cardVariant(p),anchor=$('.ap-product-image',initialCards[i]);
     return initialCards[i].dataset.product===p.id&&anchor?.getAttribute('href')==='/product/'+encodeURIComponent(p.id)+'?size='+encodeURIComponent(v.size)&&!cardBadge(p,v);
    });
    if(!matchesInitial){
     const cards=visible.map((p,i)=>card(p,{featured:true,quickAdd:true,priority:i===0})).join('');
     grid.innerHTML=(links?`<section class="ap-catalog-help" aria-label="Pages and help"><h3>Pages &amp; help</h3>${links}</section>`:'')+(cards||`<div class="ap-empty"><h3>${t('noResults')}</h3><button class="ap-button ap-button-secondary" data-action="clear-filters">${t('clear')}</button></div>`);
    }
    grid.dataset.pureCatalogKey=key;
   }
  }
  if(more)more.hidden=list.length<=state.limit;
  $$('[data-filter-group]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filterGroup===state.group)));
 }
 window.addEventListener('pure:campaign',()=>{
  if(route()==='/shop'){renderCatalogResults();return;}
  for(const item of $$('#nl-featured .ap-product-card,.ap-related .ap-product-card')){
   const p=product(item.dataset.product);
   if(p)item.outerHTML=card(p,{featured:true,quickAdd:!!item.querySelector('.ap-catalog-actions')});
  }
 });
 function shop(){return renderShopShell('',state);}
 function detail(id) {
 const p=product(id);if(!p)return heading('Product','Product not found','Browse the current catalog.')+'<a href="/shop">View products</a>';
 const v=p.variants.find(x=>x.size===(selections[p.id]||new URLSearchParams(location.search).get('size')))||p.variants[0];
 selections[p.id]=v.size;
 return `<div class="ap-container nl-product-breadcrumb"><a href="/">Home</a> / <a href="/shop">Products</a> / ${esc(p.name)}</div><section class="ap-container ap-product-layout nl-detail"><div class="ap-detail-image"><img src="${esc(image(p,v.size))}" alt="${esc(p.name+' '+v.size+' label')}" width="1081" height="1455" loading="eager" decoding="async" fetchpriority="high"></div><div class="ap-detail-copy"><span class="ap-eyebrow">${esc(p.group)}</span><h1>${esc(p.name)} <span>(${esc(v.size)})</span></h1><p>${esc(p.blurb)}</p><p data-pure-dispatch-cutoff hidden></p><p data-pure-campaign-countdown data-campaign-product="${esc(p.id+':'+v.size)}" hidden></p><div class="ap-detail-price">${priceMarkup(v.price)} <span class="ap-fine">per unit</span></div><p class="nl-label">Strength: <strong>${esc(v.size)}</strong></p><div class="ap-size-options">${p.variants.map(x=>`<button data-action="detail-size" data-id="${p.id}" data-size="${esc(x.size)}" aria-pressed="${x.size===v.size}">${esc(x.size)}</button>`).join('')}</div><div class="ap-actions nl-purchase" data-unit-price="${v.price}"><label class="ap-quantity"><span class="ap-sr">Quantity</span><button data-action="detail-quantity" data-step="-1" type="button" aria-label="Decrease quantity">−</button><input id="ap-detail-quantity" type="number" min="1" max="100" value="1" aria-label="Quantity"><button data-action="detail-quantity" data-step="1" type="button" aria-label="Increase quantity">+</button></label><button class="ap-button" data-action="detail-add" data-id="${p.id}" data-size="${esc(v.size)}">Add to Cart</button></div><div class="ap-mobile-purchase"><span>${esc(p.name)} · ${esc(v.size)}<strong data-mobile-total></strong></span><button class="ap-button" data-action="detail-add" data-id="${p.id}" data-size="${esc(v.size)}">Add to Cart</button></div><div class="nl-mini-benefits"><span>✓ Clear unit pricing</span><span>✓ Tracked delivery</span></div><a class="nl-document-link" href="/coas?product=${encodeURIComponent(p.id)}&amp;size=${encodeURIComponent(v.size)}">▤ View testing reports for ${esc(v.size)}</a><div class="ap-detail-tabs"><details open><summary>Description</summary><p>${esc(p.blurb)} ${esc(v.size)}. Laboratory research only. Not for human or animal use.</p></details><details><summary>Shipping & delivery</summary><p>Free standard shipping on eligible merchandise totals of ${shippingGoal()||'the published minimum'} or more after discounts and before points or store credit. Available delivery options and fees are confirmed at checkout. <a href="/shipping-policy">Shipping policy</a></p></details><details><summary>COAS & supplier documentation</summary><p>Original supplier reports are available where matched to this product and strength. They are not proof of the lot you will receive. Request the fulfilled-lot COA with your order.</p></details></div></div></section><section class="ap-container ap-section"><div class="ap-section-head"><h2>Related Products</h2></div><div class="ap-grid">${catalog.filter(x=>x.id!==p.id&&(x.group===p.group||p.premixed_blend&&x.premixed_blend)).sort((a,b)=>p.premixed_blend?Number(!!b.premixed_blend)-Number(!!a.premixed_blend):0).slice(0,5).map(x=>card(x)).join('')}</div></section>`;
}
 function renderEmptyCart(root){
  const cards=['retatrutide','bpc-157','ghk-cu'].map(product).filter(Boolean).map(p=>{
   const variant=p.variants.find(v=>Number.isFinite(v.price)&&v.price>0);
   if(!variant)return '';
   const url='/product/'+encodeURIComponent(p.id)+'?size='+encodeURIComponent(variant.size);
   return `<li class="nlc-empty-product">
    <img src="${esc(image(p,variant.size))}" alt="" width="52" height="62" loading="lazy">
    <div><a href="${url}"><strong>${esc(p.name)}</strong></a><small>${esc(variant.size)} · ${priceMarkup(variant.price)}</small></div>
    <button type="button" class="nlc-empty-add" data-action="add" data-id="${esc(p.id)}" data-size="${esc(variant.size)}" aria-label="${esc('Add '+p.name+' '+variant.size+' to cart')}">Add</button>
   </li>`;
  }).join('');
  root.innerHTML=`<div class="nlc-empty-cart">
   <div class="nlc-empty-intro"><p>Your cart is empty.</p><a class="ap-button" href="/shop">Continue Shopping</a></div>
   ${cards?`<section aria-labelledby="nlc-empty-quick-title"><h3 id="nlc-empty-quick-title">Quick add</h3><ul>${cards}</ul></section>`:''}
  </div>`;
 }
 function renderCart() {
 const root=$('#ap-cart-content');if(!root)return;
 const count=cartItemCount();
 $('#ap-cart-title').textContent=count>0?`Your Cart (${count})`:'Your Cart';
 if(!cart.length)return renderEmptyCart(root);
 const subtotal=cart.reduce((n,x)=>n+x.qty*x.price,0);
 root.innerHTML=cart.map(x=>`<div class="ap-cart-line"><img src="${esc(image(product(x.id),x.size))}" alt="${esc(x.name+' '+x.size)}"><div><a href="/product/${x.id}?size=${encodeURIComponent(x.size)}"><strong>${esc(x.name)}</strong></a><small>${esc(x.size)} · ${priceMarkup(x.price)} each</small><div class="ap-quantity"><button data-action="cart-quantity" data-key="${esc(x.key)}" data-step="-1" aria-label="Decrease ${esc(x.name)} quantity">−</button><input value="${x.qty}" readonly aria-label="Quantity"><button data-action="cart-quantity" data-key="${esc(x.key)}" data-step="1" aria-label="Increase ${esc(x.name)} quantity">+</button></div></div><div><strong>${priceMarkup(x.qty*x.price)}</strong><button class="ap-remove" data-action="cart-remove" data-key="${esc(x.key)}">Remove</button></div></div>`).join('')+`<div class="ap-cart-totals"><strong>Merchandise subtotal</strong><strong>${priceMarkup(subtotal)}</strong></div><p class="ap-fine">Coupons, delivery, tax, points and store credit are confirmed at checkout. Final totals and payment currency are confirmed at checkout.</p><a class="ap-button" href="/checkout">Proceed to Checkout</a><a class="ap-button ap-button-secondary" href="/shop">Continue Shopping</a>`;
 window.AltaCartNmi?.offer(root);
}
 function pageSearchLinks(value){
  const terms=value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const pages=[
   ['Shipping policy','/shipping-policy','shipping delivery rates costs transit United States Canada'],
   ['US buying guide','/buying-in-the-united-states','United States USA buying guide eligible research orders USD shipping address transit duties'],
   ['Canadian buying guide','/buying-in-canada','Canada Canadian buying guide eligible research orders CAD shipping address carrier'],
   ['Frequently asked questions','/#faq','help faq ordering payments questions'],
   ['Contact Us','/contact','help support customer service'],
   ['Track an order','/track-order','shipping delivery tracking status'],
   ['Refund policy','/refund-policy.html','refund return cancellation help'],
   ['Testing','/coas','certificate analysis COA lab reports documentation'],
   ['Carrier shipping in Waterloo Region','/local','Waterloo Kitchener Cambridge shipping carrier postal code rates'],
   ['Research resources and guides','/research-documentation','research documentation guides learning comparisons laboratory blog articles education'],
   ['Laboratory calculators','/research-tools','laboratory calculators tools mass volume concentration molar dilution units'],
   ['Peptide molecular weight calculator','/research-tools/peptide-molecular-weight','peptide sequence molecular weight average residue mass calculator'],
   ['Mass and volume unit converter','/research-tools/unit-conversion','convert conversion grams milligrams micrograms nanograms litres millilitres microlitres mg ug mL uL'],
   ['Mass concentration calculator','/research-tools/mass-concentration','mass concentration calculator mg/mL g/L micrograms final volume'],
   ['Molar concentration calculator','/research-tools/molar-concentration','molar molarity concentration calculator molar mass mol/L mM uM'],
   ['Laboratory dilution calculator','/research-tools/dilution','laboratory dilution calculator stock target concentration C1V1 C2V2'],
   ['Scientific glossary','/research-glossary','scientific research glossary definitions terminology laboratory peptide records'],
   ['Learning questions and answers','/faq#learning-questions','learning FAQ questions answers purity COA traceability calculator scientific education'],
   ['COA review worksheet','/downloads/research/coa-review-worksheet.html','COA review worksheet printable download certificate analysis checklist'],
   ['Supplier comparison worksheet','/downloads/research/supplier-comparison-worksheet.html','supplier comparison worksheet printable download price evidence records'],
   ['Research peptide blends','/collections/peptide-blends','premixed blends Wolverine GLOW KLOW CJC Ipamorelin Tesa IPA Tesamorelin Semax Selank components total mass'],
   ['How to read a certificate of analysis','/research-documentation/reading-a-coa','read reading COA certificate analysis report laboratory testing'],
   ['Purity, identity and assay','/research-documentation/purity-identity-and-assay','purity identity assay HPLC mass spectrometry measured content percentages'],
   ['Lot and report traceability','/research-documentation/report-traceability','lot batch report traceability verification identifiers'],
   ['Batch numbers and vial labels','/research-documentation/batch-numbers-and-lot-labels','batch lot numbers vial labels sample identifiers'],
   ['Research supplier checklist','/research-documentation/supplier-checklist','supplier checklist buying buy compare Canada research documentation shipping'],
   ['Research use only and who can order','/research-documentation/research-use-only-and-who-can-order','research use only RUO eligibility qualified laboratory ordering'],
   ['What are peptides?','/research-documentation/what-are-peptides','what are peptides amino acids sequence protein peptide definition'],
   ['Measurement uncertainty and detection limits','/research-documentation/measurement-uncertainty-and-detection-limits','measurement uncertainty detection limits LOD LOQ quantification accuracy precision'],
   ['How to Check Laboratory Concentration Units','/research-documentation/checking-lab-concentration-units','check laboratory concentration units sodium chloride molarity measurement record'],
   ['How to read research studies','/research-documentation/reading-research-studies','read reading research studies scientific evidence methods endpoints sample limitations clinical preclinical'],
   ['BPC-157 vs TB-500','/research-documentation/bpc-157-vs-tb-500','BPC157 BPC-157 TB500 TB-500 comparison compare thymosin'],
   ['GLOW vs KLOW','/research-documentation/glow-vs-klow','GLOW KLOW comparison compare blend components total mass'],
   ['Tirzepatide vs Retatrutide','/research-documentation/tirzepatide-vs-retatrutide','tirzepatide retatrutide comparison compare receptor studies'],
   ['About PURE','/about','about company research materials Canada'],
   ['Research-use policy','/research-use-policy.html','policy policies research laboratory intended use'],
   ['Privacy policy','/privacy-policy.html','policy policies privacy data'],
   ['Terms and conditions','/terms-and-conditions.html','policy policies terms conditions'],
   ['Subscribe & Save','/subscribe-and-save','subscription monthly four compounds'],
   ['Volume Pricing','/volume-pricing',''],['Partner Program','/partner-program',''],['Rewards & Credit','/rewards','']
  ];
  return pages.filter(([name,,keywords])=>terms.every(term=>(name+' '+keywords).toLowerCase().includes(term)))
   .map(([name,url])=>`<a class="ap-search-result ap-page-search-result" href="${url}"><strong>${esc(name)}</strong><span aria-hidden="true">↗</span></a>`).join('');
 }
 function searchResults(value=''){
  const needle=value.trim().toLowerCase(),root=$('#ap-search-results');
  if(!root)return;
  const popular=$('.pure-popular-searches');if(popular)popular.hidden=!!needle;
  if(!needle){root.innerHTML='';return;}
  const normalize=text=>text.toLowerCase().replace(/nad\s*\+?\s*max\b/g,'nad').replace(/[^a-z0-9]+/g,'');
  const productNeedle=normalize(needle),links=pageSearchLinks(value);
  const matches=productNeedle?catalog.filter(p=>normalize(searchText(p)).includes(productNeedle)).slice(0,7):[];
  const products=matches.map(p=>`<a class="ap-search-result" href="/product/${p.id}"><img src="${esc(image(p,p.variants[0].size))}" alt=""><span><strong>${esc(p.name)}</strong><small>${esc(p.variants.map(v=>v.size).join(' · '))}</small></span><span>${priceMarkup(Math.min(...p.variants.map(v=>v.price)))} ↗</span></a>`).join('');
  root.innerHTML=(products?`<p class="pure-search-heading">Compounds</p>${products}`:'')
   +(links?`<p class="pure-search-heading">Pages &amp; policies</p>${links}`:'')||'<p class="pure-search-empty">No matches. Try a compound, policy, or page.</p>';
 }
 function openSearch(){const input=$('#ap-global-search');if(!input)return;input.value='';searchResults();showDialog('#ap-search-dialog');input.focus();}
 function updateCompare(){const bar=$('#ap-compare-bar');if(!bar)return;bar.hidden=compared.length===0;bar.innerHTML=`${compared.length} selected <button class="ap-button ap-button-small" data-action="compare-open">Compare compounds ↗</button> <button class="ap-text-button" data-action="compare-clear">Clear</button>`;$$('[data-compare]').forEach(x=>x.checked=compared.includes(x.dataset.compare));}
 function renderCompare(){const rows=compared.map(product).filter(Boolean);$('#ap-compare-content').innerHTML=`<div class="ap-compare-grid" style="--cols:${rows.length||1}">${rows.map(p=>`<div><img src="${esc(image(p,selections[p.id]))}" alt="${esc(p.name)}"><h3>${esc(p.name)}</h3><p>${esc(p.group)}</p><p>${esc(p.blurb)}</p><p>${p.variants.map(v=>esc(v.size)+' · '+priceMarkup(v.price)).join('<br>')}</p><a class="ap-button ap-button-small" href="/product/${p.id}">View product ↗</a></div>`).join('')}</div>`;}
 function validReport(r){if(!r||r.status!=='verified'||r.publication_approved!==true||!product(r.product_id)||!r.lot||!r.report_id||!r.lab_name||!r.reviewer||!r.evidence_reference)return false;try{const u=new URL(r.document_url);return u.origin==='https://getpurelabs.com'&&!u.username&&!u.password;}catch{return false;}}
 function render(){
  const root=$('#ap-main');if(!root)return;
  const r=route();
  if(r==='/'||r==='/index'){root.innerHTML=home();mountHomeBulk(root);}
  else if(r==='/shop'){
   const prerendered=!!root.querySelector('[data-pure-shop-static]');
   if(!prerendered)root.innerHTML=shop();
   const query=$('#ap-catalog-query',root),sort=$('#ap-catalog-sort',root);
   if(query)query.value=state.query;if(sort)sort.value=state.sort;
   renderCatalogResults({preserveInitial:prerendered});
  }else if(r.startsWith('/product/')){
   let id;try{id=decodeURIComponent(r.slice(9));}catch{id='';}
   const reference=root.querySelector('[data-product-reference]')||productReferences.get(id);
   if(reference){reference.remove();productReferences.set(id,reference);}
   root.innerHTML=detail(id);
   if(reference&&product(id)){
    reference.classList.add('ap-container','ap-product-reference');
    root.querySelector('.nl-detail')?.after(reference);
   }
   window.PureCampaign?.mountDispatch(root.querySelector('[data-pure-dispatch-cutoff]'));
   window.PureCampaign?.mountCountdown(root.querySelector('[data-pure-campaign-countdown]'));
  }else if(window.AltaWorkspace)window.AltaWorkspace.render(r,root);
  else if(!root.querySelector('[data-workspace-reference], [data-coa-static]'))root.innerHTML=heading('Research workspace','Loading your workspace…');
  translateShell();updateCompare();window.dispatchEvent(new CustomEvent('pure:storefront-view'));
 }
 function translateShell(){$$('[data-ap-i18n]').forEach(el=>el.textContent=t(el.dataset.apI18n));}
 async function inquiry(payload){const response=await fetch('/api/customer-config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,request_id:payload.request_id||crypto.randomUUID()})});let result;try{result=await response.json();}catch{throw Error('The inquiry service could not respond. Please try again or email support@getpurelabs.com.');}if(!response.ok||result.received!==true)throw Error(result.error||'Request not sent. Please try again.');return result;}
 window.AltaStore={requireAgeConfirmation,catalog,groups,shopCategories,categoryOf,$,$$,esc,t,money,priceMarkup,bulkAmounts,bulkMoney,image,product,card,heading,featureLinks,normalizeLines,addItems,removeItem,adjustQuantity,exportLines,toast,read,write,inquiry,render,get cart(){return [...cart];},get saved(){return [...saved];},get selections(){return selections;},get reports(){return [...reports];},route};
 document.addEventListener('click',event=>{const button=event.target.closest('[data-action]');if(!button)return;const action=button.dataset.action,id=button.dataset.id;
  if(action==='close-dialog'){closeDialog(button);return;}
  if(action==='search'){openSearch();return;}
  if(action==='popular-search'){const input=$('#ap-global-search');input.value=button.dataset.search||'';searchResults(input.value);input.focus();return;}
  if(action==='cart'){openCart();return;}
  if(action==='age-dismiss'){
   if(!welcomeReady||welcomeConfirmed)return;
   try{localStorage.setItem('pure-age-notice-v1','dismissed');}catch{}
   age.open=false;
   return;
  }
  if(action==='age-confirm'){
   if(!welcomeReady||welcomeConfirmed)return;
   welcomeConfirmed=true;
   saveWelcome();
   closeWelcome();
   return;
  }
  if(action==='age-exit'){if(welcomeReady&&!welcomeConfirmed)updateAgeText('#ap-age-message','welcomeBlocked','You must be {age}+ and meet any higher local age requirement to enter.');return;}
  if(action==='catalog-options'){openCatalogOptions(product(id));return;}
  if(action==='add'||action==='detail-add'){
   const detail=action==='detail-add';
   const qty=detail?Number($('#ap-detail-quantity')?.value):1;
   if(!Number.isInteger(qty)||qty<1||qty>100){toast('Choose a quantity between 1 and 100.');return;}
   try{addItems([{id,size:button.dataset.size,qty}]);}
   catch(error){toast(error.message);return;}
   if(detail||button.hasAttribute('data-open-cart'))openCart();
   if(button.classList.contains('nlc-empty-add'))$('#ap-cart-content :is(.nlc-product-title,.ap-cart-line) a')?.focus({preventScroll:true});
   return;
  }
  if(action==='save'){if(!product(id))return;saved=saved.includes(id)?saved.filter(x=>x!==id):[...saved,id];write('ap-wishlist',saved);$$(`[data-action="save"][data-id="${id}"]`).forEach(b=>{b.setAttribute('aria-pressed',String(saved.includes(id)));b.textContent=b.classList.contains('ap-save')?(saved.includes(id)?'♥':'♡'):(saved.includes(id)?'♥ '+t('saved'):'♡ '+t('save'));});toast(saved.includes(id)?'Saved on this device.':'Removed from saved products.');return;}
  if(action==='detail-size'){
   const qty=$('#ap-detail-quantity')?.value||'1';
   const fromSticky=!!button.closest('.ap-mobile-purchase');
   selections[id]=button.dataset.size;
   const u=new URL(location.href);u.searchParams.set('size',button.dataset.size);history.replaceState(null,'',u);
   render();
   const input=$('#ap-detail-quantity');
   if(input){input.value=qty;input.dispatchEvent(new Event('input',{bubbles:true}));}
   const current=$(fromSticky?'.ap-mobile-purchase [aria-pressed="true"]':'.ap-size-options [aria-pressed="true"]');
   current?.focus({preventScroll:true});
   if(fromSticky&&current)current.parentElement.scrollLeft=Math.max(0,current.offsetLeft-current.parentElement.offsetLeft-16);
   return;
  }
  if(action==='detail-quantity'){const input=$('#ap-detail-quantity');input.value=String(Math.max(1,Math.min(100,(Number(input.value)||1)+Number(button.dataset.step))));return;}
  if(action==='cart-remove'){removeItem(button.dataset.key);return;}
  if(action==='cart-quantity'){adjustQuantity(button.dataset.key,Number(button.dataset.step));return;}
  if(action==='cart-export'){exportLines(cart,'PURE-cart.csv');return;}
  if(action==='clear-filters'){state.query='';state.group=new URLSearchParams(location.search).get('offer')==='second-unit'?'Offers':'All';state.maxPrice=Math.ceil(Math.max(...catalog.flatMap(p=>p.variants.map(v=>v.price))));state.savedOnly=false;state.limit=12;render();return;}
  if(action==='more'){state.limit+=12;renderCatalogResults();return;}
  if(action==='compare-clear'){compared=[];updateCompare();return;}
  if(action==='compare-open'){renderCompare();showDialog('#ap-compare-dialog');return;}
 });
 document.addEventListener('click',event=>{const group=event.target.closest('[data-filter-group]');if(group){state.group=group.dataset.filterGroup;state.limit=12;const url=new URL(location.href);if(state.group==='Offers'){url.searchParams.set('offer','second-unit');url.searchParams.delete('category');}else url.searchParams.delete('offer');history.replaceState(null,'',url);renderCatalogResults();}const mega=$('.ap-mega');if(mega&&!event.target.closest('.ap-mega'))mega.open=false;});
 document.addEventListener('change',event=>{const el=event.target;if(el.matches('[data-card-size]')){const p=product(el.dataset.cardSize);selections[p.id]=el.value;const cardNode=el.closest('.ap-product-card');cardNode.outerHTML=card(p);}
  if(el.matches('[data-compare]')){if(el.checked&&!compared.includes(el.dataset.compare)){if(compared.length>=4){el.checked=false;toast(t('compareLimit'));return;}compared.push(el.dataset.compare);}else compared=compared.filter(id=>id!==el.dataset.compare);updateCompare();}
  if(el.id==='ap-catalog-sort'){state.sort=el.value;renderCatalogResults();}
  if(el.id==='ap-saved-filter'){state.savedOnly=el.checked;state.limit=12;renderCatalogResults();}
 });
 document.addEventListener('input',event=>{const el=event.target;if(el.id==='ap-global-search')searchResults(el.value);if(el.id==='ap-catalog-query'){state.query=el.value;state.limit=12;renderCatalogResults();}if(el.id==='ap-price-filter'){state.maxPrice=Number(el.value);$('#ap-price-label').innerHTML=priceMarkup(state.maxPrice);renderCatalogResults();}});
 document.addEventListener('keydown',event=>{if(event.key==='/'&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.target.matches('input,textarea,select,[contenteditable=true]')){event.preventDefault();openSearch();}});
 document.addEventListener('submit',async event=>{
  const form=event.target;
  if(!form.matches('.ap-newsletter-form'))return;
  event.preventDefault();
  if(!form.reportValidity())return;
  const data=new FormData(form),button=$('button',form),status=$('.ap-form-status',form);
  button.disabled=true;
  status.textContent='Signing up…';
  try{
   const response=await fetch('/api/customer-config?campaign=signup',{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({email:data.get('email'),consent:data.get('consent')==='on',source:'pure-club'})
   });
   const result=await response.json();
   if(!response.ok||result.subscribed!==true)throw Error(result.error||'Signup is temporarily unavailable.');
   status.textContent='You’re subscribed to PURE updates.';
   form.reset();
  }catch(error){
   status.textContent=error.message;
  }finally{
   button.disabled=false;
  }
 });
 $$('#ap-search-dialog,#ap-cart-dialog,#ap-compare-dialog').forEach(d=>d.addEventListener('click',e=>{if(e.target===d){const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close();}}));
 if($('#year'))$('#year').textContent=String(new Date().getFullYear());
 const mega=$('#ap-mega-content');if(mega)mega.innerHTML=groups.slice(1).map(g=>`<a href="/shop?category=${encodeURIComponent(g)}">${esc(t(g,g))}<small>${catalog.filter(p=>p.group===g).length} products <span aria-hidden="true">↗</span></small></a>`).join('');
 if(state.group!=='Offers'&&!shopCategories.includes(state.group))state.group='All';
 window.addEventListener('storage',e=>{if(e.key==='pp-cart'){cart=normalizeLines(read('pp-cart',[]));syncCart();}});
 window.AltaLocale?.onChange(event=>{if(!event||event.reason==='language'){render();renderCart();translateShell();if(welcomeReady)renderWelcome();}else{window.AltaLocale?.refreshPrices?.(document);refreshHomeBulkEstimate();}});
 render();syncCart();translateShell();
 fetch('/data/verified-coas.json',{cache:'no-store'}).then(r=>r.ok?r.json():[]).catch(()=>[]).then(r=>{
  reports=Array.isArray(r)?r.filter(validReport):[];
  window.dispatchEvent(new CustomEvent('pure:reports-ready',{detail:{reports:[...reports]}}));
 });
 if(route()==='/'||route()==='/index')fetch('/api/customer-config?reviews=summary').then(r=>r.ok?r.json():null).then(summary=>{
  if(Number.isSafeInteger(summary?.count)&&summary.count>0&&Number.isFinite(summary.rating)&&summary.rating>=1&&summary.rating<=5){
   reviewSummary=summary;
   const highlights=$('[data-pure-home-hero] .nl-trust');
   if(highlights)highlights.outerHTML=homeHighlights(reviewSummary);
  }
 }).catch(()=>{});
 function updateAgeText(selector,key,fallback){
  const target=$(selector,age);
  if(target)target.textContent=t(key,fallback).replaceAll('{age}',String(minimumAge));
 }
 function renderWelcome(){
  updateAgeText('#ap-age-title','welcomeTitle','{age}+ only');
  updateAgeText('[data-age-rules]','welcomeRules','Confirm you are {age} or older and meet any higher local age requirement.');
  updateAgeText('[data-age-research]','welcomeResearch','For controlled laboratory research only. Human and veterinary use are prohibited. Purchasers must be 21 or older.');
  updateAgeText('[data-action="age-confirm"]','welcomeConfirm','Confirm and enter');
  updateAgeText('[data-action="age-exit"]','welcomeExit','I don’t meet the age requirement');
  updateAgeText('[data-age-research-link]','welcomeResearchLink','Research-use policy');
  updateAgeText('[data-age-terms-link]','welcomeTermsLink','Terms and conditions');
 }
 function requireAgeConfirmation(){
  if(age && welcomeReady && !welcomeConfirmed)age.open=true;
 }
 async function initializeWelcome(){
  if(!age||/^\/(?:my-account|account)(?:\/|$)/.test(location.pathname))return;
  // Country is a display hint only. Show the nonmodal age notice to detected
  // U.S. visitors; Canadian and other visitors never receive a blocking gate.
  try{await window.AltaLocale?.countryReady;}catch{return;}
  if(window.AltaLocale?.country!=='US')return;
  const prior=read('ap-age-verified',null);
  // Earlier storefronts recorded the age actually confirmed, including regional
  // thresholds below 21. Migrate only a confirmation meeting the current floor.
  const legacy=typeof prior==='string' && /^welcome-[12]:(?:[A-Z]{2}|unknown):(\d{2})$/.exec(prior);
  const accepted=document.cookie.split(';').some(entry=>entry.trim()===welcomeCookie);
  if(legacy && Number(legacy[1])>=minimumAge){
   if(!accepted)saveWelcome();
   else try{localStorage.removeItem('ap-age-verified');}catch{}
  }else if(!accepted){
   welcomeReady=true;
   age.addEventListener('cancel',event=>event.preventDefault());
   renderWelcome();
   const loading=$('[data-age-loading]',age),options=$('[data-age-options]',age);
   if(loading)loading.hidden=true;
   if(options)options.hidden=false;
   $$('button',age).forEach(button=>{button.disabled=false;});
   // Dismissing the banner never marks the user as verified.
   let dismissed=false;
   try{dismissed=localStorage.getItem('pure-age-notice-v1')==='dismissed';}catch{}
   if(!dismissed)requireAgeConfirmation();
  }
 }
 initializeWelcome().catch(()=>{});
})();
