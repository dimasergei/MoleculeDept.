import type {Format} from "@/lib/format-options";
import styles from "./format-photo.module.css";

type Props={group:Format;name:string;selected:string};

function units(text:string){
 return text.replace(/(\d)(mg|mcg|ml|iu)\b/gi,(_,n,u)=>n+" "+({iu:"IU",ml:"mL"}[String(u).toLowerCase()]??u.toLowerCase()));
}

function Vial({name,strength}:{name:string;strength:string}){
 return <span className={"pure-vial "+styles.vial}>
  <span className="pure-label">
   <strong className="pure-print"><i className="pure-label-mark"/>Pure</strong>
   <span className="pure-label-details">
    <span className="pure-label-name" style={{fontSize:Math.min(5.8,78/name.length)+"cqw"}}>{name}</span>
    <span className="pure-label-strength" style={{fontSize:Math.min(4.7,52/strength.length)+"cqw"}}>{strength}</span>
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
 return <span className={`pure-catalog-photo ${styles.photo} ${styles[shape]}`} aria-hidden="true">
  <span className={styles.render} style={{backgroundImage:`url("/packshots/${shape}.webp")`}}/>
  <span className={styles.packaging}>
   <strong className="pure-print"><i className="pure-label-mark"/>Pure</strong>
   <span>{name}</span>
   <small>{strength}</small>
  </span>
 </span>;
}
