// Route simulation for testing the live map (A-14): a pretend bus that drives the route in a loop.
import { useState } from 'react';
import { api } from '../../api';
import type { Direction, Route } from '../../core/types';
import { useAction, useData } from '../../lib/hooks';
import { Alert, Button, Card, Field, Input, Select } from '../../components/ui';
import { Link } from '../../lib/router';

export function SimulationPanel({ routes }: { routes: Route[] }) {
  const sims = useData(() => api.listSimulations(), [], { live: true });
  const [routeId, setRouteId] = useState(routes[0]?.id ?? '');
  const [direction, setDirection] = useState<Direction>('UP');
  const [speed, setSpeed] = useState('25');
  const start = useAction(async () => {
    await api.startSimulation(routeId || routes[0].id, direction, Number(speed));
    await sims.reload();
  });
  const stop = useAction(async (id: string) => {
    await api.stopSimulation(id);
    await sims.reload();
  });
  const routeName = (id: string) => routes.find((r) => r.id === id)?.code ?? id;
  return (
    <Card>
      <h2 className="mb-1 text-xl font-bold">🧪 Route simulation</h2>
      <p className="mb-4 text-sm text-muted">Adds a purple "SIMULATED" bus that drives the route again and again, so you can test the live map and arrival times without a real bus. It does not affect fares or reports.</p>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Route">
          <Select value={routeId} onChange={(e) => setRouteId(e.target.value)}>
            {routes.map((r) => <option key={r.id} value={r.id}>{r.code} · {r.name}</option>)}
          </Select>
        </Field>
        <Field label="Direction">
          <Select value={direction} onChange={(e) => setDirection(e.target.value as Direction)}>
            <option value="UP">Up</option>
            <option value="DOWN">Down</option>
          </Select>
        </Field>
        <Field label="Speed (km/h)"><Input inputMode="numeric" value={speed} onChange={(e) => setSpeed(e.target.value.replace(/\D/g, ''))} /></Field>
        <div className="flex items-end"><Button className="w-full" busy={start.busy} onClick={() => void start.run()}>▶ Start</Button></div>
      </div>
      {(start.error || stop.error) && <div className="mt-3"><Alert>{start.error || stop.error}</Alert></div>}
      {!!sims.data?.length && (
        <ul className="mt-4 space-y-2">
          {sims.data.map((s, i) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-violet-50 px-3 py-2 text-sm">
              <span><b>SIMULATED {i + 1}</b> · {routeName(s.routeId)} {s.direction === 'UP' ? 'up' : 'down'} · {s.speedKmh} km/h</span>
              <span className="flex gap-2">
                <Link to="/map" className="inline-flex min-h-10 items-center rounded-lg px-3 font-semibold text-brand-700 hover:bg-white">View on map</Link>
                <Button variant="secondary" busy={stop.busy} onClick={() => void stop.run(s.id)}>■ Stop</Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
