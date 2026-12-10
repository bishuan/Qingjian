/**
 * Which book format a file is, from its name and its first bytes, and the
 * guesses the server makes for title, author and kind (mirrors
 * server/internal/metadata: FormatOf, TitleFromFilename, SuggestType).
 */
import type { BookFormat, BookType } from '@qingjian/api'

export type { BookFormat, BookType }

/** Every format the shelf knows, in display order. */
export const FORMATS: BookFormat[] = ['epub', 'txt', 'pdf', 'cbz', 'cbr', 'cb7', 'mobi', 'azw3', 'fb2']

/** File extensions the importer accepts (for pickers and share targets). */
export const BOOK_EXTENSIONS = [
  'epub',
  'txt',
  'pdf',
  'cbz',
  'zip',
  'cbr',
  'cb7',
  'mobi',
  'azw3',
  'azw',
  'fb2',
] as const

/** MIME types to offer in a document picker (Android filters by type, not extension). */
export const BOOK_MIME_TYPES = [
  'application/epub+zip',
  'text/plain',
  'application/pdf',
  'application/zip',
  'application/x-zip-compressed',
  'application/vnd.comicbook+zip',
  'application/vnd.comicbook-rar',
  'application/x-cbr',
  'application/x-cbz',
  'application/x-cb7',
  'application/x-rar-compressed',
  'application/vnd.rar',
  'application/x-7z-compressed',
  'application/x-mobipocket-ebook',
  'application/vnd.amazon.ebook',
  'application/x-fictionbook+xml',
  'application/octet-stream',
]

export const isComicFormat = (f: string): boolean => f === 'cbz' || f === 'cbr' || f === 'cb7'

/** The format a file name says it is, or null. */
export function formatOf(name: string): BookFormat | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase()
  switch (ext) {
    case 'epub':
      return 'epub'
    case 'txt':
      return 'txt'
    case 'pdf':
      return 'pdf'
    case 'cbz':
    case 'zip':
      return 'cbz'
    case 'cbr':
      return 'cbr'
    case 'cb7':
      return 'cb7'
    case 'mobi':
      return 'mobi'
    case 'azw3':
    case 'azw':
      return 'azw3'
    case 'fb2':
      return 'fb2'
  }
  return null
}

/** What the first bytes of a file say it is. */
export type Container = 'zip' | 'rar' | '7z' | 'pdf' | 'mobi' | 'xml' | 'unknown'

export function sniffContainer(head: Uint8Array): Container {
  const s = (from: number, text: string) => {
    for (let i = 0; i < text.length; i++) if (head[from + i] !== text.charCodeAt(i)) return false
    return true
  }
  if (s(0, 'PK\x03\x04') || s(0, 'PK\x05\x06')) return 'zip'
  if (s(0, 'Rar!\x1a\x07')) return 'rar'
  if (s(0, '7z\xbc\xaf\x27\x1c')) return '7z'
  if (s(0, '%PDF')) return 'pdf'
  if (s(60, 'BOOKMOBI') || s(60, 'TEXtREAd')) return 'mobi'
  let i = 0
  if (s(0, '\xef\xbb\xbf')) i = 3
  while (i < head.length && (head[i] === 0x20 || head[i] === 0x0a || head[i] === 0x0d || head[i] === 0x09))
    i++
  if (s(i, '<?xml') || s(i, '<FictionBook')) return 'xml'
  return 'unknown'
}

/**
 * The format to import a file as: its name decides, the content corrects a
 * misnamed comic archive (a ZIP called .cbr reads like a .cbz) and names a
 * file without a usable extension (shared from another app).
 */
export function detectFormat(name: string, head: Uint8Array): BookFormat | null {
  const byName = formatOf(name)
  const c = sniffContainer(head)
  if (byName && isComicFormat(byName)) {
    if (c === 'zip') return 'cbz'
    if (c === 'rar') return 'cbr'
    if (c === '7z') return 'cb7'
    return byName
  }
  if (byName) return byName
  switch (c) {
    case 'pdf':
      return 'pdf'
    case 'mobi':
      return 'mobi'
    case 'rar':
      return 'cbr'
    case '7z':
      return 'cb7'
    case 'xml':
      return 'fb2'
    default:
      return null // a ZIP without a name could be an EPUB or a comic: the caller looks inside
  }
}

/** "Some_Book-v2.epub" → "Some Book-v2". */
export function titleFromFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name
  return base
    .replace(/\.[^.]*$/, '')
    .replace(/_/g, ' ')
    .trim()
}

/** "书名 - 作者" / "《书名》作者" → title and authors (TXT books carry them in the file name). */
export function titleAuthorFromName(name: string): { title: string; authors: string[] } {
  if (name.startsWith('《')) {
    const i = name.indexOf('》')
    if (i > 0) {
      const title = name.slice(1, i)
      const author = name
        .slice(i + 1)
        .trim()
        .replace(/^[-_ ]+|[-_ ]+$/g, '')
      return { title, authors: author ? [author] : [] }
    }
  }
  for (const sep of [' - ', '——', '－']) {
    const i = name.indexOf(sep)
    if (i > 0 && i + sep.length < name.length) {
      return { title: name.slice(0, i).trim(), authors: [name.slice(i + sep.length).trim()] }
    }
  }
  return { title: name, authors: [] }
}

/** Keywords that flag technical / professional books (F-SH-08, same list as the server). */
const PRO_KEYWORDS = [
  '计算机',
  '编程',
  '程序设计',
  '算法',
  '数学',
  '物理',
  '经济学',
  '统计',
  '工程',
  '机器学习',
  '深度学习',
  '人工智能',
  '数据',
  '教程',
  '原理',
  '导论',
  '心理学',
  '医学',
  '金融',
  '管理学',
  'computer',
  'programming',
  'algorithm',
  'mathematics',
  'engineering',
  'science',
  'economics',
  'statistics',
  'machine learning',
  'deep learning',
  'textbook',
  'technology',
  'reference',
]

/** Novel vs. pro for text books; comics are always comics. */
export function suggestType(format: string, title: string, subjects: string[] = []): BookType {
  if (isComicFormat(format)) return 'comic'
  const hay = `${title} ${subjects.join(' ')}`.toLowerCase()
  return PRO_KEYWORDS.some((k) => hay.includes(k)) ? 'pro' : 'novel'
}

/** "zh" when more than a third of the first 4096 visible characters are Han. */
export function guessLang(text: string): string {
  let han = 0
  let total = 0
  for (const ch of text.slice(0, 4096)) {
    const c = ch.codePointAt(0)!
    if (c > 0x20) {
      total++
      if (c >= 0x4e00 && c <= 0x9fff) han++
    }
  }
  return total > 0 && han * 3 > total ? 'zh' : ''
}
