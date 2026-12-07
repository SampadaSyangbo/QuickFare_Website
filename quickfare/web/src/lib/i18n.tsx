// P-14: English / Nepali switch, with Nepali (Devanagari) numerals as an option.
// Write English in the code and wrap it in t(); the Nepali text lives in i18n-ne.ts.
// A string without a Nepali entry is shown in English, so nothing ever disappears.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { NE } from './i18n-ne';

export type Lang = 'en' | 'ne';
type Vars = Record<string, string | number>;

interface I18n {
  lang: Lang;
  nepaliDigits: boolean;
  setLang: (l: Lang) => void;
  setNepaliDigits: (on: boolean) => void;
  /** Translate an English string. {name} placeholders are filled from vars. */
  t: (en: string, vars?: Vars) => string;
  /** Numbers in the chosen digits: 125 -> १२५ */
  num: (v: string | number) => string;
}

const DEVANAGARI = '०१२३४५६७८९';
export const toNepaliDigits = (s: string) => s.replace(/[0-9]/g, (d) => DEVANAGARI[Number(d)]);

const KEY = 'quickfare-lang';
function loadPrefs(): { lang: Lang; digits: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { lang: v.lang === 'ne' ? 'ne' : 'en', digits: v.digits !== false };
  } catch {
    return { lang: 'en', digits: true };
  }
}

function make(lang: Lang, nepaliDigits: boolean): Pick<I18n, 't' | 'num'> {
  const useDigits = lang === 'ne' && nepaliDigits;
  const num = (v: string | number) => (useDigits ? toNepaliDigits(String(v)) : String(v));
  const t = (en: string, vars?: Vars) => {
    let s = lang === 'ne' ? NE[en] ?? en : en;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(typeof v === 'number' ? num(v) : v);
    return s;
  };
  return { t, num };
}

const Ctx = createContext<I18n>({ lang: 'en', nepaliDigits: true, setLang: () => {}, setNepaliDigits: () => {}, ...make('en', true) });

export function I18nProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState(loadPrefs);
  const save = useCallback((p: { lang: Lang; digits: boolean }) => {
    setPrefs(p);
    try {
      localStorage.setItem(KEY, JSON.stringify(p));
    } catch {
      /* private mode: keep it for this visit only */
    }
  }, []);
  useEffect(() => {
    document.documentElement.lang = prefs.lang === 'ne' ? 'ne' : 'en';
  }, [prefs.lang]);
  const value = useMemo<I18n>(
    () => ({
      lang: prefs.lang,
      nepaliDigits: prefs.digits,
      setLang: (lang) => save({ ...prefs, lang }),
      setNepaliDigits: (digits) => save({ ...prefs, digits }),
      ...make(prefs.lang, prefs.digits),
    }),
    [prefs, save],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useI18n = () => useContext(Ctx);

/** Header control: EN | नेपाली, plus the numeral choice when Nepali is on. */
export function LanguageSwitch({ compact }: { compact?: boolean }) {
  const { lang, setLang, nepaliDigits, setNepaliDigits, t } = useI18n();
  return (
    <div className="flex items-center gap-1">
      {/* phones: one button that switches to the other language */}
      <button
        className="min-h-10 rounded-lg border border-stone-300 px-2.5 text-sm font-semibold sm:hidden"
        lang={lang === 'en' ? 'ne' : 'en'}
        aria-label="Language / भाषा"
        onClick={() => setLang(lang === 'en' ? 'ne' : 'en')}
      >
        {lang === 'en' ? 'नेपाली' : 'EN'}
      </button>
      <div role="group" aria-label="Language / भाषा" className="hidden overflow-hidden rounded-lg border border-stone-300 text-sm sm:flex">
        <button className={`min-h-10 px-2.5 font-semibold ${lang === 'en' ? 'bg-brand-700 text-white' : 'bg-white text-stone-700'}`} aria-pressed={lang === 'en'} onClick={() => setLang('en')}>EN</button>
        <button lang="ne" className={`min-h-10 px-2.5 font-semibold ${lang === 'ne' ? 'bg-brand-700 text-white' : 'bg-white text-stone-700'}`} aria-pressed={lang === 'ne'} onClick={() => setLang('ne')}>नेपाली</button>
      </div>
      {lang === 'ne' && !compact && (
        <button
          className="min-h-10 rounded-lg border border-stone-300 px-2 text-sm"
          title={t('Number style')}
          aria-label={t('Number style')}
          aria-pressed={nepaliDigits}
          onClick={() => setNepaliDigits(!nepaliDigits)}
        >
          {nepaliDigits ? '१२३' : '123'}
        </button>
      )}
    </div>
  );
}
