// Suspicious activity alerts (A-12).
import { useState } from 'react';
import { api } from '../../api';
import type { FlagKind, SuspiciousFlag } from '../../core/types';
import { formatCardNumber } from '../../core/cardNumber';
import { fmtTime, useAction, useData } from '../../lib/hooks';
import { Alert, Badge, Button, Empty, PageHeader, Select, Spinner, Table } from '../../components/ui';

const KIND: Record<FlagKind, string> = {
  IMPOSSIBLE_TRAVEL: '🚌🚌 Two buses at once',
  BLOCKED_CARD_SCAN: '🔒 Blocked card used',
  QR_REPLAY: '📸 Old or copied QR code',
  EXCESSIVE_PENALTIES: '⏱️ Many forgotten tap-outs',
  EXCESSIVE_CORRECTIONS: '✏️ Many self-corrections',
  LARGE_CORRECTION: '💸 Large correction refund',
};

export default function AdminAlerts() {
  const [status, setStatus] = useState<SuspiciousFlag['status'] | ''>('OPEN');
  const list = useData(() => api.listFlags(status || undefined), [status], { live: true, intervalMs: 15000 });
  const act = useAction(async (id: string, action: 'DISMISS' | 'BLOCK_CARD') => {
    if (action === 'BLOCK_CARD' && !confirm('Block this card? The passenger can unblock it with password and OTP, or an admin can.')) return;
    await api.resolveFlag(id, action);
    await list.reload();
  });
  return (
    <div>
      <PageHeader
        icon="🚨" title="Suspicious activity" subtitle="Unusual card use found by the system. Check each one, then dismiss it or block the card."
        action={
          <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as SuspiciousFlag['status'] | '')} className="w-40">
            <option value="OPEN">Open</option>
            <option value="ACTIONED">Card blocked</option>
            <option value="DISMISSED">Dismissed</option>
            <option value="">All</option>
          </Select>
        }
      />
      {act.error && <Alert>{act.error}</Alert>}
      {list.loading && !list.data ? <Spinner /> : list.error ? <Alert>{list.error}</Alert> : !list.data?.length ? <Empty icon="✅">No alerts here.</Empty> : (
        <Table head={['When', 'Alert', 'Card', 'Details', '']}>
          {list.data.map((f) => (
            <tr key={f.id}>
              <td className="whitespace-nowrap px-4 py-3">{fmtTime(f.createdAt)}</td>
              <td className="px-4 py-3 font-semibold">{KIND[f.kind]}</td>
              <td className="px-4 py-3"><div>{f.holderName}</div><div className="font-mono text-xs text-muted">{formatCardNumber(f.cardNumber)}</div></td>
              <td className="px-4 py-3">{f.detail}</td>
              <td className="px-4 py-3 text-right">
                {f.status === 'OPEN' ? (
                  <div className="flex justify-end gap-2">
                    <Button variant="secondary" busy={act.busy} onClick={() => void act.run(f.id, 'DISMISS')}>Dismiss</Button>
                    <Button variant="danger" busy={act.busy} onClick={() => void act.run(f.id, 'BLOCK_CARD')}>Block card</Button>
                  </div>
                ) : <Badge value={f.status} />}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}
