// Cashier cash top-up with a printable receipt (A-07).
import { useState } from 'react';
import { api } from '../../api';
import type { CardDetail, Receipt } from '../../api/types';
import { formatCardNumber } from '../../core/cardNumber';
import { fmtTime, useAction } from '../../lib/hooks';
import { Alert, Button, Card, Field, Input, Money, PageHeader } from '../../components/ui';
import { CardSearch } from './CardSearch';
import { useAuth } from '../../auth/AuthContext';

export default function CashierTopup() {
  const { user } = useAuth();
  const [picked, setPicked] = useState<CardDetail | null>(null);
  const [amount, setAmount] = useState('');
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const top = useAction(async () => {
    const rupees = Number(amount);
    if (!Number.isInteger(rupees) || rupees < 10) throw new Error('Enter a whole amount of at least Rs. 10');
    const r = await api.cashTopup(picked!.card.id, rupees * 100);
    setReceipt(r);
    setPicked({ ...picked!, card: { ...picked!.card, balancePaisa: r.balancePaisa } });
    setAmount('');
  });

  return (
    <div>
      <PageHeader icon="💵" title="Cash top-up" subtitle="Find the passenger's card, take the cash, and print a receipt." />
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="no-print"><CardSearch onPick={(c) => { setPicked(c); setReceipt(null); }} selectedId={picked?.card.id} /></div>
        <div>
          {receipt ? (
            <Card className="space-y-3">
              <div className="text-center">
                <div className="text-4xl" aria-hidden>🧾</div>
                <h2 className="text-xl font-bold">QuickFare cash receipt</h2>
              </div>
              <div className="space-y-2 rounded-xl bg-stone-50 p-4 text-sm">
                <div className="flex justify-between"><span>Card</span><span className="font-mono">{formatCardNumber(receipt.cardNumber)}</span></div>
                <div className="flex justify-between"><span>Amount received</span><b><Money paisa={receipt.amountPaisa} /></b></div>
                <div className="flex justify-between"><span>New balance</span><b><Money paisa={receipt.balancePaisa} /></b></div>
                <div className="flex justify-between"><span>Time</span><span>{fmtTime(receipt.at)}</span></div>
                <div className="flex justify-between"><span>Cashier</span><span>{user?.fullName}</span></div>
                <div className="flex justify-between"><span>Receipt no.</span><span className="font-mono">{receipt.paymentId.slice(0, 8).toUpperCase()}</span></div>
              </div>
              <div className="no-print flex gap-2">
                <Button variant="secondary" className="flex-1" onClick={() => window.print()}>🖨️ Print receipt</Button>
                <Button className="flex-1" onClick={() => setReceipt(null)}>New top-up</Button>
              </div>
            </Card>
          ) : picked ? (
            <Card className="space-y-4">
              <div>
                <div className="font-mono text-lg font-semibold">{formatCardNumber(picked.card.cardNumber)}</div>
                <div className="text-muted">{picked.card.holderName}</div>
                <div className="mt-2 text-3xl font-bold"><Money paisa={picked.card.balancePaisa} /></div>
              </div>
              {picked.card.status !== 'ACTIVE' && <Alert kind="warning">This card is {picked.card.status.toLowerCase()} and cannot be topped up.</Alert>}
              <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void top.run(); }}>
                <Field label="Cash amount (Rs.)">
                  <Input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} className="text-2xl font-bold" />
                </Field>
                <div className="grid grid-cols-4 gap-2">
                  {[100, 200, 500, 1000].map((a) => <Button key={a} type="button" variant="secondary" onClick={() => setAmount(String(a))}>{a}</Button>)}
                </div>
                {top.error && <Alert>{top.error}</Alert>}
                <Button type="submit" variant="accent" className="w-full" busy={top.busy} disabled={picked.card.status !== 'ACTIVE'}>Add Rs. {amount || 0}</Button>
              </form>
            </Card>
          ) : (
            <Card className="text-center text-muted">Search for a card to start.</Card>
          )}
        </div>
      </div>
    </div>
  );
}
