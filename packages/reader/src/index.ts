import './polyfills'
export { Reader, drawMarker, markerRects, normalizeQuote, pageFraction, startFraction } from './reader'
export type {
  HighlightMark,
  Location,
  OpenOptions,
  ReaderEvents,
  ReaderOptions,
  Rect,
  Spread,
  TextSelection,
  TOCItem,
  Zoom,
} from './reader'
export { coverFromPDFFile, loadPDFJS, openPDF, providePDFJS, renderPDFCover, type PDFDocument } from './pdf'
export {
  DEFAULT_THEME,
  FONT_SIZE,
  FONTS,
  LINE_HEIGHTS,
  THEMES,
  clampFontSize,
  themeCSS,
  type FontName,
  type Flow,
  type ReaderTheme,
  type Spacing,
  type ThemeName,
} from './theme'
export { BOOK_CSP, injectCSP, isHTMLType } from './csp'
