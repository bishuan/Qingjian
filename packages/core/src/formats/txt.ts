/**
 * Plain-text books (a port of server/internal/metadata/txt.go): encoding
 * detection (BOM, UTF-8, then GB18030 or Big5), chapter splitting by heading
 * lines, and the conversion to an EPUB 3 so every text format is read by the
 * same engine and addressed with EPUB CFIs. The generated EPUB has the same
 * documents and markup as the server's, so CFIs taken on either side match.
 *
 * Decoding GB18030 / Big5 needs the platform TextDecoder (browsers, the
 * Android WebView and Node have it; React Native's Hermes does not), so the
 * App converts TXT books inside its reading page.
 */
import { zipSync, strToU8 } from 'fflate'
import { decoderFor } from './charset'
import { guessLang, titleAuthorFromName, titleFromFilename } from './detect'

/** How much of a TXT file is read (as on the server). */
export const MAX_TXT_SIZE = 64 << 20
/** Characters per part when a text has no chapter headings. */
export const TXT_PART_SIZE = 20000

/** Go's unicode.IsSpace set (strings.TrimSpace). */
const SPACE =
  '\t\n\v\f\r \u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000'
const trimSet = (s: string, set: string): string => {
  let a = 0
  let b = s.length
  while (a < b && set.includes(s[a]!)) a++
  while (b > a && set.includes(s[b - 1]!)) b--
  return s.slice(a, b)
}
const trimLeftSet = (s: string, set: string): string => {
  let a = 0
  while (a < s.length && set.includes(s[a]!)) a++
  return s.slice(a)
}

// Go RE2's \s is ASCII whitespace only; keep the same set so the same lines are headings.
const WS = '[\\t\\n\\f\\r ]'
const CHAPTER_RE = new RegExp(
  `^${WS}*(第[0-9０-９零〇一二三四五六七八九十百千万两]+[章回节卷集部篇话]|序[章言]?|楔子|引子|前言|尾声|后记|番外|(?:[Cc][Hh][Aa][Pp][Tt][Ee][Rr]|[Pp][Aa][Rr][Tt])${WS}+[0-9IVXLCivxlc]+)(${WS}|：|:|·|$)`,
)

export const isChapterHeading = (line: string): boolean => [...line].length <= 40 && CHAPTER_RE.test(line)

/** Decodes TXT bytes: BOM, UTF-8, then GB18030 (GBK superset) or Big5. */
export function decodeText(input: Uint8Array): { text: string; encoding: string } {
  const b = input.length > MAX_TXT_SIZE ? input.subarray(0, MAX_TXT_SIZE) : input
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return { text: utf8(b.subarray(3)), encoding: 'utf-8' }
  if (b[0] === 0xff && b[1] === 0xfe) return { text: decode('utf-16le', b.subarray(2)), encoding: 'utf-16le' }
  if (b[0] === 0xfe && b[1] === 0xff) return { text: decode('utf-16be', b.subarray(2)), encoding: 'utf-16be' }
  const strict = (label: string): string | null => {
    const d = decoderFor(label, true)
    if (!d) return null
    try {
      const s = d.decode(b)
      return s.includes('\ufffd') ? null : s
    } catch {
      return null
    }
  }
  const asUTF8 = strict('utf-8')
  if (asUTF8 !== null) return { text: asUTF8, encoding: 'utf-8' }
  const gb = strict('gb18030')
  if (gb !== null) return { text: gb, encoding: 'gb18030' }
  const big5 = strict('big5')
  if (big5 !== null) return { text: big5, encoding: 'big5' }
  return { text: decode('gb18030', b), encoding: 'gb18030' }
}

const utf8 = (b: Uint8Array) => decode('utf-8', b)
function decode(label: string, b: Uint8Array): string {
  const d = decoderFor(label)
  if (!d) throw new Error(`txt: this platform cannot decode ${label}`)
  return d.decode(b)
}

/** One chapter of a TXT book. */
export interface TextSection {
  title: string
  paras: string[]
}

/**
 * Splits decoded text into chapters by heading lines. Text before the first
 * heading becomes an untitled preface; with no headings the text is cut into
 * parts of about `partSize` characters ("第 N 部分").
 */
export function splitText(text: string, partSize = TXT_PART_SIZE): TextSection[] {
  const secs: TextSection[] = []
  let cur: TextSection = { title: '', paras: [] }
  let headings = 0
  for (const raw of text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')) {
    const line = trimSet(trimLeftSet(raw, '\u3000\ufeff'), SPACE)
    if (!line) continue
    if (isChapterHeading(line)) {
      if (cur.title || cur.paras.length) secs.push(cur)
      cur = { title: line, paras: [] }
      headings++
      continue
    }
    cur.paras.push(line)
  }
  if (cur.title || cur.paras.length) secs.push(cur)
  if (headings > 0 || partSize <= 0) return secs
  const out: TextSection[] = []
  let part: TextSection = { title: '', paras: [] }
  let n = 0
  for (const s of secs) {
    for (const p of s.paras) {
      part.paras.push(p)
      n += [...p].length
      if (n >= partSize) {
        out.push(part)
        part = { title: '', paras: [] }
        n = 0
      }
    }
  }
  if (part.paras.length) out.push(part)
  if (out.length > 1) out.forEach((s, i) => (s.title = `第 ${i + 1} 部分`))
  return out
}

/** A leading line that repeats the book title becomes the first section's heading. */
export function promoteTitle(secs: TextSection[], title: string): TextSection[] {
  const first = secs[0]
  if (first && !first.title && first.paras.length > 1 && trimSet(first.paras[0]!, SPACE) === title) {
    first.title = title
    first.paras = first.paras.slice(1)
  }
  return secs
}

/** html.EscapeString from Go. */
export const escapeHTML = (s: string): string =>
  s.replace(/[&'<>"]/g, (c) => ({ '&': '&amp;', "'": '&#39;', '<': '&lt;', '>': '&gt;', '"': '&#34;' })[c]!)

export interface EPUBSpec {
  id?: string
  title: string
  authors: string[]
  lang: string
  subjects?: string[]
  sections: TextSection[]
}

const xhtmlDoc = (
  title: string,
  lang: string,
  body: string,
): string => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${escapeHTML(lang)}" xml:lang="${escapeHTML(lang)}">
<head><meta charset="UTF-8"/><title>${escapeHTML(title)}</title><link rel="stylesheet" type="text/css" href="../style.css"/></head>
<body>
${body}</body>
</html>
`

const pad4 = (i: number) => String(i).padStart(4, '0')
const byteLength = (s: string) => strToU8(s).length

/** A minimal, valid EPUB 3 (with an NCX for EPUB 2 readers), as the server builds it. */
export function buildEPUB(s: EPUBSpec): Uint8Array {
  const esc = escapeHTML
  const id = s.id || `urn:qingjian:${(byteLength(s.title) * 7919 + s.sections.length).toString(16)}`
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`),
    'OEBPS/style.css': strToU8(
      'body{margin:0;padding:0}h2{text-align:center;margin:1em 0 1.5em;font-weight:600}p{text-indent:2em;margin:0 0 .6em;text-align:justify}\n',
    ),
  }
  let manifest = `<item id="css" href="style.css" media-type="text/css"/>\n`
  let spine = ''
  let nav = ''
  let ncx = ''
  s.sections.forEach((sec, i) => {
    const name = `text/c${pad4(i)}.xhtml`
    let body = sec.title ? `<h2>${esc(sec.title)}</h2>\n` : ''
    for (const p of sec.paras) body += `<p>${esc(p)}</p>\n`
    const label = sec.title || s.title
    files[`OEBPS/${name}`] = strToU8(xhtmlDoc(label, s.lang, body))
    const item = `c${pad4(i)}`
    manifest += `<item id="${item}" href="${name}" media-type="application/xhtml+xml"/>\n`
    spine += `<itemref idref="${item}"/>\n`
    nav += `<li><a href="${name}">${esc(label)}</a></li>\n`
    ncx += `<navPoint id="n${i + 1}" playOrder="${i + 1}"><navLabel><text>${esc(label)}</text></navLabel><content src="${name}"/></navPoint>\n`
  })
  files['OEBPS/nav.xhtml'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${esc(s.lang)}" xml:lang="${esc(s.lang)}">
<head><meta charset="UTF-8"/><title>目录</title></head>
<body><nav epub:type="toc" id="toc"><h1>目录</h1><ol>
${nav}</ol></nav></body></html>`)
  manifest += `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>\n`
  files['OEBPS/toc.ncx'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="${esc(id)}"/></head>
<docTitle><text>${esc(s.title)}</text></docTitle><navMap>
${ncx}</navMap></ncx>`)
  manifest += `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>\n`
  let meta = ''
  for (const a of s.authors) meta += `<dc:creator>${esc(a)}</dc:creator>\n`
  for (const sub of s.subjects ?? []) meta += `<dc:subject>${esc(sub)}</dc:subject>\n`
  files['OEBPS/content.opf'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${esc(s.lang)}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">${esc(id)}</dc:identifier>
<dc:title>${esc(s.title)}</dc:title>
<dc:language>${esc(s.lang)}</dc:language>
${meta}<meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
</metadata>
<manifest>
${manifest}</manifest>
<spine toc="ncx">
${spine}</spine>
</package>`)
  return zipSync(files, { level: 1 })
}

/** Converts TXT bytes named `fileName` to an EPUB (title and author from the file name). */
export function txtToEPUB(bytes: Uint8Array, fileName: string): Uint8Array {
  const { text } = decodeText(bytes)
  const { title, authors } = titleAuthorFromName(titleFromFilename(fileName))
  return buildEPUB({
    title,
    authors,
    lang: guessLang(text) || 'und',
    sections: promoteTitle(splitText(text), title),
  })
}
