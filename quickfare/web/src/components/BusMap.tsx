// Live bus map (P-15) with Leaflet + OpenStreetMap (no API key).
// Road-following route lines come from the free OSRM demo server and are cached
// in this browser; if OSRM is unreachable, straight lines between stops are drawn.
import { useEffect, useMemo, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { CircleMarker, MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap } from 'react-leaflet';
import type { LiveBus } from '../api/types';
import type { Direction, Route, Stop } from '../core/types';
import { useI18n } from '../lib/i18n';

type LatLng = [number, number];

async function roadLine(key: string, pts: LatLng[]): Promise<LatLng[]> {
  const cacheKey = `qf-osrm-${key}`;
  try {
    const hit = localStorage.getItem(cacheKey);
    if (hit) return JSON.parse(hit);
  } catch {
    /* storage unavailable */
  }
  const coords = pts.map(([lat, lng]) => `${lng},${lat}`).join(';');
  const res = await fetch(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`);
  if (!res.ok) throw new Error('OSRM unavailable');
  const body = await res.json();
  const line: LatLng[] = body.routes[0].geometry.coordinates.map(([lng, lat]: [number, number]) => [lat, lng]);
  try {
    localStorage.setItem(cacheKey, JSON.stringify(line));
  } catch {
    /* full or blocked */
  }
  return line;
}

function FitTo({ pts }: { pts: LatLng[] }) {
  const map = useMap();
  useEffect(() => {
    if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { padding: [30, 30] });
  }, [map, pts]);
  return null;
}

export function crowd(onBoard: number, capacity: number) {
  if (!capacity) return { label: 'Simulated bus', color: '#7c3aed', emoji: '🟣' };
  const r = onBoard / capacity;
  if (r < 0.5) return { label: 'Seats available', color: '#16a34a', emoji: '🟢' };
  if (r < 0.85) return { label: 'Filling up', color: '#d97706', emoji: '🟠' };
  return { label: 'Crowded', color: '#dc2626', emoji: '🔴' };
}

/** Rough arrival estimate: remaining distance at the average city speed (15 km/h), or the simulated speed. */
export function etaMinutes(route: Route, bus: LiveBus, stopId: string): number | null {
  const stops = route.stops[bus.direction];
  const target = stops.find((s) => s.stopId === stopId);
  const here = stops.find((s) => s.seq === bus.currentSeq);
  if (!target || !here || target.seq < here.seq) return null;
  const at = bus.source === 'SIM' && bus.progressM != null ? bus.progressM : here.cumM;
  if (target.cumM < at) return null;
  const kmh = bus.source === 'SIM' && bus.speedKmh ? bus.speedKmh : 15;
  return Math.max(1, Math.round((target.cumM - at) / ((kmh * 1000) / 60)));
}

/** Point a fraction of the way along a polyline (so simulated buses follow the road). */
function pointAlong(line: LatLng[], frac: number): LatLng {
  const seg = (a: LatLng, b: LatLng) => Math.hypot(a[0] - b[0], (a[1] - b[1]) * Math.cos((a[0] * Math.PI) / 180));
  const lens = line.slice(1).map((p, i) => seg(line[i], p));
  let goal = lens.reduce((x, y) => x + y, 0) * Math.min(1, Math.max(0, frac));
  for (let i = 0; i < lens.length; i++) {
    if (goal <= lens[i] || i === lens.length - 1) {
      const f = lens[i] ? Math.min(1, goal / lens[i]) : 0;
      return [line[i][0] + (line[i + 1][0] - line[i][0]) * f, line[i][1] + (line[i + 1][1] - line[i][1]) * f];
    }
    goal -= lens[i];
  }
  return line[line.length - 1];
}

function busIcon(bus: LiveBus, stale: boolean) {
  const c = crowd(bus.onBoard, bus.capacity);
  const bg = bus.source === 'SIM' ? '#7c3aed' : stale ? '#9ca3af' : '#047857';
  return L.divIcon({
    className: 'bus-icon',
    iconSize: [40, 40],
    iconAnchor: [20, 20],
    html: `<div style="width:40px;height:40px;border-radius:12px;background:${bg};border:3px solid ${stale ? '#e5e7eb' : c.color};display:flex;align-items:center;justify-content:center;font-size:22px;box-shadow:0 2px 6px rgba(0,0,0,.3)">🚌</div>`,
  });
}

interface Props {
  routes: Route[];
  stops: Stop[];
  buses: LiveBus[];
  selectedRouteId: string | null;
  direction: Direction;
  selectedStopId: string | null;
  onSelectStop: (id: string) => void;
  height?: number;
}

export function BusMap({ routes, stops, buses, selectedRouteId, direction, selectedStopId, onSelectStop, height = 520 }: Props) {
  const { lang, t, num } = useI18n();
  const stopLabel = (s: Stop) => (lang === 'ne' ? `${s.nameNe} · ${s.nameEn}` : `${s.nameEn} · ${s.nameNe}`);
  const route = routes.find((r) => r.id === selectedRouteId) ?? null;
  const stopById = useMemo(() => new Map(stops.map((s) => [s.id, s])), [stops]);
  const pts: LatLng[] = useMemo(
    () => (route ? route.stops[direction].map((rs) => stopById.get(rs.stopId)).filter((s): s is Stop => !!s).map((s) => [s.lat, s.lng] as LatLng) : stops.map((s) => [s.lat, s.lng] as LatLng)),
    [route, direction, stopById, stops],
  );
  const [line, setLine] = useState<LatLng[] | null>(null);
  const now = Date.now();

  useEffect(() => {
    setLine(null);
    if (!route || pts.length < 2) return;
    const key = `${route.id}-${direction}-${route.stops[direction].map((s) => s.stopId).join('.')}`;
    let alive = true;
    roadLine(key, pts)
      .then((l) => alive && setLine(l))
      .catch(() => alive && setLine(pts));
    return () => {
      alive = false;
    };
  }, [route, direction, pts]);

  const shownStops = route ? route.stops[direction].map((rs) => stopById.get(rs.stopId)).filter((s): s is Stop => !!s) : stops;
  const shownBuses = route ? buses.filter((b) => b.routeId === route.id) : buses;

  return (
    <div className="overflow-hidden rounded-2xl border border-stone-200" style={{ height }}>
      <MapContainer center={[27.7, 85.32]} zoom={13} style={{ height: '100%', width: '100%' }} scrollWheelZoom>
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <FitTo pts={pts} />
        {line && <Polyline positions={line} pathOptions={{ color: '#047857', weight: 6, opacity: 0.75 }} />}
        {shownStops.map((s) => (
          <CircleMarker
            key={s.id}
            center={[s.lat, s.lng]}
            radius={selectedStopId === s.id ? 11 : 7}
            pathOptions={{ color: '#047857', fillColor: selectedStopId === s.id ? '#ea580c' : '#ffffff', fillOpacity: 1, weight: 3 }}
            eventHandlers={{ click: () => onSelectStop(s.id) }}
          >
            <Tooltip direction="top" offset={[0, -6]}>{stopLabel(s)}</Tooltip>
          </CircleMarker>
        ))}
        {shownBuses.map((b) => {
          const stale = b.source === 'STOP' && now - new Date(b.updatedAt).getTime() > 10 * 60000;
          const c = crowd(b.onBoard, b.capacity);
          const mins = Math.round((now - new Date(b.updatedAt).getTime()) / 60000);
          // a simulated bus on the drawn road line is placed along the road, not on the straight line between stops
          const onLine = b.source === 'SIM' && line && line.length > 1 && b.direction === direction && b.totalM;
          const pos: LatLng = onLine ? pointAlong(line, b.progressM! / b.totalM!) : [b.lat, b.lng];
          return (
            <Marker key={b.vehicleId} position={pos} icon={busIcon(b, stale)}>
              <Popup>
                <b>{b.regNo}</b> · {b.operatorName}
                <br />
                {b.source === 'SIM' ? (
                  <>{t('Simulated bus for testing')} · {num(b.speedKmh ?? 0)} km/h</>
                ) : (
                  <>
                    {c.emoji} {t(c.label)} ({num(b.onBoard)}/{num(b.capacity)})
                    <br />
                    {b.source === 'GPS' ? t('Live GPS position') : `${t('At its last stop (no GPS)')} · ${mins < 1 ? t('updated just now') : t('updated {mins} min ago', { mins })}`}
                  </>
                )}
              </Popup>
            </Marker>
          );
        })}
      </MapContainer>
    </div>
  );
}
