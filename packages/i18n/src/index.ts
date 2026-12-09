import i18next, { type i18n } from 'i18next'
import { en } from './en'
import { zhCN, type Messages } from './zh-CN'

export type { Messages }
export const resources = { 'zh-CN': { translation: zhCN }, en: { translation: en } } as const
export const supportedLanguages = ['zh-CN', 'en'] as const
export type Language = (typeof supportedLanguages)[number]

/** Picks a supported language from a browser language list (zh-CN default). */
export function detectLanguage(preferred: readonly string[] = []): Language {
  for (const l of preferred) {
    if (/^zh\b/i.test(l)) return 'zh-CN'
    if (/^en\b/i.test(l)) return 'en'
  }
  return 'zh-CN'
}

/** Creates an initialised i18next instance. */
export async function createI18n(lng: Language = 'zh-CN'): Promise<i18n> {
  const inst = i18next.createInstance()
  await inst.init({
    lng,
    fallbackLng: 'zh-CN',
    resources,
    interpolation: { escapeValue: false },
    returnNull: false,
  })
  return inst
}
