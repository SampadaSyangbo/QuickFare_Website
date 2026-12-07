// Card and ledger lookup (A-05) and admin card control with reasons (A-06).
import { useState } from 'react';
import { api } from '../../api';
import type { CardDetail, PrintableCard } from '../../api/types';
import { formatCardNumber } from '../../core/cardNumber';
import { fmtTime, useAction, useData } from '../../lib/hooks';
import { parseRs } from '../../core/money';
import { Alert, Badge, Button, Card, Field, Input, Modal, Money, PageHeader, Pager, Spinner } from '../../components/ui';
import { PrintCards } from '../../components/PrintCards';
import { CardSearch } from '../staff/CardSearch';

export default function AdminCards() {
  const [picked, setPicked] = useState<CardDetail | null>(null);
  const [page, setPage] = useState(0);
  const [action, setAction] = useState<'BLOCK' | 'UNBLOCK' | 'REPLACE' | null>(null);
  const [reason, setReason] = useState('');
  const [printable, setPrintable] = useState<PrintableCard | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  const [adj, setAdj] = useState({ sign: 1, amount: '', reason: '' });
  const adjust = useAction(async () => {
    const p = parseRs(adj.amount);
    if (!p) throw new Error('Enter the amount in rupees, e.g. 25 or 12.50');
    await api.adjustBalance(picked!.card.id, adj.sign * p, adj.reason);
    setAdjusting(false);
    setAdj({ sign: 1, amount: '', reason: '' });
    const fresh = await api.findCards(picked!.card.cardNumber);
    if (fresh[0]) setPicked(fresh[0]);
  });
  const led = useData(() => (picked ? api.cardLedger(picked.card.id, page, 10) : Promise.resolve(null)), [picked?.card.id, page], { live: true });
  const act = useAction(async () => {
    const p = await api.adminCardAction(picked!.card.id, action!, reason);
    setAction(null);
    setReason('');
    if (p) setPrintable(p);
    const fresh = await api.findCards(picked!.card.cardNumber);
    if (fresh[0]) setPicked(fresh[0]);
  });

  if (printable) return <div><PageHeader icon="🪪" title="Replacement card" /><PrintCards cards={[printable]} onDone={() => setPrintable(null)} /></div>;

  return (
    <div>
      <PageHeader icon="💳" title="Cards" subtitle="Find any card, check its ledger, and block, unblock or replace it." />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <CardSearch onPick={(c) => { setPicked(c); setPage(0); }} selectedId={picked?.card.id} />
        {picked && (
          <div className="space-y-4">
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="font-mono text-lg font-semibold">{formatCardNumber(picked.card.cardNumber)}</div>
                  <div className="text-muted">{picked.card.holderName} · {picked.card.kind.toLowerCase()}</div>
                  <div className="text-sm text-muted">{picked.owner ? `Linked to ${picked.owner.fullName} (${picked.owner.phone})` : 'Not linked to an account'}</div>
                </div>
                <div className="text-right">
                  <div className="text-2xl font-bold"><Money paisa={picked.card.balancePaisa} /></div>
                  <div className="flex justify-end gap-1"><Badge value={picked.card.status} />{picked.card.discountType && <Badge value={picked.card.discountType} label={`${picked.card.discountType} to ${picked.card.discountExpiry}`} />}</div>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {picked.card.status === 'ACTIVE' && <Button variant="danger" onClick={() => setAction('BLOCK')}>Block</Button>}
                {picked.card.status === 'BLOCKED' && <Button variant="secondary" onClick={() => setAction('UNBLOCK')}>Unblock</Button>}
                {picked.card.status !== 'REPLACED' && <Button variant="secondary" onClick={() => setAction('REPLACE')}>Replace card</Button>}
                {picked.card.status !== 'REPLACED' && <Button variant="secondary" onClick={() => setAdjusting(true)}>± Adjust balance</Button>}
              </div>
            </Card>
            <Card>
              <h2 className="mb-3 font-bold">Ledger</h2>
              {led.loading && !led.data ? <Spinner /> : (
                <>
                  <ul className="divide-y divide-stone-100 text-sm">
                    {led.data?.rows.map((e) => (
                      <li key={e.id} className="flex justify-between gap-2 py-2">
                        <div className="min-w-0"><Badge value={e.type} label={e.type} /> <span className="text-muted">{fmtTime(e.createdAt)}</span><div className="truncate">{e.note}</div></div>
                        <div className="shrink-0 text-right"><Money paisa={e.amountPaisa} signed className="font-semibold" /><div className="text-xs text-muted"><Money paisa={e.balanceAfterPaisa} /></div></div>
                      </li>
                    ))}
                  </ul>
                  {led.data && <Pager page={page} total={led.data.total} size={10} onPage={setPage} />}
                </>
              )}
            </Card>
          </div>
        )}
      </div>
      <Modal open={adjusting} title="Adjust balance" onClose={() => setAdjusting(false)}>
        <div className="space-y-4">
          <p className="text-sm text-muted">Adds an ADJUSTMENT entry to the ledger. Old entries are never changed. The reason is saved in the audit log.</p>
          <Field label="Type" group>
            <div className="grid grid-cols-2 gap-2">
              {[[1, '+ Credit (add)'], [-1, '− Debit (take away)']].map(([sg, label]) => (
                <button key={sg} type="button" aria-pressed={adj.sign === sg} onClick={() => setAdj({ ...adj, sign: sg as number })}
                  className={`min-h-12 rounded-xl border-2 font-semibold ${adj.sign === sg ? 'border-brand-700 bg-brand-50 text-brand-800' : 'border-stone-200'}`}>{label}</button>
              ))}
            </div>
          </Field>
          <Field label="Amount (Rs.)"><Input inputMode="decimal" value={adj.amount} onChange={(e) => setAdj({ ...adj, amount: e.target.value })} /></Field>
          <Field label="Reason"><Input value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} placeholder="e.g. Bus breakdown - goodwill credit" /></Field>
          {adjust.error && <Alert>{adjust.error}</Alert>}
          <Button className="w-full" busy={adjust.busy} onClick={() => void adjust.run()}>Save adjustment</Button>
        </div>
      </Modal>
      <Modal open={!!action} title={`${action?.toLowerCase()} card`} onClose={() => setAction(null)}>
        <div className="space-y-4">
          {action === 'REPLACE' && <p className="text-sm text-muted">The old card stops working. Its balance moves to a new card with TRANSFER entries.</p>}
          <Field label="Reason (saved in the audit log)"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Passenger reported card lost" /></Field>
          {act.error && <Alert>{act.error}</Alert>}
          <Button className="w-full" busy={act.busy} onClick={() => void act.run()}>Confirm</Button>
        </div>
      </Modal>
    </div>
  );
}
