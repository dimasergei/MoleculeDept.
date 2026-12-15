'use strict';

// Use the same bounded parser before dispatch and when verifying results. Numeric
// CSV cells cannot contain commas, escaped quotes, formulas or newlines.
const tables=require('./tables');
const fail=()=>{throw Object.assign(Error('Check the numeric table.'),{workerCode:'INVALID_DATASET'});};
function check(ok){if(!ok)fail();}
const valid=x=>Number.isFinite(x)&&Math.abs(x)<=1e9;
const headers=values=>Array.isArray(values)&&values.length>0&&values.length<=257&&new Set(values).size===values.length&&
  values.every(k=>typeof k==='string'&&/^[a-zA-Z][a-zA-Z0-9_.-]{0,47}$/.test(k));
function parse(raw,mime) {
  if(mime==='text/csv'){
    const lines=raw.replace(/(?:\r\n|\r|\n)$/,'').split(/\r\n?|\n/,100002);
    check(lines.length>=2&&lines.length<=100001);
    const split=row=>{
      check(row.length<=26000);
      return row.split(',',258).map(cell=>{
        const v=cell.length>=2&&cell.startsWith('"')&&cell.endsWith('"')?cell.slice(1,-1):cell;
        check(v.length<=96);
        return v;
      });
    };
    const columns=split(lines.shift());
    check(headers(columns)&&lines.length*columns.length<=1048576);
    const rows=lines.map(line=>{
      const values=split(line);
      check(values.length===columns.length);
      return values.map(x=>{
        check(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(x.trim()));
        return Number(x);
      });
    });
    return {columns,rows};
  }
  check(mime==='application/json'&&!raw.includes('\\')&&raw.match(/"[^"]*"\s*:/g)?.length===2);
  const value=JSON.parse(raw);
  check(Object.keys(value).length===2);
  return value;
}
function checked(p,route,input,args) {
  if(p.model.id!==tables.model)return;
  check(tables.input(p,route.input,args.text)&&input.length===route.input.bytes);
  const raw=new TextDecoder('utf8',{fatal:true}).decode(input);
  if(p.task==='batch-inference'){
    const model=JSON.parse(raw);
    check(model.kind==='linear-model'&&['ridge-v1','logistic-v1'].includes(model.workflow));
    tables.result({model:tables.model,workflow:model.workflow,input:{sha256:model.source_sha256},
      operation:'training',version:model.version},input,route.input.mime);
    const {rows}=JSON.parse(args.text);
    check(rows.every(r=>r.length===model.features.length));
    return {model,rows};
  }
  const {columns,rows}=parse(raw,route.input.mime);
  check(headers(columns)&&Array.isArray(rows)&&rows.length>0&&rows.length<=100000&&rows.length*columns.length<=1048576&&
    rows.every(row=>Array.isArray(row)&&row.length===columns.length&&row.every(valid)));
  if(p.task==='training'){
    check(rows.length>=10&&columns.length>=2);
    if(p.workflow==='logistic-v1'){
      const counts=[0,0];
      for(const row of rows){const y=row.at(-1);check(y===0||y===1);counts[y]++;}
      check(counts.every(n=>n>=5));
    }
    const count=tables.deviceCount(p.version);
    check(count<=1||rows.length>=count*4096&&rows.length*columns.length>=count*32768);
  } else check(columns.length<=256);
  return {columns,rows};
}
module.exports={checked};
