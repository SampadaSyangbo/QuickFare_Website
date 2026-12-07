// How to travel with QuickFare: tap in and tap out, step by step (linked from the home page).
import { useEffect } from 'react';
import { Link, useLocation } from '../../lib/router';
import { useI18n } from '../../lib/i18n';
import { Card, Money, PageHeader } from '../../components/ui';
import { SEED_FARE } from '../../api/seedData';

function Steps({ items }: { items: string[] }) {
  const { t, num } = useI18n();
  return (
    <ol className="mt-3 space-y-3">
      {items.map((x, i) => (
        <li key={x} className="flex gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-700 text-sm font-bold text-white">{num(i + 1)}</span>
          <span className="pt-1">{t(x)}</span>
        </li>
      ))}
    </ol>
  );
}

export default function Help() {
  const { t } = useI18n();
  const { path } = useLocation();
  useEffect(() => {
    // jump to #tap-in or #tap-out when opened from the home page
    const id = window.location.hash.slice(1);
    if (id) window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }, [path]);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader icon="🚌" title={t('How to travel with QuickFare')} subtitle={t('Two taps per trip: one when you get on, one when you get off.')} />

      <Card>
        <section id="tap-in" className="scroll-mt-24">
          <h2 className="text-xl font-bold">🚌 {t('Tap in - when you get on')}</h2>
          <Steps items={[
            'Open QuickFare on your phone and log in. Your QR code is on the "My Card" page.',
            'Show the QR code to the conductor. The code changes every 30 seconds, so a screenshot will not work.',
            'Wait for the green "BOARDED" screen on the conductor\'s phone. Red means the card was not accepted - the screen says why.',
          ]} />
          <p className="mt-4 rounded-xl bg-accent-50 p-3 text-sm text-accent-700">
            {t('You need at least')} <Money paisa={SEED_FARE.minBoardingPaisa} /> {t('on your card to get on.')}{' '}
            <Link to="/app/recharge" className="font-semibold underline">{t('Recharge')}</Link>
          </p>
        </section>
      </Card>

      <Card>
        <section id="tap-out" className="scroll-mt-24">
          <h2 className="text-xl font-bold">✅ {t('Tap out - when you get off')}</h2>
          <Steps items={[
            'Before you get off, show the QR code to the conductor again.',
            'The fare for the distance you travelled is taken from your card, and you see the new balance.',
            'Check the trip any time under "Trips". If something looks wrong, use "Report problem".',
          ]} />
          <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
            {t('Forgot to tap out? The maximum fare is charged. Open "Trips", press "Correct exit stop" and choose where you got off - the difference comes back to your card.')}
          </p>
        </section>
      </Card>

      <Card>
        <h2 className="text-xl font-bold">🪪 {t('Printed card instead of a phone')}</h2>
        <p className="mt-2 text-stone-700">{t('Show the printed card the same way, when you get on and when you get off. A family member can top it up from their phone.')}</p>
      </Card>

      <div className="flex flex-wrap gap-3">
        <Link to="/register" className="inline-flex min-h-12 items-center rounded-xl bg-brand-700 px-6 font-semibold text-white hover:bg-brand-800">{t('Get a free card')}</Link>
        <Link to="/map" className="inline-flex min-h-12 items-center rounded-xl border border-stone-300 bg-white px-6 font-semibold hover:bg-stone-50">🗺️ {t('Where is my bus?')}</Link>
      </div>
    </div>
  );
}
