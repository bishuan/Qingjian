/** Reading appearance (DRD §4.1 reading themes, §4.2 type, PRD F-RD-06). */

export type ThemeName = 'paper' | 'green' | 'sepia' | 'night'
export type FontName = 'serif' | 'kai' | 'sans'
export type Spacing = 'compact' | 'standard' | 'loose'
export type Flow = 'paginated' | 'scrolled'

export interface ReaderTheme {
  name: ThemeName
  fontSize: number
  font: FontName
  spacing: Spacing
}

export const THEMES: Record<ThemeName, { bg: string; text: string; sub: string; label: string }> = {
  paper: { bg: '#F7F7F5', text: '#26272A', sub: '#8A8E96', label: '纸白' },
  green: { bg: '#E3EDDF', text: '#22301F', sub: '#6A7A66', label: '护眼' },
  sepia: { bg: '#F3E9D2', text: '#3B2F1E', sub: '#8C7A5C', label: '羊皮' },
  night: { bg: '#141517', text: '#C8C6C0', sub: '#6E7279', label: '夜间' },
}

export const FONTS: Record<FontName, { stack: string; label: string }> = {
  serif: {
    stack: '"Noto Serif SC","Noto Serif CJK SC","Source Han Serif SC","Songti SC","STSong",serif',
    label: '宋体',
  },
  kai: { stack: '"LXGW WenKai","Kaiti SC","STKaiti","KaiTi","Noto Serif CJK SC",serif', label: '楷体' },
  sans: {
    stack: '"Inter","PingFang SC","Noto Sans CJK SC","Noto Sans SC","Microsoft YaHei",system-ui,sans-serif',
    label: '黑体',
  },
}

export const LINE_HEIGHTS: Record<Spacing, number> = { compact: 1.6, standard: 1.85, loose: 2.1 }
export const FONT_SIZE = { min: 14, max: 26, default: 19 } as const

export const DEFAULT_THEME: ReaderTheme = {
  name: 'paper',
  fontSize: FONT_SIZE.default,
  font: 'serif',
  spacing: 'standard',
}

export const clampFontSize = (n: number): number =>
  Math.min(FONT_SIZE.max, Math.max(FONT_SIZE.min, Math.round(Number.isFinite(n) ? n : FONT_SIZE.default)))

/**
 * CSS injected into every book document. Publisher styles keep their
 * structure (headings, images, emphasis) but colours, the body font and the
 * paragraph rhythm follow the user's settings.
 */
export function themeCSS(t: ReaderTheme): string {
  const c = THEMES[t.name] ?? THEMES.paper
  const font = (FONTS[t.font] ?? FONTS.serif).stack
  const size = clampFontSize(t.fontSize)
  const lh = LINE_HEIGHTS[t.spacing] ?? LINE_HEIGHTS.standard
  return `
@namespace epub "http://www.idpf.org/2007/ops";
html { color-scheme: ${t.name === 'night' ? 'dark' : 'light'}; }
html, body { background: transparent !important; color: ${c.text} !important; }
body { font-family: ${font} !important; font-size: ${size}px !important; line-height: ${lh} !important;
  -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; }
body *:not(img):not(svg):not(svg *) { color: inherit !important; background-color: transparent !important; }
p, li, blockquote, dd { line-height: ${lh} !important; text-align: justify; hanging-punctuation: allow-end last; widows: 2; orphans: 2; }
p { text-indent: 2em; margin: 0 0 ${(lh * 0.34).toFixed(2)}em !important; }
h1, h2, h3, h4 { font-family: ${font} !important; font-weight: 600 !important; line-height: 1.45 !important;
  text-indent: 0 !important; text-align: left; margin: .4em 0 1.1em !important; }
h1 { font-size: 1.45em !important; } h2 { font-size: 1.35em !important; } h3 { font-size: 1.2em !important; }
a { color: inherit !important; text-decoration-color: ${c.sub}; }
img, svg, video { max-width: 100%; height: auto; }
pre { white-space: pre-wrap !important; }
::selection { background: rgba(90, 158, 150, .30); }
aside[epub|type~="footnote"], aside[epub|type~="endnote"], aside[epub|type~="note"], aside[epub|type~="rearnote"] { display: none; }
`
}
