import { useState } from 'react';
import { api } from '../../api';
import type { CardDetail } from '../../api/types';
import { formatCardNumber } from '../../core/cardNumber';
import { useAction } from '../../lib/hooks';
import { Alert, Badge, Button, Card, Empty, Input, Money } from '../../components/ui';

/** Search cards by number, phone or holder name (A-05). */
export function CardSearch({ onPick, selectedId }: { onPick: (c: CardDetail) => void; selectedId?: string }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<CardDetail[] | null>(null);
  const search = useAction(async () => setResults(await api.findCards(q)));
  return (
    <Card className="space-y-3">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void search.run(); }}>
        <Input aria-label="Search cards" placeholder="Card number, phone or name" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button type="submit" busy={search.busy}>Search</Button>
      </form>
      {search.error && <Alert>{search.error}</Alert>}
      {results && results.length === 0 && <Empty icon="🔎">No card found. Type at least 3 characters.</Empty>}
      {results && results.length > 0 && (
        <ul className="space-y-2">
          {results.map((r) => (
            <li key={r.card.id}>
              <button
                onClick={() => onPick(r)}
                className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left hover:bg-brand-50 ${selectedId === r.card.id ? 'border-brand-700 bg-brand-50' : 'border-stone-200'}`}
              >
                <div>
                  <div className="font-mono font-semibold">{formatCardNumber(r.card.cardNumber)}</div>
                  <div className="text-sm text-muted">{r.card.holderName}{r.owner ? ` · account ${r.owner.fullName} (${r.owner.phone})` : ' · not linked'} · {r.card.kind.toLowerCase()}</div>
                </div>
                <div className="text-right"><Money paisa={r.card.balancePaisa} className="font-bold" /><div><Badge value={r.card.status} /></div></div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
