// POST { paymentId }                -> called by the app when the passenger returns from the gateway
// POST { recheckPending: true }     -> scheduled job (send the service role key) to settle stuck payments
// Asks the gateway for the real status before crediting. Never trusts the redirect alone.
// qf_settle_payment credits a payment at most once, so repeated calls are safe (E-03).
import { adminClient, cors, esewa, env, json, khalti, rupees, userClient } from '../_shared/common.ts';

type Status = 'SUCCESS' | 'FAILED' | 'CANCELLED' | 'PENDING';

async function askGateway(p: { id: string; gateway: string; gateway_ref: string | null; amount_paisa: number }) {
  if (p.gateway === 'ESEWA') {
    const e = esewa();
    const url = `${e.statusUrl}?product_code=${encodeURIComponent(e.productCode)}&total_amount=${rupees(p.amount_paisa)}&transaction_uuid=${p.id}`;
    const res = await fetch(url);
    const body = await res.json().catch(() => ({}));
    const s = String(body.status ?? '').toUpperCase();
    const status: Status = s === 'COMPLETE' ? 'SUCCESS' : s === 'PENDING' || s === 'AMBIGUOUS' ? 'PENDING'
      : s === 'CANCELED' || s === 'CANCELLED' ? 'CANCELLED' : s === 'NOT_FOUND' ? 'PENDING' : 'FAILED';
    return { status, ref: body.ref_id ? `ESEWA-${body.ref_id}` : null, raw: body };
  }
  const k = khalti();
  const res = await fetch(k.base + 'lookup/', {
    method: 'POST',
    headers: { Authorization: `Key ${k.secret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ pidx: p.gateway_ref }),
  });
  const body = await res.json().catch(() => ({}));
  const s = String(body.status ?? '');
  let status: Status = s === 'Completed' ? 'SUCCESS' : s === 'Pending' || s === 'Initiated' ? 'PENDING'
    : s === 'User canceled' ? 'CANCELLED' : 'FAILED';
  if (status === 'SUCCESS' && Number(body.total_amount) !== p.amount_paisa) status = 'FAILED'; // amount must match
  return { status, ref: p.gateway_ref, raw: body };
}

async function settle(paymentId: string) {
  const admin = adminClient();
  const { data: p, error } = await admin.from('payments').select('*').eq('id', paymentId).single();
  if (error || !p) throw new Error('Payment not found');
  if (p.status === 'PENDING' && p.gateway !== 'CASH') {
    const g = await askGateway(p);
    if (g.status !== 'PENDING') {
      const { error: e2 } = await admin.rpc('qf_settle_payment', { p_payment: p.id, p_status: g.status, p_gateway_ref: g.ref, p_raw: g.raw });
      if (e2) throw new Error(e2.message);
    }
  }
  return p;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const body = await req.json();
    if (body.recheckPending) {
      if (req.headers.get('Authorization') !== `Bearer ${env('SUPABASE_SERVICE_ROLE_KEY')}`) return json({ error: 'Not allowed' }, 403);
      const since = new Date(Date.now() - 86400000).toISOString();
      const { data } = await adminClient().from('payments').select('id').eq('status', 'PENDING').neq('gateway', 'CASH').gte('created_at', since);
      for (const row of data ?? []) await settle(row.id).catch(() => {});
      return json({ checked: data?.length ?? 0 });
    }
    // the passenger must own the payment
    const user = userClient(req);
    const { data: who } = await user.auth.getUser();
    const { data: pay } = await adminClient().from('payments').select('payer_id').eq('id', body.paymentId).single();
    if (!who.user || !pay || pay.payer_id !== who.user.id) return json({ error: 'Payment not found' }, 404);
    await settle(body.paymentId);
    const { data: receipt, error } = await user.rpc('get_receipt', { p_payment: body.paymentId });
    if (error) return json({ error: error.message }, 400);
    return json(receipt);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
