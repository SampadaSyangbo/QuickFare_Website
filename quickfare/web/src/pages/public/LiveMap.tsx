import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api';
import { useData } from '../../lib/hooks';
import { BusMap, crowd, etaMinutes } from '../../components/BusMap';
import { Alert, Card, Field, PageHeader, Select, Spinner } from '../../components/ui';
import type { Direction } from '../../core/types';
import { useI18n } from '../../lib/i18n';

export default function LiveMap() {
  const { lang, t, num } = useI18n();
  const net = useData(() => Promise.all([api.listRoutes(), api.listStops()]), []);
  const [routeId, setRouteId] = useState<string | null>(null);
  const [direction, setDirection] = useState<Direction>('UP');
  const [stopId, setStopId] = useState<string | null>(null);
  const [fast, setFast] = useState(false);
  // simulated buses move smoothly, so refresh faster while one is running (A-14)
  const buses = useData(() => api.liveBuses(routeId ?? undefined), [routeId, fast], { live: true, intervalMs: fast ? 2000 : 8000 });
  useEffect(() => setFast(!!buses.data?.some((b) => b.source === 'SIM')), [buses.data]);

  useEffect(() => {
    if (!routeId && net.data?.[0].length) setRouteId(net.data[0][0].id);
  }, [net.data, routeId]);

  const routes = net.data?.[0] ?? [];
  const stops = net.data?.[1] ?? [];
  const route = routes.find((r) => r.id === routeId) ?? null;
  const stopName = (id: string) => stops.find((s) => s.id === id);
  const nm = (id: string) => (lang === 'ne' ? stopName(id)?.nameNe : stopName(id)?.nameEn) ?? '';
  const dirLabel = (d: Direction) => {
    if (!route) return d;
    const list = route.stops[d];
    return `${nm(list[0].stopId)} → ${nm(list[list.length - 1].stopId)}`;
  };
  const etas = useMemo(() => {
    if (!route || !stopId || !buses.data) return [];
    return buses.data
      .filter((b) => b.routeId === route.id && b.direction === direction)
      .map((b) => ({ bus: b, mins: etaMinutes(route, b, stopId) }))
      .filter((x) => x.mins !== null)
      .sort((a, b) => a.mins! - b.mins!);
  }, [route, stopId, buses.data, direction]);

  if (net.loading) return <Spinner />;
  if (net.error) return <Alert>{net.error}</Alert>;

  return (
    <div>
      <PageHeader icon="🗺️" title={t('Live bus map')} subtitle={t('See where buses are, how full they are, and when the next one reaches your stop.')} />
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <BusMap routes={routes} stops={stops} buses={buses.data ?? []} selectedRouteId={routeId} direction={direction} selectedStopId={stopId} onSelectStop={setStopId} />
        <div className="space-y-4">
          <Card className="space-y-3">
            <Field label={t('Route')}>
              <Select value={routeId ?? ''} onChange={(e) => { setRouteId(e.target.value); setStopId(null); }}>
                {routes.map((r) => <option key={r.id} value={r.id}>{r.code} · {r.name}</option>)}
              </Select>
            </Field>
            <Field label={t('Direction')}>
              <Select value={direction} onChange={(e) => setDirection(e.target.value as Direction)}>
                <option value="UP">{dirLabel('UP')}</option>
                <option value="DOWN">{dirLabel('DOWN')}</option>
              </Select>
            </Field>
            <Field label={t('Your stop')} hint={t('Or tap a stop on the map')}>
              <Select value={stopId ?? ''} onChange={(e) => setStopId(e.target.value || null)}>
                <option value="">{t('Choose a stop')}</option>
                {route?.stops[direction].map((s) => <option key={s.stopId} value={s.stopId}>{lang === 'ne' ? `${stopName(s.stopId)?.nameNe} · ${stopName(s.stopId)?.nameEn}` : `${stopName(s.stopId)?.nameEn} · ${stopName(s.stopId)?.nameNe}`}</option>)}
              </Select>
            </Field>
          </Card>
          <Card>
            <h2 className="mb-3 font-bold">{stopId ? t('Next buses to {stop}', { stop: nm(stopId) }) : t('Next buses')}</h2>
            {!stopId && <p className="text-sm text-muted">{t('Choose your stop to see arrival times.')}</p>}
            {stopId && etas.length === 0 && <p className="text-sm text-muted">{t('No bus is on its way to this stop right now.')}</p>}
            <ul className="space-y-2">
              {etas.map(({ bus, mins }) => {
                const c = crowd(bus.onBoard, bus.capacity);
                return (
                  <li key={bus.vehicleId} className="flex items-center justify-between rounded-xl bg-stone-50 px-3 py-2">
                    <div>
                      <div className="font-semibold">{bus.regNo}</div>
                      <div className="text-xs text-muted">{c.emoji} {t(c.label)} · {bus.source === 'GPS' ? t('live GPS') : bus.source === 'SIM' ? t('simulated') : t('last stop')}</div>
                    </div>
                    <div className="text-right text-lg font-bold text-brand-800">~{num(mins ?? 0)} {t('min')}</div>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-xs text-muted">{t('Times are estimates based on distance and normal city traffic.')}</p>
          </Card>
          <Card className="text-sm">
            <div className="flex items-center gap-2"><span className="qf-live-dot h-2.5 w-2.5 rounded-full bg-green-600" />{buses.data?.length === 1 ? t('1 bus running now') : t('{n} buses running now', { n: buses.data?.length ?? 0 })}</div>
          </Card>
        </div>
      </div>
    </div>
  );
}
