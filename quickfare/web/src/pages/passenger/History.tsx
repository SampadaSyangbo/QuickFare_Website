// Trip history (P-06) with "Report problem" (P-13) and self-correction of a forgotten
// tap-out (F-10, F-11), and the full ledger (P-07).
import { useState } from 'react';
import { api } from '../../api';
import type { TripView } from '../../api/types';
import { fmtTime, useAction, useData } from '../../lib/hooks';
import { useI18n } from '../../lib/i18n';
import { formatCardNumber } from '../../core/cardNumber';
import { Alert, Badge, Button, Card, Empty, Field, Modal, Money, PageHeader, Pager, Select, Spinner } from '../../components/ui';
import { useMyCard } from './useMyCard';

const PAGE = 10;
const CORRECTION_DAYS = 7; // shown as guidance; the server enforces the live rule (F-11)

function CardPicker() {
  const { t, num } = useI18n();
  const { cards, card, select } = useMyCard();
  if (cards.length < 2 || !card) return null;
  return (
    <div className="mb-4 max-w-md">
      <Select aria-label={t('Card')} value={card.id} onChange={(e) => select(e.target.value)}>
        {cards.map((c) => <option key={c.id} value={c.id}>{c.holderName} · {num(formatCardNumber(c.cardNumber))}</option>)}
      </Select>
    </div>
  );
}

function TripSummary({ trip }: { trip: TripView }) {
  const { t } = useI18n();
  return (
    <div className="rounded-xl bg-stone-50 p-3 text-sm">
      {trip.routeName}<br />{trip.boardStopName} → {trip.exitStopName ?? t('not tapped out')} · {trip.farePaisa != null && <Money paisa={trip.farePaisa} />}
    </div>
  );
}

function ReportModal({ trip, onClose }: { trip: TripView | null; onClose: () => void }) {
  const { t } = useI18n();
  const [note, setNote] = useState('');
  const [sent, setSent] = useState(false);
  const act = useAction(async () => {
    await api.reportDispute(trip!.id, note);
    setSent(true);
  });
  return (
    <Modal open={!!trip} title={t('Report a problem with this trip')} onClose={onClose}>
      {trip && (sent ? (
        <div className="space-y-4">
          <Alert kind="success">{t('Thank you. Our team will check this trip and refund you if something was wrong.')}</Alert>
          <Button className="w-full" onClick={onClose}>{t('Close')}</Button>
        </div>
      ) : (
        <div className="space-y-4">
          <TripSummary trip={trip} />
          <Field label={t('What went wrong?')} hint={t('For example: I tapped out at Maitighar but was charged the full fare.')}>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={4} className="block w-full rounded-xl border border-stone-300 p-3 focus:border-brand-600 focus:outline-none focus:ring-4 focus:ring-brand-100" />
          </Field>
          {act.error && <Alert>{act.error}</Alert>}
          <Button className="w-full" busy={act.busy} onClick={() => void act.run()}>{t('Send report')}</Button>
        </div>
      ))}
    </Modal>
  );
}

/** F-10: choose the stop where you really got off; the difference is refunded (large refunds wait for review). */
function CorrectModal({ trip, onClose }: { trip: TripView | null; onClose: () => void }) {
  const { t } = useI18n();
  const routes = useData(() => api.listRoutes(), []);
  const stops = useData(() => api.listStops(), []);
  const [exitSeq, setExitSeq] = useState('');
  const [result, setResult] = useState<{ status: string; refundPaisa: number } | null>(null);
  const act = useAction(async () => {
    const c = await api.correctTrip(trip!.id, Number(exitSeq));
    setResult(c);
  });
  const route = routes.data?.find((r) => r.id === trip?.routeId);
  const options = trip && route ? route.stops[trip.direction].filter((s) => s.seq > trip.boardSeq) : [];
  const name = (id: string) => stops.data?.find((s) => s.id === id)?.nameEn ?? id;
  return (
    <Modal open={!!trip} title={t('Where did you get off?')} onClose={onClose}>
      {trip && (result ? (
        <div className="space-y-4">
          {result.status === 'HELD'
            ? <Alert kind="info">{t('Thank you. Because the refund is large, an admin will check it first. You will see it in your transactions after approval.')}</Alert>
            : <Alert kind="success">{t('Corrected. Added back to your card:')} <b><Money paisa={result.refundPaisa} /></b></Alert>}
          <Button className="w-full" onClick={onClose}>{t('Close')}</Button>
        </div>
      ) : (
        <div className="space-y-4">
          <TripSummary trip={trip} />
          <p className="text-sm text-muted">{t('You forgot to tap out, so the full fare was charged. Choose your real stop and we will charge the normal fare instead. You can do this twice a month, within 7 days of the trip.')}</p>
          {!route ? <Spinner /> : (
            <Field label={t('I got off at')}>
              <Select value={exitSeq} onChange={(e) => setExitSeq(e.target.value)}>
                <option value="">{t('Choose a stop')}</option>
                {options.map((s) => <option key={s.seq} value={s.seq}>{name(s.stopId)}</option>)}
              </Select>
            </Field>
          )}
          {act.error && <Alert>{act.error}</Alert>}
          <Button className="w-full" disabled={!exitSeq} busy={act.busy} onClick={() => void act.run()}>{t('Correct my fare')}</Button>
        </div>
      ))}
    </Modal>
  );
}

export function Trips() {
  const { t, num } = useI18n();
  const { card } = useMyCard();
  const [page, setPage] = useState(0);
  const [report, setReport] = useState<TripView | null>(null);
  const [correct, setCorrect] = useState<TripView | null>(null);
  const trips = useData(() => (card ? api.trips(card.id, page, PAGE) : Promise.resolve(null)), [card?.id, page], { live: true });
  const canCorrect = (trip: TripView) => trip.status === 'AUTO_CLOSED' && Date.now() - Date.parse(trip.boardedAt) < CORRECTION_DAYS * 86400000;
  return (
    <div>
      <PageHeader icon="🚌" title={t('My trips')} subtitle={t('Newest first. Open trips are journeys you have not tapped out of yet.')} />
      <CardPicker />
      {trips.loading && !trips.data ? <Spinner /> : trips.error ? <Alert>{trips.error}</Alert> : !trips.data?.rows.length ? (
        <Empty icon="🚌">{t('No trips yet. Show your QR code to the conductor to start your first trip.')}</Empty>
      ) : (
        <div className="space-y-3">
          {trips.data.rows.map((trip) => (
            <Card key={trip.id} className={trip.status === 'OPEN' ? 'border-amber-300 bg-amber-50' : ''}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-sm text-muted">{num(fmtTime(trip.boardedAt))} · {trip.routeName} · {trip.vehicleRegNo}</div>
                  <div className="mt-1 text-lg font-semibold">{trip.boardStopName} → {trip.exitStopName ?? (trip.status === 'OPEN' ? t('on the bus now') : t('no tap-out'))}</div>
                  <div className="mt-1 flex flex-wrap gap-2">
                    <Badge value={trip.status} label={trip.status === 'OPEN' ? t('OPEN - not tapped out') : t(trip.status)} />
                    {trip.discountType && trip.discountPaisa > 0 && <Badge value={trip.discountType} label={`${trip.discountType === 'STUDENT' ? t('Student') : t('Senior citizen')} −${num((trip.discountPaisa / 100).toFixed(2))}`} />}
                    {trip.freePaisa > 0 && <Badge value="SUCCESS" label={`🎁 ${t('Free ride')}`} />}
                    {trip.disputeStatus && <Badge value={trip.disputeStatus} label={`${t('Report')}: ${t(trip.disputeStatus)}`} />}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xl font-bold">{trip.farePaisa != null ? <Money paisa={trip.farePaisa} /> : '-'}</div>
                  {trip.baseFarePaisa != null && trip.farePaisa != null && trip.baseFarePaisa > trip.farePaisa && (
                    <div className="text-xs text-muted line-through"><Money paisa={trip.baseFarePaisa} /></div>
                  )}
                  <div className="mt-1 flex flex-col items-end gap-1">
                    {canCorrect(trip) && <button className="text-sm font-semibold text-brand-700 underline" onClick={() => setCorrect(trip)}>{t('Correct exit stop')}</button>}
                    {trip.status !== 'OPEN' && trip.disputeStatus !== 'OPEN' && (
                      <button className="text-sm text-brand-700 underline" onClick={() => setReport(trip)}>{t('Report problem')}</button>
                    )}
                  </div>
                </div>
              </div>
              {trip.status === 'AUTO_CLOSED' && <p className="mt-2 text-sm text-red-700">{t('You did not tap out, so the maximum fare was charged. Use "Correct exit stop" if you got off earlier.')}</p>}
            </Card>
          ))}
          <Pager page={page} total={trips.data.total} size={PAGE} onPage={setPage} />
        </div>
      )}
      <ReportModal trip={report} onClose={() => { setReport(null); void trips.reload(); }} />
      <CorrectModal key={correct?.id ?? 'none'} trip={correct} onClose={() => { setCorrect(null); void trips.reload(); }} />
    </div>
  );
}

export function Ledger() {
  const { t, num } = useI18n();
  const { card } = useMyCard();
  const [page, setPage] = useState(0);
  const led = useData(() => (card ? api.ledger(card.id, page, 15) : Promise.resolve(null)), [card?.id, page], { live: true });
  return (
    <div>
      <PageHeader icon="📒" title={t('Transactions')} subtitle={t('Every recharge, fare, penalty and refund, with your running balance.')} />
      <CardPicker />
      {led.loading && !led.data ? <Spinner /> : led.error ? <Alert>{led.error}</Alert> : !led.data?.rows.length ? <Empty>{t('No transactions yet.')}</Empty> : (
        <>
          <div className="divide-y divide-stone-100 overflow-hidden rounded-2xl border border-stone-200 bg-white">
            {led.data.rows.map((e) => (
              <div key={e.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2"><Badge value={e.type} label={t(e.type)} /><span className="text-xs text-muted">{num(fmtTime(e.createdAt))}</span></div>
                  <div className="mt-1 truncate text-sm">{e.note}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="font-bold"><Money paisa={e.amountPaisa} signed /></div>
                  <div className="text-xs text-muted">{t('Balance')} <Money paisa={e.balanceAfterPaisa} /></div>
                </div>
              </div>
            ))}
          </div>
          <Pager page={page} total={led.data.total} size={15} onPage={setPage} />
        </>
      )}
    </div>
  );
}
