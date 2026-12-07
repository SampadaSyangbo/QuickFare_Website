// Self-corrections (F-10, F-11). Small refunds are paid at once; large ones wait here.
import { useState } from 'react';
import { api } from '../../api';
import type { Correction } from '../../core/types';
import { fmtTime, useAction, useData } from '../../lib/hooks';
import { Alert, Badge, Button, Card, Empty, Money, Select, Spinner } from '../../components/ui';

export function CorrectionQueue() {
  const [status, setStatus] = useState<Correction['status'] | ''>('HELD');
  const list = useData(() => api.listCorrections(status || undefined), [status], { live: true });
  const review = useAction(async (id: string, approve: boolean) => {
    await api.reviewCorrection(id, approve);
    await list.reload();
  });
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted">Passengers who forgot to tap out chose their real stop. Refunds above the limit wait for you.</p>
        <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as Correction['status'] | '')} className="w-44">
          <option value="HELD">Waiting for review</option>
          <option value="REFUNDED">Refunded</option>
          <option value="REJECTED">Rejected</option>
          <option value="">All</option>
        </Select>
      </div>
      {review.error && <Alert>{review.error}</Alert>}
      {list.loading && !list.data ? <Spinner /> : list.error ? <Alert>{list.error}</Alert> : !list.data?.length ? <Empty icon="✏️">No corrections here.</Empty> : (
        <div className="space-y-3">
          {list.data.map((c) => (
            <Card key={c.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm text-muted">{c.userName} · {fmtTime(c.createdAt)}</div>
                  {c.trip && (
                    <div className="mt-1 font-semibold">
                      {c.trip.routeName}: {c.trip.boardStopName} → {c.trip.exitStopName ?? '?'} · {fmtTime(c.trip.boardedAt)} · {c.trip.vehicleRegNo}
                    </div>
                  )}
                  <div className="mt-2 text-sm">
                    Charged <Money paisa={c.oldFarePaisa} /> (penalty) · correct fare <Money paisa={c.newFarePaisa} /> · refund <b><Money paisa={c.refundPaisa} /></b>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-2">
                  <Badge value={c.status} />
                  {c.status === 'HELD' && (
                    <div className="flex gap-2">
                      <Button busy={review.busy} onClick={() => void review.run(c.id, true)}>Approve refund</Button>
                      <Button variant="secondary" busy={review.busy} onClick={() => void review.run(c.id, false)}>Reject</Button>
                    </div>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
