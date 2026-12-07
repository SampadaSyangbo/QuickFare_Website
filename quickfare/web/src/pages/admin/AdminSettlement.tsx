// Nightly settlement per bus company (F-05): draft -> approved and locked.
import { useState } from 'react';
import { api } from '../../api';
import { todayKtm, useAction, useData } from '../../lib/hooks';
import { Alert, Button, Card, Empty, Field, Input, PageHeader, Spinner } from '../../components/ui';
import { SettlementCard } from './SettlementView';

export default function AdminSettlement() {
  const list = useData(() => api.listSettlements(), [], { live: true });
  const [date, setDate] = useState(todayKtm(-1));
  const [shown, setShown] = useState<string | null>(null);
  const gen = useAction(async () => {
    const s = await api.generateSettlement(date);
    setShown(s.id);
    await list.reload();
  });
  const approve = useAction(async (id: string) => {
    if (!confirm('Approve and lock this settlement? It can never be changed afterwards.')) return;
    await api.approveSettlement(id);
    await list.reload();
  });
  const current = list.data?.find((s) => s.id === shown) ?? list.data?.[0];
  return (
    <div>
      <PageHeader icon="🏦" title="Settlement" subtitle="What each bus company is owed per day. Yesterday's draft is made automatically after midnight (Nepal time)." />
      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <div className="space-y-4">
          <Card className="space-y-3">
            <Field label="Make or refresh a draft for"><Input type="date" max={todayKtm(-1)} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            {gen.error && <Alert>{gen.error}</Alert>}
            <Button className="w-full" busy={gen.busy} onClick={() => void gen.run()}>Generate</Button>
          </Card>
          <Card>
            <h2 className="mb-2 font-bold">Days</h2>
            {list.loading && !list.data ? <Spinner /> : !list.data?.length ? <p className="text-sm text-muted">None yet.</p> : (
              <ul className="space-y-1">
                {list.data.map((s) => (
                  <li key={s.id}>
                    <button onClick={() => setShown(s.id)} className={`flex min-h-11 w-full items-center justify-between rounded-lg px-3 text-left text-sm ${current?.id === s.id ? 'bg-brand-50 font-semibold text-brand-800' : 'hover:bg-stone-100'}`}>
                      <span>{s.date}</span><span>{s.status === 'APPROVED' ? '🔒' : '📝'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div>
          {approve.error && <Alert>{approve.error}</Alert>}
          {list.error ? <Alert>{list.error}</Alert> : !current ? <Empty icon="🏦">No settlement yet.</Empty> : (
            <SettlementCard
              s={current}
              action={current.status === 'DRAFT' && <Button busy={approve.busy} onClick={() => void approve.run(current.id)}>✅ Approve and lock</Button>}
            />
          )}
        </div>
      </div>
    </div>
  );
}
