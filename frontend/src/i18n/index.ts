/**
 * i18n setup — bilingual VI/EN support with localStorage persistence.
 *
 * Initialises react-i18next with bundled Vietnamese (`vi`) and English (`en`)
 * translation namespaces. Defaults to Vietnamese for storefront visitors while
 * allowing instant switching (and `i18n.changeLanguage('en')` in tests).
 */
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from './locales/en.json'
import vi from './locales/vi.json'

export const LANGUAGE_STORAGE_KEY = 'voucherhub_lang'
export type SupportedLanguage = 'vi' | 'en'

function getInitialLanguage(): SupportedLanguage {
  if (typeof window === 'undefined') return 'vi'
  try {
    const saved = window.localStorage.getItem(LANGUAGE_STORAGE_KEY)
    if (saved === 'en' || saved === 'vi') return saved
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return 'vi'
}

const initialLanguage = getInitialLanguage()

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    vi: { translation: vi }
  },
  lng: initialLanguage,
  fallbackLng: 'vi',
  interpolation: { escapeValue: false } // React already escapes
})

i18n.on('languageChanged', (lng) => {
  const normalized: SupportedLanguage = lng.startsWith('en') ? 'en' : 'vi'
  if (typeof document !== 'undefined') {
    document.documentElement.lang = normalized
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, normalized)
    } catch {
      // Ignore storage write errors
    }
  }
})

export default i18n
