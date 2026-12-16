import {createRoot} from "react-dom/client";
import ProductDrawer from "@/components/product-drawer";
import FormatVariants from "@/components/format-variants";
import {getProduct} from "@/lib/products";
import {formatNames} from "@/lib/format-options";

// Only the requested dialog belongs to this root. The grid stays mounted and
// remains the focus/scroll target when the dialog closes.
const holder=document.createElement("div");
document.querySelector(".pure-page").append(holder);
const root=createRoot(holder);
export const hide=()=>root.render(null);
export function showFormat(index,target){
 root.render(<FormatVariants key={target} group={formatNames[index]} viewerOnly/>);
}
export function showProduct(id,size){
 const product=getProduct(id);
 if(!product)throw Error("Unknown catalog product");
 root.render(<ProductDrawer open product={product} initialSize={size}
  onProductChange={next=>showProduct(next)}
  onOpenChange={open=>{
   if(open)return;
   hide();
   if(history.state?.pureProductOverlay)history.back();
   else history.replaceState(null,"","/");
  }}/>);
}
