import Script from "next/script";
import publicNavigation from "@/lib/public-navigation.json";
import publicSubmenus from "@/lib/public-navigation-submenus.json";

type MenuGroup={heading:string;links:string[][]};
const submenus=publicSubmenus as Record<string,MenuGroup[]>;
function submenu(label:string,mode:"mobile"|"desktop"){
 const groups=submenus[label];
 if(!groups?.length)return null;
 const panel=<div className="pure-submenu-panel" role="group" aria-label={`${label} links`}>{groups.map(group=><section key={group.heading}>
  <h3>{group.heading}</h3>
  {group.links.map(([name,url])=><a href={url} key={name+":"+url}>{name}</a>)}
 </section>)}</div>;
 return mode==="desktop"?panel:<details className="pure-submenu" name="pure-submenu-mobile">
  <summary aria-label={`Show ${label} links`}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round"><path d="m6 9 6 6 6-6"/></svg></summary>
  {panel}
 </details>;
}
const storeLinks=(mode:"mobile"|"desktop")=>publicNavigation.map(([label,href])=><div className="pure-public-nav-item" key={href}>
 <a data-primary-link href={href}>{label}</a>
 {submenu(label,mode)}
</div>);

export function StoreNavigation(){
 return <nav className="pure-links" aria-label="Store"><Script src="/public-store-nav.js" strategy="afterInteractive"/>{storeLinks("desktop")}</nav>;
}
export function StoreMobileNavigation(){
 return <details className="pure-public-menu">
  <summary aria-label="Open navigation"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round"><path d="M4 9h16M4 15h16"/></svg></summary>
  <nav aria-label="Mobile store navigation">{storeLinks("mobile")}</nav>
 </details>;
}
