import { createI18n, detectLanguage, type Language } from '@qingjian/i18n'
import { getLocales } from 'expo-localization'
import type { i18n } from 'i18next'
import type { LanguagePref } from './settings'

/** The UI language for a preference ("system" follows the phone). */
export function resolveLanguage(pref: LanguagePref): Language {
  if (pref !== 'system') return pref
  return detectLanguage(getLocales().map((l) => l.languageTag))
}

export const initI18n = (pref: LanguagePref): Promise<i18n> => createI18n(resolveLanguage(pref))
