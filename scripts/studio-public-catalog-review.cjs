'use strict';

// Run on demand, outside CI. Fetch a single anonymous GET per public
// gateway. Exercise exactly the same selection code as Studio against
// that snapshot. The model never receives a request or a credential.
const providers=require('../lib/studio-standard-public');
const {bytes}=require('../lib/studio-response-limit');
const {hosted,compatible}=require('../lib/studio-compute/registry');
const {catalog,selectRoute,estimateCost}=require('../lib/studio-provider');

async function review(id,fetchImpl=fetch){
  if(!Object.hasOwn(providers,id))throw Error('Unknown public catalogue.');
  const {origin,discovery,models}=providers[id];
  const endpoint=origin+discovery;
  const check={provider:id,endpoint,checked_at:new Date().toISOString(),routes:[],inference_sent:false};
  try{
    const response=await fetchImpl(endpoint,{method:'GET',redirect:'error',credentials:'omit',cache:'no-store',
      headers:{Accept:'application/json'},signal:AbortSignal.timeout(15000)});
    check.status=response.status;
    if(!response.ok){await response.body?.cancel();return {...check,state:'unavailable'};}
    const data=await bytes(response,2*1024*1024);
    const rows=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data)).data;
    if(!Array.isArray(rows))throw Error('Invalid inventory.');
    check.rows=rows.length;
    const replay=async(url,options)=>{
      if(url!==endpoint||options.method!=='GET'||options.credentials!=='omit'||options.body)throw Error('Unsupported request.');
      return new Response(data,{headers:{'Content-Type':'application/json'}});
    };
    for(const [model] of models){
      const key='free/'+id+'/'+model;
      if(rows.filter(row=>row?.id===model).length!==1)continue;
      try{
        const found=await catalog({env:{},catalogProvider:'free',catalogModelId:key,fetchImpl:replay});
        const route=selectRoute({models:found,routing:{mode:'fixed_free',model_id:key},requirements:{context_tokens:1024,tools:false}});
        const entry=hosted(found[0]);
        if(!compatible(entry,{task:'text-generation',inputs:['text'],output:'text',tokens:1024})||
          entry.id!==key||route.model_id!==key||route.cost_kind!=='free'||route.policy?.allow_paid!==false||
          estimateCost(route,[{role:'user',content:'Review a short paragraph.'}])!==0)continue;
        check.routes.push({id:key,context_tokens:entry.context_length,output_tokens:route.max_tokens,tools:entry.tools});
      }catch{ /* A missing field or price change removes the candidate. */ }
    }
    return {...check,state:check.routes.length?'routable':'no_eligible_routes'};
  }catch{return {...check,state:'unavailable'};}
}
async function main(args){
  if(args.length!==1||args[0]!=='--public')throw Error('Use --public to review anonymous catalogues.');
  const report=await Promise.all(Object.keys(providers).map(id=>review(id)));
  console.log(JSON.stringify(report,null,2));
  if(report.some(item=>item.state!=='routable'))process.exitCode=1;
}
if(require.main===module)main(process.argv.slice(2)).catch(()=>{console.error('Use --public to review anonymous catalogues.');process.exitCode=1;});
module.exports={review};
