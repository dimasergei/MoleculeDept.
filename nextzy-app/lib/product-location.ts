const pattern=/^\/product\/([a-z0-9][a-z0-9-]*)(\/view)?\/?$/;

export function readProductPath(pathname:string){
 const match=pattern.exec(pathname);
 return match?{slug:match[1],viewer:Boolean(match[2])}:null;
}

export function productPath(slug:string,size?:string){
 return "/product/"+encodeURIComponent(slug)+(size?"?size="+encodeURIComponent(size):"");
}

export function closeViewerPath(href:string){
 const url=new URL(href),route=readProductPath(url.pathname);
 return route?.viewer?productPath(route.slug)+url.search:null;
}

export function viewerOfferPath(href:string,slug:string,size:string){
 const url=new URL(href);
 const route=readProductPath(url.pathname);
 if(!route)return null;
 url.pathname=productPath(slug)+(route.viewer?"/view":"");
 url.searchParams.set("size",size);
 return url.pathname+url.search;
}
