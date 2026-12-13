import './polyfills'
export {
  Reader,
  drawMarker,
  drawSpeaking,
  markerRects,
  normalizeQuote,
  pageFraction,
  plainText,
  startFraction,
} from './reader'
export type {
  BookSectionText,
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
export {
  MAX_SENTENCE,
  markNames,
  provideTTS,
  segmentFractions,
  speakable,
  splitPoints,
  startIndex,
  type TTSBatch,
  type TTSModules,
  type TTSRequest,
  type TTSSegment,
} from './tts'
