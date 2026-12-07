// Routes with ordered stops and cumulative km per direction (A-01). Stops are shared between routes.
import { useState } from 'react';
import { api } from '../../api';
import { SimulationPanel } from './SimulationPanel';
import type { Route, RouteStop, Stop } from '../../core/types';
import { useAction, useData } from '../../lib/hooks';
import { Alert, Button, Card, Field, Input, Modal, PageHeader, Select, Spinner } from '../../components/ui';

interface Row {
  stopId: string;
  km: string;
}

function reverse(up: RouteStop[]): RouteStop[] {
  const total = up[up.length - 1].cumM;
  return [...up].reverse().map((s, i) => ({ stopId: s.stopId, seq: i + 1, cumM: total - s.cumM }));
}

function RouteEditor({ route, stops, onClose }: { route: Route | null; stops: Stop[]; onClose: () => void }) {
  const [code, setCode] = useState(route?.code ?? '');
  const [name, setName] = useState(route?.name ?? '');
  const [rows, setRows] = useState<Row[]>(
    route ? route.stops.UP.map((s) => ({ stopId: s.stopId, km: (s.cumM / 1000).toString() })) : [{ stopId: '', km: '0' }, { stopId: '', km: '' }],
  );
  const save = useAction(async () => {
    const up: RouteStop[] = rows.map((r, i) => {
      if (!r.stopId) throw new Error(`Choose a stop in row ${i + 1}`);
      const km = Number(r.km);
      if (r.km === '' || Number.isNaN(km)) throw new Error(`Enter the km for row ${i + 1}`);
      return { stopId: r.stopId, seq: i + 1, cumM: Math.round(km * 1000) };
    });
    await api.saveRoute({ id: route?.id, code, name, stops: { UP: up, DOWN: up.length >= 2 ? reverse(up) : [] } });
    onClose();
  });
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= rows.length) return;
    const copy = [...rows];
    [copy[i], copy[j]] = [copy[j], copy[i]];
    setRows(copy);
  };
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-[100px_1fr] gap-3">
        <Field label="Code"><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="R5" /></Field>
        <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Kalanki - Koteshwor" /></Field>
      </div>
      <div>
        <div className="mb-1 text-sm font-semibold">Stops in order, with distance from the first stop (km)</div>
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-[28px_1fr_80px_auto] items-center gap-2">
              <span className="text-center text-sm text-muted">{i + 1}</span>
              <Select aria-label={`Stop ${i + 1}`} value={r.stopId} onChange={(e) => set(i, { stopId: e.target.value })}>
                <option value="">Choose stop</option>
                {stops.map((s) => <option key={s.id} value={s.id}>{s.nameEn}</option>)}
              </Select>
              <Input aria-label={`Km ${i + 1}`} inputMode="decimal" value={r.km} onChange={(e) => set(i, { km: e.target.value })} />
              <div className="flex">
                <button type="button" className="min-h-10 px-2" onClick={() => move(i, -1)} aria-label="Move up">↑</button>
                <button type="button" className="min-h-10 px-2" onClick={() => move(i, 1)} aria-label="Move down">↓</button>
                <button type="button" className="min-h-10 px-2 text-red-600" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Remove">✕</button>
              </div>
            </div>
          ))}
        </div>
        <Button variant="ghost" className="mt-2" onClick={() => setRows([...rows, { stopId: '', km: '' }])}>+ Add stop</Button>
        <p className="text-xs text-muted">The return direction is created automatically in reverse order.</p>
      </div>
      {save.error && <Alert>{save.error}</Alert>}
      <Button className="w-full" busy={save.busy} onClick={() => void save.run()}>Save route</Button>
    </div>
  );
}

function StopEditor({ stop, onClose }: { stop: Stop | null; onClose: () => void }) {
  const [f, setF] = useState({ nameEn: stop?.nameEn ?? '', nameNe: stop?.nameNe ?? '', lat: String(stop?.lat ?? '27.70'), lng: String(stop?.lng ?? '85.32') });
  const save = useAction(async () => {
    await api.saveStop({ id: stop?.id, nameEn: f.nameEn, nameNe: f.nameNe, lat: Number(f.lat), lng: Number(f.lng) });
    onClose();
  });
  return (
    <div className="space-y-4">
      <Field label="Name (English)"><Input value={f.nameEn} onChange={(e) => setF({ ...f, nameEn: e.target.value })} /></Field>
      <Field label="Name (Nepali)"><Input value={f.nameNe} onChange={(e) => setF({ ...f, nameNe: e.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Latitude"><Input inputMode="decimal" value={f.lat} onChange={(e) => setF({ ...f, lat: e.target.value })} /></Field>
        <Field label="Longitude"><Input inputMode="decimal" value={f.lng} onChange={(e) => setF({ ...f, lng: e.target.value })} /></Field>
      </div>
      <p className="text-xs text-muted">Tip: right-click the place on openstreetmap.org and choose "Show address" to copy its coordinates.</p>
      {save.error && <Alert>{save.error}</Alert>}
      <Button className="w-full" busy={save.busy} onClick={() => void save.run()}>Save stop</Button>
    </div>
  );
}

export default function AdminRoutes() {
  const data = useData(() => Promise.all([api.listRoutes(), api.listStops()]), []);
  const [editRoute, setEditRoute] = useState<Route | 'new' | null>(null);
  const [editStop, setEditStop] = useState<Stop | 'new' | null>(null);
  if (data.loading && !data.data) return <Spinner />;
  if (data.error) return <Alert>{data.error}</Alert>;
  const [routes, stops] = data.data!;
  const name = (id: string) => stops.find((s) => s.id === id)?.nameEn ?? '?';
  const close = () => { setEditRoute(null); setEditStop(null); void data.reload(); };

  return (
    <div className="space-y-8">
      <div>
        <PageHeader icon="🛣️" title="Routes" subtitle="Fares use the distance between stops, so keep the km values accurate." action={<Button onClick={() => setEditRoute('new')}>+ New route</Button>} />
        <div className="grid gap-4 md:grid-cols-2">
          {routes.map((r) => (
            <Card key={r.id}>
              <div className="flex items-start justify-between gap-2">
                <div className="text-lg font-bold">{r.code} · {r.name}</div>
                <Button variant="ghost" onClick={() => setEditRoute(r)}>Edit</Button>
              </div>
              <ol className="mt-2 space-y-1 text-sm">
                {r.stops.UP.map((s) => (
                  <li key={s.seq} className="flex justify-between"><span>{s.seq}. {name(s.stopId)}</span><span className="tabular-nums text-muted">{(s.cumM / 1000).toFixed(1)} km</span></li>
                ))}
              </ol>
            </Card>
          ))}
        </div>
      </div>
      <SimulationPanel routes={routes} />
      <div>
        <PageHeader icon="📍" title="Stops" subtitle="A stop can be used by many routes." action={<Button variant="secondary" onClick={() => setEditStop('new')}>+ New stop</Button>} />
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {stops.map((s) => (
            <button key={s.id} onClick={() => setEditStop(s)} className="rounded-xl border border-stone-200 bg-white p-3 text-left hover:bg-brand-50">
              <div className="font-semibold">{s.nameEn} <span className="font-normal text-muted">{s.nameNe}</span></div>
              <div className="font-mono text-xs text-muted">{s.lat.toFixed(4)}, {s.lng.toFixed(4)}</div>
            </button>
          ))}
        </div>
      </div>
      <Modal open={!!editRoute} title={editRoute === 'new' ? 'New route' : 'Edit route'} onClose={() => setEditRoute(null)}>
        {editRoute && <RouteEditor route={editRoute === 'new' ? null : editRoute} stops={stops} onClose={close} />}
      </Modal>
      <Modal open={!!editStop} title={editStop === 'new' ? 'New stop' : 'Edit stop'} onClose={() => setEditStop(null)}>
        {editStop && <StopEditor stop={editStop === 'new' ? null : editStop} onClose={close} />}
      </Modal>
    </div>
  );
}
