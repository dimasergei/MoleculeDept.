import {useId} from "react";
import type {Format} from "@/lib/format-options";
import styles from "./format-photo.module.css";

type Props={group:Format;name:string;selected:string};

function units(text:string){
 return text.replace(/(\d)(mg|mcg|ml|iu)\b/gi,(_,n,u)=>n+" "+({iu:"IU",ml:"mL"}[String(u).toLowerCase()]??u.toLowerCase()));
}

// Sizes in hundredths of the printable width. The arc follows the camera
// angle on each packshot, with a little tighter spacing towards the edges.
const print={
 vial:{size:17,drop:3},
 spray:{size:12.5,drop:2.8},
 bottle:{size:11.3,drop:2.4},
 jar:{size:6.6,drop:3.4}
};
function advance(char:string){
 if(/[ ilI.,:]/.test(char))return .26;
 if(/[()\-/ft]/.test(char))return .34;
 if(/[MWmw]/.test(char))return .82;
 return /[A-Z]/.test(char) ? .68 : .54;
}
function CurvedPrint({value,shape,small=false}:{value:string;shape:keyof typeof print;small?:boolean}){
 const id=useId();
 const {size,drop}=print[shape];
 const measure=(text:string)=>Array.from(text).reduce((total,c)=>total+advance(c),0);
 // Keep units beside their numbers and wrap the format name as one phrase.
 const words=value.split(/ (?!Spray\b|mc?g\b|mL\b|IU\b)/i);
 const font=Math.min(size*(small ? .78 : 1),97/Math.max(...words.map(measure)));
 const lines:string[]=[];
 for(const word of words){
  const previous=lines[lines.length-1];
  if(previous&&measure(previous+" "+word)*font<=97)lines[lines.length-1]+=" "+word;
  else lines.push(word);
 }
 const step=font*1.13;
 return <svg className={styles.arc} viewBox={`0 0 100 ${step*lines.length+drop}`} aria-hidden="true">
  <defs><path id={id} d={`M0 0 Q50 ${2*drop} 100 0`}/></defs>
  {lines.map((line,i)=>{
   let x=0;
   const dx=Array.from(line,(char,j)=>{
    const offset=j?-.07*font*(1-x/50)**2:0;
    x+=advance(char)*font;
    return offset.toFixed(2);
   });
   return <text key={i} transform={`translate(0 ${i*step+font*.82})`} fontSize={font}
    dx={dx.join(" ")} textLength={x*.96} lengthAdjust="spacingAndGlyphs">
    <textPath href={"#"+id}>{i<lines.length-1?line+" ":line}</textPath>
   </text>;
  })}
 </svg>;
}

function Vial({name,strength}:{name:string;strength:string}){
 return <span className={"pure-vial "+styles.vial}>
  <span className="pure-label">
   <strong className="pure-print"><i className="pure-label-mark"/>Pure</strong>
   <span className="pure-label-details">
    <span className="pure-label-name"><CurvedPrint value={name} shape="vial"/></span>
    <span className="pure-label-strength"><CurvedPrint value={strength} shape="vial" small/></span>
   </span>
  </span>
 </span>;
}

// One unprinted studio render per format, with a live label for the chosen size.
const packshot={
 "Nasal sprays":"spray",
 Capsules:"bottle",
 Pens:"pen",
 Creams:"jar",
 Supplies:"box"
} as const;

export default function FormatPhoto({group,name,selected}:Props){
 const [size,pack]=selected.split(" / ");
 const strength=units(size);
 if(group==="Products"&&!/^\d+ Bottles?$/.test(pack??"")){
  const names=name.split(" + ");
  const sizes=strength.split(" + ");
  const stack=pack==="1 Stack"&&names.length===3&&sizes.length===3;
  return <span className={"pure-catalog-photo "+(stack?styles.stack:styles.photo)} aria-hidden="true">
   {stack?names.map((part,i)=><Vial key={part} name={part} strength={sizes[i]}/>):<Vial name={name} strength={strength}/>}
  </span>;
 }
 const shape=group==="Products"?"bottle":packshot[group];
 const round=shape==="box"||shape==="pen"?null:shape;
 return <span className={`pure-catalog-photo ${styles.photo} ${styles[shape]}`} data-packshot={shape} aria-hidden="true">
  <span className={styles.packaging}>
   <strong className="pure-print"><i className="pure-label-mark"/>Pure</strong>
   <span>{round?<CurvedPrint value={name} shape={round}/>:name}</span>
   <small>{round?<CurvedPrint value={strength} shape={round} small/>:strength}</small>
  </span>
 </span>;
}
