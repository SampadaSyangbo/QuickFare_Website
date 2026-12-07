// Shared helpers for QuickFare edge functions (Deno).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

export function env(name: string, fallback?: string): string {
  const v = Deno.env.get(name) ?? fallback;
  if (v === undefined) throw new Error(`Missing secret ${name}. Set it with: supabase secrets set ${name}=...`);
  return v;
}

/** Client that acts as the logged-in user (RLS and role checks apply). */
export function userClient(req: Request): SupabaseClient {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
}

/** Service-role client: only used to settle payments after the gateway confirms them. */
export function adminClient(): SupabaseClient {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
}

// ---------------------------------------------------------------- gateways
// eSewa ePay v2. Test values are eSewa's public sandbox values; replace with
// your merchant values (and ESEWA_ENV=live) when you have a merchant account.
export const esewa = () => {
  const live = env('ESEWA_ENV', 'test') === 'live';
  return {
    formUrl: live ? 'https://epay.esewa.com.np/api/epay/main/v2/form' : 'https://rc-epay.esewa.com.np/api/epay/main/v2/form',
    statusUrl: live ? 'https://epay.esewa.com.np/api/epay/transaction/status/' : 'https://rc.esewa.com.np/api/epay/transaction/status/',
    productCode: env('ESEWA_PRODUCT_CODE', 'EPAYTEST'),
    secret: env('ESEWA_SECRET_KEY', '8gBm/:&EnhH.1/q'),
  };
};

// Khalti KPG-2. Get a sandbox secret key from the Khalti test merchant dashboard.
export const khalti = () => {
  const live = env('KHALTI_ENV', 'test') === 'live';
  return {
    base: live ? 'https://khalti.com/api/v2/epayment/' : 'https://dev.khalti.com/api/v2/epayment/',
    secret: env('KHALTI_SECRET_KEY'),
  };
};

export async function hmacBase64(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
  return btoa(String.fromCharCode(...sig));
}

export function rupees(paisa: number): string {
  return paisa % 100 === 0 ? String(paisa / 100) : (paisa / 100).toFixed(2);
}
