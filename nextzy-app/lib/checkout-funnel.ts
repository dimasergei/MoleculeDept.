// Same-origin coarse telemetry only; the legacy tracker owns privacy and session deduplication.
type FunnelStage="cart"|"checkout";
type Tracker={mark(stage:FunnelStage):void;cohort():string|undefined};
function tracker():Tracker|undefined{
 if(typeof window==="undefined")return;
 return (window as Window & {PureFunnel?:Tracker}).PureFunnel;
}
export function markCheckoutFunnel(stage:FunnelStage){
 try{tracker()?.mark(stage);}catch{/* Measurement never blocks checkout. */}
}
export function checkoutFunnelDay(){
 try{
  const day=tracker()?.cohort();
  if(day&&/^\d{4}-\d{2}-\d{2}$/.test(day)&&day===new Date().toISOString().slice(0,10))return day;
 }catch{/* Missing telemetry is allowed. */}
}
