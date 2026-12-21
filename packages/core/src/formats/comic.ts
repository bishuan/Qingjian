/**
 * Comic archives (CBZ / ZIP): the page layout and ComicInfo.xml metadata
 * (a port of server/internal/metadata/comic.go). Pages themselves are
 * extracted by the App, one entry at a time.
 */
import { layoutComic, sortedImages, type ComicLayout } from '@qingjian/comic'
import { decodeBytes } from './charset'
import { emptyMeta, type BookMeta } from './meta'
import { childrenNamed, clean, find, findAll, parseXML, textOf } from './xml'
import { readZipEntry, type ReadAt, type ZipEntry } from './zip'

export interface ComicInfo {
  title: string
  series: string
  number: string
  summary: string
  writer: string
  penciller: string
  publisher: string
  genre: string
  languageISO: string
  manga: string
  /** Index of the page marked FrontCover, if any. */
  frontCover: number | null
}

export function parseComicInfo(xml: string): ComicInfo {
  const doc = parseXML(xml)
  const root = find(doc, 'comicinfo') ?? doc
  const get = (name: string) => textOf(childrenNamed(root, name)[0])
  let frontCover: number | null = null
  for (const p of findAll(find(root, 'pages') ?? root, 'page')) {
    const image = Number(p.attrs.image)
    if (p.attrs.type === 'FrontCover' && Number.isInteger(image) && image >= 0) frontCover = image
  }
  return {
    title: get('title'),
    series: get('series'),
    number: get('number'),
    summary: get('summary'),
    writer: get('writer'),
    penciller: get('penciller'),
    publisher: get('publisher'),
    genre: get('genre'),
    languageISO: get('languageiso'),
    manga: get('manga'),
    frontCover,
  }
}

/**
 * Names one volume of a series: "Series Number" when ComicInfo numbers it (so
 * the volumes of a series stay apart), else its Title, else the series.
 */
export function comicTitle(ci: Pick<ComicInfo, 'series' | 'number' | 'title'>): string {
  const series = clean(ci.series)
  const num = clean(ci.number)
  if (series && num) return `${series} ${num}`
  return clean(ci.title) || series
}

/** Applies ComicInfo to a comic's metadata (and names a single untitled episode). */
export function applyComicInfo(m: BookMeta, ci: ComicInfo, layout: ComicLayout): void {
  m.series = clean(ci.series)
  m.title = comicTitle(ci)
  m.seriesIndex = clean(ci.number)
  m.description = clean(ci.summary)
  m.publisher = clean(ci.publisher)
  m.lang = clean(ci.languageISO)
  for (const s of [ci.writer, ci.penciller])
    for (const a of s.split(',')) {
      const v = clean(a)
      if (v && !m.authors.includes(v)) m.authors.push(v)
    }
  for (const g of ci.genre.split(',')) {
    const v = clean(g)
    if (v) m.subjects.push(v)
  }
  if (ci.manga.toLowerCase() === 'yesandrighttoleft' || m.lang.toLowerCase().startsWith('ja'))
    m.direction = 'rtl'
  const only = layout.chapters[0]
  if (layout.chapters.length === 1 && only && !only.title) {
    let t = ci.number ? `第 ${clean(ci.number)} 话` : ''
    if (ci.title && clean(ci.title) !== m.title) t = `${t} · ${clean(ci.title)}`.trim().replace(/^· /, '')
    only.title = t
  }
}

export interface ComicPlan {
  meta: BookMeta
  layout: ComicLayout
  /** Archive entry of each page, in reading order. */
  entries: ZipEntry[]
  /** Page used as the cover. */
  coverPage: number
}

/** Reads the layout and ComicInfo of a CBZ whose directory is `zip`. */
export async function planComic(read: ReadAt, zip: ZipEntry[]): Promise<ComicPlan> {
  const layout = layoutComic(zip.filter((e) => !e.dir).map((e) => e.name))
  if (!layout.pages.length) throw new Error('comic: no images')
  const byName = new Map(zip.map((e) => [e.name, e]))
  const meta = emptyMeta('cbz')
  meta.type = 'comic'
  meta.pageCount = layout.pages.length
  let coverPage = 0
  const info = zip.find((e) => (e.name.split('/').pop() ?? '').toLowerCase() === 'comicinfo.xml')
  if (info) {
    try {
      const ci = parseComicInfo(decodeBytes(await readZipEntry(read, info, 8 << 20), 'utf-8'))
      applyComicInfo(meta, ci, layout)
      // FrontCover counts the archive's images in natural order, not reading order.
      const sorted = sortedImages(zip.filter((e) => !e.dir).map((e) => e.name))
      const front = ci.frontCover !== null ? sorted[ci.frontCover] : undefined
      const at = front ? layout.pages.findIndex((p) => p.name === front) : -1
      if (at >= 0) coverPage = at
    } catch {
      /* a broken ComicInfo.xml is ignored */
    }
  }
  return { meta, layout, entries: layout.pages.map((p) => byName.get(p.name)!), coverPage }
}
