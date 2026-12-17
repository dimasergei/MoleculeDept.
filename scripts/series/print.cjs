'use strict';
const {project}=require('../../nextzy-app/lib/ink.js');

// The complete line, including the final glyph, follows the same elliptical
// cross section as the top and bottom edges of the printed label.
function cylinder(left,width,drop){
 const r=width/2,centre=left+r;
 function line(start,baseline,end,size,value,weight=600,fill='white'){
  const ink=project(value,weight,{left,width,drop,start,end,baseline,size});
  return '<g class="print" data-print="'+value+'"><title>'+value+'</title>'+
   '<path fill="'+fill+'" d="'+ink.path+'"/></g>';
 }
 function logo(x,y,s,fill='white'){
  const u=(x+15*s-centre)/r,cos=Math.sqrt(1-u*u),a=s*1.12*cos,b=-s*1.12*drop*u/r;
  const m=[a,b,0,s,x+15*(s-a),y-drop*(1-cos)-15*b].map(n=>n.toFixed(3));
  return '<use href="#PureMark" fill="'+fill+'" transform="matrix('+m.join(' ')+')"/>';
 }
 return {line,logo};
}
module.exports={cylinder};
