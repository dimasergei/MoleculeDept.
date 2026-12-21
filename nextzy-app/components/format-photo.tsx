import {catalogInk,packPrint} from "@/lib/ink";
import type {Format} from "@/lib/format-options";
import {formatTitle} from "@/lib/format-title";
import styles from "./format-photo.module.css";

type Props={group:Format;name:string;selected:string;choices?:readonly string[]};

function units(text:string){
 return text.replace(/(\d)(mg|mcg|ml|iu)\b/gi,(_,n,u)=>n+" "+({iu:"IU",ml:"mL"}[String(u).toLowerCase()]??u.toLowerCase()));
}

// All round packages use the same projected print as the studio photographs.
// Only vials need the paper layer. Other packshots already include the label.
function CurvedPrint({shape,name,strength,choices}:{
 shape:"vial"|"spray"|"bottle"|"jar";name:string;strength:string;choices?:readonly string[]
}){
 const ink=catalogInk(shape,name,strength);
 // Family comparison cards are static clones of the catalog. Ship one outline
 // per distinct container size so changing a pack never substitutes flat text.
 const sizes=choices?[...new Set([strength,...choices.map(s=>units(s.split(" / ")[0]))])]:null;
 return <svg className={styles.arc} viewBox={`0 0 ${ink.width} ${ink.height}`} aria-hidden="true"
  data-catalog-ink="" xmlns="http://www.w3.org/2000/svg" color={shape==="vial"?"#fff":"#1e1e22"} fill="currentColor">
  <path d={ink.logo} stroke="currentColor" strokeWidth={ink.width*.0022}/>
  <path d={ink.title}/>
  {sizes?sizes.map((size,i)=><path key={size}
    data-printed-size={size.replace(/\s/g,"").toLowerCase()}
    data-printed-value={packPrint(shape,name,size)?.amount||size}
    display={i?"none":undefined}
    d={i?catalogInk(shape,name,size).spec:ink.spec}/>):<path d={ink.spec}/>}
 </svg>;
}

export function Vial({name,strength}:{name:string;strength:string}){
 return <span className={"pure-vial "+styles.vial} aria-hidden="true" data-copper={name==="GHK-Cu"||name==="Glow"?true:undefined}>
  <span className="pure-label">
   <strong className="pure-print"><i className="pure-label-mark"/></strong>
   <span className="pure-label-details">
    <span className="pure-label-name">{name}</span>
    <span className="pure-label-strength">{strength}</span>
   </span>
   <CurvedPrint name={name} strength={strength} shape="vial"/>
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

export default function FormatPhoto({group,name,selected,choices}:Props){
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
 if(shape==="pen")return <span className={"pure-catalog-photo "+styles.photo+" "+styles.pen} data-packshot="pen" aria-hidden="true"/>;
 const round=shape==="box"?null:shape;
 const print=packPrint(shape,name,strength);
 return <span className={`pure-catalog-photo ${styles.photo} ${styles[shape]}`} data-packshot={shape} aria-hidden="true">
  <span className={styles.packaging}>
   <strong className="pure-print"><i className="pure-label-mark"/></strong>
   <span>{print?.title||formatTitle(name)}</span>
   {print&&<small>{print.compound}</small>}
   <small data-printed-text="">{print?.amount||strength}</small>
   {round&&<CurvedPrint name={name} strength={strength} shape={round} choices={choices}/>}
  </span>
 </span>;
}
