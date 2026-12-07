import { useState, type ReactNode } from 'react';
import { Link, useLocation } from '../lib/router';
import { useAuth, homeFor } from '../auth/AuthContext';
import { api, isLocal } from '../api';
import { LocalApi } from '../api/local/localApi';
import type { Role } from '../core/types';
import { secureContextOk } from '../core/crypto';
import { LanguageSwitch, useI18n } from '../lib/i18n';

const NAV: Record<Role | 'PUBLIC', { to: string; label: string; icon: string }[]> = {
  PUBLIC: [
    { to: '/', label: 'Home', icon: '🏠' },
    { to: '/map', label: 'Live Map', icon: '🗺️' },
  ],
  PASSENGER: [
    { to: '/app', label: 'My Card', icon: '💳' },
    { to: '/app/recharge', label: 'Recharge', icon: '➕' },
    { to: '/app/trips', label: 'Trips', icon: '🚌' },
    { to: '/app/ledger', label: 'Transactions', icon: '📒' },
    { to: '/app/cards', label: 'Cards', icon: '🗂️' },
    { to: '/map', label: 'Live Map', icon: '🗺️' },
  ],
  CONDUCTOR: [
    { to: '/validator', label: 'Validator', icon: '📷' },
    { to: '/map', label: 'Live Map', icon: '🗺️' },
  ],
  CASHIER: [
    { to: '/cashier', label: 'Cash Top-Up', icon: '💵' },
    { to: '/map', label: 'Live Map', icon: '🗺️' },
  ],
  OPERATOR_MANAGER: [
    { to: '/operator', label: 'My Company', icon: '🏢' },
    { to: '/map', label: 'Live Map', icon: '🗺️' },
  ],
  ADMIN: [
    { to: '/admin', label: 'Dashboard', icon: '📊' },
    { to: '/admin/cards', label: 'Cards', icon: '💳' },
    { to: '/admin/applications', label: 'Applications', icon: '📝' },
    { to: '/admin/disputes', label: 'Disputes', icon: '⚖️' },
    { to: '/admin/alerts', label: 'Alerts', icon: '🚨' },
    { to: '/admin/settlement', label: 'Settlement', icon: '🏦' },
    { to: '/admin/reports', label: 'Reports', icon: '📈' },
    // the rest go under "More" on wide screens
    { to: '/admin/routes', label: 'Routes & Simulation', icon: '🛣️' },
    { to: '/admin/fares', label: 'Fares', icon: '🧮' },
    { to: '/admin/fleet', label: 'Fleet & Staff', icon: '🚌' },
    { to: '/admin/audit', label: 'Audit Log', icon: '🧾' },
    { to: '/cashier', label: 'Top-Up', icon: '💵' },
    { to: '/map', label: 'Live Map', icon: '🗺️' },
  ],
};
const MAX_TOP = 7; // menu items shown in the bar before "More"

export function Logo({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-extrabold tracking-tight ${className}`}>
      <svg viewBox="0 0 32 32" className="h-8 w-8" aria-hidden>
        <rect x="2" y="4" width="28" height="22" rx="6" fill="#047857" />
        <rect x="6" y="8" width="9" height="8" rx="2" fill="#ecfdf5" />
        <rect x="17" y="8" width="9" height="8" rx="2" fill="#ecfdf5" />
        <rect x="19" y="10" width="2" height="2" fill="#047857" />
        <rect x="22" y="13" width="2" height="2" fill="#047857" />
        <circle cx="9" cy="27" r="3" fill="#ea580c" />
        <circle cx="23" cy="27" r="3" fill="#ea580c" />
      </svg>
      <span className="text-xl text-brand-800">Quick<span className="text-accent-600">Fare</span></span>
    </span>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const { t } = useI18n();
  const { path } = useLocation();
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const items = NAV[user?.role ?? 'PUBLIC'];
  const wide = items.length > 6; // the admin menu needs a wider screen before it fits in one row
  const top = items.length > MAX_TOP + 1 ? items.slice(0, MAX_TOP) : items;
  const rest = items.slice(top.length);
  const isActive = (to: string) => (to === '/' || to === '/app' || to === '/admin' ? path === to : path.startsWith(to));

  return (
    <div className="flex min-h-screen flex-col">
      {!secureContextOk && (
        <div className="no-print bg-red-600 px-4 py-2 text-center text-sm text-white">
          This page must be opened on https:// or http://localhost - browsers block the security features QuickFare needs on plain http addresses.
        </div>
      )}
      {isLocal && (
        <div className="no-print bg-accent-50 px-4 py-1.5 text-center text-xs text-accent-700">
          {t('Local demo mode - data is saved only in this browser.')}{' '}
          <button
            className="font-semibold underline"
            onClick={async () => {
              if (confirm(t('Reset all demo data to the starting state?'))) {
                await (api as LocalApi).resetDemo();
                window.location.href = '/';
              }
            }}
          >
            {t('Reset demo data')}
          </button>
        </div>
      )}
      <header className="no-print sticky top-0 z-30 border-b border-stone-200 bg-white/95 backdrop-blur">
        <div className={`mx-auto flex items-center justify-between gap-4 px-4 py-3 ${wide ? 'max-w-[96rem]' : 'max-w-6xl'}`}>
          <Link to={user ? homeFor(user.role) : '/'} aria-label="QuickFare home"><Logo /></Link>
          <nav className={`hidden items-center gap-1 ${wide ? 'xl:flex' : 'lg:flex'}`} aria-label="Main">
            {top.map((i) => (
              <Link key={i.to} to={i.to} className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium ${isActive(i.to) ? 'bg-brand-50 text-brand-800' : 'text-stone-600 hover:bg-stone-100'}`}>
                {t(i.label)}
              </Link>
            ))}
            {rest.length > 0 && (
              <div className="relative">
                <button
                  className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium ${rest.some((i) => isActive(i.to)) ? 'bg-brand-50 text-brand-800' : 'text-stone-600 hover:bg-stone-100'}`}
                  aria-expanded={more} aria-haspopup="menu" onClick={() => setMore(!more)}
                >
                  {t('More')} ▾
                </button>
                {more && (
                  <div role="menu" className="absolute right-0 top-full z-40 mt-1 w-56 rounded-xl border border-stone-200 bg-white p-1 shadow-lg" onMouseLeave={() => setMore(false)}>
                    {rest.map((i) => (
                      <Link key={i.to} to={i.to} onClick={() => setMore(false)} className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm ${isActive(i.to) ? 'bg-brand-50 font-semibold text-brand-800' : 'hover:bg-stone-100'}`}>
                        <span aria-hidden>{i.icon}</span>{t(i.label)}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}
          </nav>
          <div className="flex items-center gap-2">
            <LanguageSwitch />
            {user ? (
              <>
                <span className="hidden whitespace-nowrap text-right text-sm leading-tight sm:block">
                  <span className="block font-semibold">{user.fullName}</span>
                  <span className="text-xs text-muted">{t(user.role.toLowerCase().replace('_', ' '))}</span>
                </span>
                <button onClick={logout} className="hidden min-h-10 whitespace-nowrap rounded-lg px-3 text-sm font-medium text-stone-600 hover:bg-stone-100 sm:block">{t('Log out')}</button>
              </>
            ) : (
              <>
                <Link to="/login" className="whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50">{t('Log in')}</Link>
                <Link to="/register" className="hidden rounded-lg bg-brand-700 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-800 sm:block">{t('Get a card')}</Link>
              </>
            )}
            <button className={`min-h-11 min-w-11 rounded-lg text-2xl ${wide ? 'xl:hidden' : 'lg:hidden'}`} aria-label={t('Menu')} aria-expanded={open} onClick={() => setOpen(!open)}>☰</button>
          </div>
        </div>
        {open && (
          <nav className={`border-t border-stone-200 bg-white px-4 py-2 ${wide ? 'xl:hidden' : 'lg:hidden'}`} aria-label="Mobile">
            {items.map((i) => (
              <Link key={i.to} to={i.to} onClick={() => setOpen(false)} className={`flex min-h-12 items-center gap-3 rounded-lg px-3 text-base ${isActive(i.to) ? 'bg-brand-50 font-semibold text-brand-800' : ''}`}>
                <span aria-hidden>{i.icon}</span>{t(i.label)}
              </Link>
            ))}
            {user && <button onClick={logout} className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left">🚪 {t('Log out')}</button>}
          </nav>
        )}
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:py-8">{children}</main>
      <footer className="no-print border-t border-stone-200 py-6 text-center text-xs text-muted">
        {t('QuickFare - one card for every bus in Kathmandu Valley. Student project.')}
      </footer>
    </div>
  );
}
