import { Link } from '../../lib/router';
import { Card, Money } from '../../components/ui';
import { useAuth, homeFor } from '../../auth/AuthContext';
import { isLocal } from '../../api';
import { DEMO_PASSWORD, DEMO_PHYSICAL_CARD, DEMO_UNLINKED_CARD, DEMO_USERS, SEED_FARE } from '../../api/seedData';
import { formatRs } from '../../core/money';
import { formatCardNumber, makeCardNumber } from '../../core/cardNumber';
import { useI18n } from '../../lib/i18n';

// Each step opens the page where you do it; tap in / tap out open the help page.
const steps = [
  { icon: '📱', to: '/register', title: 'Get your card', text: 'Register with your phone number. You get a digital QuickFare card straight away, or apply for a printed card.' },
  { icon: '➕', to: '/app/recharge', title: 'Add balance', text: 'Recharge online with eSewa or Khalti, or pay cash at a QuickFare counter.' },
  { icon: '🚌', to: '/help#tap-in', title: 'Tap in', text: 'Show your QR code to the conductor when you get on. No loose change needed.' },
  { icon: '✅', to: '/help#tap-out', title: 'Tap out', text: 'Show it again when you get off. You pay only for the distance you travelled.' },
];

export default function Home() {
  const { t, num } = useI18n();
  const { user } = useAuth();
  return (
    <div className="space-y-12">
      <section className="grid items-center gap-8 lg:grid-cols-2">
        <div>
          <p className="mb-3 inline-block rounded-full bg-brand-50 px-3 py-1 text-sm font-semibold text-brand-800">{t('One card · every bus · Kathmandu Valley')}</p>
          <h1 className="text-4xl font-extrabold leading-tight text-ink sm:text-5xl">
            {t('Pay your bus fare with one tap.')} <span className="text-brand-700">{t('No khudra.')}</span>
          </h1>
          <p className="mt-4 text-lg text-stone-600">
            {t('QuickFare works on every bus company. Fares are worked out by distance, student and senior discounts are automatic, and you can see where your bus is.')}
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            {user ? (
              <Link to={homeFor(user.role)} className="inline-flex min-h-12 items-center rounded-xl bg-brand-700 px-6 font-semibold text-white hover:bg-brand-800">{t('Go to my account →')}</Link>
            ) : (
              <>
                <Link to="/register" className="inline-flex min-h-12 items-center rounded-xl bg-brand-700 px-6 font-semibold text-white hover:bg-brand-800">{t('Get a free card')}</Link>
                <Link to="/login" className="inline-flex min-h-12 items-center rounded-xl border border-stone-300 bg-white px-6 font-semibold hover:bg-stone-50">{t('Log in')}</Link>
              </>
            )}
            <Link to="/map" className="inline-flex min-h-12 items-center rounded-xl px-6 font-semibold text-accent-700 hover:bg-accent-50">🗺️ {t('Where is my bus?')}</Link>
          </div>
        </div>
        <Card className="bg-gradient-to-br from-brand-700 to-brand-900 p-6 text-white">
          <div className="flex items-center justify-between">
            <span className="text-lg font-bold">{t('QuickFare Card')}</span>
            <span className="rounded-full bg-white/15 px-3 py-1 text-xs">{t('Valid on all operators')}</span>
          </div>
          <div className="mt-8 text-sm text-brand-100">{t('Balance')}</div>
          <div className="text-5xl font-extrabold tabular-nums"><Money paisa={45000} /></div>
          <div className="mt-8 font-mono tracking-widest text-brand-100">{num('9779 •••• •••• 4821')}</div>
        </Card>
      </section>

      <section>
        <h2 className="mb-4 text-2xl font-bold">{t('How it works')}</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((s, i) => {
            // a logged-in passenger already has a card, so step 1 opens their cards instead
            const to = s.to === '/register' && user ? (user.role === 'PASSENGER' ? '/app/cards' : homeFor(user.role)) : s.to;
            return (
              <Link key={s.title} to={to} className="group block rounded-2xl focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-200">
                <Card className="h-full transition group-hover:-translate-y-0.5 group-hover:border-brand-300 group-hover:shadow-md">
                  <div className="mb-2 text-3xl" aria-hidden>{s.icon}</div>
                  <div className="font-bold">{num(i + 1)}. {t(s.title)}</div>
                  <p className="mt-1 text-sm text-stone-600">{t(s.text)}</p>
                  <div className="mt-3 text-sm font-semibold text-brand-700 group-hover:underline">{t(s.to.startsWith('/help') ? 'How to do it →' : i === 0 ? 'Get started →' : 'Recharge →')}</div>
                </Card>
              </Link>
            );
          })}
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        <Card>
          <h2 className="mb-2 text-xl font-bold">🧮 {t('Fares')}</h2>
          <p className="text-stone-600">
            {t('Fare = {base} + {perKm} per km, at least {min} and at most {max}.', {
              base: num(formatRs(SEED_FARE.baseFarePaisa)), perKm: num(formatRs(SEED_FARE.perKmPaisa)),
              min: num(formatRs(SEED_FARE.minFarePaisa)), max: num(formatRs(SEED_FARE.maxFarePaisa)),
            })}{' '}
            {t('Students pay {s}% less and senior citizens {e}% less. After {free} of fares in a day, your next ride is free.', {
              s: SEED_FARE.studentDiscountPct, e: SEED_FARE.seniorDiscountPct, free: num(formatRs(SEED_FARE.freeRideThresholdPaisa)),
            })}{' '}
            {t('If you forget to tap out, the maximum fare is charged - you can correct it from your trip history.')}
          </p>
          <p className="mt-2 text-xs text-muted">{t('Sample values; the transport office sets the real fares.')}</p>
        </Card>
        <Card>
          <h2 className="mb-2 text-xl font-bold">👵 {t('No smartphone?')}</h2>
          <p className="text-stone-600">
            {t('Ask a family member to apply for a printed QuickFare card for you. They can top it up from their phone, and you just show the card on the bus.')}
          </p>
        </Card>
      </section>

      {isLocal && (
        <section>
          <Card className="border-accent-100 bg-accent-50">
            <h2 className="mb-2 text-lg font-bold text-accent-700">Demo accounts (local demo mode)</h2>
            <p className="mb-3 text-sm text-stone-700">Password for all: <b className="font-mono">{DEMO_PASSWORD}</b>. Open the validator in one tab and a passenger in another tab to try a full trip.</p>
            <p className="mb-3 text-sm text-stone-700">
              Printed card to show on the bus (type it in the validator): <b className="font-mono">QFP.{DEMO_PHYSICAL_CARD.qrCode}</b>.
              Printed card to link from a passenger's Cards page: <b className="font-mono">{formatCardNumber(makeCardNumber(DEMO_UNLINKED_CARD.elevenDigits))}</b>, activation code <b className="font-mono">{DEMO_UNLINKED_CARD.activationCode}</b>.
            </p>
            <div className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {DEMO_USERS.map((u) => (
                <div key={u.phone} className="rounded-xl bg-white px-3 py-2">
                  <b>{u.role.toLowerCase().replace('_', ' ')}</b> · {u.fullName}
                  <div className="font-mono text-muted">{u.phone}</div>
                </div>
              ))}
            </div>
          </Card>
        </section>
      )}
    </div>
  );
}
