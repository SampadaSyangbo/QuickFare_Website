// Discount review queue (F-08): the ID picture next to the details the passenger typed.
import { useState } from 'react';
import { api } from '../../api';
import type { ApplicationStatus } from '../../core/types';
import { formatCardNumber } from '../../core/cardNumber';
import { fmtTime, useAction, useData } from '../../lib/hooks';
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, Select, Spinner } from '../../components/ui';

export function DiscountQueue() {
  const [status, setStatus] = useState<ApplicationStatus | ''>('PENDING');
  const list = useData(() => api.listDiscountApplications(status || undefined), [status], { live: true });
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [zoom, setZoom] = useState<string | null>(null);
  const approve = useAction(async (id: string) => {
    await api.reviewDiscount(id, true, '');
    await list.reload();
  });
  const reject = useAction(async () => {
    await api.reviewDiscount(rejecting!, false, reason);
    setRejecting(null);
    setReason('');
    await list.reload();
  });
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted">Compare the ID picture with the details. Approved discounts stop by themselves on the expiry date.</p>
        <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as ApplicationStatus | '')} className="w-40">
          <option value="PENDING">Waiting</option>
          <option value="APPROVED">Approved</option>
          <option value="REJECTED">Rejected</option>
          <option value="">All</option>
        </Select>
      </div>
      {approve.error && <Alert>{approve.error}</Alert>}
      {list.loading && !list.data ? <Spinner /> : list.error ? <Alert>{list.error}</Alert> : !list.data?.length ? <Empty icon="🎓">No discount applications here.</Empty> : (
        <div className="space-y-4">
          {list.data.map((a) => (
            <Card key={a.id}>
              <div className="grid gap-4 md:grid-cols-[minmax(0,320px)_1fr]">
                <button className="block overflow-hidden rounded-xl border border-stone-200 bg-stone-50" onClick={() => setZoom(a.photoUrl)} aria-label="Enlarge ID picture">
                  {a.photoUrl ? <img src={a.photoUrl} alt={`ID card of ${a.holderName}`} className="max-h-60 w-full object-contain" /> : <div className="p-8 text-center text-muted">Picture not available</div>}
                </button>
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge value={a.type} label={a.type === 'STUDENT' ? '🎓 Student' : '🧓 Senior citizen'} />
                    <Badge value={a.status} />
                  </div>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                    <dt className="text-muted">Cardholder</dt><dd className="font-semibold">{a.holderName}</dd>
                    <dt className="text-muted">Card</dt><dd className="font-mono">{formatCardNumber(a.cardNumber)}</dd>
                    <dt className="text-muted">ID number</dt><dd className="font-mono font-semibold">{a.idNumber}</dd>
                    {a.institution && <><dt className="text-muted">School / college</dt><dd>{a.institution}</dd></>}
                    <dt className="text-muted">Valid until</dt><dd className="font-semibold">{a.expiryDate}</dd>
                    <dt className="text-muted">Sent by</dt><dd>{a.applicantName} · {fmtTime(a.createdAt)}</dd>
                  </dl>
                  {a.rejectReason && <p className="text-sm text-red-700">Reason: {a.rejectReason}</p>}
                  {a.status === 'PENDING' && (
                    <div className="flex flex-wrap gap-2 pt-2">
                      <Button busy={approve.busy} onClick={() => void approve.run(a.id)}>✅ Approve</Button>
                      <Button variant="secondary" onClick={() => setRejecting(a.id)}>Reject</Button>
                    </div>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
      <Modal open={!!rejecting} title="Reject discount" onClose={() => setRejecting(null)}>
        <div className="space-y-4">
          <Field label="Reason (the passenger sees this)"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Picture is not clear, please send again" /></Field>
          {reject.error && <Alert>{reject.error}</Alert>}
          <Button variant="danger" className="w-full" busy={reject.busy} onClick={() => void reject.run()}>Reject</Button>
        </div>
      </Modal>
      <Modal open={!!zoom} title="ID picture" onClose={() => setZoom(null)}>
        {zoom && <img src={zoom} alt="ID card" className="w-full rounded-xl" />}
      </Modal>
    </div>
  );
}
