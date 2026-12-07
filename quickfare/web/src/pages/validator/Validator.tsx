// Conductor validator (C-01 to C-13). Works in any phone or laptop browser.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import type { RunView } from '../../api/types';
import { ApiError, errorMessage } from '../../api/util';
import type { Direction, ScanMode, ScanResult } from '../../core/types';
import { formatRs } from '../../core/money';
import { maskCardNumber } from '../../core/cardNumber';
import { useAction, useData } from '../../lib/hooks';
import { uuid } from '../../core/crypto';
import { Scanner } from '../../components/Scanner';
import { Alert, Button, Card, Field, PageHeader, Select, Spinner } from '../../components/ui';

// ------------------------------------------------------------ sound and vibration (C-06)
let audio: AudioContext | null = null;
function unlockAudio() {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
  } catch {
    audio = null;
  }
}
function beep(ok: boolean) {
  try {
    if (!audio) return;
    const notes = ok ? [880, 1320] : [220, 180];
    notes.forEach((f, i) => {
      const o = audio!.createOscillator();
      const g = audio!.createGain();
      o.type = ok ? 'sine' : 'square';
      o.frequency.value = f;
      g.gain.value = 0.15;
      o.connect(g).connect(audio!.destination);
      const t = audio!.currentTime + i * (ok ? 0.12 : 0.22);
      o.start(t);
      o.stop(t + (ok ? 0.1 : 0.2));
    });
  } catch {
    /* sound is optional */
  }
  try {
    navigator.vibrate?.(ok ? 80 : [200, 80, 200]);
  } catch {
    /* vibration is optional */
  }
}

// ------------------------------------------------------------ start a run (C-02)
function StartRun({ onStarted }: { onStarted: (r: RunView) => void }) {
  const data = useData(() => Promise.all([api.myVehicles(), api.listRoutes(), api.listStops()]), []);
  const [vehicleId, setVehicleId] = useState('');
  const [direction, setDirection] = useState<Direction>('UP');
  const start = useAction(async () => {
    unlockAudio();
    onStarted(await api.startRun(vehicleId, direction));
  });
  useEffect(() => {
    if (!vehicleId && data.data?.[0][0]) setVehicleId(data.data[0][0].id);
  }, [data.data, vehicleId]);

  if (data.loading) return <Spinner />;
  if (data.error) return <Alert>{data.error}</Alert>;
  const [vehicles, routes, stops] = data.data!;
  if (!vehicles.length) return <Alert kind="info">You are not assigned to any bus yet. Ask the admin to assign you in Fleet & Staff.</Alert>;
  const v = vehicles.find((x) => x.id === vehicleId);
  const route = routes.find((r) => r.id === v?.routeId);
  const name = (id: string) => stops.find((s) => s.id === id)?.nameEn ?? '?';
  const label = (d: Direction) => (route ? `${name(route.stops[d][0].stopId)} → ${name(route.stops[d][route.stops[d].length - 1].stopId)}` : d);

  return (
    <div className="mx-auto max-w-lg">
      <PageHeader icon="🚌" title="Start a trip" subtitle="Choose your bus and direction. The trip starts at the first stop." />
      <Card className="space-y-5">
        <Field label="Bus">
          <Select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
            {vehicles.map((x) => <option key={x.id} value={x.id}>{x.regNo}</option>)}
          </Select>
        </Field>
        {route && <div className="rounded-xl bg-brand-50 p-3 text-sm text-brand-800">Route <b>{route.code} {route.name}</b></div>}
        <Field label="Direction" group>
          <div className="grid gap-2">
            {(['UP', 'DOWN'] as const).map((d) => (
              <button key={d} type="button" onClick={() => setDirection(d)} className={`min-h-14 rounded-xl border-2 px-4 text-left font-semibold ${direction === d ? 'border-brand-700 bg-brand-50 text-brand-800' : 'border-stone-200'}`}>
                {label(d)}
              </button>
            ))}
          </div>
        </Field>
        {start.error && <Alert>{start.error}</Alert>}
        <Button className="w-full text-lg" busy={start.busy} onClick={() => void start.run()}>▶ Start trip</Button>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------ result banner
function ResultBanner({ r }: { r: ScanResult }) {
  const ok = r.ok;
  const title = r.alreadyScanned ? 'ALREADY SCANNED' : ok ? (r.action === 'BOARD' ? 'BOARDED' : r.code === 'OK_FREE_RIDE' ? 'FREE RIDE' : 'FARE DEDUCTED') : r.code.replace(/_/g, ' ');
  return (
    <div role="alert" className={`rounded-2xl p-5 text-white shadow-lg ${ok ? (r.alreadyScanned ? 'bg-sky-600' : 'bg-green-600') : 'bg-red-600'}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-3xl font-extrabold tracking-tight sm:text-4xl">{ok ? '✔' : '✖'} {title}</div>
          {/* C-12: the conductor can check the student or senior ID card when this shows */}
          {r.discountType && (
            <div className="mt-2 inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 text-base font-extrabold text-ink">
              {r.discountType === 'STUDENT' ? '🎓 STUDENT' : '🧓 SENIOR CITIZEN'} <span className="text-sm font-semibold text-muted">- check ID card</span>
            </div>
          )}
          <div className="mt-1 text-lg font-semibold">{r.message}</div>
          {r.holderName && <div className="mt-2 text-base">{r.holderName} · {r.cardNumber && maskCardNumber(r.cardNumber)}</div>}
          {r.autoClosedPreviousPaisa ? <div className="mt-1 text-sm">Previous trip on another bus closed with {formatRs(r.autoClosedPreviousPaisa)} penalty</div> : null}
        </div>
        <div className="text-right">
          {r.farePaisa != null && <div className="text-3xl font-extrabold tabular-nums">{formatRs(r.farePaisa)}</div>}
          {r.savedPaisa ? <div className="text-sm font-semibold">Saved {formatRs(r.savedPaisa)}{r.freePaisa ? ' (free ride)' : ''}</div> : null}
          {r.balancePaisa != null && <div className="text-sm opacity-90">Balance {formatRs(r.balancePaisa)}</div>}
          {r.requiredPaisa != null && <div className="text-sm opacity-90">Needs {formatRs(r.requiredPaisa)}</div>}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ active run
function ActiveRun({ initial, onEnded }: { initial: RunView; onEnded: (n: number) => void }) {
  const [view, setView] = useState(initial);
  const [mode, setMode] = useState<ScanMode>('AUTO');
  const [result, setResult] = useState<ScanResult | null>(null);
  const [pending, setPending] = useState(0);
  const [online, setOnline] = useState(navigator.onLine);
  const [manual, setManual] = useState('');
  const [showManual, setShowManual] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [gps, setGps] = useState<'off' | 'on' | 'denied'>('off');
  const clearTimer = useRef(0);
  const runId = view.run.id;

  const refresh = useCallback(async () => {
    try {
      const v = await api.myActiveRun();
      if (v) setView(v);
    } catch {
      /* keep last view */
    }
  }, []);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  // C-13: optional GPS broadcast, never used for fares
  useEffect(() => {
    if (gps !== 'on' || !navigator.geolocation) return;
    let lastSent = 0;
    let lock: { release: () => Promise<void> } | null = null;
    (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock
      ?.request('screen').then((l) => (lock = l)).catch(() => {});
    const watch = navigator.geolocation.watchPosition(
      (p) => {
        if (Date.now() - lastSent < 7000) return;
        lastSent = Date.now();
        void api.postPosition(runId, p.coords.latitude, p.coords.longitude).catch(() => {});
      },
      () => setGps('denied'),
      { enableHighAccuracy: true, maximumAge: 5000 },
    );
    return () => {
      navigator.geolocation.clearWatch(watch);
      void lock?.release().catch(() => {});
    };
  }, [gps, runId]);

  /** Send a scan; retry with the same scanId on network errors so it is never charged twice (E-04). */
  const submit = useCallback(async (payload: string, isManual: boolean) => {
    unlockAudio();
    const scanId = uuid();
    setPending((n) => n + 1);
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          const r = await api.processScan({ scanId, runId, payload, mode, manual: isManual });
          setResult(r);
          beep(r.ok && !r.alreadyScanned);
          window.clearTimeout(clearTimer.current);
          clearTimer.current = window.setTimeout(() => setResult(null), r.ok ? 2500 : 4000);
          void refresh();
          return;
        } catch (e) {
          const network = !(e instanceof ApiError) || /fetch|network|timeout/i.test(e.message);
          if (!network || attempt >= 4) throw e;
          await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
        }
      }
    } catch (e) {
      setErr(errorMessage(e));
      beep(false);
    } finally {
      setPending((n) => n - 1);
    }
  }, [mode, runId, refresh]);

  const step = useAction(async (d: 1 | -1) => setView(await api.stepStop(runId, d)));
  const end = useAction(async () => {
    if (!confirm(`End this trip? ${view.onBoard} passenger(s) still on board will be charged the penalty fare.`)) return;
    const r = await api.endRun(runId);
    onEnded(r.autoClosed);
  });

  const cur = view.stops.find((s) => s.seq === view.run.currentSeq)!;
  const next = view.stops.find((s) => s.seq === view.run.currentSeq + 1);
  const isLast = !next;

  return (
    <div className="-mx-4 -my-6 min-h-[calc(100vh-64px)] bg-stone-900 px-4 py-4 text-white sm:-my-8">
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-stone-300">
          <span>{view.vehicleRegNo} · {view.routeName}</span>
          <span className="flex items-center gap-3">
            <span>👥 <b className="text-white">{view.onBoard}</b> on board</span>
            <span>💰 <b className="text-white">{formatRs(view.faresPaisa)}</b></span>
            <span className={online ? 'text-green-400' : 'text-amber-400'}>{online ? '● online' : '● offline'}</span>
            {pending > 0 && <span className="text-amber-300">sending…</span>}
          </span>
        </div>

        {result && <ResultBanner r={result} />}
        {err && <div className="rounded-xl bg-red-900/60 p-3 text-sm" role="alert">{err} <button className="ml-2 underline" onClick={() => setErr(null)}>dismiss</button></div>}

        {/* C-03 / C-04: manual stop stepping */}
        <div className="rounded-2xl bg-stone-800 p-5">
          <div className="text-sm uppercase tracking-wide text-stone-400">Stop {cur.seq} of {view.stops.length}{isLast && ' · final stop'}</div>
          <div className="text-4xl font-extrabold leading-tight sm:text-5xl">{cur.nameEn}</div>
          <div className="text-2xl text-stone-300">{cur.nameNe}</div>
          <div className="mt-2 text-stone-400">{next ? <>Next: <b className="text-stone-200">{next.nameEn}</b></> : 'This is the last stop'}</div>
          <div className="mt-4 grid grid-cols-[auto_1fr] gap-3">
            <button className="min-h-16 rounded-xl bg-stone-700 px-5 text-lg font-semibold hover:bg-stone-600 disabled:opacity-40" disabled={cur.seq === 1 || step.busy} onClick={() => void step.run(-1)}>↶ Undo</button>
            <button className="min-h-16 rounded-xl bg-brand-600 text-2xl font-extrabold hover:bg-brand-500 disabled:opacity-40" disabled={isLast || step.busy} onClick={() => void step.run(1)}>Next stop ▶</button>
          </div>
          {step.error && <p className="mt-2 text-sm text-red-300">{step.error}</p>}
        </div>

        {/* C-07: tap-in / tap-out mode */}
        <div className="grid grid-cols-3 gap-2 rounded-xl bg-stone-800 p-1" role="radiogroup" aria-label="Scan mode">
          {(['AUTO', 'BOARD', 'ALIGHT'] as const).map((m) => (
            <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={`min-h-12 rounded-lg font-semibold ${mode === m ? 'bg-white text-ink' : 'text-stone-300'}`}>
              {m === 'AUTO' ? 'Auto' : m === 'BOARD' ? 'Tap in' : 'Tap out'}
            </button>
          ))}
        </div>

        <div className="rounded-2xl bg-stone-800 p-4">
          <Scanner onScan={(t) => void submit(t, false)} />
          <div className="mt-3 text-center">
            <button className="text-sm text-stone-300 underline" onClick={() => setShowManual(!showManual)}>⌨️ Type card number (damaged QR)</button>
          </div>
          {showManual && (
            <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (manual.trim()) { void submit(manual, true); setManual(''); } }}>
              <input inputMode="numeric" placeholder="16-digit card number" value={manual} onChange={(e) => setManual(e.target.value.replace(/[^\d ]/g, ''))} className="min-h-12 flex-1 rounded-xl bg-white px-4 font-mono text-lg text-ink" />
              <button className="min-h-12 rounded-xl bg-brand-600 px-5 font-bold">Check</button>
            </form>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex min-h-12 items-center gap-3 rounded-xl bg-stone-800 px-4">
            <input type="checkbox" className="h-5 w-5" checked={gps === 'on'} onChange={(e) => setGps(e.target.checked ? 'on' : 'off')} />
            Share bus location (GPS)
            {gps === 'denied' && <span className="text-sm text-amber-300">permission denied</span>}
          </label>
          <Button variant="danger" busy={end.busy} onClick={() => void end.run()}>■ End trip</Button>
        </div>
        {end.error && <p className="text-sm text-red-300">{end.error}</p>}
      </div>
    </div>
  );
}

export default function Validator() {
  const active = useData(() => api.myActiveRun(), []);
  const [view, setView] = useState<RunView | null>(null);
  const [ended, setEnded] = useState<number | null>(null);
  useEffect(() => {
    if (active.data) setView(active.data);
  }, [active.data]);

  if (active.loading) return <Spinner />;
  if (active.error) return <Alert>{active.error}</Alert>;
  if (view) return <ActiveRun key={view.run.id} initial={view} onEnded={(n) => { setView(null); setEnded(n); }} />;
  return (
    <div className="space-y-4">
      {ended !== null && <div className="mx-auto max-w-lg"><Alert kind="success">Trip ended. {ended} open journey(s) were closed with the penalty fare.</Alert></div>}
      <StartRun onStarted={(r) => { setEnded(null); setView(r); }} />
    </div>
  );
}
