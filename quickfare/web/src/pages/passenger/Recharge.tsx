// Online recharge (P-05, E-03). Local mode uses a built-in demo gateway page;
// Supabase mode sends the passenger to eSewa or Khalti (sandbox) and verifies on return.
import { useEffect, useRef, useState } from 'react';
import { api, isLocal } from '../../api';
import type { Receipt } from '../../api/types';
import { errorMessage } from '../../api/util';
import { formatCardNumber } from '../../core/cardNumber';
import type { Gateway } from '../../core/types';
import { navigate } from '../../lib/router';
import { fmtTime, useAction } from '../../lib/hooks';
import { Alert, Badge, Button, Card, Field, Input, Money, PageHeader, Select, Spinner } from '../../components/ui';
import { useI18n } from '../../lib/i18n';
import { useMyCard } from './useMyCard';

const AMOUNTS = [100, 200, 500, 1000];

export function Recharge() {
  const { t, num } = useI18n();
  const { cards, card, select, loading } = useMyCard();
  const [amount, setAmount] = useState('200');
  const [gateway, setGateway] = useState<Gateway>('ESEWA');
  const act = useAction(async () => {
    if (!card) return;
    const rupees = Number(amount);
    if (!Number.isInteger(rupees) || rupees < 10) throw new Error(t('Enter a whole amount of at least Rs. 10'));
    const start = await api.startRecharge(card.id, rupees * 100, gateway);
    if (start.redirect.kind === 'demo') navigate(`/app/recharge/demo/${start.paymentId}`);
    else if (start.redirect.kind === 'url') window.location.href = start.redirect.url;
    else {
      // eSewa needs a form POST
      const f = document.createElement('form');
      f.method = 'POST';
      f.action = start.redirect.action;
      for (const [k, v] of Object.entries(start.redirect.fields)) {
        const i = document.createElement('input');
        i.type = 'hidden';
        i.name = k;
        i.value = v;
        f.appendChild(i);
      }
      document.body.appendChild(f);
      f.submit();
    }
  });

  if (loading) return <Spinner />;
  if (!card) return <Alert>{t('No card found.')}</Alert>;
  return (
    <div className="mx-auto max-w-lg">
      <PageHeader icon="➕" title={t('Recharge')} subtitle={t('Add balance to your QuickFare card.')} />
      <Card className="space-y-5">
        {cards.length > 1 && (
          <Field label={t('Card')}>
            <Select value={card.id} onChange={(e) => select(e.target.value)}>
              {cards.map((c) => <option key={c.id} value={c.id}>{c.holderName} · {num(formatCardNumber(c.cardNumber))}</option>)}
            </Select>
          </Field>
        )}
        <div className="rounded-xl bg-stone-50 p-3 text-sm">{t('Current balance')}: <b><Money paisa={card.balancePaisa} /></b></div>
        <Field label={t('Quick amounts')} group>
          <div className="grid grid-cols-4 gap-2">
            {AMOUNTS.map((a) => (
              <button key={a} type="button" aria-pressed={amount === String(a)} onClick={() => setAmount(String(a))} className={`min-h-12 rounded-xl border font-semibold ${amount === String(a) ? 'border-brand-700 bg-brand-50 text-brand-800' : 'border-stone-300 bg-white'}`}>
                {num(a)}
              </button>
            ))}
          </div>
        </Field>
        <Field label={t('Amount (Rs.)')}>
          <Input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} />
        </Field>
        <Field label={t('Pay with')} group>
          <div className="grid grid-cols-2 gap-2">
            {(['ESEWA', 'KHALTI'] as const).map((g) => (
              <button key={g} type="button" aria-pressed={gateway === g} onClick={() => setGateway(g)} className={`min-h-14 rounded-xl border-2 font-bold ${gateway === g ? (g === 'ESEWA' ? 'border-green-600 bg-green-50 text-green-800' : 'border-purple-600 bg-purple-50 text-purple-800') : 'border-stone-200 bg-white'}`}>
                {g === 'ESEWA' ? 'eSewa' : 'Khalti'}
              </button>
            ))}
          </div>
        </Field>
        {!isLocal && <p className="text-xs text-muted">{t('Payments use the gateways\' test (sandbox) mode. No real money is taken.')}</p>}
        {act.error && <Alert>{act.error}</Alert>}
        <Button variant="accent" className="w-full" busy={act.busy} onClick={() => void act.run()}>{t('Pay Rs. {amount}', { amount: num(amount || 0) })}</Button>
      </Card>
    </div>
  );
}

/** Local demo mode only: stands in for the eSewa / Khalti payment page. */
export function DemoGateway({ paymentId }: { paymentId: string }) {
  const { t } = useI18n();
  const act = useAction(async (outcome: 'SUCCESS' | 'FAILED' | 'CANCELLED', duplicate = false) => {
    await api.demoGatewayCallback(paymentId, outcome);
    if (duplicate) await api.demoGatewayCallback(paymentId, outcome); // E-03: second callback must not credit again
    navigate(`/app/recharge/return/${paymentId}`, true);
  });
  return (
    <div className="mx-auto max-w-md">
      <Card className="space-y-4 border-2 border-dashed border-accent-500">
        <div className="text-sm font-bold uppercase tracking-wide text-accent-700">{t('Demo payment gateway')}</div>
        <p className="text-muted">{t('In local demo mode no real gateway is used. Choose what the gateway should answer:')}</p>
        {act.error && <Alert>{act.error}</Alert>}
        <Button className="w-full" busy={act.busy} onClick={() => void act.run('SUCCESS')}>✅ {t('Payment successful')}</Button>
        <Button variant="secondary" className="w-full" busy={act.busy} onClick={() => void act.run('SUCCESS', true)}>🔁 {t('Success, sent twice (duplicate callback)')}</Button>
        <Button variant="secondary" className="w-full" busy={act.busy} onClick={() => void act.run('FAILED')}>❌ {t('Payment failed')}</Button>
        <Button variant="ghost" className="w-full" busy={act.busy} onClick={() => void act.run('CANCELLED')}>{t('Cancel')}</Button>
      </Card>
    </div>
  );
}

export function RechargeReturn({ paymentId }: { paymentId: string }) {
  const { t, num } = useI18n();
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const tries = useRef(0);
  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const r = await api.confirmRecharge({ paymentId });
        if (!alive) return;
        setReceipt(r);
        // pending: ask again a few times (the server also rechecks later)
        if (r.status === 'PENDING' && tries.current++ < 5) window.setTimeout(check, 4000);
      } catch (e) {
        if (alive) setErr(errorMessage(e));
      }
    };
    void check();
    return () => {
      alive = false;
    };
  }, [paymentId]);

  if (err) return <div className="mx-auto max-w-md"><Alert>{err}</Alert></div>;
  if (!receipt) return <Spinner label={t('Checking your payment with the gateway...')} />;
  const ok = receipt.status === 'SUCCESS';
  return (
    <div className="mx-auto max-w-md">
      <Card className="space-y-4 text-center">
        <div className="text-5xl" aria-hidden>{ok ? '✅' : receipt.status === 'PENDING' ? '⏳' : '❌'}</div>
        <h1 className="text-2xl font-bold">{ok ? t('Recharge successful') : receipt.status === 'PENDING' ? t('Payment pending') : t('Payment not completed')}</h1>
        {!ok && receipt.status !== 'PENDING' && <p className="text-muted">{t('Your balance has not changed.')}</p>}
        {receipt.status === 'PENDING' && <p className="text-muted">{t('We are still waiting for the gateway. We will keep checking - you can leave this page.')}</p>}
        <div className="space-y-2 rounded-xl bg-stone-50 p-4 text-left text-sm">
          <div className="flex justify-between"><span>{t('Amount')}</span><b><Money paisa={receipt.amountPaisa} /></b></div>
          <div className="flex justify-between"><span>{t('Status')}</span><Badge value={receipt.status} label={t(receipt.status)} /></div>
          <div className="flex justify-between"><span>{t('Card')}</span><span className="font-mono">{num(formatCardNumber(receipt.cardNumber))}</span></div>
          <div className="flex justify-between"><span>{t('Paid with')}</span><span>{receipt.gateway}</span></div>
          <div className="flex justify-between"><span>{t('Time')}</span><span>{num(fmtTime(receipt.at))}</span></div>
          <div className="flex justify-between"><span>{t('Receipt no.')}</span><span className="font-mono text-xs">{receipt.paymentId.slice(0, 8).toUpperCase()}</span></div>
          <div className="flex justify-between border-t border-stone-200 pt-2 text-base"><span>{t('New balance')}</span><b><Money paisa={receipt.balancePaisa} /></b></div>
        </div>
        <div className="no-print flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => window.print()}>🖨️ {t('Print')}</Button>
          <Button className="flex-1" onClick={() => navigate('/app')}>{t('Back to my card')}</Button>
        </div>
      </Card>
    </div>
  );
}
