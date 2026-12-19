export function BagIcon({className}:{className?:string}){
 return <svg aria-hidden="true" focusable="false" className={className} viewBox="0 0 24 24"
  width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
  <path d="M5 7h14q1 0 1 1v12q0 1-1 1H5q-1 0-1-1V8q0-1 1-1ZM8 7C8 1 16 1 16 7"/>
 </svg>;
}

export default function Bag({count}:{count:number}){
 return <span aria-hidden="true" className="inline-flex items-center gap-[.3em] font-mono font-normal leading-none">
  {count>0&&<span className="relative top-[.125em]">{count}</span>}
  <BagIcon/>
 </span>;
}
