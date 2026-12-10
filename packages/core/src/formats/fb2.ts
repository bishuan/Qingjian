/**
 * FictionBook 2 metadata (title-info) and the cover image (a port of
 * server/internal/metadata/fb2.go). Only the <description> and the cover's
 * <binary> are parsed; the body is skipped.
 */
import { decodeBytes, xmlEncoding } from './charset'
import { sniffImage } from './image'
import { emptyMeta, type BookMeta } from './meta'
import { childrenNamed, clean, find, findAll, parseXML, stripTags, textOf } from './xml'

function base64ToBytes(s: string): Uint8Array {
  const clean64 = s.replace(/[^A-Za-z0-9+/]/g, '')
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const map = new Uint8Array(128)
  for (let i = 0; i < A.length; i++) map[A.charCodeAt(i)] = i
  const out = new Uint8Array(Math.floor((clean64.length * 3) / 4))
  let o = 0
  for (let i = 0; i + 1 < clean64.length; i += 4) {
    const a = map[clean64.charCodeAt(i)]!
    const b = map[clean64.charCodeAt(i + 1)]!
    const c = i + 2 < clean64.length ? map[clean64.charCodeAt(i + 2)]! : 0
    const d = i + 3 < clean64.length ? map[clean64.charCodeAt(i + 3)]! : 0
    out[o++] = (a << 2) | (b >> 4)
    if (i + 2 < clean64.length) out[o++] = ((b & 15) << 4) | (c >> 2)
    if (i + 3 < clean64.length) out[o++] = ((c & 3) << 6) | d
  }
  return out.subarray(0, o)
}

export function parseFB2(bytes: Uint8Array): BookMeta {
  const enc = xmlEncoding(bytes) || 'utf-8'
  const text = decodeBytes(bytes, enc)
  if (!/<FictionBook[\s>]/.test(text.slice(0, 4096))) throw new Error('fb2: not a FictionBook document')
  const descEnd = text.indexOf('</description>')
  if (descEnd < 0) throw new Error('fb2: no description')
  const desc = parseXML(text.slice(text.indexOf('<description'), descEnd + '</description>'.length))
  const ti = find(desc, 'title-info')
  const m = emptyMeta('fb2')
  m.title = clean(textOf(find(ti, 'book-title')))
  m.lang = clean(textOf(find(ti, 'lang')))
  m.publisher = clean(textOf(find(desc, 'publish-info', 'publisher')))
  const seq = find(ti, 'sequence')
  m.series = clean(seq?.attrs.name)
  m.seriesIndex = seq?.attrs.number ?? ''
  m.description = clean(stripTags(textOf(find(ti, 'annotation'))))
  for (const a of childrenNamed(ti, 'author')) {
    const name = clean(
      ['first-name', 'middle-name', 'last-name'].map((k) => textOf(childrenNamed(a, k)[0])).join(' '),
    )
    const nick = clean(textOf(childrenNamed(a, 'nickname')[0]))
    if (name || nick) m.authors.push(name || nick)
  }
  for (const g of childrenNamed(ti, 'genre')) {
    const v = clean(textOf(g))
    if (v) m.subjects.push(v)
  }
  const coverId = (findAll(find(ti, 'coverpage') ?? desc, 'image')[0]?.attrs.href ?? '').replace(/^#/, '')
  if (coverId) {
    const re = /<binary\b([^>]*)>([\s\S]*?)<\/binary>/g
    for (let mm = re.exec(text); mm; mm = re.exec(text)) {
      const id = /\bid\s*=\s*["']([^"']*)["']/.exec(mm[1]!)?.[1]
      if (id !== coverId) continue
      const img = base64ToBytes(mm[2]!)
      const type = sniffImage(img)
      if (type) m.cover = { bytes: img, type }
      break
    }
  }
  return m
}
