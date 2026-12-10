import type { BookFormat, BookType } from '@qingjian/api'
import { suggestType, titleFromFilename } from './detect'
import type { ImageType } from './image'

export type Direction = 'ltr' | 'rtl' | 'ttb'

/** What an import learns about a book (the server's metadata.Metadata). */
export interface BookMeta {
  format: BookFormat
  type: BookType
  title: string
  authors: string[]
  lang: string
  description: string
  publisher: string
  subjects: string[]
  series: string
  seriesIndex: string
  direction: Direction
  /** Spine items (EPUB), pages (comics, PDF when known) or 0. */
  pageCount: number
  cover?: { bytes: Uint8Array; type: ImageType }
}

export const emptyMeta = (format: BookFormat): BookMeta => ({
  format,
  type: 'novel',
  title: '',
  authors: [],
  lang: '',
  description: '',
  publisher: '',
  subjects: [],
  series: '',
  seriesIndex: '',
  direction: 'ltr',
  pageCount: 0,
})

/** Fills the title from the file name when the book has none and suggests the kind. */
export function finishMeta(m: BookMeta, fileName: string): BookMeta {
  m.title = m.title.trim() || titleFromFilename(fileName) || '未命名'
  if (m.type !== 'comic') m.type = suggestType(m.format, m.title, m.subjects)
  return m
}
