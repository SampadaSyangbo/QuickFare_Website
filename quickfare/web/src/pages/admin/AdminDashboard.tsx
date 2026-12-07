import { api } from '../../api';
import { useData } from '../../lib/hooks';
import { Link } from '../../lib/router';
import { Alert, Button, Money, PageHeader, Spinner, Stat } from '../../components/ui';

export default function AdminDashboard() {
  const d = useData(() => api.dashboard(), [], { live: true, intervalMs: 15000 });
  return (
    <div>
      <PageHeader icon="📊" title="Dashboard" subtitle="Today in Nepal time." action={<Button variant="secondary" onClick={() => void d.reload()}>↻ Refresh</Button>} />
      {d.loading && !d.data ? <Spinner /> : d.error ? <Alert>{d.error}</Alert> : d.data && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat icon="💰" label="Fares collected today" value={<Money paisa={d.data.todayFaresPaisa} />} />
            <Stat icon="➕" label="Recharges today" value={<Money paisa={d.data.todayRechargesPaisa} />} tone="accent" />
            <Stat icon="🚌" label="Buses running" value={d.data.activeRuns} tone="blue" />
            <Stat icon="👥" label="Passengers on board" value={d.data.openJourneys} tone="blue" />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Link to="/admin/applications"><Stat icon="📝" label="Card applications waiting" value={d.data.pendingApplications} tone="accent" /></Link>
            <Link to="/admin/applications?tab=discounts"><Stat icon="🎓" label="Discount IDs to check" value={d.data.pendingDiscounts} tone="accent" /></Link>
            <Link to="/admin/disputes"><Stat icon="⚖️" label="Open trip reports" value={d.data.openDisputes} tone="accent" /></Link>
            <Link to="/admin/disputes?tab=corrections"><Stat icon="✏️" label="Corrections waiting" value={d.data.heldCorrections} tone="accent" /></Link>
            <Link to="/admin/alerts"><Stat icon="🚨" label="Suspicious activity alerts" value={d.data.openFlags} tone="red" /></Link>
            <Link to="/admin/cards"><Stat icon="🔒" label="Blocked cards" value={d.data.blockedCards} tone="red" /></Link>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/admin/reports" className="inline-flex min-h-12 items-center rounded-xl bg-brand-700 px-5 font-semibold text-white">📈 Reports</Link>
            <Link to="/admin/settlement" className="inline-flex min-h-12 items-center rounded-xl border border-stone-300 bg-white px-5 font-semibold">🏦 Settlement</Link>
            <Link to="/map" className="inline-flex min-h-12 items-center rounded-xl border border-stone-300 bg-white px-5 font-semibold">🗺️ Live map</Link>
          </div>
        </div>
      )}
    </div>
  );
}
