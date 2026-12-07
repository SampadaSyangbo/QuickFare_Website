import { lazy, Suspense, type ReactNode } from 'react';
import { matchPath, useLocation } from './lib/router';
import { AuthProvider, RequireRole } from './auth/AuthContext';
import { Layout } from './components/Layout';
import { Spinner } from './components/ui';
import Home from './pages/public/Home';
import Help from './pages/public/Help';
import { ForgotPassword, Login, Register } from './pages/public/Auth';
import PassengerHome from './pages/passenger/PassengerHome';
import { DemoGateway, Recharge, RechargeReturn } from './pages/passenger/Recharge';
import { Ledger, Trips } from './pages/passenger/History';
import Cards from './pages/passenger/Cards';
import CashierTopup from './pages/staff/CashierTopup';
import AdminDashboard from './pages/admin/AdminDashboard';
import AdminCards from './pages/admin/AdminCards';
import AdminApplications from './pages/admin/AdminApplications';
import AdminDisputes from './pages/admin/AdminDisputes';
import AdminRoutes from './pages/admin/AdminRoutes';
import AdminFares from './pages/admin/AdminFares';
import AdminFleet from './pages/admin/AdminFleet';
import AdminReports from './pages/admin/AdminReports';
import AdminAudit from './pages/admin/AdminAudit';
import AdminAlerts from './pages/admin/AdminAlerts';
import AdminSettlement from './pages/admin/AdminSettlement';
import OperatorPortal from './pages/operator/OperatorPortal';
import { useI18n } from './lib/i18n';

// Map and camera code is large, so load it only when needed.
const LiveMap = lazy(() => import('./pages/public/LiveMap'));
const Validator = lazy(() => import('./pages/validator/Validator'));

type Page = (p: Record<string, string>) => ReactNode;
const passenger = (el: Page): Page => (p) => <RequireRole roles={['PASSENGER']}>{el(p)}</RequireRole>;
const admin = (el: Page): Page => (p) => <RequireRole roles={['ADMIN']}>{el(p)}</RequireRole>;

const ROUTES: [string, Page][] = [
  ['/', () => <Home />],
  ['/map', () => <LiveMap />],
  ['/help', () => <Help />],
  ['/login', () => <Login />],
  ['/register', () => <Register />],
  ['/forgot-password', () => <ForgotPassword />],
  ['/app', passenger(() => <PassengerHome />)],
  ['/app/recharge', passenger(() => <Recharge />)],
  ['/app/recharge/demo/:id', passenger((p) => <DemoGateway paymentId={p.id} />)],
  ['/app/recharge/return/:id', passenger((p) => <RechargeReturn paymentId={p.id} />)],
  ['/app/trips', passenger(() => <Trips />)],
  ['/app/ledger', passenger(() => <Ledger />)],
  ['/app/cards', passenger(() => <Cards />)],
  ['/validator', () => <RequireRole roles={['CONDUCTOR']}><Validator /></RequireRole>],
  ['/cashier', () => <RequireRole roles={['CASHIER', 'ADMIN']}><CashierTopup /></RequireRole>],
  ['/admin', admin(() => <AdminDashboard />)],
  ['/admin/cards', admin(() => <AdminCards />)],
  ['/admin/applications', admin(() => <AdminApplications />)],
  ['/admin/disputes', admin(() => <AdminDisputes />)],
  ['/admin/routes', admin(() => <AdminRoutes />)],
  ['/admin/fares', admin(() => <AdminFares />)],
  ['/admin/fleet', admin(() => <AdminFleet />)],
  ['/admin/reports', admin(() => <AdminReports />)],
  ['/admin/audit', admin(() => <AdminAudit />)],
  ['/admin/alerts', admin(() => <AdminAlerts />)],
  ['/admin/settlement', admin(() => <AdminSettlement />)],
  ['/operator', () => <RequireRole roles={['OPERATOR_MANAGER']}><OperatorPortal /></RequireRole>],
];

function Routes() {
  const { t } = useI18n();
  const { path } = useLocation();
  for (const [pattern, render] of ROUTES) {
    const params = matchPath(pattern, path);
    if (params) return <Suspense fallback={<Spinner />}>{render(params)}</Suspense>;
  }
  return (
    <div className="py-16 text-center">
      <div className="text-5xl" aria-hidden>🚏</div>
      <h1 className="mt-2 text-2xl font-bold">{t('Page not found')}</h1>
      <a href="/" className="mt-4 inline-block text-brand-700 underline">{t('Go home')}</a>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Layout>
        <Routes />
      </Layout>
    </AuthProvider>
  );
}
