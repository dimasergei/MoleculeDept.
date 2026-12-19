import publicNavigation from "@/lib/public-navigation.json";

const storeLinks=()=>publicNavigation.map(([label,href])=><a key={href} href={href}>{label}</a>);

export function StoreNavigation(){
 return <nav className="pure-links" aria-label="Store">{storeLinks()}</nav>;
}
export function StoreMobileNavigation(){
 return <details className="pure-public-menu">
  <summary aria-label="Open navigation"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round"><path d="M4 9h16M4 15h16"/></svg></summary>
  <nav aria-label="Mobile store navigation">{storeLinks()}</nav>
 </details>;
}
