// Bus company manager portal (F-06): only this company's buses, trips and settlements.
import { useState } from 'react';
import { api } from '../../api';
import { downloadCsv, fmtTime, useData } from '../../lib/hooks';
import { formatRs } from '../../core/money';
import { Alert, Badge, Button, Card, Empty, Money, PageHeader, Spinner, Stat, Table } from '../../components/ui';
import { SettlementCard } from '../admin/SettlementView';

export default function OperatorPortal() {
  const o = useData(() => api.operatorOverview(), [], { live: true, intervalMs: 20000 });
  const [shown, setShown] = useState<string | null>(null);
  if (o.loading && !o.data) return <Spinner />;
  if (o.error) return <Alert>{o.error}</Alert>;
  const d = o.data!;
  const st = d.settlements.find((s) => s.id === shown) ?? d.settlements[0];
  const running = d.vehicles.filter((v) => v.running).length;
  return (
    <div className="space-y-8">
      <PageHeader icon="🏢" title={d.operator.name} subtitle="Your buses, today's takings and the daily settlement from QuickFare." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat icon="🚌" label="Buses running now" value={`${running} of ${d.vehicles.length}`} tone="blue" />
        <Stat icon="🎫" label="Trips today" value={d.todayTrips} />
        <Stat icon="💰" label="Fares today" value={<Money paisa={d.todayFaresPaisa} />} />
        <Stat icon="⏱️" label="Penalty fares today" value={<Money paisa={d.todayPenaltiesPaisa} />} tone="accent" />
      </div>

      <div>
        <h2 className="mb-3 text-xl font-bold">Buses</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {d.vehicles.map((v) => (
            <Card key={v.id} className="flex items-center justify-between">
              <div><div className="font-semibold">{v.regNo}</div><div className="text-sm text-muted">{v.capacity} seats</div></div>
              <Badge value={v.running ? 'ACTIVE' : 'ENDED'} label={v.running ? 'ON A TRIP' : v.active ? 'PARKED' : 'OFF SERVICE'} />
            </Card>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-bold">Recent trips</h2>
          <Button variant="secondary" onClick={() => downloadCsv(`${d.operator.id}-recent-trips.csv`, [
            ['Boarded', 'Bus', 'Route', 'From', 'To', 'Status', 'Fare'],
            ...d.recentTrips.map((t) => [fmtTime(t.boardedAt), t.vehicleRegNo, t.routeName, t.boardStopName, t.exitStopName ?? '', t.status, t.farePaisa != null ? formatRs(t.farePaisa) : '']),
          ])}>⬇ CSV</Button>
        </div>
        {!d.recentTrips.length ? <Empty icon="🎫">No trips yet.</Empty> : (
          <Table head={['Boarded', 'Bus', 'Route', 'Trip', 'Status', 'Fare']}>
            {d.recentTrips.map((t) => (
              <tr key={t.id}>
                <td className="whitespace-nowrap px-4 py-3">{fmtTime(t.boardedAt)}</td>
                <td className="px-4 py-3">{t.vehicleRegNo}</td>
                <td className="px-4 py-3">{t.routeName}</td>
                <td className="px-4 py-3">{t.boardStopName} → {t.exitStopName ?? '…'}</td>
                <td className="px-4 py-3"><Badge value={t.status} /></td>
                <td className="px-4 py-3 text-right">{t.farePaisa != null ? <Money paisa={t.farePaisa} /> : '-'}</td>
              </tr>
            ))}
          </Table>
        )}
      </div>

      <div>
        <h2 className="mb-3 text-xl font-bold">Settlements</h2>
        {!st ? <Empty icon="🏦">No settlement yet. The first one appears after midnight.</Empty> : (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {d.settlements.map((s) => (
                <button key={s.id} onClick={() => setShown(s.id)} className={`min-h-10 rounded-lg border px-3 text-sm ${st.id === s.id ? 'border-brand-700 bg-brand-50 font-semibold' : 'border-stone-300 bg-white'}`}>
                  {s.date} {s.status === 'APPROVED' ? '🔒' : '📝'}
                </button>
              ))}
            </div>
            <SettlementCard s={st} />
          </div>
        )}
      </div>
    </div>
  );
}
