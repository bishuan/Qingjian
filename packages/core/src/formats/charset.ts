/**
 * Byte → string decoding that works without a full TextDecoder (React
 * Native's Hermes only knows UTF-8): UTF-8, UTF-16 and the Windows code
 * pages metadata is commonly written in are decoded here; any other label
 * goes to the platform's TextDecoder when it has one (the reading WebView
 * and Node decode GBK, GB18030 and Big5).
 */
import { strFromU8 } from 'fflate'

const CP1251_HIGH = [
  0x0402, 0x0403, 0x201a, 0x0453, 0x201e, 0x2026, 0x2020, 0x2021, 0x20ac, 0x2030, 0x0409, 0x2039, 0x040a,
  0x040c, 0x040b, 0x040f, 0x0452, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0xfffd, 0x2122,
  0x0459, 0x203a, 0x045a, 0x045c, 0x045b, 0x045f, 0x00a0, 0x040e, 0x045e, 0x0408, 0x00a4, 0x0490, 0x00a6,
  0x00a7, 0x0401, 0x00a9, 0x0404, 0x00ab, 0x00ac, 0x00ad, 0x00ae, 0x0407, 0x00b0, 0x00b1, 0x0406, 0x0456,
  0x0491, 0x00b5, 0x00b6, 0x00b7, 0x0451, 0x2116, 0x0454, 0x00bb, 0x0458, 0x0405, 0x0455, 0x0457,
]
const CP1252_C1 = [
  0x20ac, 0xfffd, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152,
  0xfffd, 0x017d, 0xfffd, 0xfffd, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122,
  0x0161, 0x203a, 0x0153, 0xfffd, 0x017e, 0x0178,
]

function singleByte(b: Uint8Array, high: (c: number) => number): string {
  let out = ''
  for (let i = 0; i < b.length; i += 8192) {
    const part = b.subarray(i, i + 8192)
    out += String.fromCharCode(...Array.from(part, (c) => (c < 0x80 ? c : high(c))))
  }
  return out
}

function utf16(b: Uint8Array, little: boolean): string {
  let out = ''
  const codes: number[] = []
  for (let i = 0; i + 1 < b.length; i += 2) {
    codes.push(little ? b[i]! | (b[i + 1]! << 8) : (b[i]! << 8) | b[i + 1]!)
    if (codes.length === 8192) {
      out += String.fromCharCode(...codes)
      codes.length = 0
    }
  }
  return out + String.fromCharCode(...codes)
}

const normalizeLabel = (label: string) => label.trim().toLowerCase().replace(/_/g, '-')

/** Decodes bytes in the named encoding (UTF-8 when the label is empty or unknown). */
export function decodeBytes(b: Uint8Array, label = 'utf-8'): string {
  switch (normalizeLabel(label)) {
    case '':
    case 'utf-8':
    case 'utf8':
    case 'unicode-1-1-utf-8':
      return strFromU8(b)
    case 'utf-16le':
    case 'utf-16':
      return utf16(b, true)
    case 'utf-16be':
      return utf16(b, false)
    case 'windows-1251':
    case 'cp1251':
    case 'x-cp1251':
      return singleByte(b, (c) => (c >= 0xc0 ? 0x0410 + (c - 0xc0) : CP1251_HIGH[c - 0x80]!))
    case 'windows-1252':
    case 'cp1252':
    case 'latin1':
    case 'iso-8859-1':
    case 'us-ascii':
      return singleByte(b, (c) => (c < 0xa0 ? CP1252_C1[c - 0x80]! : c))
  }
  const platform = decoderFor(label)
  return platform ? platform.decode(b) : strFromU8(b)
}

/** The platform TextDecoder for a label, if it has one. */
export function decoderFor(label: string, fatal = false): TextDecoder | null {
  const TD = (globalThis as { TextDecoder?: typeof TextDecoder }).TextDecoder
  if (!TD) return null
  try {
    return new TD(label, { fatal })
  } catch {
    return null
  }
}

/** The encoding an XML declaration names (`<?xml … encoding="windows-1251"?>`), if any. */
export function xmlEncoding(head: Uint8Array): string {
  const s = strFromU8(head.subarray(0, 200), true)
  return /<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/i.exec(s)?.[1] ?? ''
}
