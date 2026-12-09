/**
 * Content-Security-Policy for book documents (技术方案 §6.1 / §12): book
 * content renders in iframes and may never run scripts. The app page itself is
 * served with `script-src 'self'` (blob: documents inherit it); this meta tag
 * is a second, explicit layer inside every (X)HTML section.
 */
export const BOOK_CSP =
  "default-src 'none'; script-src 'none'; object-src 'none'; img-src blob: data:; " +
  "style-src 'unsafe-inline' blob:; font-src blob: data:; media-src blob: data:"

const HTML_TYPES = new Set(['application/xhtml+xml', 'text/html', 'image/svg+xml'])

export const isHTMLType = (type: string | undefined): boolean =>
  !!type && HTML_TYPES.has(type.split(';')[0]!.trim())

/** Inserts the CSP meta tag (and strips <script> elements) in an (X)HTML string. */
export function injectCSP(markup: string, type = 'application/xhtml+xml'): string {
  if (!isHTMLType(type)) return markup
  const noScripts = markup
    .replace(/<script\b[^>]*\/>/gi, '')
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '')
  if (type === 'image/svg+xml') return noScripts
  const meta = `<meta http-equiv="Content-Security-Policy" content="${BOOK_CSP}"/>`
  if (/<head\b[^>]*>/i.test(noScripts)) return noScripts.replace(/<head\b[^>]*>/i, (m) => m + meta)
  if (/<html\b[^>]*>/i.test(noScripts))
    return noScripts.replace(/<html\b[^>]*>/i, (m) => `${m}<head>${meta}</head>`)
  return meta + noScripts
}
