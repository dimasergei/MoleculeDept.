import publicNavigation from "@/lib/public-navigation.json";
import publicSubmenus from "@/lib/public-navigation-submenus.json";

type MenuGroup={heading:string;links:string[][]};
const submenus=publicSubmenus as Record<string,MenuGroup[]>;
const storeLinks=(mode:"mobile"|"desktop")=>publicNavigation.map(([label,href])=><div className="pure-public-nav-item" key={href}>
 <a data-primary-link href={href}>{label}</a>
 {submenus[label]?.length>0&&<details className="pure-submenu" name={`pure-submenu-${mode}`}>
  <summary aria-label={`Show ${label} links`}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round"><path d="m6 9 6 6 6-6"/></svg></summary>
  <div className="pure-submenu-panel" aria-label={`${label} links`}>{submenus[label].map(group=><section key={group.heading}>
   <h3>{group.heading}</h3>
   {group.links.map(([name,url])=><a href={url} key={name+":"+url}>{name}</a>)}
  </section>)}</div>
 </details>}
</div>);

export function StoreNavigation(){
 return <nav className="pure-links" aria-label="Store">{storeLinks("desktop")}</nav>;
}
export function StoreMobileNavigation(){
 return <details className="pure-public-menu">
  <summary aria-label="Open navigation"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round"><path d="M4 9h16M4 15h16"/></svg></summary>
  <nav aria-label="Mobile store navigation">{storeLinks("mobile")}</nav>
 </details>;
}
