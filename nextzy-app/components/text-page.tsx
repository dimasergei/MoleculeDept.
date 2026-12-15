"use client";

import type {ReactNode} from "react";
import {StoreHeader,StoreFooter} from "./store-shell";

type Props={title:string;updated?:string;children:ReactNode};

export default function TextPage({title,updated,children}:Props){
 return <div className="pure-page">
  <StoreHeader back/>
  <main className="pure-reading">
   <h1>{title}</h1>
   {updated&&<p className="pure-date">Updated {updated}</p>}
   {children}
  </main>
  <StoreFooter/>
 </div>;
}
