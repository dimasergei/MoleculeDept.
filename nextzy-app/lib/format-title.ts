// Display only. The full catalog names still identify pack prices and saved bags.
export function formatTitle(name:string) {
 switch(name){
  case "GHK-Cu Face Cream (w/ Hyaluronic Acid)": return "HydraVeil";
  case "GHK-Cu Face Cream (w/ Hyaluronic Acid & Snap-8)": return "HydraVeil⁸";
  default: return name;
 }
}
