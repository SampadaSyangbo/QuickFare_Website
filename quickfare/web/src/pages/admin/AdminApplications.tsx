// Card applications (P-16) and printed card batches (A-04).
import { useState } from 'react';
import { api } from '../../api';
import type { PrintableCard } from '../../api/types';
import type { ApplicationStatus } from '../../core/types';
import { fmtTime, useAction, useData } from '../../lib/hooks';
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner, Tabs } from '../../components/ui';
import { navigate, useLocation } from '../../lib/router';
import { DiscountQueue } from './AdminDiscounts';
import { PrintCards } from '../../components/PrintCards';

export default function AdminApplicationsPage() {
  const { search } = useLocation();
  const tab = search.get('tab') === 'discounts' ? 'discounts' : 'cards';
  return (
    <div>
      <Tabs value={tab} onChange={(v) => navigate(v === 'discounts' ? '/admin/applications?tab=discounts' : '/admin/applications', true)}
        tabs={[{ id: 'cards', label: '🪪 Printed cards' }, { id: 'discounts', label: '🎓 Discount ID checks' }]} />
      {tab === 'discounts' ? (<><PageHeader icon="🎓" title="Discount ID checks" /><DiscountQueue /></>) : <AdminApplications />}
    </div>
  );
}

function AdminApplications() {
  const [status, setStatus] = useState<ApplicationStatus | ''>('PENDING');
  const apps = useData(() => api.listApplications(status || undefined), [status], { live: true });
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [print, setPrint] = useState<PrintableCard[] | null>(null);
  const [count, setCount] = useState('10');
  const approve = useAction(async (id: string) => {
    const p = await api.reviewApplication(id, true, '');
    if (p) setPrint([p]);
  });
  const reject = useAction(async () => {
    await api.reviewApplication(rejecting!, false, reason);
    setRejecting(null);
    setReason('');
    await apps.reload();
  });
  const batch = useAction(async () => setPrint(await api.generateCardBatch(Number(count))));

  if (print) {
    return (
      <div>
        <PageHeader icon="🪪" title="Print cards" subtitle={`${print.length} card(s) ready to print.`} />
        <PrintCards cards={print} onDone={() => { setPrint(null); void apps.reload(); }} />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <PageHeader
          icon="📝"
          title="Card applications"
          subtitle="Approve to issue a printed card linked to the applicant's account."
          action={
            <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as ApplicationStatus | '')} className="w-44">
              <option value="PENDING">Waiting</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
              <option value="">All</option>
            </Select>
          }
        />
        {(approve.error) && <Alert>{approve.error}</Alert>}
        {apps.loading && !apps.data ? <Spinner /> : !apps.data?.length ? <Empty icon="📝">No applications here.</Empty> : (
          <div className="grid gap-3 md:grid-cols-2">
            {apps.data.map((a) => (
              <Card key={a.id}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-lg font-bold">{a.holderName}</div>
                    <div className="text-sm text-muted">Applied by {a.applicantName} · {fmtTime(a.createdAt)}</div>
                    <div className="text-sm">Pickup: {a.pickupOffice}{a.holderPhone && ` · Phone ${a.holderPhone}`}</div>
                    {a.rejectReason && <div className="text-sm text-red-700">Reason: {a.rejectReason}</div>}
                  </div>
                  <Badge value={a.status} />
                </div>
                {a.status === 'PENDING' && (
                  <div className="mt-4 flex gap-2">
                    <Button className="flex-1" busy={approve.busy} onClick={() => void approve.run(a.id)}>✔ Approve and print</Button>
                    <Button variant="secondary" onClick={() => setRejecting(a.id)}>Reject</Button>
                  </div>
                )}
              </Card>
            ))}
          </div>
        )}
      </div>

      <Card>
        <h2 className="text-xl font-bold">🪪 Printed card batch</h2>
        <p className="mb-4 text-sm text-muted">Make blank cards to sell at counters. Each has an unguessable QR code; the system stores only scrambled copies.</p>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="How many cards (1-100)"><Input inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, ''))} className="w-40" /></Field>
          <Button busy={batch.busy} onClick={() => void batch.run()}>Generate</Button>
        </div>
        {batch.error && <div className="mt-3"><Alert>{batch.error}</Alert></div>}
      </Card>

      <Modal open={!!rejecting} title="Reject application" onClose={() => setRejecting(null)}>
        <div className="space-y-4">
          <Field label="Reason (the applicant will see this)"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          {reject.error && <Alert>{reject.error}</Alert>}
          <Button variant="danger" className="w-full" busy={reject.busy} onClick={() => void reject.run()}>Reject</Button>
        </div>
      </Modal>
    </div>
  );
}
