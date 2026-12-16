import {createRoot} from "react-dom/client";
import CartDrawer from "@/components/cart-drawer";

export function open(button){
 // Once mounted, the existing drawer owns both the header and the bag events.
 const slot=document.createElement("div");
 slot.style.display="contents";
 button.replaceWith(slot);
 createRoot(slot).render(<CartDrawer initiallyOpen/>);
}
