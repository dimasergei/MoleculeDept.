'use strict';

const {slug}=require('./runpod-api');
const {micros}=require('./hardware');
const int=(n,low,high)=>Number.isSafeInteger(n)&&n>=low&&n<=high;
// A signed heartbeat carries only the hardware offer, not the API response,
// deployment manifest, authentication material or operator filesystem paths.
function validated(profile,input) {
  if (!input||profile.engine!=='runpod') return null;
  const {inventory_verified_at,mode,gpu,count,region,volume,endpoint,memory_mib,minimum_mib,hourly_micros,expected_seconds,
    estimate_micros,maximum_micros,storage_micros,other_micros,idle_seconds,volume_gb,volume_tier,volume_set}=input;
  if (!['pod','serverless'].includes(mode)||!slug(region)||volume!=null&&!slug(volume)||
      (!volume?volume_gb!==0||volume_set!=null||volume_tier!=null:
        !int(volume_gb,10,4096)||!['STANDARD','HIGH_PERFORMANCE'].includes(volume_tier))||
      (volume_set!=null&&(typeof volume_set!=='string'||!/^[a-f0-9]{64}$/.test(volume_set)))||
      (profile.model_set&&profile.model_set!==volume_set)||profile.inventory_verified_at!==inventory_verified_at||
      (mode==='serverless'?!slug(endpoint):endpoint!=null)||!int(count,1,16)||
      typeof gpu!=='string'||!/^[A-Za-z0-9 ._()+-]{1,120}$/.test(gpu)||
      !int(memory_mib,1,1048576)||!int(minimum_mib,1,memory_mib)||
      !int(expected_seconds,1,profile.seconds)||!int(idle_seconds,1,120)||
      !int(hourly_micros,1,1e10)||!int(storage_micros,0,1e8)||!int(other_micros,0,1e8)||
      !int(estimate_micros,1,maximum_micros)||!int(maximum_micros,1,micros(profile.max_usd))) return null;
  const cost=seconds=>Math.ceil(hourly_micros*seconds/3600)+storage_micros+other_micros;
  if(cost(expected_seconds)!==estimate_micros||cost(profile.seconds)!==maximum_micros)return null;
  return {mode,gpu,count,region,volume:volume||null,endpoint:endpoint||null,memory_mib,minimum_mib,hourly_micros,
    expected_seconds,estimate_micros,maximum_micros,storage_micros,other_micros,idle_seconds,volume_gb,
    ...(inventory_verified_at?{inventory_verified_at}:{}),...(volume_tier?{volume_tier}:{}),...(volume_set?{volume_set}:{})};
}
module.exports={validated};
