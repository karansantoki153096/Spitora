import React from 'react';
import { Globe } from 'lucide-react';
import type { SupportedLanguage } from '../types/trip';
import { useI18n } from '../context/I18nContext';

interface LanguageSelectorProps {
  compact?: boolean;
  className?: string;
}

export const LanguageSelector: React.FC<LanguageSelectorProps> = ({
  compact = false,
  className = '',
}) => {
  const { language, setLanguage, languages, t } = useI18n();

  return (
    <div
      className={`inline-flex items-center ${
        compact ? 'gap-1 px-2.5' : 'gap-1.5 px-3.5'
      } h-9 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors duration-200 shrink-0 ${className}`}
    >
      <Globe className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
      <label className="sr-only" htmlFor={compact ? 'lang-select-compact' : 'lang-select'}>
        {t('nav.language')}
      </label>
      <select
        id={compact ? 'lang-select-compact' : 'lang-select'}
        aria-label={t('nav.language')}
        value={language}
        onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}
        title={
          language === 'en'
            ? t('nav.language')
            : 'Beta translation — some server messages and emails remain in English'
        }
        className="bg-transparent text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer pr-0.5 max-w-full"
      >
        {languages.map((opt) => {
          const betaSuffix = opt.code === 'en' ? '' : ' · Beta';
          return (
            <option
              key={opt.code}
              value={opt.code}
              className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            >
              {compact
                ? `${opt.shortLabel}`
                : `${opt.nativeLabel} (${opt.shortLabel})${betaSuffix}`}
            </option>
          );
        })}
      </select>
    </div>
  );
};
