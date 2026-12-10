/**
 * MOBI / AZW3 (KF8) title, authors, language and cover from the PalmDB
 * record 0 and its EXTH header (a port of server/internal/metadata/mobi.go).
 * Only the headers and the cover record are read.
 */
import type { BookFormat } from '@qingjian/api'
import { decodeBytes } from './charset'
import { sniffImage } from './image'
import { emptyMeta, type BookMeta } from './meta'
import { clean, stripTags } from './xml'
import type { ReadAt } from './zip'

const be32 = (b: Uint8Array, i: number) =>
  i + 4 > b.length ? 0 : ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0

const trimNul = (b: Uint8Array) => {
  let end = b.length
  while (end > 0 && b[end - 1] === 0) end--
  return b.subarray(0, end)
}

export async function parseMOBI(read: ReadAt, size: number, format: BookFormat = 'mobi'): Promise<BookMeta> {
  const head = await read(0, 78)
  const kind = decodeBytes(head.subarray(60, 68), 'latin1')
  if (head.length < 78 || (kind !== 'BOOKMOBI' && kind !== 'TEXtREAd'))
    throw new Error('mobi: not a MOBI file')
  const n = (head[76]! << 8) | head[77]!
  if (n === 0) throw new Error('mobi: not a MOBI file')
  const recs = await read(78, 8 * n)
  const offset = (i: number) => be32(recs, 8 * i)
  const end = (i: number) => (i + 1 < n ? offset(i + 1) : size)
  const record = async (i: number, limit: number): Promise<Uint8Array | null> => {
    if (i < 0 || i >= n) return null
    const start = offset(i)
    const stop = end(i)
    if (start >= stop || stop > size || stop - start > limit) return null
    return read(start, stop - start)
  }

  const m = emptyMeta(format)
  m.title = decodeBytes(trimNul(head.subarray(0, 32)), 'latin1').trim()
  const rec0 = await record(0, 1 << 20)
  if (!rec0 || rec0.length < 132 || decodeBytes(rec0.subarray(16, 20), 'latin1') !== 'MOBI') return m
  const enc = be32(rec0, 28) === 65001 ? 'utf-8' : 'windows-1252'
  const text = (b: Uint8Array) => decodeBytes(trimNul(b), enc).trim()
  const titleOff = be32(rec0, 84)
  const titleLen = be32(rec0, 88)
  if (titleOff > 0 && titleLen > 0 && titleOff + titleLen <= rec0.length)
    m.title = text(rec0.subarray(titleOff, titleOff + titleLen))
  const firstImage = be32(rec0, 108)
  const hdrLen = be32(rec0, 20)
  let coverIdx = -1
  if ((be32(rec0, 128) & 0x40) !== 0 && 16 + hdrLen + 12 <= rec0.length) {
    const exth = rec0.subarray(16 + hdrLen)
    if (decodeBytes(exth.subarray(0, 4), 'latin1') === 'EXTH') {
      const count = be32(exth, 8)
      let pos = 12
      for (let i = 0; i < count && pos + 8 <= exth.length; i++) {
        const type = be32(exth, pos)
        const len = be32(exth, pos + 4)
        if (len < 8 || pos + len > exth.length) break
        const data = exth.subarray(pos + 8, pos + len)
        switch (type) {
          case 100: {
            const a = text(data)
            if (a) m.authors.push(a)
            break
          }
          case 101:
            m.publisher = text(data)
            break
          case 103:
            m.description = clean(stripTags(text(data)))
            break
          case 105: {
            const s = text(data)
            if (s) m.subjects.push(s)
            break
          }
          case 503: {
            const s = text(data)
            if (s) m.title = s
            break
          }
          case 524:
            m.lang = text(data)
            break
          case 201:
            if (data.length === 4 && firstImage > 0) coverIdx = firstImage + be32(data, 0)
            break
        }
        pos += len
      }
    }
  }
  if (coverIdx >= 0) {
    const img = await record(coverIdx, 8 << 20)
    const type = img && img.length > 4 ? sniffImage(img) : null
    if (img && type) m.cover = { bytes: img, type }
  }
  return m
}
