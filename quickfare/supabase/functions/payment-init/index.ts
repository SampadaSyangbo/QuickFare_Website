// POST { cardId, amountPaisa, gateway: 'ESEWA' | 'KHALTI' }
// Creates a PENDING payment (through start_recharge, as the logged-in passenger)
// and returns where to send the passenger to pay.
import { adminClient, cors, esewa, hmacBase64, env, json, khalti, rupees, userClient } from '../_shared/common.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const { cardId, amountPaisa, gateway } = await req.json();
    if (!Number.isInteger(amountPaisa) || amountPaisa % 100 !== 0) return json({ error: 'Recharge whole rupees only' }, 400);
    const user = userClient(req);
    const { data, error } = await user.rpc('start_recharge', { p_card: cardId, p_amount: amountPaisa, p_gateway: gateway });
    if (error) return json({ error: error.message }, 400);
    const paymentId: string = data.paymentId;
    const site = env('SITE_URL').replace(/\/$/, '');
    const returnUrl = `${site}/app/recharge/return/${paymentId}`;

    if (gateway === 'ESEWA') {
      const e = esewa();
      const total = rupees(amountPaisa);
      const message = `total_amount=${total},transaction_uuid=${paymentId},product_code=${e.productCode}`;
      return json({
        paymentId,
        redirect: {
          kind: 'form',
          action: e.formUrl,
          fields: {
            amount: total, tax_amount: '0', total_amount: total, transaction_uuid: paymentId, product_code: e.productCode,
            product_service_charge: '0', product_delivery_charge: '0', success_url: returnUrl, failure_url: `${returnUrl}?failed=1`,
            signed_field_names: 'total_amount,transaction_uuid,product_code', signature: await hmacBase64(e.secret, message),
          },
        },
      });
    }

    // KHALTI
    const k = khalti();
    const res = await fetch(k.base + 'initiate/', {
      method: 'POST',
      headers: { Authorization: `Key ${k.secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        return_url: returnUrl, website_url: site, amount: amountPaisa,
        purchase_order_id: paymentId, purchase_order_name: 'QuickFare card recharge',
      }),
    });
    const body = await res.json();
    if (!res.ok || !body.pidx) {
      await adminClient().rpc('qf_settle_payment', { p_payment: paymentId, p_status: 'FAILED', p_gateway_ref: null, p_raw: body });
      return json({ error: 'Khalti could not start the payment', detail: body }, 502);
    }
    // remember Khalti's pidx so payment-verify can look it up
    await adminClient().from('payments').update({ gateway_ref: body.pidx }).eq('id', paymentId);
    return json({ paymentId, redirect: { kind: 'url', url: body.payment_url } });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
