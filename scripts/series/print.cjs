'use strict';

// Advance widths for the bundled PureSans faces, ASCII 32–126, in 1/1000 em.
// Use the same dimensions during static rendering and on every platform.
const widths={
 400:[281,288,466,633,642,982,644,300,365,365,501,662,288,460,288,360,631,407,610,618,646,593,620,566,619,620,288,302,662,662,662,511,966,690,654,730,722,601,590,746,743,269,571,672,565,903,753,765,639,765,644,642,646,744,690,985,682,679,629,365,360,365,471,456,323,562,612,571,612,583,370,613,591,242,242,549,242,876,591,600,612,612,376,528,327,591,562,818,546,562,552,426,333,426,662],
 600:[252,321,523,644,650,1004,663,326,373,373,540,673,319,465,319,379,660,423,623,636,666,612,640,576,640,640,319,329,673,673,673,543,999,728,659,737,722,605,588,749,746,277,580,703,565,922,759,769,645,773,652,650,660,736,728,1020,720,713,652,373,379,373,481,469,351,574,624,583,624,591,389,625,612,262,262,569,262,900,612,609,624,624,397,549,353,612,587,839,569,588,566,455,359,455,673],
};
const matrix=(...values)=>'matrix('+values.map(v=>Math.round(v*1000)/1000).join(' ')+')';

// Project the printed strip onto an elliptical cross-section. Follow the
// tangent at each glyph centre so vertical stems stay upright on the product.
function cylinder(left,width,drop){
 const radius=width/2, centre=left+radius;
 const angle=x=>Math.asin((x-centre)/radius);
 function tangent(theta,y,scale,half,height=1){
  const a=scale*Math.cos(theta), b=-scale*drop*Math.sin(theta)/radius;
  return matrix(a,b,0,height,centre+radius*Math.sin(theta)-a*half,y-drop*(1-Math.cos(theta))-b*half);
 }
 function line(x,y,end,size,value,weight=600,fill='white'){
  const chars=Array.from(value), tracking=(weight===600?-.033:-.012)*size;
  const advances=chars.map(c=>(widths[weight][c.codePointAt(0)-32]??560)*size/1000);
  const length=advances.reduce((sum,w)=>sum+w+tracking,0)-tracking;
  const start=angle(x), scale=Math.min(1.06,radius*(angle(end)-start)/length);
  let pen=0;
  const ink=chars.map((char,i)=>{
   const half=advances[i]/2, theta=start+(pen+half)*scale/radius;
   pen+=advances[i]+tracking;
   return char===' '?'':'<text transform="'+tangent(theta,y,scale,half)+'">'+char+'</text>';
  }).join('');
  return '<g class="print" data-print="'+value+'" font-size="'+size+'" font-weight="'+weight+'" fill="'+fill+'">'+ink+'</g>';
 }
 function logo(x,y,s,fill='white'){
  const transform=tangent(angle(x+15*s),y,s*1.12,15,s);
  return '<use href="#PureMark" fill="'+fill+'" transform="'+transform+'"/>';
 }
 return {line,logo};
}
module.exports={cylinder};
