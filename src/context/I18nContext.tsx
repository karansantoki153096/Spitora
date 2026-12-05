import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { SupportedLanguage } from '../types/trip';
import {
  formatLocalizedDate,
  getLocaleForLanguage,
  LANGUAGE_OPTIONS,
  loadSavedLanguage,
  saveLanguage,
  translate,
  type LanguageOption,
  type TranslationKey,
} from '../utils/i18n';

interface I18nContextValue {
  language: SupportedLanguage;
  setLanguage: (language: SupportedLanguage) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  locale: string;
  formatDate: (isoDate: string) => string;
  languages: LanguageOption[];
}

const I18nContext = createContext<I18nContextValue>({
  language: 'en',
  setLanguage: () => {},
  t: (key, vars) => translate('en', key, vars),
  locale: 'en-US',
  formatDate: (isoDate) => formatLocalizedDate(isoDate, 'en'),
  languages: LANGUAGE_OPTIONS,
});

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<SupportedLanguage>(() =>
    loadSavedLanguage()
  );

  const setLanguage = useCallback((next: SupportedLanguage) => {
    setLanguageState(next);
    saveLanguage(next);
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = language;
    }
  }, [language]);

  const value = useMemo<I18nContextValue>(() => {
    return {
      language,
      setLanguage,
      t: (key, vars) => translate(language, key, vars),
      locale: getLocaleForLanguage(language),
      formatDate: (isoDate) => formatLocalizedDate(isoDate, language),
      languages: LANGUAGE_OPTIONS,
    };
  }, [language, setLanguage]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
