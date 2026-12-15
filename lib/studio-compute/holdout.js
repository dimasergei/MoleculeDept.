'use strict';

// Match the version-one numeric worker's fixed CPython Random(4201) holdout
// without trusting a worker-selected list of easy examples. This reproduces
// the one-word MT19937 seed and the rejection sampler used by shuffle.
// It must never be used for identifiers, sampling secrets or authorization.
function shuffler(){
  const state=new Uint32Array(624);
  const mix=(i,m)=>Math.imul(state[i-1]^(state[i-1]>>>30),m);
  state[0]=19650218;
  for(let i=1;i<624;i++)state[i]=mix(i,1812433253)+i;
  let i=1;
  for(const [count,factor,seed] of [[624,1664525,true],[623,1566083941,false]]){
    for(let k=0;k<count;k++){
      state[i]=(state[i]^mix(i,factor))+(seed?4201:-i);
      if(++i===624){state[0]=state[623];i=1;}
    }
  }
  state[0]=0x80000000;
  let cursor=624;
  function next(){
    if(cursor===624){
      for(let j=0;j<624;j++){
        const bits=(state[j]&0x80000000)|(state[(j+1)%624]&0x7fffffff);
        state[j]=state[(j+397)%624]^(bits>>>1)^((bits&1)?0x9908b0df:0);
      }
      cursor=0;
    }
    let n=state[cursor++];
    n^=n>>>11;
    n^=(n<<7)&0x9d2c5680;
    n^=(n<<15)&0xefc60000;
    return (n^(n>>>18))>>>0;
  }
  return a=>{
    for(let i=a.length-1;i>0;i--){
      let j;
      do{j=next()>>>Math.clz32(i+1);}while(j>i);
      [a[i],a[j]]=[a[j],a[i]];
    }
  };
}
function partition(rows,binary){
  const shuffle=shuffler();
  const groups=binary?[[],[]]:[[]],train=[],test=[];
  for(let i=0;i<rows.length;i++)groups[binary?rows[i].at(-1):0].push(i);
  for(const group of groups){
    shuffle(group);
    const cutoff=Math.max(1,Math.floor(group.length/5));
    for(let i=0;i<group.length;i++)(i<cutoff?test:train).push(group[i]);
  }
  shuffle(train);
  return [train,test];
}
module.exports={partition};
