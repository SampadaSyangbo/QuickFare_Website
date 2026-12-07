// Fare rules with effective dates (A-02). Past trips keep the rule they started under.
import { useState } from 'react';
import { api } from '../../api';
import { calcFare, configAt } from '../../core/fare';
import { formatRs, parseRs } from '../../core/money';
import type { FareConfig, FreeRideMode, Rounding } from '../../core/types';
import { fmtTime, useAction, useData } from '../../lib/hooks';
import { Alert, Badge, Button, Card, Field, Input, PageHeader, Select, Spinner, Table } from '../../components/ui';

const ROUNDING: Record<Rounding, string> = { NONE: 'No rounding (exact paisa)', NEAREST_1: 'Nearest Rs. 1', NEAREST_5: 'Nearest Rs. 5', UP_1: 'Up to the next Rs. 1' };
const FREE: Record<FreeRideMode, string> = {
  OFF: 'Off',
  SINGLE_FREE_RIDE: 'One free ride after the daily amount',
  DAILY_CAP: 'Daily cap: rides after the amount are free',
};

export default function AdminFares() {
  const list = useData(() => api.listFareConfigs(), []);
  const [km, setKm] = useState('4');
  const current = list.data ? configAt(list.data, new Date().toISOString()) : null;
  const [f, setF] = useState<Record<string, string> | null>(null);
  const form = f ?? (current ? {
    base: String(current.baseFarePaisa / 100), perKm: String(current.perKmPaisa / 100), min: String(current.minFarePaisa / 100),
    max: String(current.maxFarePaisa / 100), penalty: String(current.penaltyFarePaisa / 100), minBoarding: String(current.minBoardingPaisa / 100),
    overdraft: String(current.overdraftLimitPaisa / 100), maxBalance: String(current.maxBalancePaisa / 100), rounding: current.rounding,
    student: String(current.studentDiscountPct), senior: String(current.seniorDiscountPct), freeMode: current.freeRideMode,
    freeAt: String(current.freeRideThresholdPaisa / 100), freeMax: String(current.freeRideMaxPaisa / 100),
    corrMax: String(current.correctionMaxPerMonth), corrDays: String(current.correctionWindowDays), corrReview: String(current.correctionReviewAbovePaisa / 100),
    from: new Date(Date.now() + 86400000).toISOString().slice(0, 16),
  } : null);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...form!, [k]: e.target.value });
  const add = useAction(async () => {
    const p = (k: string) => {
      const v = parseRs(form![k]);
      if (v === null) throw new Error(`Check the value for ${k}`);
      return v;
    };
    const whole = (k: string) => {
      const v = Number(form![k]);
      if (!Number.isInteger(v) || v < 0) throw new Error(`Check the value for ${k}`);
      return v;
    };
    const cfg: Omit<FareConfig, 'id' | 'createdAt'> = {
      baseFarePaisa: p('base'), perKmPaisa: p('perKm'), minFarePaisa: p('min'), maxFarePaisa: p('max'), penaltyFarePaisa: p('penalty'),
      minBoardingPaisa: p('minBoarding'), overdraftLimitPaisa: p('overdraft'), maxBalancePaisa: p('maxBalance'),
      rounding: form!.rounding as Rounding, effectiveFrom: new Date(form!.from).toISOString(),
      studentDiscountPct: whole('student'), seniorDiscountPct: whole('senior'), freeRideMode: form!.freeMode as FreeRideMode,
      freeRideThresholdPaisa: p('freeAt'), freeRideMaxPaisa: p('freeMax'),
      correctionMaxPerMonth: whole('corrMax'), correctionWindowDays: whole('corrDays'), correctionReviewAbovePaisa: p('corrReview'),
    };
    if (!confirm(`Save new fare rules starting ${fmtTime(cfg.effectiveFrom)}?`)) return;
    await api.addFareConfig(cfg);
    setF(null);
    await list.reload();
  });

  if (list.loading && !list.data) return <Spinner />;
  if (list.error) return <Alert>{list.error}</Alert>;
  const preview = current && !Number.isNaN(Number(km)) ? calcFare(current, Math.round(Number(km) * 1000)) : null;

  return (
    <div className="space-y-8">
      <PageHeader icon="🧮" title="Fare rules" subtitle="Fare = base fare + rate per km × distance, kept between the minimum and maximum, then rounded." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-3 text-lg font-bold">Rules in force now</h2>
          {current ? (
            <dl className="grid grid-cols-2 gap-y-2 text-sm">
              <dt className="text-muted">Base fare</dt><dd className="font-semibold">{formatRs(current.baseFarePaisa)}</dd>
              <dt className="text-muted">Per km</dt><dd className="font-semibold">{formatRs(current.perKmPaisa)}</dd>
              <dt className="text-muted">Minimum fare</dt><dd className="font-semibold">{formatRs(current.minFarePaisa)}</dd>
              <dt className="text-muted">Maximum fare</dt><dd className="font-semibold">{formatRs(current.maxFarePaisa)}</dd>
              <dt className="text-muted">Penalty (no tap-out)</dt><dd className="font-semibold">{formatRs(current.penaltyFarePaisa)}</dd>
              <dt className="text-muted">Rounding</dt><dd className="font-semibold">{ROUNDING[current.rounding]}</dd>
              <dt className="text-muted">Minimum balance to board</dt><dd className="font-semibold">{formatRs(current.minBoardingPaisa)}</dd>
              <dt className="text-muted">Overdraft at exit</dt><dd className="font-semibold">{formatRs(current.overdraftLimitPaisa)}</dd>
              <dt className="text-muted">Maximum card balance</dt><dd className="font-semibold">{formatRs(current.maxBalancePaisa)}</dd>
              <dt className="text-muted">Student / senior discount</dt><dd className="font-semibold">{current.studentDiscountPct}% / {current.seniorDiscountPct}%</dd>
              <dt className="text-muted">Free ride</dt><dd className="font-semibold">{FREE[current.freeRideMode]}{current.freeRideMode !== 'OFF' && <> after {formatRs(current.freeRideThresholdPaisa)}{current.freeRideMode === 'SINGLE_FREE_RIDE' && <>, up to {formatRs(current.freeRideMaxPaisa)}</>}</>}</dd>
              <dt className="text-muted">Self-corrections</dt><dd className="font-semibold">{current.correctionMaxPerMonth} a month, within {current.correctionWindowDays} days; review above {formatRs(current.correctionReviewAbovePaisa)}</dd>
            </dl>
          ) : <Alert kind="warning">No fare rules are in force. Add one below.</Alert>}
          <div className="mt-5 rounded-xl bg-brand-50 p-4">
            <Field label="Try a distance (km)"><Input inputMode="decimal" value={km} onChange={(e) => setKm(e.target.value)} /></Field>
            {preview !== null && <div className="mt-2 text-lg">Fare: <b>{formatRs(preview)}</b></div>}
          </div>
        </Card>
        {form && (
          <Card>
            <h2 className="mb-3 text-lg font-bold">Add new rules</h2>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Base fare (Rs.)"><Input value={form.base} onChange={set('base')} /></Field>
              <Field label="Per km (Rs.)"><Input value={form.perKm} onChange={set('perKm')} /></Field>
              <Field label="Minimum fare"><Input value={form.min} onChange={set('min')} /></Field>
              <Field label="Maximum fare"><Input value={form.max} onChange={set('max')} /></Field>
              <Field label="Penalty fare"><Input value={form.penalty} onChange={set('penalty')} /></Field>
              <Field label="Min balance to board"><Input value={form.minBoarding} onChange={set('minBoarding')} /></Field>
              <Field label="Overdraft limit"><Input value={form.overdraft} onChange={set('overdraft')} /></Field>
              <Field label="Max card balance"><Input value={form.maxBalance} onChange={set('maxBalance')} /></Field>
              <Field label="Student discount (%)"><Input inputMode="numeric" value={form.student} onChange={set('student')} /></Field>
              <Field label="Senior discount (%)"><Input inputMode="numeric" value={form.senior} onChange={set('senior')} /></Field>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div className="col-span-2"><Field label="Free ride"><Select value={form.freeMode} onChange={set('freeMode')}>{Object.entries(FREE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field></div>
              <Field label="Daily amount (Rs.)"><Input value={form.freeAt} onChange={set('freeAt')} /></Field>
              <Field label="Most free per ride (Rs.)"><Input value={form.freeMax} onChange={set('freeMax')} /></Field>
              <Field label="Corrections a month"><Input inputMode="numeric" value={form.corrMax} onChange={set('corrMax')} /></Field>
              <Field label="Correction window (days)"><Input inputMode="numeric" value={form.corrDays} onChange={set('corrDays')} /></Field>
              <div className="col-span-2"><Field label="Review refunds above (Rs.)"><Input value={form.corrReview} onChange={set('corrReview')} /></Field></div>
            </div>
            <div className="mt-3 space-y-3">
              <Field label="Rounding"><Select value={form.rounding} onChange={set('rounding')}>{Object.entries(ROUNDING).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
              <Field label="Starts from" hint="Trips that started before this keep the old fare."><Input type="datetime-local" value={form.from} onChange={set('from')} /></Field>
              {add.error && <Alert>{add.error}</Alert>}
              <Button className="w-full" busy={add.busy} onClick={() => void add.run()}>Save new rules</Button>
            </div>
          </Card>
        )}
      </div>
      <div>
        <h2 className="mb-3 text-lg font-bold">History</h2>
        <Table head={['Starts', 'Base', 'Per km', 'Min', 'Max', 'Penalty', 'Rounding', '']}>
          {list.data!.map((c) => (
            <tr key={c.id}>
              <td className="px-4 py-3">{fmtTime(c.effectiveFrom)}</td>
              <td className="px-4 py-3">{formatRs(c.baseFarePaisa)}</td>
              <td className="px-4 py-3">{formatRs(c.perKmPaisa)}</td>
              <td className="px-4 py-3">{formatRs(c.minFarePaisa)}</td>
              <td className="px-4 py-3">{formatRs(c.maxFarePaisa)}</td>
              <td className="px-4 py-3">{formatRs(c.penaltyFarePaisa)}</td>
              <td className="px-4 py-3">{ROUNDING[c.rounding]}</td>
              <td className="px-4 py-3">{c.id === current?.id ? <Badge value="ACTIVE" label="IN FORCE" /> : new Date(c.effectiveFrom) > new Date() ? <Badge value="PENDING" label="UPCOMING" /> : null}</td>
            </tr>
          ))}
        </Table>
      </div>
    </div>
  );
}
