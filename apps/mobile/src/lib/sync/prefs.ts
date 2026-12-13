/**
 * Reader preferences that follow the user across devices (M4): theme, font
 * size, font and spacing. They are recorded in the library database (table
 * prefs, with HLC stamps) when changed here and pushed with the rest of the
 * sync; another device's change is pulled and applied to the settings.
 * Everything else in the settings stays on the phone: the AI address and
 * key (the key lives in the system keystore and never leaves the phone),
 * the server address, voices, the language and the appearance.
 */
import type { ReaderTheme } from '@qingjian/reader'
import { clampFontSize } from '../reading'

/** The synced keys (the server refuses any other). */
export const PREF_KEYS = ['reader.theme', 'reader.fontSize', 'reader.font', 'reader.spacing'] as const
export type PrefKey = (typeof PREF_KEYS)[number]

const THEMES = ['paper', 'green', 'sepia', 'night']
const FONTS = ['serif', 'kai', 'sans']
const SPACINGS = ['compact', 'standard', 'loose']

/** The synced values of a reader theme. */
export function readerPrefs(t: ReaderTheme): Record<PrefKey, unknown> {
  return {
    'reader.theme': t.name,
    'reader.fontSize': t.fontSize,
    'reader.font': t.font,
    'reader.spacing': t.spacing,
  }
}

/** The theme with a pulled preference applied (an unknown key or bad value changes nothing). */
export function applyReaderPref(t: ReaderTheme, key: string, value: unknown): ReaderTheme {
  switch (key) {
    case 'reader.theme':
      return typeof value === 'string' && THEMES.includes(value)
        ? { ...t, name: value as ReaderTheme['name'] }
        : t
    case 'reader.fontSize':
      return typeof value === 'number' && Number.isFinite(value)
        ? { ...t, fontSize: clampFontSize(value) }
        : t
    case 'reader.font':
      return typeof value === 'string' && FONTS.includes(value)
        ? { ...t, font: value as ReaderTheme['font'] }
        : t
    case 'reader.spacing':
      return typeof value === 'string' && SPACINGS.includes(value)
        ? { ...t, spacing: value as ReaderTheme['spacing'] }
        : t
  }
  return t
}
