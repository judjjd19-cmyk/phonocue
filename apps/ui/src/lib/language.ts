import { getContext, onMount, setContext } from 'svelte';
import { derived, readable, writable, type Readable } from 'svelte/store';
import { korean } from './korean';

export type Language = 'en' | 'ko';
export type Translate = (source: string) => string;
type LanguageContext = {
  language: Readable<Language>;
  t: Readable<Translate>;
  setLanguage: (value: Language) => void;
};

const KEY = Symbol('phonia-language');
const STORAGE_KEY = 'phonia:language';
const defaultLanguage: LanguageContext = {
  language: readable('en'),
  t: readable<Translate>((source) => source),
  setLanguage: () => {}
};

export function provideLanguage() {
  // The store belongs to the app layout, not a process-wide SSR singleton.
  const language = writable<Language>('en');
  const t = derived(language, ($language): Translate => (source) =>
    $language === 'ko' && Object.hasOwn(korean, source) ? korean[source] : source
  );
  function apply(value: Language) {
    language.set(value);
    if (typeof document !== 'undefined') document.documentElement.lang = value;
  }
  function setLanguage(value: Language) {
    if (value !== 'en' && value !== 'ko') return;
    apply(value);
    try {
      localStorage.setItem(STORAGE_KEY, value);
    } catch {
      // Keep the language for this app session when browser storage is blocked.
    }
  }
  onMount(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(STORAGE_KEY);
    } catch {
      // Browser language is still usable.
    }
    apply(saved === 'en' || saved === 'ko'
      ? saved
      : /^ko(?:-|$)/i.test(navigator.language) ? 'ko' : 'en');
  });
  setContext<LanguageContext>(KEY, { language, t, setLanguage });
}

export function useLanguage(): LanguageContext {
  return getContext<LanguageContext | undefined>(KEY) ?? defaultLanguage;
}
