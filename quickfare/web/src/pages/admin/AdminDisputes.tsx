// Trip report queue with refunds (A-09).
import { useState } from 'react';
import { api } from '../../api';
import type { Dispute, DisputeStatus } from '../../core/types';
import type { TripView } from '../../api/types';
import { parseRs } from '../../core/money';
import { fmtTime, useAction, useData } from '../../lib/hooks';
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, Money, PageHeader, Select, Spinner, Tabs } from '../../components/ui';
import { navigate, useLocation } from '../../lib/router';
import { CorrectionQueue } from './AdminCorrections';

type Row = Dispute & { trip: TripView | null; userName: string };

export default function AdminDisputesPage() {
  const { search } = useLocation();
  const tab = search.get('tab') === 'corrections' ? 'corrections' : 'reports';
  return (
    <div>
      <Tabs value={tab} onChange={(v) => navigate(v === 'corrections' ? '/admin/disputes?tab=corrections' : '/admin/disputes', true)}
        tabs={[{ id: 'reports', label: '⚖️ Trip reports' }, { id: 'corrections', label: '✏️ Fare corrections' }]} />
      {tab === 'corrections' ? (<><PageHeader icon="✏️" title="Fare corrections" /><CorrectionQueue /></>) : <AdminDisputes />}
    </div>
  );
}

function AdminDisputes() {
  const [status, setStatus] = useState<DisputeStatus | ''>('OPEN');
  const list = useData(() => api.listDisputes(status || undefined), [status], { live: true });
  const [open, setOpen] = useState<Row | null>(null);
  const [refund, setRefund] = useState('0');
  const [resolution, setResolution] = useState('');
  const resolve = useAction(async () => {
    const p = parseRs(refund || '0');
    if (p === null) throw new Error('Enter the refund in rupees, e.g. 10 or 12.50');
    await api.resolveDispute(open!.id, p, resolution);
    setOpen(null);
    await list.reload();
  });
  return (
    <div>
      <PageHeader
        icon="⚖️"
        title="Trip reports"
        subtitle="Check the trip and the passenger's note, then refund or close."
        action={
          <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as DisputeStatus | '')} className="w-40">
            <option value="OPEN">Open</option>
            <option value="REFUNDED">Refunded</option>
            <option value="RESOLVED">Resolved</option>
            <option value="">All</option>
          </Select>
        }
      />
      {list.loading && !list.data ? <Spinner /> : list.error ? <Alert>{list.error}</Alert> : !list.data?.length ? <Empty icon="⚖️">No reports here.</Empty> : (
        <div className="space-y-3">
          {list.data.map((d) => (
            <Card key={d.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm text-muted">{d.userName} · reported {fmtTime(d.createdAt)}</div>
                  {d.trip && (
                    <div className="mt-1 font-semibold">
                      {d.trip.routeName}: {d.trip.boardStopName} → {d.trip.exitStopName ?? 'no tap-out'} · {fmtTime(d.trip.boardedAt)} · <Badge value={d.trip.status} />
                    </div>
                  )}
                  <p className="mt-2 rounded-xl bg-stone-50 p-3 text-sm">“{d.note}”</p>
                  {d.resolution && <p className="mt-2 text-sm text-muted">Resolution: {d.resolution}{d.refundPaisa > 0 && <> · refunded <Money paisa={d.refundPaisa} /></>}</p>}
                </div>
                <div className="text-right">
                  <div className="text-xl font-bold">{d.trip?.farePaisa != null && <Money paisa={d.trip.farePaisa} />}</div>
                  <Badge value={d.status} />
                  {d.status === 'OPEN' && <div className="mt-2"><Button onClick={() => { setOpen(d); setRefund('0'); setResolution(''); }}>Review</Button></div>}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
      <Modal open={!!open} title="Resolve report" onClose={() => setOpen(null)}>
        {open && (
          <div className="space-y-4">
            <p className="text-sm text-muted">Fare charged: {open.trip?.farePaisa != null && <Money paisa={open.trip.farePaisa} />}. A refund adds a REFUND entry to the passenger's card.</p>
            <Field label="Refund (Rs.)" hint="0 to close without a refund"><Input inputMode="decimal" value={refund} onChange={(e) => setRefund(e.target.value)} /></Field>
            <Field label="Resolution note"><Input value={resolution} onChange={(e) => setResolution(e.target.value)} placeholder="e.g. Passenger got off at Maitighar" /></Field>
            {resolve.error && <Alert>{resolve.error}</Alert>}
            <Button className="w-full" busy={resolve.busy} onClick={() => void resolve.run()}>Save</Button>
          </div>
        )}
      </Modal>
    </div>
  );
}
