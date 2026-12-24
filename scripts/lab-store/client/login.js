// The login client alone, without the database and realtime parts of the library.
// Sessions saved by the earlier account pages keep working: the storage key is the same.
import {AuthClient} from '@supabase/supabase-js';

export async function accountClient() {
  const response = await fetch('/api/customer-config', {cache: 'no-store'});
  const config = await response.json().catch(() => null);
  if (!response.ok || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(config?.supabaseUrl || '') || !config.anonKey) throw Error('Your account is unavailable. Please try again.');
  return {auth: new AuthClient({
    url: config.supabaseUrl + '/auth/v1', headers: {apikey: config.anonKey, Authorization: 'Bearer ' + config.anonKey},
    storageKey: `sb-${new URL(config.supabaseUrl).hostname.split('.')[0]}-auth-token`,
    persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: 'pkce'
  })};
}
