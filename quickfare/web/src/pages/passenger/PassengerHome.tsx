// Passenger home: big live balance (P-04), the QR code that changes every 30 s (P-03),
// discount status with expiry reminders (F-09) and progress towards today's free ride (F-01).
import { useEffect, useState } from 'react';
import { api } from '../../api';
import type { QrToken } from '../../api/types';
import { errorMessage } from '../../api/util';
import { Link, useLocation } from '../../lib/router';
import { todayKtm, useData, useNow } from '../../lib/hooks';
import { useI18n } from '../../lib/i18n';
import { formatCardNumber } from '../../core/cardNumber';
import type { Card as CardT } from '../../core/types';
import { QrCode } from '../../components/QrCode';
import { Alert, Badge, Card, Money, Select, Spinner } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { useMyCard } from './useMyCard';

function LiveQr({ card }: { card: CardT }) {
  const { t, num } = useI18n();
  const [token, setToken] = useState<QrToken | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const now = useNow(250);

  useEffect(() => {
    let alive = true;
    let timer = 0;
    const load = async () => {
      try {
        const tk = await api.issueQrToken(card.id);
        if (!alive) return;
        setToken(tk);
        setErr(null);
        timer = window.setTimeout(load, tk.refreshInSec * 1000);
      } catch (e) {
        if (!alive) return;
        setErr(errorMessage(e));
        timer = window.setTimeout(load, 5000);
      }
    };
    void load();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [card.id]);

  if (err && !token) return <Alert>{err}</Alert>;
  if (!token) return <div className="mx-auto h-[260px] w-[260px] animate-pulse rounded-2xl bg-stone-100" />;
  const left = Math.min(token.refreshInSec, Math.max(0, token.refreshInSec - (now - token.issuedAt) / 1000));
  const frac = left / token.refreshInSec;
  return (
    <div className="flex flex-col items-center">
      <div className="relative rounded-2xl bg-white p-3 shadow-inner ring-4 ring-brand-100">
        <QrCode value={token.token} size={240} />
        {/* moving bar: shows this is a live screen, not a screenshot */}
        <div className="pointer-events-none absolute inset-x-3 bottom-1 h-1 overflow-hidden rounded-full bg-brand-100">
          <div className="h-full bg-brand-600 transition-[width] duration-200" style={{ width: `${frac * 100}%` }} />
        </div>
      </div>
      <div className="mt-3 flex items-center gap-2 text-sm text-muted">
        <span className="qf-live-dot h-2.5 w-2.5 rounded-full bg-green-600" />
        {t('New code in')} <b className="tabular-nums text-ink">{num(Math.ceil(left))}{t('s')}</b>
      </div>
      <p className="mt-1 text-center text-xs text-muted">{t('Show this to the conductor when you get on and when you get off.')}</p>
    </div>
  );
}

/** F-01: how far the card is from today's free ride */
function FreeRide({ card }: { card: CardT }) {
  const { t } = useI18n();
  const st = useData(() => api.freeRideStatus(card.id), [card.id, card.balancePaisa], { live: true });
  const s = st.data;
  if (!s || s.mode === 'OFF') return null;
  const frac = Math.min(1, s.spentTodayPaisa / Math.max(1, s.thresholdPaisa));
  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold">🎁 {s.mode === 'DAILY_CAP' ? t('Daily fare cap') : t('Daily free ride')}</h2>
        {s.nextRideFree && <span className="rounded-full bg-green-100 px-3 py-1 text-sm font-bold text-green-800">{t('Next ride free!')}</span>}
      </div>
      <div className="mt-3 h-3 overflow-hidden rounded-full bg-stone-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(frac * 100)}>
        <div className={`h-full ${s.nextRideFree ? 'bg-green-600' : 'bg-accent-500'}`} style={{ width: `${frac * 100}%` }} />
      </div>
      <p className="mt-2 text-sm text-muted">
        {t('Spent today')}: <b className="text-ink"><Money paisa={s.spentTodayPaisa} /></b> / <Money paisa={s.thresholdPaisa} />.{' '}
        {s.freeRideUsedToday && s.mode === 'SINGLE_FREE_RIDE'
          ? t('You have used today\'s free ride. It starts again tomorrow.')
          : s.mode === 'DAILY_CAP'
            ? t('After this amount, the rest of today\'s rides are free.')
            : <>{t('After this amount, your next ride today is free, up to')} <Money paisa={s.maxFreePaisa} />.</>}
      </p>
    </Card>
  );
}

function DiscountNotice({ card }: { card: CardT }) {
  const { t, num } = useI18n();
  if (!card.discountType || !card.discountExpiry) return null;
  const days = Math.round((Date.parse(card.discountExpiry) - Date.parse(todayKtm())) / 86400000);
  if (days > 30) return null;
  return (
    <Alert kind={days <= 7 ? 'error' : 'warning'}>
      {t('Your {type} discount ends on {date} ({days} days left). Apply again with your new ID card to keep it.', {
        type: card.discountType === 'STUDENT' ? t('student') : t('senior citizen'), date: num(card.discountExpiry), days,
      })}{' '}
      <Link to="/app/cards#discount" className="font-semibold underline">{t('Apply now')}</Link>
    </Alert>
  );
}

export default function PassengerHome() {
  const { t, num } = useI18n();
  const { user } = useAuth();
  const { search } = useLocation();
  const { cards, card, select, loading, error } = useMyCard();
  const trips = useData(() => (card ? api.trips(card.id, 0, 1) : Promise.resolve(null)), [card?.id], { live: true });
  const fare = 2000; // minimum fare shown as guidance; the validator enforces the live rule

  if (loading) return <Spinner />;
  if (error) return <Alert>{error}</Alert>;
  if (!card) return <Alert kind="info">{t('You have no active card.')} <Link to="/app/cards" className="underline">{t('Manage cards')}</Link></Alert>;

  const openTrip = trips.data?.rows[0]?.status === 'OPEN' ? trips.data.rows[0] : null;
  const low = card.balancePaisa < fare;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {search.get('welcome') && <Alert kind="success">{t('Welcome to QuickFare, {name}! Your digital card is ready. Add balance to start travelling.', { name: user?.fullName ?? '' })}</Alert>}
      {cards.length > 1 && (
        <Select aria-label={t('Choose card')} value={card.id} onChange={(e) => select(e.target.value)}>
          {cards.map((c) => <option key={c.id} value={c.id}>{c.holderName} · {num(formatCardNumber(c.cardNumber))} ({c.kind === 'DIGITAL' ? t('digital') : t('printed')})</option>)}
        </Select>
      )}

      <Card className="bg-gradient-to-br from-brand-700 to-brand-900 p-6 text-white">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">{card.holderName}</span>
          <div className="flex gap-2">
            {card.discountType && <Badge value={card.discountType} label={card.discountType === 'STUDENT' ? `🎓 ${t('Student fare')}` : `🧓 ${t('Senior citizen fare')}`} />}
            <Badge value={card.status} label={t(card.status)} />
          </div>
        </div>
        <div className="mt-4 text-sm text-brand-100">{t('Balance')}</div>
        <div className="text-5xl font-extrabold tabular-nums sm:text-6xl" aria-live="polite"><Money paisa={card.balancePaisa} /></div>
        <div className="mt-4 font-mono tracking-widest text-brand-100">{num(formatCardNumber(card.cardNumber))}</div>
      </Card>

      <DiscountNotice card={card} />

      {low && card.status === 'ACTIVE' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent-100 bg-accent-50 p-4">
          <div className="text-accent-700"><b>{t('Low balance.')}</b> {t('You need at least')} <Money paisa={fare} /> {t('to board.')}</div>
          <Link to="/app/recharge" className="inline-flex min-h-12 items-center rounded-xl bg-accent-600 px-5 font-semibold text-white hover:bg-accent-700">➕ {t('Recharge now')}</Link>
        </div>
      )}

      {openTrip && (
        <Alert kind="warning">
          {t('You are on a bus: boarded at {stop} on {route}. Remember to tap out when you get off.', { stop: openTrip.boardStopName, route: openTrip.routeName })}
        </Alert>
      )}

      <Card>
        {card.status === 'ACTIVE' ? (
          card.kind === 'DIGITAL' ? <LiveQr card={card} /> : (
            <p className="text-center text-muted">{t('This is a printed card. The cardholder shows the printed QR on the bus. You can top it up and see its trips here.')}</p>
          )
        ) : (
          <div className="py-6 text-center">
            <div className="text-4xl" aria-hidden>🔒</div>
            <p className="mt-2 font-semibold">{card.status === 'BLOCKED' ? t('This card is blocked.') : t('This card was replaced.')}</p>
            <Link to="/app/cards" className="mt-2 inline-block text-brand-700 underline">{t('Manage cards')}</Link>
          </div>
        )}
      </Card>

      <FreeRide card={card} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['/app/recharge', '➕', t('Recharge')],
          ['/app/trips', '🚌', t('My trips')],
          ['/app/ledger', '📒', t('Transactions')],
          ['/map', '🗺️', t('Live map')],
        ].map(([to, icon, label]) => (
          <Link key={to} to={to} className="flex min-h-20 flex-col items-center justify-center rounded-2xl border border-stone-200 bg-white p-3 text-center font-semibold hover:bg-brand-50">
            <span className="text-2xl" aria-hidden>{icon}</span>{label}
          </Link>
        ))}
      </div>
    </div>
  );
}
