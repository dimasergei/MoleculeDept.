// A single cached particle layer. Stable positions for the still frame,
// including reduced motion. The burst animates a second copy as a unit.
module.exports=function aerosol(){
 let seed=371;
 const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 const layers=[.55,.8,1.1].map((stroke,i)=>{
  let dots='';
  for(let j=0;j<[730,390,140][i];j++){
   const t=Math.pow(random(),.78);
   const slope=(random()+random()+random()-1.5)*.43;
   const x=64+slope*(3+t*97);
   const y=111-t*99*(.81+random()*.19);
   dots+='M'+x.toFixed(1)+' '+y.toFixed(1)+'l'+(slope*.6).toFixed(1)+' -.6';
  }
  return '<path stroke-width="'+stroke+'" stroke-opacity="'+[.42,.67,.94][i]+'" d="'+dots+'"/>';
 });
 return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 112" fill="none" stroke="white" stroke-linecap="round">'+layers.join('')+'</svg>';
};
