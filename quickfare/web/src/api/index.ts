// Picks the data mode from .env:
//   VITE_DATA_MODE=local     -> everything in this browser (default, no setup)
//   VITE_DATA_MODE=supabase  -> real online database (needs VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY)
import type { Api } from './types';
import { LocalApi } from './local/localApi';
import { SupabaseApi } from './supabase/supabaseApi';

function make(): Api {
  const mode = import.meta.env.VITE_DATA_MODE ?? 'local';
  if (mode === 'supabase') {
    const url = import.meta.env.VITE_SUPABASE_URL;
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
    if (!url || !key) throw new Error('Supabase mode needs VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in web/.env');
    return new SupabaseApi(url, key);
  }
  return new LocalApi(window.localStorage, undefined, undefined, window.sessionStorage);
}

export const api: Api = make();
export const isLocal = api.mode === 'local';
export type { Api } from './types';
