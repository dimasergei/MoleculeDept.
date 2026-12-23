'use strict';
const publicSlugs = require('../config/format-public-slugs.json');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {transformSync} = require('esbuild');
const {productHeader,publicFooter} = require('../lib/plain-shell.cjs');
const {catalogPacks} = require('../nextzy-app/lib/catalog-packs.ts');
const {catalogInk,packPrint} = require('../nextzy-app/lib/ink.js');
const groups = ['Products','Nasal sprays','Capsules','Pens','Creams','Supplies'];
const escape = value => value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

const {supplyPrice,packDisplay} = require('../nextzy-app/lib/supply-prices.ts');
const {skuKey} = require('../lib/commerce-eligibility.js');
const bySize = new Intl.Collator('en', {numeric:true});
const usd = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});

// Only the pack suffix identifies sale units. Strengths and capsule counts
// in the description must never be used as pack quantities.
function quantity(label) {
  const match = /(?:^| \/ )(\d+) (?:Vials?|Bottles?|Sprays?|Pens?|Jars?|Stack|Pack|Count)$/.exec(label);
  return match && Number(match[1]) > 0 ? Number(match[1]) : null;
}

// Each selectable container size has its own projected print. Keep the
// commercial name and exact pack string in the table, off the illustration.
function artwork(row,key,unit) {
  const shape = {products:unit==='bottle'?'bottle':'vial','nasal-sprays':'spray',capsules:'bottle',pens:'pen',creams:'jar',supplies:'box'}[key];
  const src = shape === 'vial' ? '/assets/pure-vial.webp'
    : shape === 'pen' ? '/images/studio/pen-cutout.webp' : '/packshots/'+shape+'.webp';
  const names = shape === 'vial' && row.variants[0].endsWith(' / 1 Stack') ? row.name.split(' + ') : [row.name];
  const specs = ['spray','bottle','jar'].includes(shape)
    ? [...new Set(row.variants.map(value=>value.split(' / ')[0]))] : [];
  const items = names.map(name=>{
    if (shape === 'pen') return `<span class="pack-shot pack-pen"><img src="${src}" alt="" width="1400" height="1400"></span>`;
    let label = `<b></b><span>${escape(name)}</span>`;
    if (shape !== 'box') {
      const ink = catalogInk(shape,name,units(specs[0]||''));
      const print = packPrint(shape,name,specs[0]||'');
      const lines = specs.map((size,i)=>{
        const id = size.replace(/\s/g,'').toLowerCase();
        const path = i ? catalogInk(shape,name,units(size)).spec : ink.spec;
        return `<path data-printed-size="${escape(id)}" d="${path}"${i?' display="none"':''}/>`;
      }).join('');
      label = `<svg viewBox="0 0 ${ink.width} ${ink.height}" fill="currentColor"><title>${escape(print?print.title+' '+print.compound:name)}</title>`+
        `<path d="${ink.logo}" stroke="currentColor" stroke-width="${ink.width*.0022}"/><path d="${ink.title}"/>${lines}</svg>`;
    }
    return `<span class="pack-shot pack-${shape}"><img src="${src}" alt="" width="600" height="600"><span class="pack-label">${label}</span></span>`;
  });
  const html = `<div class="pack-art${names.length>1?' is-stack':''}" aria-hidden="true">${items.join('')}</div>`;
  return {src,html};
}

// Read quantities only from the pack suffix. The first number on a capsule
// label counts capsules per bottle, and a stack is priced as one set.
const alternatives = new Intl.ListFormat('en-CA',{type:'disjunction'});
const sizes = values => alternatives.format([...new Set(values)].sort(bySize.compare));
const units = text => text.replace(/(\d)\s*(mg|ml|iu)\b/gi,(_,n,u)=>n+' '+({mg:'mg',ml:'mL',iu:'IU'})[u.toLowerCase()])
  .replace(/\s*\+\s*/g,' + ');

function packCopy(row,key) {
  const labels = row.variants;
  const quantities = labels.map(quantity);
  const counts = sizes(quantities.filter(n=>n!==null).map(String));
  const specs = [...new Set(labels.map(label=>label.split(' / ')[0]))];
  const products = row.name.split(' + ');
  const stack = labels.length===1 && labels[0].endsWith(' / 1 Stack');
  if (stack) {
    const amounts = specs[0].split(' + ').map(units);
    const parts = products.map((name,index)=>amounts[index] ? name+' ('+amounts[index]+')' : name);
    const summary = products.length===amounts.length
      ? 'One stack includes '+new Intl.ListFormat('en-CA').format(parts)+'.'
      : 'One stack includes '+row.name+' ('+units(specs[0])+').';
    return {unit:'stack',heading:'Stack price',summary,description:summary+' See the total price for the complete stack.'};
  }

  const unit = key==='supplies' && row.name.startsWith('Pen Tips') ? 'tip'
    : labels.some(label=>/ \/ \d+ Vials?$/.test(label)) ? 'vial'
    : ({pens:'pen',creams:'jar',capsules:'bottle','nasal-sprays':'bottle',products:'bottle'})[key] || 'unit';
  const heading = labels.length===1 ? 'Pack price' : 'Compare packs';
  if (quantities.includes(null) || labels.length===1) {
    const summary = labels.length===1 ? 'Pack size '+labels[0]+'.' : 'Review the listed pack sizes and totals.';
    return {unit,heading,summary,description:row.name+'. '+summary};
  }
  const packs = counts+' '+(key==='nasal-sprays'?'spray ':'')+unit+'s';
  let summary, size;
  if (unit==='tip') {
    summary = 'Compare packs of '+counts+' tips by total price and cost per tip.';
  } else {
    const amounts = key==='capsules'
      ? sizes(specs.map(spec=>spec.split(' ')[0]))+' capsules'
      : sizes(specs.map(spec=>units(spec.split(' (')[0])));
    if (unit==='vial' && specs.length===1) size = amounts;
    const detail = specs.length===1 ? 'Each '+unit+' contains '+amounts+'.' : 'Choose '+amounts+' per '+unit+'.';
    summary = detail+' Compare packs of '+packs+'.';
  }
  const description = row.name+'. '+summary+(unit==='tip'?'':' See the total and price per '+unit+'.');
  return {unit,heading,summary,description,size};
}

function packOptions(row,key,slug,url,target,image,unit) {
  const id = 'format-'+key+'-'+encodeURIComponent(row.name);
  const variants = [];
  const rows = row.variants.map(label=>{
    const price = supplyPrice(id,label);
    const count = quantity(label);
    const link = url+'?size='+encodeURIComponent(label);
    const item = {'@type':'Product',name:row.name+' '+label,size:label,
      sku:skuKey(slug,label),url:link,image,brand:{'@type':'Brand',name:'Pure'}};
    let cell = '<td>Unavailable</td><td>—</td>';
    let option = escape(label);
    if (price) {
      if (![price.usdCents,price.cadCents].every(n=>Number.isSafeInteger(n)&&n>0)) throw Error('Invalid pack price '+id+' '+label);
      item.offers = {'@type':'Offer',url:link,priceCurrency:'USD',price:(price.usdCents/100).toFixed(2),availability:'https://schema.org/InStock'};
      // No-script readers get a complete, labelled USD table. With script
      // enabled the first visible prices come from the settled locale.
      const perUnit = count ? usd.format(Math.round(price.usdCents/count)/100) : '—';
      cell = `<td data-pack-usd="${price.usdCents}" data-pack-cad="${price.cadCents}"><noscript>${packDisplay(id,label,'USD')}</noscript></td>`+
        `<td data-pack-count="${count||''}"><noscript>${perUnit}</noscript></td>`;
      option = `<a href="/?size=${encodeURIComponent(label)}${target.slice(1)}">${option}</a>`;
    }
    variants.push(item);
    return '<tr><th scope="row">'+option+'</th>'+cell+'</tr>';
  });
  const table = `<table aria-labelledby="packs" data-pack-table>
    <thead><tr><th scope="col">Pack option</th><th scope="col">Total</th><th scope="col">Per ${unit}</th></tr></thead>
    <tbody>${rows.join('')}</tbody></table>`;
  return {table,variants};
}

// Some different pack configurations share an exact price. Compare only
// offers with the same total in both published currencies, before rounding.
function sameTotal({row,key,copy}) {
  if (!['capsules','creams'].includes(key)) return '';
  const totals = new Map();
  const id = 'format-'+key+'-'+encodeURIComponent(row.name);
  for (const label of row.variants) {
    const price = supplyPrice(id,label);
    const count = quantity(label);
    const size = Number(/^(\d+)(?: Caps|ml)/i.exec(label)?.[1]);
    if (!price || !count || !size) continue;
    const keyPrice = price.usdCents+'/'+price.cadCents;
    const other = totals.get(keyPrice);
    const unit = key==='capsules'?'capsules':'mL';
    if (other && count*size!==other.total) {
      return `<p>The prices for ${other.count} ${copy.unit}s of ${other.size} ${unit} and ${count} ${copy.unit}s of ${size} ${unit} are equal. The first pack contains ${other.total} ${unit} in total and the second contains ${count*size} ${unit}. To distinguish these two options on a receipt, check both the ${copy.unit} count and the size.</p>`;
    }
    totals.set(keyPrice,{count,size,total:count*size});
  }
  return '';
}

// Compare whole packs at one label size. Work from the published integer
// cents, and include a percentage only when it rounds the same in both markets.
function comparisonExample({row,key,copy},specs) {
  const {name,variants} = row;
  const {unit} = copy;
  if (unit==='stack') {
    const [first,middle,last] = name.split(' + ');
    const [a,b,c] = specs[0].split(' + ').map(units);
    return `If a purchase record shows two of these stacks, the line total is twice the price above. A component checklist for those two sets has two entries for ${first} at ${a}, two for ${middle} at ${b} and two for ${last} at ${c}. Keep the price on the two sets when reconciling the invoice. Entering that same price against each of the six individual items would triple the recorded cost.`;
  }
  if (unit!=='tip' && unit!=='jar' && specs.length!==1) return '';
  const spec = specs.at(-1);
  const id = 'format-'+key+'-'+encodeURIComponent(name);
  const prices = new Map();
  for (const label of variants) {
    if (unit==='tip' || label.startsWith(spec+' / ')) prices.set(quantity(label),supplyPrice(id,label));
  }
  function share(left,right) {
    if (![...left,...right].every(n=>prices.get(n))) return '';
    const ratios = ['usdCents','cadCents'].map(currency=>{
      const total = packs=>packs.reduce((sum,n)=>sum+prices.get(n)[currency],0);
      return Math.round(100*total(left)/total(right));
    });
    return ratios[0]===ratios[1] ? ` The first combination costs about ${ratios[0]} percent of the second at the listed pack prices.` : '';
  }
  if (unit==='tip') {
    const [small,large] = prices.keys();
    const packs = 1+large/small;
    return `For an inventory count of ${large+small} tips, one option combines a ${large}-count pack with a ${small}-count pack of ${name}. The other uses ${packs} of the smaller packs. Add the two different totals for the first option and multiply the smaller pack price by ${packs} for the second.${share([large,small],Array(packs).fill(small))} Either way, the inventory count is the same even though the number of packs on the receipt differs.`;
  }
  if (key==='capsules') {
    const count = parseInt(spec,10);
    return `A six-bottle order of ${name} contains ${count*6} capsules. One way to price that quantity is to add a single bottle to the five-bottle pack. Another is to double the three-bottle price.${share([5,1],[3,3])} For a cost per capsule across the entire order, divide each total by ${count*6}. Taking a simple average of the single and five-pack unit prices would give one bottle the same weight as five.`;
  }
  if (unit==='jar') {
    const size = parseInt(spec,10);
    return `For a comparison at ${size*6} mL, look at the ${size} mL jars of ${name}. Add the price of a five-jar pack to the price of one jar. Then compare that sum with the cost of two three-jar packs.${share([5,1],[3,3])} Both options give six jars of identical volume, so the difference between those totals comes entirely from the grouping of the jars.`;
  }
  if (key==='nasal-sprays') {
    return `For four bottles of ${name}, compare a three-bottle pack plus one single bottle with four singles. Add the first two row totals for the mixed order and multiply the single price by four for the other.${share([3,1],[1,1,1,1])} To record the average per bottle, divide the combined cost by four. Averaging the two unit prices directly gives the single bottle too much weight.`;
  }
  if (unit==='bottle') {
    const size = parseInt(spec,10);
    return `Suppose a purchase sheet calls for ${6*size} mL of ${name} in ${size} mL bottles. One line for a pack of five and another for a single bottle account for the full volume. Two packs of three give the same six bottles.${share([5,1],[3,3])} Add the five-pack and single prices before dividing by six to get the average cost per bottle across those two lines.`;
  }
  if (unit==='pen') {
    return `For eight pens under the ${units(spec)} listing, one option combines a five-pack and a three-pack of ${name}. A second option combines two three-packs and two singles. To check the second total, add the single price to the three-pack price and double the result.${share([5,3],[3,3,1,1])} A per-pen comparison uses eight as the divisor in both cases, even though the second order has twice as many packs.`;
  }
  return `A six-vial comparison for ${name} starts with the ${units(spec)} row for five vials. Add the price of one matching vial, then compare that sum with twice the three-vial pack price.${share([5,1],[3,3])} To find the average cost per vial across the first order, divide the combined total by six. A simple average of the two unit prices would count the single vial as heavily as the other five together.`;
}

// Examples must describe a real pack. Keep the part before the delimiter
// intact, including any parenthesized label, and count only the suffix.
function packGuide({row,key,copy},related) {
  const {name,variants} = row;
  const {unit} = copy;
  const specs = [...new Set(variants.map(label=>label.split(' / ')[0]))];
  const amounts = specs.map(spec=>units(spec.split(' (')[0]));
  const counts = [...new Set(variants.map(quantity))];
  const [,three,five,ten] = counts;
  const batch = '/research-documentation/batch-numbers-and-lot-labels';
  // A number shared by two labels can describe completely different fields.
  let labelNote = '';
  if (unit==='tip') {
    labelNote = 'When a receiving system shows a quantity of one, check the unit beside it. A single box can represent either pack size in this table. If the order confirmation and the carton disagree, keep the box label and send customer care a photo showing the item description and the printed count.';
  } else if (key==='products' && unit==='bottle') {
    if (/mg\/ml/i.test(specs[0])) labelNote = 'The value in parentheses is a concentration, expressed in milligrams per millilitre. The volume printed before it is the capacity of one bottle. When comparing supplier documents, keep these in separate fields. A match on bottle volume alone leaves the concentration unconfirmed, even when both documents have the same product name.';
    else if (name==='B12 (Cobalamin)') labelNote = 'The catalog also lists B-12 by mass. A bottle marked in millilitres and a vial marked in milligrams describe different measurements. The same number on the two labels can easily lead to a filing error. Include the container type and the full unit when requesting a supplier document for this bottle.';
  }
  function guide(title,first,second,records,check,link=batch,anchor='How to match batch numbers and lot labels') {
    const example = comparisonExample({row,key,copy},specs);
    return `<section class="pack-guide"><h2>${escape(title)}</h2><p>${escape(first)}</p><p>${escape(second)}</p>${sameTotal({row,key,copy})}${example?'<p data-pack-example>'+escape(example)+'</p>':''}</section>
<section class="pack-guide"><h2>${escape(records)}</h2><p>${escape(check)}</p>${labelNote?'<p>'+escape(labelNote)+'</p>':''}<a href="${link}">${escape(anchor)}</a></section>`;
  }
  if (unit==='stack') {
    const parts = name.split(' + ');
    const labels = specs[0].split(' + ').map(units);
    if (parts.length!==3 || labels.length!==parts.length) return '';
    const repeated = labels.find(amount=>labels.filter(value=>value===amount).length>1);
    const distinction = repeated
      ? `The ${repeated} marking occurs ${labels.every(value=>value===repeated)?'on all three entries':'twice'}. Keep the names next to those amounts so the entries remain distinct.`
      : `The ${labels[0]} and ${labels[2]} labels identify the first and last items respectively. Each amount belongs to just one entry.`;
    return guide('Reading the stack label',
      `The amounts follow the names from left to right. On a packing list, the first entry belongs to ${parts[0]}, the middle one to ${parts[1]} and the last to ${parts[2]}. ${distinction}`,
      `The price covers one complete set. Both columns show the same figure because the catalog counts one stack. For a price comparison with separate listings, first match all three names and amounts. Adding the three separate prices gives a comparable total. Dividing the stack price by three would only give an average.`,
      'Checking the individual records',
      `Start with the full label for each item. A report for ${parts[1]} at ${labels[1]} covers only the sample it identifies. Check the lot number on each label against its own report before filing the records together. A shared order number can connect the items to a purchase, but it cannot identify the batch for each component.`,
      '/research-documentation/single-materials-and-blends','Compare single materials, blends and separate sets');
  }
  if (unit==='tip') {
    const [small,large] = counts;
    const marks = /^(?:Pen Tips) (\d+)mm (\d+G)$/.exec(name);
    if (!marks || counts.length!==2 || !small || !large || large%small) return '';
    return guide('Comparing the two tip counts',
      `The two numbers in the product name describe the tip. The length is shown in millimetres and the gauge follows it. Both entries in the table carry the same ${marks[1]} mm and ${marks[2]} markings. The number in the pack option tells you how many tips the price covers.`,
      `One ${large}-count pack and ${large/small} packs of ${small} each give you ${large} tips. Compare the larger pack total with the smaller pack total multiplied by ${large/small}. The per-tip figure is useful for a quick check, but rounding can change the result if you multiply that figure back out.`,
      'Matching a supply order',
      `For a packing list, keep the number of packs separate from the number of tips. A line for one pack of ${small} should show ${small} individual tips. Include the length, gauge and count if you need to ask about a discrepancy. The tip listing does not specify which pens are compatible.`,
      '/shop/supplies','Browse the supply catalog');
  }
  // Skip comparisons when a new format lacks these counts, or the choices
  // vary by size. The price table remains usable with the exact source labels.
  const expected = key==='products' && unit==='bottle'?'1,3,5':'1,3,5,10';
  if (counts.join(',')!==expected ||
      specs.some(spec=>counts.some(n=>!variants.some(label=>label.startsWith(spec+' / ') && quantity(label)===n)))) return '';
  if (key==='capsules') {
    const perBottle = specs.map(spec=>Number(/^(\d+) Caps(?:ules)?\b/.exec(spec)?.[1]));
    if (!perBottle.every(n=>n>0)) return '';
    const [small] = perBottle;
    const options = perBottle.length>1
      ? `At ${three} bottles, the choices work out to ${alternatives.format(perBottle.map(n=>String(n*three)))} capsules in total. The bottle count stays the same, so a comparison by bottle price alone misses the difference in contents.`
      : `The ${three}-bottle pack contains ${three*small} capsules in total. The ${five}-bottle pack contains ${five*small}, and the ${ten}-bottle pack contains ${ten*small}. Each of those counts is spread across separate bottles.`;
    const comparison = perBottle.includes(small*2)
      ? `For the same count in two different bottle sizes, compare ${ten} bottles of ${small} with ${five} bottles of ${small*2}. Both contain ${ten*small} capsules in total, so their pack prices are directly comparable. The final column gives the price per bottle.`
      : `To compare the cost per capsule in the five-bottle pack, divide the pack total by ${five*small}. Dividing by ${five} instead gives the price of a complete bottle. Start with the total to avoid carrying over a rounded figure.`;
    return guide('Capsules in a complete pack',
      `In the listing for ${name}, the first number gives the capsule count in one bottle. The number after the slash counts bottles in the pack. ${options}`,
      comparison,
      'Matching a bottle to a record',
      `Keep “${specs[0]}” together as one bottle description. A count such as ${small} on its own leaves out the amount printed for each capsule. If you are checking a report, look for the full product name, capsule format and lot number. A matching name on a different format does not establish a match for this bottle.`);
  }
  if (unit==='jar' || key==='products' && unit==='bottle') {
    const [small,large] = amounts.map(amount=>Number(/^(\d+) mL$/.exec(amount)?.[1]));
    if (!small || (amounts.length>1 && (!large || !ten || ten*small!==five*large))) return '';
    const example = large
      ? `For the same total volume, compare ${ten} jars of ${small} mL with ${five} jars of ${large} mL. Both packs contain ${ten*small} mL, distributed across different numbers of jars. Their total prices can be compared directly.`
      : `For a volume comparison, divide the total for ${three} ${unit}s by ${three*small} and the total for ${five} by ${five*small}. This gives a price per millilitre for each pack. The table shows the price per ${unit}, which uses the container count instead.`;
    return guide('Volume across the pack',
      `The volume on each line refers to a single ${unit} of ${name}. For example, the ${small} mL option totals ${three*small} mL across ${three} ${unit}s and ${five*small} mL across ${five}. The container size stays at ${small} mL in both packs.`,
      example,'What to check on the label',
      unit==='jar'
        ? `Both Veil formulas contain GHK-Cu and hyaluronic acid. The raised 8 identifies Veil⁸ with Snap-8. A size such as 60 mL can appear on both. Keep the ingredient wording from the full product name alongside the jar size and lot number when you compare a label with a product record.`
        : `The full single-bottle label reads “${specs[0]}”. Preserve the units and any text in parentheses when copying it to a purchase record. A total volume such as ${five*small} mL alone leaves the individual bottle size unclear. For a batch check, match the product name and the lot number on each bottle with the sample identified in the report.`,
      unit==='jar'?'/research-library/cosmetic-labels':batch,unit==='jar'?'Read the guide to cosmetic labels':'How to match batch numbers and lot labels');
  }
  const [first,second] = amounts;
  const spray = key==='nasal-sprays';
  const example = variants.find(label=>quantity(label)===three);
  const explanation = spray
    ? `The word “Spray” after the slash refers to a spray bottle. The count records how many bottles are in the pack. The row marked “${ten} Pack” follows the same convention and covers ${ten} bottles.`
    : second
      ? `There is also a ${second} option for the same pack count. Keep the amount per ${unit} fixed when comparing pack prices. A match on the number of ${unit}s alone can put two different labels side by side.`
      : `The ${first} label stays the same as the pack count changes. In the largest pack, each of the ${ten} ${unit}s still carries the same amount as the single ${unit}. The number of containers is the only choice in this table.`;
  const alternate = related.find(other=>baseName(other.row.name)===baseName(name));
  const shared = related.find(other=>other.row.variants.includes(example));
  const record = alternate
    ? `The catalog also lists ${alternate.row.name}${alternate.copy.unit==='vial'?' in vials':''}. Keep “${name}” and the ${unit} format together on the purchase record. A name shared across different formats can lead to the wrong report.`
    : shared
      ? `The option “${example}” also appears under ${shared.row.name}. The amount and container count alone leave the product unidentified. Keep the full name ${name} with that pack description when checking a purchase record.`
      : first.endsWith(' IU')
        ? `The ${name} label gives the amount in international units (IU). Keep that unit beside the value in your records. The number after the slash counts vials, while the number before it belongs to the individual vial label.`
        : `When looking up ${name}, keep the full product name and the amount per ${unit} together. The pack count belongs on the purchase record. Neither the pack size nor the catalog illustration identifies a particular batch.`;
  const distinction = !second ? '' : name.includes(' + ')
    ? ` The label gives one amount for ${name}. It does not show a breakdown by component.`
    : ` Keep the complete name “${name}” beside the amount. A number in the product name is separate from the count printed after the slash.`;
  return guide('Reading a '+unit+' pack option',
    `For ${name}, “${example}” lists ${first} per ${unit} and ${three} ${unit}s in the pack. ${explanation}`,
    `Two packs of ${five} and one pack of ${ten} give the same number of ${unit}s at ${first} each. Compare twice the five-pack total with the ten-pack total. Using the totals keeps rounding in the per-${unit} column from affecting the comparison.`,
    'Matching a '+unit+' to a report',record+distinction+` Compare the sample name and units on the report with the ${unit} label, then check the lot number character by character.`);
}

// The format pages are added after public asset optimization. Match its
// classic-script semantics and cache keys without touching the native URLs.
function publishAssets(destination) {
  const assets = path.join(destination,'assets');
  fs.mkdirSync(path.join(assets,'pure-static'),{recursive:true});
  function compact(file) {
    return transformSync(fs.readFileSync(file,'utf8'),{
      sourcefile:file,loader:path.extname(file).slice(1),target:'esnext',charset:'utf8',
      legalComments:'inline',minifyWhitespace:true,minifySyntax:false,minifyIdentifiers:false,treeShaking:false
    }).code;
  }
  for (const name of ['format-page.css','format-page-prices.js']) {
    fs.writeFileSync(path.join(assets,name),compact(path.join(__dirname,name)));
  }
  function shared(name) {
    const code = compact(path.join(__dirname,'..',name+'.js'));
    const hash = createHash('sha256').update(code).digest('hex').slice(0,16);
    const file = name+'.'+hash+'.js';
    fs.writeFileSync(path.join(assets,'pure-static',file),code);
    return '/assets/pure-static/'+file;
  }
  return {pricing:shared('display-pricing'),locale:shared('locale')};
}

// Neighbouring catalog entries share a format or comparison unit. Use only
// the final published routes, so a retired or consolidated page cannot leak in.
const baseName = name=>name.replace(/ (?:Nasal Spray|Premixed Pen|Capsules)$/,'');
function relatedPages(page,pages) {
  const peers = pages.filter(other=>other.family===page.family)
    .sort((a,b)=>bySize.compare(a.format,b.format)||bySize.compare(a.row.variants[0],b.row.variants[0])||bySize.compare(a.row.name,b.row.name));
  const index = peers.indexOf(page);
  const related = new Set([peers.at(index-1),peers[(index+1)%peers.length]]);
  related.delete(page);
  for (const other of pages) {
    if (other!==page && baseName(other.row.name)===baseName(page.row.name)) related.add(other);
  }
  return [...related];
}
function relatedLinks(related) {
  if (!related.length) return '';
  const links = Array.from(related,({slug,row})=>`<a href="/product/${slug}">${escape(row.name)}</a>`);
  return `<nav class="pack-related" aria-label="Related catalog pages"><h2>Other catalog entries</h2>${links.join('')}</nav>`;
}

function render(page,pages,assets) {
  const {row,key,url,slug,identitySlug,format,copy} = page;
  const related = relatedPages(page,pages);
  // The select ID contains an encoded name. Escape the whole ID for a URL fragment.
  const target = '/#'+encodeURIComponent('option-format-'+key+'-'+encodeURIComponent(row.name));
  const subject = copy.unit==='vial' ? 'Vial prices' : copy.unit==='stack' ? 'Stack price' : 'Pack prices';
  const fullTitle = row.name+(copy.size?' '+copy.size:'')+' | '+subject+' | Pure';
  const title = key==='creams' ? 'GHK-Cu Face Cream'+(slug.endsWith('snap-8')?' With Snap-8':'')+' (Veil) | Pure'
    : fullTitle.length>60 ? row.name+' | Pure' : fullTitle;
  const formula=key==='creams'?'GHK-Cu face cream with hyaluronic acid'+(slug.endsWith('snap-8')?' and Snap-8.':'.'):'';
  const description = formula?formula+' '+copy.summary:copy.description;
  const {src,html} = artwork(row,key,copy.unit);
  const image = new URL(src,url).href;
  const {table,variants} = packOptions(row,key,identitySlug,url,target,image,copy.unit);
  const data = {'@context':'https://schema.org',category:format,description,image,
    ...(variants.length===1 ? variants[0] : {'@type':'ProductGroup','@id':url+'#product-group',name:row.name,url,
      productGroupID:identitySlug,variesBy:['https://schema.org/size'],hasVariant:variants})};
  const schema = `<script type="application/ld+json" data-pack-schema>${JSON.stringify(data).replaceAll('<','\\u003c')}</script>`;
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)}</title><meta name="description" content="${escape(description)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website"><meta property="og:url" content="${url}">
<meta property="og:title" content="${escape(title)}"><meta property="og:description" content="${escape(description)}">
<meta property="og:image" content="${image}"><meta property="og:image:alt" content="Illustrative packaging for ${escape(format.toLowerCase())}">
<meta name="twitter:card" content="summary"><meta name="twitter:image" content="${image}">
<link rel="stylesheet" href="/assets/plain-store.css"><link rel="stylesheet" href="/assets/pure-light.css">
<link rel="stylesheet" href="/assets/format-page.css">
<script defer src="/assets/plain-store.js"></script>
<script defer src="${assets.pricing}"></script><script defer src="${assets.locale}"></script>
<script defer src="/assets/format-page-prices.js"></script>
${slug===identitySlug?schema:''}
</head><body>${slug!==identitySlug?schema:''}${productHeader}<main class="pack-page">
<div class="pack-intro">
  <p class="pack-category"><a href="/#catalog">Catalog</a> / ${({'Nasal sprays':'Mist',Capsules:'Caps',Creams:'Veil',Stacks:'Stack'})[format]||format}</p>
  <h1>${escape(row.name)}</h1>
  ${formula?'<p class="detail-blurb">'+escape(formula)+'</p>':''}
  ${html}
  <p class="pack-note">For laboratory research only. Not for human or animal use.</p>
</div>
<div class="pack-options">
  <div class="pack-heading"><h2 id="packs">${escape(copy.heading)}</h2><span data-pack-currency aria-live="polite"><noscript>USD</noscript></span></div>
  <p class="pack-note">${escape(copy.summary)}</p>
  ${table}
  <p class="pack-note">${copy.unit==='stack'?'Select the stack to review it in the catalog.':'Select a pack to review it in the catalog. Unit prices are rounded to the nearest cent.'}</p>
  <div class="pack-actions"><a class="ap-button" data-pack-target href="${target}">View in catalog</a><a href="/coas">Lab reports</a></div>
</div>
${packGuide(page,related)}
${relatedLinks(related)}
</main>${publicFooter}</body></html>\n`;
}

function publish(destination, products) {
  const sitemap = path.join(destination,'sitemap.xml');
  const xml = fs.readFileSync(sitemap,'utf8');
  if (!xml.includes('</urlset>')) throw Error('Missing sitemap closing tag');
  const ids = new Set(products.map(product=>product.id));
  const routes = new Map();
  const entries = [];
  const migrated = new Map();
  const candidates = Object.values(publicSlugs);
  if (new Set(candidates).size!==candidates.length) throw Error('Non-bijective format URL map');
  const assets = publishAssets(destination);
  fs.mkdirSync(path.join(destination,'product'),{recursive:true});
  for (const group of groups) {
    const key = group.toLowerCase().replaceAll(' ','-');
    const rows = require('../nextzy-app/lib/variants/'+(key==='products'?'vials':key)+'.json');
    for (const source of rows) {
      const row = {...source, variants:[...source.variants].sort(bySize.compare)};
      if (ids.has(row.productId) || row.variants.every(label=>catalogPacks.some(p=>p.name===row.name && p.label===label))) continue;
      const identitySlug = 'format-'+key+'-'+row.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
      const slug = Object.hasOwn(publicSlugs,identitySlug) ? publicSlugs[identitySlug] : identitySlug;
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw Error('Invalid format URL '+slug);
      if (slug!==identitySlug) migrated.set(identitySlug,slug);
      if (routes.has(slug) || ids.has(slug)) throw Error('Duplicate product route '+slug);
      const url = 'https://getpurelabs.com/product/'+slug;
      const copy = packCopy(row,key);
      const format = key==='products'?{vial:'Vials',stack:'Stacks',bottle:'Bottles'}[copy.unit]:group;
      const family = ['Pens','Supplies'].includes(format)?'Pens and supplies'
        : ['Creams','Bottles'].includes(format)?'Volume in millilitres':format;
      routes.set(slug,{row,key,url,slug,identitySlug,format,copy,family});
      if (!xml.includes('<loc>'+url+'</loc>')) entries.push('  <url><loc>'+url+'</loc></url>');
    }
  }
  if (migrated.size!==Object.keys(publicSlugs).length) throw Error('Stale format URL mapping');
  const pages = [...routes.values()];
  for (const page of pages) {
    // The encoded option ID, SKU and amounts still use the original catalog key.
    // Change only printed titles, prose and structured-data names.
    const result=render(page,pages,assets)
      .replaceAll('GHK-Cu Face Cream (w/ Hyaluronic Acid &amp; Snap-8)','Veil⁸')
      .replaceAll('GHK-Cu Face Cream (w/ Hyaluronic Acid & Snap-8)','Veil⁸')
      .replaceAll('GHK-Cu Face Cream (w/ Hyaluronic Acid)','Veil');
    fs.writeFileSync(path.join(destination,'product',page.slug+'.html'),result);
  }
  const clean = xml.replace(/<url>\s*<loc>https:\/\/getpurelabs\.com\/product\/([a-z0-9-]+)<\/loc>(?:(?!<\/url>)[\s\S])*<\/url>\s*/g,
    (record,slug)=>Object.hasOwn(publicSlugs,slug) ? '' : record);
  for (const [old] of migrated) {
    const file=path.join(destination,'product',old+'.html');
    if (!fs.existsSync(file)) continue;
    const html=fs.readFileSync(file,'utf8');
    if (!html.includes('data-pack-schema')||!html.includes('https://getpurelabs.com/product/'+old))
      throw Error('Refusing to overwrite non-format product '+old);
    fs.unlinkSync(file);
  }
  const next = entries.length ? clean.replace('</urlset>',entries.join('\n')+'\n</urlset>') : clean;
  if (next!==xml) fs.writeFileSync(sitemap,next);
  console.log('Published '+routes.size+' format pages and added '+entries.length+' sitemap entries.');
}
module.exports = {publish};
