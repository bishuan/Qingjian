/**
 * EPUB 2/3 metadata and cover from the OPF package document (a port of
 * server/internal/metadata/epub.go), read entry by entry from the ZIP.
 */
import { decodeBytes } from './charset'
import { sniffImage } from './image'
import type { BookMeta } from './meta'
import { emptyMeta } from './meta'
import { childrenNamed, clean, find, findAll, parseXML, stripTags, textOf } from './xml'
import { findEntry, readZipDirectory, readZipEntry, type ReadAt, type ZipEntry } from './zip'

const MAX_XML = 8 << 20

const xmlText = (b: Uint8Array): string => decodeBytes(b, 'utf-8').replace(/^\ufeff/, '')

/** Joins an href onto the directory of the OPF, resolving ./ and ../ (path.Clean). */
export function resolvePath(base: string, href: string): string {
  let h = href.split('#')[0] ?? ''
  try {
    if (h.includes('%')) h = decodeURIComponent(h)
  } catch {
    /* keep it as it is */
  }
  const parts = (base && base !== '.' ? `${base}/${h}` : h).split('/')
  const out: string[] = []
  for (const p of parts) {
    if (p === '' || p === '.') continue
    if (p === '..') out.pop()
    else out.push(p)
  }
  return out.join('/')
}

const dirname = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')

export async function parseEPUB(read: ReadAt, size: number, entries?: ZipEntry[]): Promise<BookMeta> {
  const zip = entries ?? (await readZipDirectory(read, size))
  const get = async (name: string, limit = MAX_XML) => {
    const e = findEntry(zip, name)
    if (!e) throw new Error(`epub: missing ${name}`)
    return readZipEntry(read, e, limit)
  }
  const container = parseXML(xmlText(await get('META-INF/container.xml')))
  const rootfile = findAll(container, 'rootfile').find(
    (r) => !r.attrs['media-type'] || r.attrs['media-type'] === 'application/oebps-package+xml',
  )
  const opfPath = rootfile?.attrs['full-path']
  if (!opfPath) throw new Error('epub: no OPF rootfile')
  const opf = parseXML(xmlText(await get(opfPath)))
  const base = dirname(opfPath)
  const md = find(opf, 'metadata')

  const m = emptyMeta('epub')
  m.title = clean(textOf(childrenNamed(md, 'title')[0] ?? find(md, 'title')))
  for (const c of findAll(md ?? opf, 'creator')) {
    const v = clean(textOf(c))
    if (v) m.authors.push(v)
  }
  m.lang = clean(textOf(find(md, 'language')))
  m.publisher = clean(textOf(find(md, 'publisher')))
  m.description = clean(stripTags(textOf(find(md, 'description'))))
  for (const s of findAll(md ?? opf, 'subject')) {
    const v = clean(textOf(s))
    if (v) m.subjects.push(v)
  }
  let coverId = ''
  for (const meta of findAll(md ?? opf, 'meta')) {
    const name = meta.attrs.name ?? ''
    const prop = meta.attrs.property ?? ''
    if (name === 'cover') coverId = meta.attrs.content ?? ''
    else if (name === 'calibre:series') m.series = clean(meta.attrs.content)
    else if (name === 'calibre:series_index') m.seriesIndex = clean(meta.attrs.content)
    else if (prop === 'belongs-to-collection' && !m.series) m.series = clean(textOf(meta))
  }
  const spine = find(opf, 'spine')
  if (spine?.attrs['page-progression-direction'] === 'rtl') m.direction = 'rtl'
  m.pageCount = childrenNamed(spine, 'itemref').length

  // Cover: EPUB 3 properties="cover-image", EPUB 2 <meta name="cover">, then
  // any image whose id or href mentions "cover".
  const items = findAll(find(opf, 'manifest') ?? opf, 'item').map((it) => ({
    id: it.attrs.id ?? '',
    href: it.attrs.href ?? '',
    type: it.attrs['media-type'] ?? '',
    props: ` ${it.attrs.properties ?? ''} `,
  }))
  let cover = items.find((it) => it.props.includes(' cover-image '))
  if (!cover && coverId) cover = items.find((it) => it.id === coverId && it.type.startsWith('image/'))
  if (!cover)
    cover = items.find(
      (it) =>
        it.type.startsWith('image/') &&
        (it.id.toLowerCase().includes('cover') || it.href.toLowerCase().includes('cover')),
    )
  if (cover) {
    try {
      const bytes = await get(resolvePath(base, cover.href), 20 << 20)
      const type = sniffImage(bytes)
      if (type) m.cover = { bytes, type }
    } catch {
      /* a missing cover is not an error */
    }
  }
  return m
}
