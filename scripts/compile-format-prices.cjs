'use strict';
// Usage: node scripts/compile-format-prices.cjs --source source-index.json prices.json ...
// Repeating a verified observation is safe. Conflicting prices, unsupported sizes,
// duplicate source identities and attempts to replace existing catalog units fail.
const fs=require('node:fs');
const path=require('node:path');
const {FX_PPM}=require('../lib/storefront-fx');
const {catalogPacks}=require('../nextzy-app/lib/catalog-packs.ts');
const schedulePath=path.resolve(__dirname,'../nextzy-app/lib/supply-pack-schedule.json');
const sqlPath=path.resolve(__dirname,'../supabase/migrations/20261216004101_supply_pack_pricing.sql');
const formats=['vials','nasal-sprays','capsules','pens','creams','supplies'];
const key=(id,size)=>JSON.stringify([id,size]);
const formatName=f=>f==='sprays'?'nasal-sprays':f;
const idFor=(f,name)=>'format-'+(f==='vials'?'products':f)+'-'+encodeURIComponent(name);
const allowed=new Map();
for(const f of formats){
 const rows=require('../nextzy-app/lib/variants/'+f+'.json');
 for(const {name,variants,sizes} of rows){
  const id=idFor(f,name);
  for(const size of variants){
   if(sizes?.[size]||catalogPacks.some(p=>p.name===name&&p.label===size))continue;
   const k=key(id,size);
   if(allowed.has(k))throw Error('Duplicate catalog key '+k);
   allowed.set(k,{id,name,size});
  }
 }
}
function mergePrices(existing,source,incoming){
 if(!Array.isArray(source)||!Array.isArray(existing)||!Array.isArray(incoming))throw Error('Expected JSON arrays');
 const byUrl=new Map();
 for(const row of source){
  if(typeof row.url!=='string'||!/^https:\/\/polarpeptides\.ca\/products\/[a-z0-9-]+\/$/.test(row.url)||
     byUrl.has(row.url)||!Array.isArray(row.variants)||!formats.includes(formatName(row.format)))
   throw Error('Invalid or duplicated source URL '+row.url);
  byUrl.set(row.url,row);
 }
 const prices=new Map();
 function add(id,name,size,cadCents,prior){
  const k=key(id,size);
  const target=allowed.get(k);
  if(!target||target.name!==name)throw Error('Unknown or already mapped catalog selection '+k);
  const usdCents=Math.round(cadCents*1000000/FX_PPM);
  if(!Number.isSafeInteger(cadCents)||cadCents<1||usdCents<1||usdCents>1000000||
     (prior&&prior.usdCents!==usdCents))throw Error('Invalid currency amount '+k);
  if(prices.has(k)&&(prior||prices.get(k).cadCents!==cadCents))throw Error('Conflicting prices for '+k);
  prices.set(k,{...target,cadCents,usdCents});
 }
 for(const p of existing)add(p.id,p.name,p.size,p.cadCents,p);
 for(const {format,name,url,label,cadCents} of incoming){
  const f=formatName(format),row=byUrl.get(url);
  if(!row||formatName(row.format)!==f||!row.variants.includes(label))
   throw Error('No matching source variant for '+name+' '+label);
  // The reference index appends editorial subtitles to the five stack names.
  const localName=f==='vials'&&label.endsWith(' / 1 Stack')?row.name.split(' | ')[0]:row.name;
  if(name!==row.name&&name!==localName)throw Error('Source product mismatch for '+url);
  add(idFor(f,localName),localName,label,cadCents);
 }
 return [...allowed.keys()].filter(k=>prices.has(k)).map(k=>prices.get(k));
}
function migration(sql,rows){
 const quote=value=>"'"+value.replaceAll("'","''")+"'";
 const values=rows.map(({id,name,size,cadCents,usdCents})=>
  '    ('+[quote(id),quote(name),quote(size),cadCents,usdCents].join(',')+')').join(',\n');
 const pattern=/(    -- BEGIN GENERATED PACKS\n)[\s\S]*?(\n    -- END GENERATED PACKS)/g;
 if(!rows.length||!sql.includes('p_rate not in (1000000,'+FX_PPM+')')||!sql.includes('when p_rate='+FX_PPM+' then')||
    sql.match(pattern)?.length!==1)throw Error('Review the migration and published currency rate.');
 return sql.replace(pattern,(_,head,tail)=>head+values+tail);
}
function read(file){
 const rows=JSON.parse(fs.readFileSync(file,'utf8'));
 if(!Array.isArray(rows))throw Error('Expected an array in '+file);
 return rows;
}
if(require.main===module){
 const [flag,index,...files]=process.argv.slice(2);
 if(flag!=='--source'||!index||!files.length)throw Error('Expected --source source-index.json prices.json ...');
 const current=read(schedulePath);
 const rows=mergePrices(current,read(index),files.flatMap(read));
 const sql=migration(fs.readFileSync(sqlPath,'utf8'),rows);
 fs.writeFileSync(sqlPath,sql);
 fs.writeFileSync(schedulePath,'[\n'+rows.map(p=>'  '+JSON.stringify(p)).join(',\n')+'\n]\n');
 console.log('Added '+(rows.length-current.length)+' prices. '+rows.length+' of '+allowed.size+' additional options mapped.');
}
module.exports={mergePrices,migration};
