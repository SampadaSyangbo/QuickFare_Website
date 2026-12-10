// Card management: block / unblock (P-08), replace a lost card (P-10), link a family member's
// printed card (P-09), apply for a printed card (P-16) and for a student or senior discount (F-07).
import { useState } from 'react';
import { api } from '../../api';
import type { PrintableCard } from '../../api/types';
import { errorMessage } from '../../api/util';
import { fmtTime, todayKtm, useAction, useData } from '../../lib/hooks';
import { useI18n } from '../../lib/i18n';
import { compressImage } from '../../lib/image';
import { formatCardNumber } from '../../core/cardNumber';
import type { Card as CardT, DiscountType } from '../../core/types';
import { PrintCards } from '../../components/PrintCards';
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, Money, PageHeader, PasswordInput, Select, Spinner } from '../../components/ui';
import { useMyCard } from './useMyCard';

const OFFICES = ['Ratnapark counter', 'Kalanki counter', 'Koteshwor counter', 'Lagankhel counter', 'Gongabu Bus Park counter'];

function UnblockModal({ card, onClose }: { card: CardT | null; onClose: () => void }) {
  const { t } = useI18n();
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [demo, setDemo] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const send = useAction(async () => {
    const me = await api.currentUser();
    const r = await api.requestOtp(me!.phone, 'UNBLOCK');
    setDemo(r.demoCode);
    setSent(true);
  });
  const go = useAction(async () => {
    await api.unblockCard(card!.id, password, otp);
    onClose();
  });
  return (
    <Modal open={!!card} title={t('Unblock card')} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-muted">{t('To keep your money safe, confirm it is you with your password and a code sent to your phone.')}</p>
        <Field label={t('Password')}><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {!sent ? (
          <Button variant="secondary" className="w-full" busy={send.busy} onClick={() => void send.run()}>{t('Send code to my phone')}</Button>
        ) : (
          <>
            {demo && <Alert kind="info">{t('Demo mode - your code is')} <b className="font-mono">{demo}</b></Alert>}
            <Field label={t('6-digit code')}><Input inputMode="numeric" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} /></Field>
          </>
        )}
        {(send.error || go.error) && <Alert>{send.error || go.error}</Alert>}
        <Button className="w-full" disabled={!sent} busy={go.busy} onClick={() => void go.run()}>{t('Unblock')}</Button>
      </div>
    </Modal>
  );
}

/** P-09: link a printed card using the number and the 6-digit activation code on its slip. */
function LinkCard({ onLinked }: { onLinked: () => void }) {
  const { t } = useI18n();
  const [num, setNum] = useState('');
  const [code, setCode] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const act = useAction(async () => {
    const c = await api.linkCard(num, code);
    setDone(c.holderName);
    setNum('');
    setCode('');
    onLinked();
  });
  return (
    <Card>
      <h2 className="mb-1 text-xl font-bold">👨‍👩‍👧 {t('Link a family member\'s printed card')}</h2>
      <p className="mb-4 text-sm text-muted">{t('Enter the card number and the activation code from the card slip. You can then top it up and see its trips. Fares and discounts still follow the cardholder.')}</p>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void act.run(); }}>
        <Field label={t('Card number (16 digits)')}><Input inputMode="numeric" autoComplete="off" value={num} onChange={(e) => setNum(e.target.value.replace(/[^\d ]/g, ''))} placeholder="9779 ...." /></Field>
        <Field label={t('Activation code (6 digits)')}><Input inputMode="numeric" autoComplete="off" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></Field>
        {act.error && <Alert>{act.error}</Alert>}
        {done && <Alert kind="success">{t('Linked: {name}. It now appears in your cards.', { name: done })}</Alert>}
        <Button type="submit" busy={act.busy} className="w-full">{t('Link card')}</Button>
      </form>
    </Card>
  );
}

/** F-07: student or senior citizen discount, checked by an admin from the ID picture. */
function DiscountForm({ cards, onSent }: { cards: CardT[]; onSent: () => void }) {
  const { t } = useI18n();
  const active = cards.filter((c) => c.status === 'ACTIVE');
  const [cardId, setCardId] = useState(active[0]?.id ?? '');
  const [type, setType] = useState<DiscountType>('STUDENT');
  const [idNumber, setIdNumber] = useState('');
  const [institution, setInstitution] = useState('');
  const [expiry, setExpiry] = useState('');
  const [photo, setPhoto] = useState('');
  const [photoErr, setPhotoErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const act = useAction(async () => {
    await api.applyDiscount({ cardId: cardId || active[0]?.id, type, idNumber, institution, expiryDate: expiry, photo });
    setSent(true);
    setIdNumber('');
    setInstitution('');
    setExpiry('');
    setPhoto('');
    onSent();
  });
  return (
    <Card>
      <h2 id="discount" className="mb-1 text-xl font-bold">🎓 {t('Student or senior citizen discount')}</h2>
      <p className="mb-4 text-sm text-muted">{t('Send a clear photo of your ID card. After an admin checks it, the lower fare is used on every trip until the ID expires.')}</p>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void act.run(); }}>
        {active.length > 1 && (
          <Field label={t('Card')}>
            <Select value={cardId} onChange={(e) => setCardId(e.target.value)}>
              {active.map((c) => <option key={c.id} value={c.id}>{c.holderName} · {formatCardNumber(c.cardNumber)}</option>)}
            </Select>
          </Field>
        )}
        <Field label={t('Discount type')} group>
          <div className="grid grid-cols-2 gap-2">
            {(['STUDENT', 'SENIOR'] as const).map((d) => (
              <button key={d} type="button" aria-pressed={type === d} onClick={() => setType(d)}
                className={`min-h-12 rounded-xl border-2 font-semibold ${type === d ? 'border-brand-700 bg-brand-50 text-brand-800' : 'border-stone-200 bg-white'}`}>
                {d === 'STUDENT' ? `🎓 ${t('Student')}` : `🧓 ${t('Senior citizen')}`}
              </button>
            ))}
          </div>
        </Field>
        <Field label={type === 'STUDENT' ? t('Student ID number') : t('Senior citizen ID number')}><Input value={idNumber} onChange={(e) => setIdNumber(e.target.value)} /></Field>
        {type === 'STUDENT' && <Field label={t('School or college')}><Input value={institution} onChange={(e) => setInstitution(e.target.value)} /></Field>}
        <Field label={t('ID card valid until')}><Input type="date" min={todayKtm(1)} value={expiry} onChange={(e) => setExpiry(e.target.value)} /></Field>
        <Field label={t('Photo of the ID card')} hint={t('The picture is made smaller on your phone before sending.')}>
          <input
            type="file" accept="image/*" capture="environment"
            className="block w-full text-sm file:mr-3 file:min-h-12 file:rounded-xl file:border-0 file:bg-brand-50 file:px-4 file:font-semibold file:text-brand-800"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              setPhotoErr(null);
              if (!f) return;
              try {
                setPhoto(await compressImage(f));
              } catch (err) {
                setPhotoErr(errorMessage(err));
              }
            }}
          />
        </Field>
        {photo && <img src={photo} alt={t('ID card preview')} className="max-h-48 rounded-xl border border-stone-200" />}
        {photoErr && <Alert>{photoErr}</Alert>}
        {act.error && <Alert>{act.error}</Alert>}
        {sent && <Alert kind="success">{t('Application sent. You will see the status below.')}</Alert>}
        <Button type="submit" busy={act.busy} disabled={!active.length} className="w-full">{t('Send for review')}</Button>
      </form>
    </Card>
  );
}

export default function Cards() {
  const { t, num } = useI18n();
  const { cards, loading, error, reload } = useMyCard();
  const apps = useData(() => api.myApplications(), [], { live: true });
  const discounts = useData(() => api.myDiscountApplications(), [], { live: true });
  const [unblock, setUnblock] = useState<CardT | null>(null);
  const [printed, setPrinted] = useState<PrintableCard | null>(null);
  const [replacedMsg, setReplacedMsg] = useState<string | null>(null);
  const [form, setForm] = useState({ holderName: '', holderPhone: '', pickupOffice: OFFICES[0] });
  const [applied, setApplied] = useState(false);
  const block = useAction(async (c: CardT) => {
    if (!confirm(t('Block card ending {last4}? It will be refused on the next scan.', { last4: c.cardNumber.slice(-4) }))) return;
    await api.blockCard(c.id);
    await reload();
  });
  const replace = useAction(async (c: CardT) => {
    if (!confirm(t('Replace card ending {last4}? The old card stops working and its balance moves to the new card.', { last4: c.cardNumber.slice(-4) }))) return;
    const p = await api.replaceMyCard(c.id);
    if (p) setPrinted(p);
    else setReplacedMsg(t('Done. Your new digital card is ready and has the same balance.'));
    await reload();
  });
  const unlink = useAction(async (c: CardT) => {
    if (!confirm(t('Stop managing {name}\'s card? The card and its balance stay with the cardholder.', { name: c.holderName }))) return;
    await api.unlinkCard(c.id);
    await reload();
  });
  const apply = useAction(async () => {
    await api.applyForCard(form);
    setApplied(true);
    setForm({ holderName: '', holderPhone: '', pickupOffice: OFFICES[0] });
    await apps.reload();
  });

  if (loading) return <Spinner />;
  if (printed) {
    return (
      <div>
        <PageHeader icon="🪪" title={t('Your replacement card')} subtitle={t('Print this page and keep the activation code safe. Collect the plastic card at any counter.')} />
        <PrintCards cards={[printed]} onDone={() => setPrinted(null)} />
      </div>
    );
  }
  const actionError = block.error || replace.error || unlink.error;
  return (
    <div className="space-y-8">
      <div>
        <PageHeader icon="🗂️" title={t('My cards')} subtitle={t('Block a lost card straight away. Its balance stays safe.')} />
        {error && <Alert>{error}</Alert>}
        {actionError && <Alert>{actionError}</Alert>}
        {replacedMsg && <div className="mb-4"><Alert kind="success">{replacedMsg}</Alert></div>}
        <div className="grid gap-4 md:grid-cols-2">
          {cards.map((c) => (
            <Card key={c.id}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold">{c.holderName}</div>
                  <div className="font-mono text-sm text-muted">{num(formatCardNumber(c.cardNumber))}</div>
                  <div className="mt-1 text-xs text-muted">{c.kind === 'DIGITAL' ? `📱 ${t('Digital (phone QR)')}` : `🪪 ${t('Printed card')}`}</div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <Badge value={c.status} label={t(c.status)} />
                  {c.discountType && <Badge value={c.discountType} label={`${c.discountType === 'STUDENT' ? t('Student') : t('Senior citizen')} · ${t('until')} ${num(c.discountExpiry ?? '')}`} />}
                </div>
              </div>
              <div className="mt-3 text-2xl font-bold"><Money paisa={c.balancePaisa} /></div>
              <div className="mt-4 grid gap-2">
                {c.status === 'ACTIVE' ? (
                  <Button variant="danger" className="w-full" busy={block.busy} onClick={() => void block.run(c)}>🔒 {t('Block this card')}</Button>
                ) : c.status === 'BLOCKED' ? (
                  <Button variant="secondary" className="w-full" onClick={() => setUnblock(c)}>🔓 {t('Unblock')}</Button>
                ) : null}
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="secondary" busy={replace.busy} onClick={() => void replace.run(c)}>♻️ {t('Replace')}</Button>
                  {c.kind === 'PHYSICAL' && <Button variant="ghost" busy={unlink.busy} onClick={() => void unlink.run(c)}>{t('Unlink')}</Button>}
                </div>
              </div>
            </Card>
          ))}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <DiscountForm cards={cards} onSent={() => void discounts.reload()} />
        <Card>
          <h2 className="mb-4 text-xl font-bold">{t('My discount applications')}</h2>
          {discounts.loading ? <Spinner /> : !discounts.data?.length ? <Empty icon="🎓">{t('No discount applications yet.')}</Empty> : (
            <ul className="space-y-3">
              {discounts.data.map((a) => (
                <li key={a.id} className="rounded-xl bg-stone-50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <b>{a.type === 'STUDENT' ? t('Student') : t('Senior citizen')} · {a.idNumber}</b>
                    <Badge value={a.status} label={t(a.status)} />
                  </div>
                  <div className="text-sm text-muted">{t('Valid until')} {num(a.expiryDate)} · {num(fmtTime(a.createdAt))}</div>
                  {a.rejectReason && <div className="mt-1 text-sm text-red-700">{t('Reason')}: {a.rejectReason}</div>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <LinkCard onLinked={() => void reload()} />
        <Card>
          <h2 className="mb-1 text-xl font-bold">🪪 {t('Apply for a printed card')}</h2>
          <p className="mb-4 text-sm text-muted">{t('For you or a family member without a smartphone. The card is linked to your account so you can top it up from here.')}</p>
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void apply.run(); }}>
            <Field label={t('Name to print on the card')}><Input value={form.holderName} onChange={(e) => setForm({ ...form, holderName: e.target.value })} /></Field>
            <Field label={t('Cardholder\'s phone (optional)')}><Input inputMode="tel" placeholder="98XXXXXXXX" value={form.holderPhone} onChange={(e) => setForm({ ...form, holderPhone: e.target.value })} /></Field>
            <Field label={t('Pick up at')}>
              <Select value={form.pickupOffice} onChange={(e) => setForm({ ...form, pickupOffice: e.target.value })}>
                {OFFICES.map((o) => <option key={o} value={o}>{t(o)}</option>)}
              </Select>
            </Field>
            {apply.error && <Alert>{apply.error}</Alert>}
            {applied && <Alert kind="success">{t('Application sent. You will see the status below.')}</Alert>}
            <Button type="submit" busy={apply.busy} className="w-full">{t('Submit application')}</Button>
          </form>
        </Card>
      </div>

      <Card>
        <h2 className="mb-4 text-xl font-bold">{t('My printed card applications')}</h2>
        {apps.loading ? <Spinner /> : !apps.data?.length ? <Empty icon="📝">{t('No applications yet.')}</Empty> : (
          <ul className="grid gap-3 md:grid-cols-2">
            {apps.data.map((a) => (
              <li key={a.id} className="rounded-xl bg-stone-50 p-3">
                <div className="flex items-center justify-between gap-2"><b>{a.holderName}</b><Badge value={a.status} label={t(a.status)} /></div>
                <div className="text-sm text-muted">{t(a.pickupOffice)} · {num(fmtTime(a.createdAt))}</div>
                {a.status === 'APPROVED' && <div className="mt-1 text-sm text-green-800">{t('Ready for pickup. It already appears in your cards.')}</div>}
                {a.rejectReason && <div className="mt-1 text-sm text-red-700">{t('Reason')}: {a.rejectReason}</div>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <UnblockModal card={unblock} onClose={() => { setUnblock(null); void reload(); }} />
    </div>
  );
}
