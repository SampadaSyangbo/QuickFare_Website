// Shared building blocks. Big touch targets (min 48px) and high contrast throughout.
import { useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { formatRs } from '../core/money';
import { useI18n } from '../lib/i18n';

type Variant = 'primary' | 'accent' | 'secondary' | 'danger' | 'ghost';

const variants: Record<Variant, string> = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800 disabled:bg-brand-700/50',
  accent: 'bg-accent-600 text-white hover:bg-accent-700 disabled:bg-accent-600/50',
  secondary: 'bg-white text-ink border border-stone-300 hover:bg-stone-50 disabled:opacity-50',
  danger: 'bg-red-600 text-white hover:bg-red-700 disabled:bg-red-600/50',
  ghost: 'text-brand-700 hover:bg-brand-50 disabled:opacity-50',
};

export function Button({ variant = 'primary', className = '', busy, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || busy}
      className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 font-semibold transition-colors focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-200 disabled:cursor-not-allowed ${variants[variant]} ${className}`}
    >
      {busy && <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />}
      {children}
    </button>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-stone-200 bg-white p-5 shadow-sm ${className}`}>{children}</div>;
}

export function PageHeader({ title, subtitle, icon, action }: { title: string; subtitle?: string; icon?: string; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-ink sm:text-3xl">
          {icon && <span aria-hidden>{icon}</span>}
          {title}
        </h1>
        {subtitle && <p className="mt-1 text-muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

/** A labelled form control. Use `group` when the content is a set of buttons rather than one input. */
export function Field({ label, hint, children, group }: { label: string; hint?: string; children: ReactNode; group?: boolean }) {
  if (group) {
    return (
      <div role="group" aria-label={label} className="block">
        <span className="mb-1 block text-sm font-semibold text-ink">{label}</span>
        {children}
        {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
      </div>
    );
  }
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

const inputCls = 'block min-h-12 w-full rounded-xl border border-stone-300 bg-white px-4 text-base text-ink placeholder:text-stone-400 focus:border-brand-600 focus:outline-none focus:ring-4 focus:ring-brand-100';

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputCls} ${props.className ?? ''}`} />;
}

/** Password box with a Show / Hide button, so people can check what they typed. */
export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const { t } = useI18n();
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <input {...props} type={shown ? 'text' : 'password'} className={`${inputCls} pr-20 ${props.className ?? ''}`} />
      <button
        type="button"
        onClick={() => setShown((v) => !v)}
        aria-label={shown ? t('Hide password') : t('Show password')}
        aria-pressed={shown}
        className="absolute inset-y-0 right-1 my-1 rounded-lg px-3 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-200"
      >
        {shown ? t('Hide') : t('Show')}
      </button>
    </div>
  );
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${inputCls} ${props.className ?? ''}`} />;
}

export function Alert({ kind = 'error', children }: { kind?: 'error' | 'success' | 'info' | 'warning'; children: ReactNode }) {
  const map = {
    error: ['bg-red-50 text-red-800 border-red-200', '⚠️'],
    success: ['bg-green-50 text-green-800 border-green-200', '✅'],
    info: ['bg-blue-50 text-blue-800 border-blue-200', 'ℹ️'],
    warning: ['bg-amber-50 text-amber-900 border-amber-200', '⚠️'],
  } as const;
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={`flex gap-2 rounded-xl border px-4 py-3 text-sm ${map[kind][0]}`}>
      <span aria-hidden>{map[kind][1]}</span>
      <div>{children}</div>
    </div>
  );
}

const badgeColors: Record<string, string> = {
  ACTIVE: 'bg-green-100 text-green-800',
  OPEN: 'bg-amber-100 text-amber-900',
  PENDING: 'bg-amber-100 text-amber-900',
  COMPLETED: 'bg-green-100 text-green-800',
  SUCCESS: 'bg-green-100 text-green-800',
  APPROVED: 'bg-green-100 text-green-800',
  RESOLVED: 'bg-blue-100 text-blue-800',
  REFUNDED: 'bg-blue-100 text-blue-800',
  AUTO_CLOSED: 'bg-red-100 text-red-800',
  BLOCKED: 'bg-red-100 text-red-800',
  REJECTED: 'bg-red-100 text-red-800',
  FAILED: 'bg-red-100 text-red-800',
  CANCELLED: 'bg-stone-200 text-stone-700',
  REPLACED: 'bg-stone-200 text-stone-700',
  ENDED: 'bg-stone-200 text-stone-700',
  CORRECTED: 'bg-blue-100 text-blue-800',
  HELD: 'bg-amber-100 text-amber-900',
  DRAFT: 'bg-amber-100 text-amber-900',
  DISMISSED: 'bg-stone-200 text-stone-700',
  ACTIONED: 'bg-red-100 text-red-800',
  STUDENT: 'bg-sky-100 text-sky-800',
  SENIOR: 'bg-violet-100 text-violet-800',
};

export function Badge({ value, label }: { value: string; label?: string }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold tracking-wide ${badgeColors[value] ?? 'bg-stone-100 text-stone-700'}`}>
      {label ?? value.replace('_', ' ')}
    </span>
  );
}

export function Money({ paisa, className = '', signed }: { paisa: number; className?: string; signed?: boolean }) {
  const { lang, num } = useI18n();
  const color = signed ? (paisa < 0 ? 'text-red-700' : 'text-green-700') : '';
  const text = num(formatRs(paisa));
  return <span className={`tabular-nums ${color} ${className}`}>{signed && paisa > 0 ? '+' : ''}{lang === 'ne' ? text.replace('Rs.', 'रु.') : text}</span>;
}

export function Spinner({ label }: { label?: string }) {
  const { t } = useI18n();
  label ??= t('Loading...');
  return (
    <div className="flex items-center gap-3 py-8 text-muted">
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" />
      {label}
    </div>
  );
}

export function Empty({ icon = '📭', children }: { icon?: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-stone-300 px-6 py-10 text-center text-muted">
      <div className="mb-2 text-3xl" aria-hidden>{icon}</div>
      {children}
    </div>
  );
}

export function Pager({ page, total, size, onPage }: { page: number; total: number; size: number; onPage: (p: number) => void }) {
  const { t } = useI18n();
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return null;
  return (
    <div className="mt-4 flex items-center justify-between gap-2 text-sm">
      <Button variant="secondary" disabled={page === 0} onClick={() => onPage(page - 1)}>{t('← Newer')}</Button>
      <span className="text-muted">{t('Page {n} of {total}', { n: page + 1, total: pages })}</span>
      <Button variant="secondary" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>{t('Older →')}</Button>
    </div>
  );
}

export function Table({ head, children }: { head: ReactNode[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-stone-200 bg-white">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead className="bg-stone-50 text-xs uppercase tracking-wide text-muted">
          <tr>{head.map((h, i) => <th key={i} className="px-4 py-3 font-semibold">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-stone-100">{children}</tbody>
      </table>
    </div>
  );
}

export function Modal({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-6 shadow-xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="text-xl font-bold">{title}</h2>
          <button onClick={onClose} className="min-h-10 min-w-10 rounded-full text-2xl leading-none text-muted hover:bg-stone-100" aria-label="Close / बन्द">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Stat({ label, value, icon, tone = 'brand' }: { label: string; value: ReactNode; icon: string; tone?: 'brand' | 'accent' | 'red' | 'blue' }) {
  const tones = { brand: 'bg-brand-50 text-brand-800', accent: 'bg-accent-50 text-accent-700', red: 'bg-red-50 text-red-700', blue: 'bg-blue-50 text-blue-700' };
  return (
    <Card className="flex items-center gap-4">
      <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-2xl ${tones[tone]}`} aria-hidden>{icon}</div>
      <div>
        <div className="text-sm text-muted">{label}</div>
        <div className="text-xl font-bold">{value}</div>
      </div>
    </Card>
  );
}

/** Simple tab bar for switching between two or three lists on one page. */
export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { id: T; label: ReactNode }[] }) {
  return (
    <div role="tablist" className="mb-5 flex flex-wrap gap-1 rounded-xl bg-stone-100 p-1">
      {tabs.map((tb) => (
        <button
          key={tb.id} role="tab" aria-selected={value === tb.id} onClick={() => onChange(tb.id)}
          className={`min-h-11 rounded-lg px-4 text-sm font-semibold ${value === tb.id ? 'bg-white text-brand-800 shadow-sm' : 'text-stone-600 hover:bg-white/60'}`}
        >
          {tb.label}
        </button>
      ))}
    </div>
  );
}
