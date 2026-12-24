export type AccountSession={access_token:string;user?:{email?:string;user_metadata?:{full_name?:string;first_name?:string;last_name?:string;
 alta_profile?:{phone?:string;shipping?:Record<string,string>}}}};
export type AuthClient={auth:{getSession:()=>Promise<{data:{session:AccountSession|null}}>;updateUser:(change:{data:object})=>Promise<{error:unknown}>}};

// Use the same persisted, refreshed session as the account pages.
export async function accountClient():Promise<AuthClient>{
 const site=window as Window&{supabase?:{createClient:(url:string,key:string,options:object)=>AuthClient}};
 if(!site.supabase)await new Promise<void>((resolve,reject)=>{
  const script=document.createElement("script");
  script.src="/assets/vendor/supabase.js";
  script.onload=()=>resolve();
  script.onerror=()=>{script.remove();reject(Error("Could not load your account. Please retry."));};
  document.head.append(script);
 });
 const response=await fetch("/api/customer-config",{cache:"no-store"});
 const config=await response.json().catch(()=>null) as {supabaseUrl:string;anonKey:string}|null;
 if(!response.ok||!site.supabase||!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(config?.supabaseUrl||"")||!config?.anonKey)
  throw Error("Your account is unavailable. Please retry.");
 return site.supabase.createClient(config.supabaseUrl,config.anonKey,{
  auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false,flowType:"pkce"}
 });
}
