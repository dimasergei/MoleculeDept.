'use strict';

// Use only local synthetic fixtures. Never persist or evaluate generated code.
function check(ok){if(!ok)throw Error('Model compatibility check failed.');}

async function exercise(engine,p,binding,signal){
  const run=async(text,input)=>{
    const answer=await engine.run({profile:p,binding,signal:AbortSignal.any([signal,AbortSignal.timeout(p.seconds*1000)]),
      report:async()=>{},args:{text},input,
      route:{input:input?{mime:'image/png'}:null}});
    check(answer.state==='completed');
    return answer;
  };
  // Ignore generated prose, never evaluate it or include it in the config.
  if(p.task==='embeddings'){
    const vectors=[];
    for(const text of ['A large blue ocean.','Coffee beans.']){
      const {artifact}=await run(text);
      vectors.push(JSON.parse(artifact.data.toString('utf8')).vector);
    }
    check(vectors[0].length===vectors[1].length&&vectors[0].some((v,i)=>v!==vectors[1][i]));
    return {dimensions:vectors[0].length};
  }
  if(p.task==='vision'){
    for(const color of ['red','blue']){
      const image=await require('studio-sharp')({create:{width:256,height:256,channels:3,background:color}}).png().toBuffer();
      const result=await run('What color is this square? Respond with only the color name.',image);
      check(result.text.trim().toLowerCase().replace(/[.!]$/,'')===color);
    }
    return {colors:2};
  }
  if(p.task==='reranking'){
    const query='What is the capital of Italy?';
    const pair=['Rome is the capital of Italy.','The Atlantic is an ocean.'];
    for(const index of [0,1]){
      const documents=index?pair.toReversed():pair;
      const result=await run(JSON.stringify({query,documents}));
      const rows=JSON.parse(result.text);
      check(rows.length===2&&rows[0].index===index&&rows[0].relevance_score>rows[1].relevance_score);
    }
    return {orders:2};
  }
  const coding=p.task==='coding';
  const result=await run(coding?'What does this Python statement print? print(sum(i*i for i in range(4))) Respond with only the number.':
    'What is six multiplied by seven? Respond with only the number.');
  check(result.text.trim().replace(/[.!]$/,'')===(coding?'14':'42'));
  return {answer_checked:true};
}

module.exports={exercise};
