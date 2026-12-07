// Filterable reports with CSV and PDF (print) export (A-11).
import { useState } from 'react';
import { api } from '../../api';
import type { ReportFilter } from '../../api/types';
import { formatRs } from '../../core/money';
import { downloadCsv, todayKtm, useData } from '../../lib/hooks';
import { Alert, Button, Card, Empty, Field, Input, Money, PageHeader, Select, Spinner, Table } from '../../components/ui';

export default function AdminReports() {
  const [f, setF] = useState<ReportFilter>({ from: todayKtm(-13), to: todayKtm() });
  const meta = useData(() => Promise.all([api.listRoutes(), api.listVehicles()]), []);
  const rep = useData(() => api.reports(f), [f.from, f.to, f.routeId, f.vehicleId]);
  const r = rep.data;
  const totals = r ? r.revenueByDay.reduce((a, d) => ({ fares: a.fares + d.fares, pen: a.pen + d.penalties, ref: a.ref + d.refunds, trips: a.trips + d.trips }), { fares: 0, pen: 0, ref: 0, trips: 0 }) : null;
  const maxDay = r ? Math.max(1, ...r.revenueByDay.map((d) => d.fares + d.penalties)) : 1;
  const name = `quickfare-${f.from}-to-${f.to}`;

  return (
    <div className="space-y-6">
      <PageHeader
        icon="📈"
        title="Reports"
        subtitle={`${f.from} to ${f.to} (Nepal time)`}
        action={<div className="no-print flex gap-2"><Button variant="secondary" onClick={() => window.print()}>🖨️ PDF</Button></div>}
      />
      <Card className="no-print grid gap-3 sm:grid-cols-4">
        <Field label="From"><Input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
        <Field label="To"><Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
        <Field label="Route">
          <Select value={f.routeId ?? ''} onChange={(e) => setF({ ...f, routeId: e.target.value || undefined })}>
            <option value="">All routes</option>
            {meta.data?.[0].map((x) => <option key={x.id} value={x.id}>{x.code} {x.name}</option>)}
          </Select>
        </Field>
        <Field label="Bus">
          <Select value={f.vehicleId ?? ''} onChange={(e) => setF({ ...f, vehicleId: e.target.value || undefined })}>
            <option value="">All buses</option>
            {meta.data?.[1].map((x) => <option key={x.id} value={x.id}>{x.regNo}</option>)}
          </Select>
        </Field>
      </Card>
      {rep.loading && !r ? <Spinner /> : rep.error ? <Alert>{rep.error}</Alert> : r && totals && (
        <>
          <div className="grid gap-4 sm:grid-cols-4">
            <Card><div className="text-sm text-muted">Fares</div><div className="text-2xl font-bold"><Money paisa={totals.fares} /></div></Card>
            <Card><div className="text-sm text-muted">Penalties</div><div className="text-2xl font-bold"><Money paisa={totals.pen} /></div></Card>
            <Card><div className="text-sm text-muted">Refunds</div><div className="text-2xl font-bold"><Money paisa={totals.ref} /></div></Card>
            <Card><div className="text-sm text-muted">Trips</div><div className="text-2xl font-bold">{totals.trips}</div></Card>
          </div>

          <section>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-lg font-bold">Revenue by day</h2>
              <Button variant="ghost" className="no-print" onClick={() => downloadCsv(`${name}-revenue.csv`, [['Date', 'Fares (Rs)', 'Penalties (Rs)', 'Refunds (Rs)', 'Trips'], ...r.revenueByDay.map((d) => [d.date, d.fares / 100, d.penalties / 100, d.refunds / 100, d.trips])])}>⬇ CSV</Button>
            </div>
            {r.revenueByDay.length === 0 ? <Empty>No trips in this period.</Empty> : (
              <Card>
                <div className="flex h-48 items-end gap-1" role="img" aria-label="Revenue per day">
                  {r.revenueByDay.map((d) => (
                    <div key={d.date} className="flex flex-1 flex-col items-center justify-end" title={`${d.date}: ${formatRs(d.fares)} fares, ${formatRs(d.penalties)} penalties`}>
                      <div className="w-full rounded-t bg-accent-500" style={{ height: `${(d.penalties / maxDay) * 160}px` }} />
                      <div className="w-full bg-brand-600" style={{ height: `${(d.fares / maxDay) * 160}px` }} />
                      <div className="mt-1 text-[10px] text-muted">{d.date.slice(5)}</div>
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex gap-4 text-xs text-muted"><span><span className="mr-1 inline-block h-2 w-3 bg-brand-600" />Fares</span><span><span className="mr-1 inline-block h-2 w-3 bg-accent-500" />Penalties</span></div>
              </Card>
            )}
          </section>

          <section className="grid gap-6 lg:grid-cols-2">
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-lg font-bold">Boardings per stop</h2>
                <Button variant="ghost" className="no-print" onClick={() => downloadCsv(`${name}-stops.csv`, [['Stop', 'Boardings', 'Exits'], ...r.boardingsByStop.map((s) => [s.stopName, s.boardings, s.exits])])}>⬇ CSV</Button>
              </div>
              <Table head={['Stop', 'Boardings', 'Exits']}>
                {r.boardingsByStop.map((s) => <tr key={s.stopName}><td className="px-4 py-2">{s.stopName}</td><td className="px-4 py-2">{s.boardings}</td><td className="px-4 py-2">{s.exits}</td></tr>)}
              </Table>
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-lg font-bold">Revenue per bus</h2>
                <Button variant="ghost" className="no-print" onClick={() => downloadCsv(`${name}-buses.csv`, [['Bus', 'Company', 'Fares (Rs)', 'Trips'], ...r.revenueByVehicle.map((v) => [v.regNo, v.operatorName, v.fares / 100, v.trips])])}>⬇ CSV</Button>
              </div>
              <Table head={['Bus', 'Company', 'Fares', 'Trips']}>
                {r.revenueByVehicle.map((v) => <tr key={v.regNo}><td className="px-4 py-2">{v.regNo}</td><td className="px-4 py-2">{v.operatorName}</td><td className="px-4 py-2"><Money paisa={v.fares} /></td><td className="px-4 py-2">{v.trips}</td></tr>)}
              </Table>
            </div>
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-lg font-bold">Recharges</h2>
              <Button variant="ghost" className="no-print" onClick={() => downloadCsv(`${name}-recharges.csv`, [['Date', 'Online (Rs)', 'Cash (Rs)', 'Count'], ...r.recharges.map((d) => [d.date, d.online / 100, d.cash / 100, d.count])])}>⬇ CSV</Button>
            </div>
            <Table head={['Date', 'Online', 'Cash', 'Count']}>
              {r.recharges.map((d) => <tr key={d.date}><td className="px-4 py-2">{d.date}</td><td className="px-4 py-2"><Money paisa={d.online} /></td><td className="px-4 py-2"><Money paisa={d.cash} /></td><td className="px-4 py-2">{d.count}</td></tr>)}
            </Table>
          </section>
        </>
      )}
    </div>
  );
}
