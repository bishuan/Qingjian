/**
 * Reading appearance for the App, mirroring @qingjian/reader's themes (whose
 * module needs a DOM, so the native side keeps its own copy of the numbers
 * from @qingjian/tokens).
 */
import type { ReaderTheme, ThemeName } from '@qingjian/reader'
import tokens from '@qingjian/tokens'

export const READING_THEMES: ThemeName[] = ['paper', 'green', 'sepia', 'night']
export const readingColours = (name: ThemeName) => tokens.readingThemes[name] ?? tokens.readingThemes.paper

export const FONT_SIZE = {
  min: tokens.readerSizes.min,
  max: tokens.readerSizes.max,
  default: tokens.readerSizes.default,
} as const

export const DEFAULT_READER_THEME: ReaderTheme = {
  name: 'paper',
  fontSize: FONT_SIZE.default,
  font: 'serif',
  spacing: 'standard',
}

export const clampFontSize = (n: number): number =>
  Math.min(FONT_SIZE.max, Math.max(FONT_SIZE.min, Math.round(Number.isFinite(n) ? n : FONT_SIZE.default)))

/** Font size one step up or down (2px per step, within the allowed range). */
export const stepFontSize = (size: number, dir: 1 | -1): number => clampFontSize(size + dir * 2)

/**
 * Colours of the reading page's own bars and sheets (night or day, whatever
 * the paper colour). The bars over the page keep the strong translucent glass;
 * sheets (目录, 阅读设置) are opaque so the text under them never shows through.
 */
export const readerChrome = (night: boolean) =>
  night
    ? {
        bg: 'rgba(22,24,27,.94)',
        sheet: tokens.dark['glass-solid'] ?? '#1A1C1F',
        text: '#ECEBE8',
        sub: '#A9ACB3',
        line: 'rgba(255,255,255,.10)',
      }
    : {
        bg: 'rgba(255,255,255,.94)',
        sheet: tokens.light['glass-solid'] ?? '#FBFBF9',
        text: '#1C1D1F',
        sub: '#5F646C',
        line: 'rgba(0,0,0,.08)',
      }
