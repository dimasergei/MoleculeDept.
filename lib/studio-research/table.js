'use strict';

// A Research observation can contain a deduplicated or truncated sample.
// Only copy a complete projection of the reviewed fields. The retained
// field list preserves the order even after a JSONB round trip.
const {createHash}=require('node:crypto');
const {problem}=require('../studio-network');
const {dataset,invalid}=require('./extract');
const {fields,uuid}=require('./crawl');
const hash=value=>createHash('sha256').update(value).digest('hex');
function project(snapshot){
  const evidence=snapshot?.evidence;
  const page=evidence?.pages?.[0],d=page?.dataset;
  if(!evidence||evidence.truncated||evidence.pages?.length!==1||!d||
    !['csv','json','file-csv','file-json'].includes(page.kind)||!Array.isArray(d.fields)||
    d.truncated!==false||!Number.isInteger(d.rows)||d.rows<1||d.rows>40||
    !Array.isArray(d.values)||d.values.length!==d.rows||d.rows!==d.unique_rows||
    !/^[a-f0-9]{64}$/.test(page.source_sha256))
    throw problem('INCOMPLETE_TABLE','Use a complete observation with 1 to 40 rows and no duplicates. For a larger dataset, attach the original to Work.',409);
  const checked=dataset(JSON.stringify(d.values),'json',d.fields);
  if(checked.unique_rows!==d.rows||checked.truncated)throw invalid();
  const table={columns:d.fields,rows:checked.values.map(record=>d.fields.map(key=>record[key]))};
  const content=JSON.stringify(table);
  try{require('../studio-compute/rows').read(Buffer.from(content),'application/json');}
  catch{throw problem('INVALID_DATASET','Some fields or values are incompatible with the table worker. Check the saved observation.',409);}
  return {content,source_sha256:page.source_sha256,rows:d.rows};
}
async function save(body,ctx){
  fields(body,['id','project_id','source_sha256','confirm']);
  if(!uuid(body.id)||body.confirm!==true||body.project_id!==null&&!uuid(body.project_id)||
    typeof body.source_sha256!=='string'||!/^[a-f0-9]{64}$/.test(body.source_sha256))throw invalid();
  const snapshot=await ctx.store.researchSnapshot(body.id);
  if(snapshot.id!==body.id||snapshot.thread_id||snapshot.project_id!==body.project_id)
    throw problem('RESEARCH_SCOPE','Open this observation in its original project.',409);
  const {content,rows,source_sha256}=project(snapshot);
  if(source_sha256!==body.source_sha256)throw problem('RESEARCH_CHANGED','Review the source again before saving the table.',409);
  const sha256=hash(content);
  const id=hash(['studio-research-table-v1',body.id,source_sha256,sha256].join('/'));
  const requestId=[id.slice(0,8),id.slice(8,12),'8'+id.slice(13,16),'b'+id.slice(17,20),id.slice(20,32)].join('-');
  const storage=ctx.files||require('../studio-files').createStudioFiles({db:ctx.db,store:ctx.store});
  const name='Research-'+body.id+'-'+source_sha256.slice(0,10)+'.json';
  const {file}=await storage.createArtifact({requestId,name,content,projectId:body.project_id,mime:'application/json'});
  const verified=await storage.verifyTableCopy({id:file.id,content,projectId:body.project_id,name});
  return {file:verified,snapshot_id:body.id,rows,source_sha256,sha256};
}
module.exports={project,save};
