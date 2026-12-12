/**
 * The 青瓷 palette from @qingjian/tokens as React Native colours. React
 * Native has no backdrop blur on Android, so DRD "glass" becomes a strong
 * translucent surface with the white hairline and the ambient light behind it
 * (legibility first, as DRD §4.1 asks when blur is unavailable).
 */
import tokens from '@qingjian/tokens'
import { createContext, useContext } from 'react'

export interface Palette {
  dark: boolean
  primary: string
  primaryPressed: string
  primaryWeak: string
  primaryText: string
  onPrimary: string
  accent: string
  text1: string
  text2: string
  text3: string
  bg: string
  surface: string
  fill: string
  line: string
  danger: string
  dangerText: string
  glass: string
  glassStrong: string
  /**
   * Opaque surface for bottom sheets and dialogs (the tokens' solid glass
   * fallback): nothing on the page may show through them.
   */
  sheet: string
  glassBorder: string
  amb: [string, string, string]
  chipOn: string
  chipOnText: string
  /** 便签黄 idea cards. */
  sticky: string
  aiText: string
  /** The AI badge: first stop of the AI gradient with dark ink on it. */
  aiBadge: string
  aiOn: string
  aiWeak: string
  aiLine: string
  /** The AI gradient's two stops (#6FB3A8 → #8FA3D6). */
  ai1: string
  ai2: string
  /** The 青瓷 quote line (hl-line). */
  hlLine: string
}

const pick = (dark: boolean, key: string): string =>
  (dark ? tokens.dark[key] : undefined) ?? tokens.light[key] ?? '#000000'

export function palette(dark: boolean): Palette {
  const c = (k: string) => pick(dark, k)
  return {
    dark,
    primary: c('primary'),
    primaryPressed: c('primary-pressed'),
    primaryWeak: c('primary-weak'),
    primaryText: c('primary-text'),
    onPrimary: c('on-primary'),
    accent: c('accent'),
    text1: c('text-1'),
    text2: c('text-2'),
    text3: c('text-3'),
    bg: c('bg'),
    surface: c('surface'),
    fill: c('fill'),
    line: c('line'),
    danger: c('danger'),
    dangerText: c('danger-text'),
    // Glass surfaces use the strong recipe: Android cannot blur what is behind.
    glass: dark ? tokens.glass.dark.bgStrong : tokens.glass.light.bgStrong,
    glassStrong: dark ? 'rgba(30,31,34,.94)' : 'rgba(255,255,255,.94)',
    sheet: c('glass-solid'),
    glassBorder: dark ? tokens.glass.dark.border : tokens.glass.light.border,
    amb: [c('amb-1'), c('amb-2'), c('amb-3')],
    // DRD §6: selected chip is a dark fill with white text (inverted in dark mode).
    chipOn: dark ? '#ECEBE8' : '#1C1D1F',
    chipOnText: dark ? '#141517' : '#FFFFFF',
    sticky: c('sticky'),
    aiText: c('ai-text'),
    aiBadge: tokens.aiGradient[0],
    aiOn: tokens.light['ai-on'],
    aiWeak: c('ai-weak'),
    aiLine: c('ai-line'),
    ai1: tokens.aiGradient[0],
    ai2: tokens.aiGradient[1] ?? tokens.aiGradient[0],
    hlLine: c('hl-line'),
  }
}

/** DRD §4.2 type scale: [size, lineHeight, weight]. */
export const type = Object.fromEntries(
  Object.entries(tokens.type).map(([k, [size, lh, weight]]) => [
    k,
    {
      fontSize: size,
      lineHeight: typeof lh === 'number' ? lh : Math.round(size * Number(lh)),
      fontWeight: String(weight) as '400' | '500' | '600',
    },
  ]),
) as Record<string, { fontSize: number; lineHeight: number; fontWeight: '400' | '500' | '600' }>

export const radius = tokens.radius as Record<'xs' | 's' | 'm' | 'l' | 'xl' | 'full', number>
export const comicBackground = tokens.comicBackgrounds.black

export const PaletteContext = createContext<Palette>(palette(false))
export const usePalette = (): Palette => useContext(PaletteContext)
