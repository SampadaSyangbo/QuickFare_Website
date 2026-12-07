// Login, registration with OTP (P-01), and password reset (P-02).
import { useState, type FormEvent } from 'react';
import { api, isLocal } from '../../api';
import { useAuth, homeFor } from '../../auth/AuthContext';
import { Link, navigate, useLocation } from '../../lib/router';
import { useAction } from '../../lib/hooks';
import { Alert, Button, Card, Field, Input } from '../../components/ui';
import { useI18n } from '../../lib/i18n';

function DemoOtp({ code }: { code: string | null }) {
  const { t } = useI18n();
  if (!code) return null;
  return (
    <Alert kind="info">
      <b>{t('Demo mode - no SMS was sent.')}</b> {t('Your OTP is')} <span className="font-mono text-lg font-bold tracking-widest">{code}</span>
    </Alert>
  );
}

function Shell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-md">
      <Card className="p-6 sm:p-8">
        <h1 className="text-2xl font-bold">{title}</h1>
        <p className="mb-6 mt-1 text-muted">{subtitle}</p>
        {children}
      </Card>
    </div>
  );
}

export function Login() {
  const { t } = useI18n();
  const { refresh } = useAuth();
  const { search } = useLocation();
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const act = useAction(async () => {
    const u = await api.login(phone, password);
    await refresh();
    const next = search.get('next');
    navigate(next && next.startsWith('/') ? next : homeFor(u.role), true);
  });
  return (
    <Shell title={t('Log in')} subtitle={t('Use the phone number you registered with.')}>
      <form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); void act.run(); }}>
        <Field label={t('Mobile number')}><Input inputMode="tel" autoComplete="tel" placeholder="98XXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} required /></Field>
        <Field label={t('Password')}><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
        {act.error && <Alert>{act.error}</Alert>}
        <Button type="submit" busy={act.busy} className="w-full">{t('Log in')}</Button>
      </form>
      <div className="mt-4 flex justify-between text-sm">
        <Link to="/forgot-password" className="text-brand-700 hover:underline">{t('Forgot password?')}</Link>
        <Link to="/register" className="font-semibold text-brand-700 hover:underline">{t('Create an account')}</Link>
      </div>
      {isLocal && <p className="mt-4 text-xs text-muted">Demo: passenger 9800000010, student 9800000012, conductor 9800000003, cashier 9800000002, admin 9800000001, bus company manager 9800000005 · password demo1234</p>}
    </Shell>
  );
}

export function Register() {
  const { t } = useI18n();
  const { refresh } = useAuth();
  const [step, setStep] = useState<'details' | 'otp'>('details');
  const [form, setForm] = useState({ fullName: '', phone: '', password: '', confirm: '' });
  const [otp, setOtp] = useState('');
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  const send = useAction(async () => {
    if (form.fullName.trim().length < 2) throw new Error(t('Please enter your full name'));
    if (form.password.length < 8) throw new Error(t('Password must be at least 8 characters'));
    if (form.password !== form.confirm) throw new Error(t('The two passwords do not match'));
    const r = await api.requestOtp(form.phone, 'REGISTER');
    setDemoCode(r.demoCode);
    setStep('otp');
  });
  const finish = useAction(async () => {
    await api.register({ fullName: form.fullName, phone: form.phone, password: form.password, otp });
    await refresh();
    navigate('/app?welcome=1', true);
  });

  return (
    <Shell title={t('Get your QuickFare card')} subtitle={t('Free. Takes one minute. Works on every bus company.')}>
      {step === 'details' ? (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void send.run(); }}>
          <Field label={t('Full name')}><Input autoComplete="name" value={form.fullName} onChange={set('fullName')} required /></Field>
          <Field label={t('Mobile number')} hint={t('Nepali mobile number, 10 digits')}><Input inputMode="tel" autoComplete="tel" placeholder="98XXXXXXXX" value={form.phone} onChange={set('phone')} required /></Field>
          <Field label={t('Password')} hint={t('At least 8 characters')}><Input type="password" autoComplete="new-password" value={form.password} onChange={set('password')} required /></Field>
          <Field label={t('Confirm password')}><Input type="password" autoComplete="new-password" value={form.confirm} onChange={set('confirm')} required /></Field>
          {send.error && <Alert>{send.error}</Alert>}
          <Button type="submit" busy={send.busy} className="w-full">{t('Send OTP')}</Button>
        </form>
      ) : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void finish.run(); }}>
          <DemoOtp code={demoCode} />
          <Field label={t('Enter the 6-digit code sent to {phone}', { phone: form.phone })} hint={t('The code is valid for 5 minutes')}>
            <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="text-center font-mono text-2xl tracking-[0.5em]" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} required />
          </Field>
          {finish.error && <Alert>{finish.error}</Alert>}
          <Button type="submit" busy={finish.busy} className="w-full">{t('Create my account')}</Button>
          <div className="flex justify-between text-sm">
            <button type="button" className="text-brand-700 hover:underline" onClick={() => setStep('details')}>{t('← Change details')}</button>
            <button type="button" className="text-brand-700 hover:underline" onClick={() => void send.run()}>{t('Send a new code')}</button>
          </div>
          {send.error && <Alert>{send.error}</Alert>}
        </form>
      )}
      <p className="mt-4 text-center text-sm">{t('Already registered?')} <Link to="/login" className="font-semibold text-brand-700 hover:underline">{t('Log in')}</Link></p>
    </Shell>
  );
}

export function ForgotPassword() {
  const { t } = useI18n();
  const [phone, setPhone] = useState('');
  const [sent, setSent] = useState(false);
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const [pw, setPw] = useState('');
  const [done, setDone] = useState(false);
  const send = useAction(async () => {
    const r = await api.requestOtp(phone, 'RESET');
    setDemoCode(r.demoCode);
    setSent(true);
  });
  const reset = useAction(async () => {
    await api.resetPassword(phone, otp, pw);
    setDone(true);
  });
  return (
    <Shell title={t('Reset your password')} subtitle={t('We will send a code to your phone.')}>
      {done ? (
        <div className="space-y-4">
          <Alert kind="success">{t('Your password was changed.')}</Alert>
          <Button className="w-full" onClick={() => navigate('/login')}>{t('Log in')}</Button>
        </div>
      ) : !sent ? (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void send.run(); }}>
          <Field label={t('Mobile number')}><Input inputMode="tel" placeholder="98XXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} required /></Field>
          {send.error && <Alert>{send.error}</Alert>}
          <Button type="submit" busy={send.busy} className="w-full">{t('Send code')}</Button>
        </form>
      ) : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void reset.run(); }}>
          <DemoOtp code={demoCode} />
          <Field label={t('6-digit code')}><Input inputMode="numeric" maxLength={6} className="text-center font-mono text-2xl tracking-[0.5em]" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} required /></Field>
          <Field label={t('New password')} hint={t('At least 8 characters')}><Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></Field>
          {reset.error && <Alert>{reset.error}</Alert>}
          <Button type="submit" busy={reset.busy} className="w-full">{t('Change password')}</Button>
        </form>
      )}
    </Shell>
  );
}
