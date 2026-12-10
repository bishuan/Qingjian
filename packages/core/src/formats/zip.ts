/**
 * Random-access ZIP reading: the central directory first, then single
 * entries, so a large EPUB or CBZ is never loaded whole (the App reads files
 * through a file handle; tests read them with node:fs). ZIP64 is not
 * supported (archives over 4 GB).
 */
import { inflateSync, strFromU8 } from 'fflate'

/** Reads `length` bytes at `offset` (fewer only at the end of the file). */
export type ReadAt = (offset: number, length: number) => Promise<Uint8Array>

export interface ZipEntry {
  name: string
  /** 0 stored, 8 deflate. */
  method: number
  compressedSize: number
  size: number
  /** Offset of the local file header. */
  offset: number
  dir: boolean
}

export class ZipError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ZipError'
  }
}

const u16 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8)
const u32 = (b: Uint8Array, i: number) =>
  (b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> 0

/** Names are UTF-8 when flagged (bit 11); otherwise usually UTF-8 too, or a legacy code page (GBK on Chinese Windows). */
function decodeName(raw: Uint8Array, utf8: boolean, decode?: (b: Uint8Array) => string): string {
  if (utf8) return strFromU8(raw)
  let ascii = true
  for (const c of raw) if (c > 0x7f) ascii = false
  if (ascii) return strFromU8(raw, true)
  if (isUTF8(raw)) return strFromU8(raw)
  return decode ? decode(raw) : strFromU8(raw, true)
}

/** Whether bytes are well-formed UTF-8. */
export function isUTF8(b: Uint8Array): boolean {
  let i = 0
  while (i < b.length) {
    const c = b[i]!
    let n: number
    if (c < 0x80) {
      i++
      continue
    } else if (c >= 0xc2 && c <= 0xdf) n = 1
    else if (c >= 0xe0 && c <= 0xef) n = 2
    else if (c >= 0xf0 && c <= 0xf4) n = 3
    else return false
    for (let k = 1; k <= n; k++) {
      const d = b[i + k]
      if (d === undefined || (d & 0xc0) !== 0x80) return false
    }
    i += n + 1
  }
  return true
}

/** Lists the entries of the ZIP file of `size` bytes. */
export async function readZipDirectory(
  read: ReadAt,
  size: number,
  opts: { decodeName?: (raw: Uint8Array) => string } = {},
): Promise<ZipEntry[]> {
  if (size < 22) throw new ZipError('not a ZIP archive')
  // End of central directory: 22 bytes plus a comment of up to 64 KB.
  const tailLen = Math.min(size, 22 + 0xffff)
  const tail = await read(size - tailLen, tailLen)
  let eocd = -1
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new ZipError('not a ZIP archive (no end of central directory)')
  const count = u16(tail, eocd + 10)
  const cdSize = u32(tail, eocd + 12)
  const cdOffset = u32(tail, eocd + 16)
  if (cdOffset === 0xffffffff || count === 0xffff) throw new ZipError('ZIP64 archives are not supported')
  if (cdOffset + cdSize > size) throw new ZipError('damaged ZIP archive')
  const cd = await read(cdOffset, cdSize)
  const out: ZipEntry[] = []
  let p = 0
  for (let k = 0; k < count && p + 46 <= cd.length; k++) {
    if (u32(cd, p) !== 0x02014b50) throw new ZipError('damaged ZIP central directory')
    const flags = u16(cd, p + 8)
    const method = u16(cd, p + 10)
    const compressedSize = u32(cd, p + 20)
    const fileSize = u32(cd, p + 24)
    const nameLen = u16(cd, p + 28)
    const extraLen = u16(cd, p + 30)
    const commentLen = u16(cd, p + 32)
    const offset = u32(cd, p + 42)
    const name = decodeName(cd.subarray(p + 46, p + 46 + nameLen), (flags & 0x800) !== 0, opts.decodeName)
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
    out.push({ name, method, compressedSize, size: fileSize, offset, dir: name.endsWith('/') })
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

/** Reads and inflates one entry; refuses entries larger than `limit` bytes. */
export async function readZipEntry(read: ReadAt, e: ZipEntry, limit = 64 << 20): Promise<Uint8Array> {
  if (e.size > limit) throw new ZipError(`${e.name} is too large`)
  const head = await read(e.offset, 30)
  if (head.length < 30 || u32(head, 0) !== 0x04034b50) throw new ZipError(`damaged entry ${e.name}`)
  const start = e.offset + 30 + u16(head, 26) + u16(head, 28)
  const data = await read(start, e.compressedSize)
  if (e.method === 0) return data
  if (e.method === 8) return inflateSync(data, { out: new Uint8Array(e.size) })
  throw new ZipError(`${e.name}: unsupported compression method ${e.method}`)
}

/** Finds an entry by name, case-insensitively as a fallback (EPUB hrefs vary in case). */
export function findEntry(entries: ZipEntry[], name: string): ZipEntry | undefined {
  return (
    entries.find((e) => e.name === name) ?? entries.find((e) => e.name.toLowerCase() === name.toLowerCase())
  )
}

/** A ReadAt over bytes already in memory. */
export const memoryReader =
  (bytes: Uint8Array): ReadAt =>
  async (offset, length) =>
    bytes.subarray(offset, Math.min(bytes.length, offset + length))
