'use strict';

// One continuous line of type follows the curved surface. Leave the spacing,
// kerning and ligatures to the browser, including while the font loads.
let sequence=0;
function cylinder(left,width,drop){
 const r=width/2,centre=left+r;
 function line(x,y,end,size,value,weight=600,fill='white',advance=0){
  const id='wrap-'+(++sequence);
  const rise=drop*(1-Math.sqrt(1-((x-centre)/r)**2));
  // Keep the path long enough for fallback fonts. The arc starts at the
  // left inset and ends at its mirror on the other side of the container.
  const d='M'+x+' '+(y-rise)+' A'+r+' '+drop+' 0 0 0 '+(2*centre-x)+' '+(y-rise);
  const available=end-x;
  const nominal=value.replace(/[iltI1 ]/g,'').length*.63+(value.match(/[iltI1 ]/g)||[]).length*.32;
  const fs=Math.min(size,available/nominal);
  // Project the run's actual advance around the cylinder as a single piece
  // of type. Short labels nearest the rim are more foreshortened.
  const theta=Math.asin((x-centre)/r);
  const span=r*Math.sin(theta+advance*fs/r)+centre-x;
  const fit=advance?' textLength="'+span.toFixed(2)+'" lengthAdjust="spacingAndGlyphs"':'';
  return '<g class="print" data-print="'+value+'"><defs><path id="'+id+'" d="'+d+'"/></defs>'+
   '<text'+fit+' font-size="'+fs+'" font-weight="'+weight+'" fill="'+fill+'"><textPath href="#'+id+'">'+value+'</textPath></text></g>';
 }
 function logo(x,y,s,fill='white'){
  const u=(x+15*s-centre)/r,cos=Math.sqrt(1-u*u),a=s*1.12*cos,b=-s*1.12*drop*u/r;
  const m=[a,b,0,s,x+15*(s-a),y-drop*(1-cos)-15*b].map(n=>n.toFixed(3));
  return '<use href="#PureMark" fill="'+fill+'" transform="matrix('+m.join(' ')+')"/>';
 }
 return {line,logo};
}
module.exports={cylinder};
