// US dollars only, with the same shape as the storefront locale hook.
const usd=value=>Number.isFinite(value)?new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(value):"—";
const money={ready:true,country:"US",currency:"USD",formatMoney:usd,formatCadMoney:usd,
 convertUsdAmount:value=>Number.isFinite(value)?value:0};
export const useLocaleMoney=()=>money;
