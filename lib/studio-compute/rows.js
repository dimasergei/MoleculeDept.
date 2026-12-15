'use strict';

// Pure bounded table interpreter. This same implementation is packaged in
// the isolated image and used to check its bytes against the original file.
const {createHash}=require('node:crypto');
const {version,workflow,task,maxBytes,safe,check,fold,names,json,parse,model}=require('./rows-plan');
const sha=data=>createHash('sha256').update(data).digest('hex');
const maxRows=25000,maxColumns=128,maxCells=150000;
const cell=v=>v===null||typeof v==='boolean'||(typeof v==='number'?Number.isFinite(v)&&Math.abs(v)<=Number.MAX_SAFE_INTEGER:
  safe(v)&&v.length<=4096);
const blank=v=>v===null||typeof v==='string'&&!v.trim();
const key=values=>JSON.stringify(values);
const get=(row,indices)=>indices.map(i=>row[i]);
const label=(columns,name)=>{
  const id=columns.findIndex(c=>fold(c)===fold(name));
  check(id!==-1);
  return id;
};
function table(columns,rows){
  check(names(columns,maxColumns)&&Array.isArray(rows)&&rows.length<=maxRows&&columns.length*rows.length<=maxCells);
  for(const row of rows)check(Array.isArray(row)&&row.length===columns.length&&row.every(cell));
  return {columns,rows};
}
function csv(source){
  let quoted=false,end=false,field='',row=[],count=0;
  const records=[];
  function push(){
    check(++count<=maxCells+maxColumns&&row.length<maxColumns);
    row.push(field);field='';end=false;
  }
  function line(){
    // A physically empty line is an all-empty record. A partial record
    // with too few fields still fails the rectangularity check.
    if(!field&&!row.length&&!end&&records.length)
      while(row.length<records[0].length-1)push();
    push();
    check(records.length<=maxRows);
    records.push(row);row=[];
  }
  for(let i=0;i<source.length;i++){
    const c=source[i];
    if(quoted){
      if(c==='"'){
        if(source[i+1]==='"'){field+='"';i++;}
        else {end=true;quoted=false;}
      }else field+=c;
    }else if(c===',')push();
    else if(c==='\n'||c==='\r'){
      if(c==='\r'&&source[i+1]==='\n')i++;
      line();
    }else if(c==='"'){
      check(!field&&!end);
      quoted=true;
    }else{
      check(!end);
      field+=c;
    }
    check(field.length<=4096);
  }
  check(!quoted);
  if(field||row.length||end)line();
  check(records.length>0);
  const header=records.shift().map(c=>c.trim());
  return table(header,records);
}
function read(data,mime){
  check(Buffer.isBuffer(data)&&data.length>0&&data.length<=maxBytes);
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(data);
  if(mime==='text/csv')return csv(raw);
  check(mime==='application/json');
  const value=json(raw);
  if(Array.isArray(value)){
    check(value.length>0&&value.length<=maxRows&&value[0]);
    const columns=Object.keys(value[0]);
    check(names(columns,maxColumns)&&columns.length*value.length<=maxCells);
    const rows=value.map(item=>{
      check(item&&typeof item==='object'&&!Array.isArray(item)&&Object.keys(item).length===columns.length);
      return columns.map(k=>{check(Object.hasOwn(item,k));return item[k];});
    });
    return table(columns,rows);
  }
  if(value?.schema===1&&Array.isArray(value.results)){
    // Accept precisely one extracted table. Treat the first row as column
    // names. Other browser observations must not become input values.
    const [item]=value.results;
    check(Object.keys(value).length===4&&/^[a-f0-9]{64}$/.test(value.source_sha256)&&
      /^158\.\d+\.\d+\.\d+$/.test(value.engine)&&value.results.length===1&&item?.op==='table'&&
      Object.keys(item).length===3&&typeof item.target==='string'&&Array.isArray(item.observed)&&
      item.observed.length<=250&&Array.isArray(item.observed[0])&&item.observed[0].length<=32&&
      item.observed.every(row=>Array.isArray(row)&&row.every(v=>typeof v==='string'&&v.length<=1024)));
    return table(item.observed[0],item.observed.slice(1));
  }
  check(value&&typeof value==='object'&&Object.hasOwn(value,'columns')&&Object.hasOwn(value,'rows'));
  if(Object.keys(value).length!==2)check(value.kind==='table'&&value.workflow===workflow&&value.version===version&&
    value.schema===1&&Object.keys(value).length===9&&['input_rows','source_sha256','plan_sha256'].every(k=>Object.hasOwn(value,k)));
  return table(value.columns,value.rows);
}

// Sum fixed-point values exactly. Require ordinary decimal notation with
// up to six fractional digits. A mean rounds once, half away from zero.
const scale=1000000n;
function decimal(value){
  if(typeof value!=='number'&&typeof value!=='string')return null;
  const m=String(value).trim().match(/^([+-]?)(\d{1,20})(?:\.(\d{1,6}))?$/);
  if(!m)return null;
  return (m[1]==='-'?-1n:1n)*(BigInt(m[2])*scale+BigInt((m[3]||'').padEnd(6,'0')));
}
function render(n){
  const positive=n<0n?-n:n;
  const text=(n<0n?'-':'')+String(positive/scale)+'.'+String(positive%scale).padStart(6,'0');
  const number=Number(text);
  return Math.abs(number)<=Number.MAX_SAFE_INTEGER&&decimal(number)===n?number:text.replace(/0+$/,'').replace(/\.$/,'');
}
// Keep the divisor a runtime parameter. Vercel's function tracer otherwise
// folds the initial 0n without seeing the increments or the empty-set guard.
function roundedMean(sum,count){
  return (sum+(sum<0n?-1n:1n)*(count/2n))/count;
}
function stats(values){
  let count=0n,sum=0n,min=null,max=null;
  for(const v of values){
    if(blank(v))continue;
    const number=decimal(v);
    if(number===null)return null;
    count++;sum+=number;
    if(min===null||number<min)min=number;
    if(max===null||number>max)max=number;
  }
  if(!count)return {sum:null,mean:null,min:null,max:null};
  const mean=roundedMean(sum,count);
  return {sum:render(sum),mean:render(mean),min:render(min),max:render(max)};
}
function profile({columns,rows}){
  const result=columns.map((name,i)=>{
    const values=rows.map(row=>row[i]).filter(v=>!blank(v)),numbers=stats(values);
    return [name,values.length,rows.length-values.length,new Set(values.map(key)).size,
      !!values.length&&!!numbers,numbers?.min??null,numbers?.max??null,numbers?.mean??null];
  });
  return table(['column','present','missing','distinct','numeric','min','max','mean'],result);
}
function filter(values,{test,value}){
  if(test==='blank')return blank(values);
  if(blank(values))return false;
  if(test==='present')return true;
  if(test==='contains')return String(values).includes(value);
  if(test==='eq'||test==='ne')return (String(values)===String(value))===(test==='eq');
  const a=decimal(values),b=decimal(value);
  check(a!==null&&b!==null);
  return test==='lt'?a<b:test==='le'?a<=b:test==='gt'?a>b:a>=b;
}
function sorted(rows,i,order){
  const entries=rows.map(row=>({row,value:row[i],num:decimal(row[i])}));
  const numeric=entries.every(e=>blank(e.value)||e.num!==null);
  const direction=order==='asc'?1:-1;
  for(const e of entries)e.by=blank(e.value)?null:numeric?e.num:String(e.value);
  entries.sort((a,b)=>a.by===b.by?0:a.by===null?1:b.by===null?-1:direction*(a.by<b.by?-1:1));
  return entries.map(e=>e.row);
}
function group({columns,rows},s){
  const keys=s.by.map(c=>label(columns,c));
  const metrics=s.metrics.map(m=>({...m,i:m.fn==='count'?-1:label(columns,m.column)}));
  const headers=[...get(columns,keys),...metrics.map(m=>m.i<0?'count':m.fn+'_'+columns[m.i])];
  check(names(headers,maxColumns));
  const buckets=new Map();
  for(const row of rows){
    const values=get(row,keys),id=key(values);
    if(!buckets.has(id)){
      check((buckets.size+1)*headers.length<=maxCells);
      buckets.set(id,{values,items:[]});
    }
    buckets.get(id).items.push(row);
  }
  const output=[];
  for(const {values,items} of buckets.values()){
    for(const m of metrics){
      if(m.i===-1)values.push(items.length);
      else {
        const numbers=stats(items.map(r=>r[m.i]));
        check(numbers);
        values.push(numbers[m.fn]);
      }
    }
    output.push(values);
  }
  return table(headers,output);
}
function apply(current,s){
  const {columns,rows}=current;
  if(s.op==='copy')return current;
  if(s.op==='profile')return profile(current);
  if(s.op==='group')return group(current,s);
  if(s.op==='clean')return {columns,rows:rows.filter(row=>!row.every(blank)).map(row=>row.map(v=>typeof v==='string'?v.trim():v))};
  if(s.op==='limit')return {columns,rows:rows.slice(0,s.count)};
  if(s.op==='select'){
    const indices=s.columns.map(c=>label(columns,c));
    return {columns:get(columns,indices),rows:rows.map(row=>get(row,indices))};
  }
  if(s.op==='distinct'){
    const indices=s.by?.map(c=>label(columns,c));
    const seen=new Set();
    return {columns,rows:rows.filter(r=>{
      const token=key(indices?get(r,indices):r);
      if(seen.has(token))return false;
      seen.add(token);
      return true;
    })};
  }
  const i=label(columns,s.column);
  if(s.op==='sort')return {columns,rows:sorted(rows,i,s.order)};
  check(s.op==='filter');
  return {columns,rows:rows.filter(r=>filter(r[i],s))};
}
function csvValue(v){
  if(v===null)return '';
  const text=String(v);
  // Quoting alone cannot stop spreadsheet formula evaluation. Refuse
  // dangerous exports so JSON stays available without changing cell data.
  check(!/^[\s\u200b-\u200f\ufeff]*[=+@＝＋＠\-－]|^[\t\r\n]/u.test(text)||decimal(v)!==null);
  return /[,"\n\r]|^\s|\s$/.test(text)?'"'+text.replaceAll('"','""')+'"':text;
}
function run(input,mime,text){
  const plan=parse(text);
  check(plan);
  const initial=read(input,mime);
  const {columns,rows}=plan.steps.reduce(apply,initial);
  const isCSV=plan.format==='csv';
  const output=isCSV?[columns,...rows].map(r=>r.map(csvValue).join(',')).join('\r\n')+'\r\n':
    JSON.stringify({schema:1,kind:'table',workflow,version,source_sha256:sha(input),plan_sha256:sha(JSON.stringify(plan)),
      input_rows:initial.rows.length,columns,rows});
  const data=Buffer.from(output);
  check(data.length<=maxBytes);
  return {text:'Read '+initial.rows.length+' rows. Saved '+rows.length+' rows and '+columns.length+' columns as '+
    plan.format.toUpperCase()+'. The source file is unchanged.',data,mime:isCSV?'text/csv':'application/json'};
}
function verify(route,input,text,output,mime,note){
  if(route.model!==model)return;
  check(route.workflow===workflow&&route.version===version&&route.operation===task&&
    input?.length===route.input?.bytes&&sha(input)===route.input.sha256&&Buffer.isBuffer(output));
  const expected=run(input,route.input.mime,text);
  check(expected.mime===mime&&expected.text===note&&expected.data.equals(output));
}
module.exports={read,run,verify};
