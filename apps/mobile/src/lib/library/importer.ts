/**
 * Importing books on the phone: files picked with the system picker, a
 * folder, "open with" from another app, a download from the sync server or
 * the inbox directory. Each file is staged, hashed (SHA-256, as the server
 * does) to skip duplicates, parsed on the device (@qingjian/core/formats),
 * copied into the library and recorded in SQLite. Comic pages are extracted
 * to image files so the comic reader shows them natively; a RAR (CBR) or 7z
 * (CB7) comic is first repacked as a ZIP by the native qingjian-archive
 * module (the server's pure-Go archive code) and then read like a CBZ.
 */
import { isWebtoon } from '@qingjian/comic'
import { newId } from '@qingjian/core'
import {
  BookImportError,
  detectFormat,
  imageExtension,
  imageSize,
  parseBook,
  readZipEntry,
  sniffImage,
  type ImportErrorCode,
} from '@qingjian/core/formats'
import { Directory, File, Paths } from 'expo-file-system'
import { copyAsync } from 'expo-file-system/legacy'
import { create } from 'zustand'
import { QingjianArchive, archiveErrorCode } from '../../../modules/qingjian-archive'
import { lib } from '../db/expo'
import type { ComicPage } from '../db/repo'
import { BOOKS_DIR, COVERS_DIR, INBOX_DIR, docDir, docFile, ensureDir, fileReader, removePath } from './files'
import {
  LOCATION_KEY,
  bookDir,
  copyBook,
  copyInto,
  freeName,
  importRoot,
  safeName,
  writeInto,
} from './location'

export interface ImportSource {
  uri: string
  /** Display name with extension (decides the format with the first bytes). */
  name: string
  /** The source is our own copy (picker cache, inbox, download) and is moved, not copied. */
  owned?: boolean
  /** The book's id on the sync server it came from. */
  server?: { url: string; id: string }
  /** 系列导入: the series (and its middle level) the user filed the file under. */
  series?: string
  volume?: string
}

export type ImportStatus = 'queued' | 'working' | 'done' | 'duplicate' | 'failed'
export type ImportStage = 'copy' | 'hash' | 'parse' | 'unpack' | 'pages' | 'save'

export interface ImportJob {
  id: string
  name: string
  status: ImportStatus
  stage?: ImportStage
  /** 0..1 within the stage, when it can be measured (comic pages). */
  progress?: number
  error?: { code: ImportErrorCode | 'failed'; detail: string }
  bookId?: string
}

interface ImportState {
  jobs: ImportJob[]
  /** Bumped whenever books were added (the shelf refreshes). */
  version: number
  /** The import dialog was sent to the background ("后台导入" or back). */
  minimized: boolean
  add(sources: ImportSource[]): void
  /** Clears the finished files and closes the dialog. */
  dismiss(): void
  minimize(): void
  restore(): void
}

const sources = new Map<string, ImportSource>()
let running = false

export const isActive = (j: ImportJob) => j.status === 'queued' || j.status === 'working'

export const useImports = create<ImportState>()((set, get) => ({
  jobs: [],
  version: 0,
  minimized: false,
  add(list) {
    const jobs = list.map((s) => {
      const id = newId()
      sources.set(id, s)
      return { id, name: s.name, status: 'queued' as const }
    })
    if (!jobs.length) return
    // A new batch starts a fresh count, unless one is still running.
    const keep = get().jobs.some(isActive) ? get().jobs : []
    set({ jobs: [...keep, ...jobs], minimized: false })
    void run()
  },
  dismiss() {
    set({ jobs: get().jobs.filter(isActive), minimized: false })
  },
  minimize() {
    set({ minimized: true })
  },
  restore() {
    set({ minimized: false })
  },
}))

/** Where a batch stands: counts, and 0..1 across all of its files. */
export function summarize(jobs: ImportJob[]) {
  let added = 0
  let duplicate = 0
  let failed = 0
  let fraction = 0
  for (const j of jobs) {
    if (j.status === 'done') added++
    else if (j.status === 'duplicate') duplicate++
    else if (j.status === 'failed') failed++
    if (!isActive(j)) fraction += 1
    else if (j.status === 'working')
      fraction +=
        j.stage === 'pages'
          ? 0.2 + 0.7 * (j.progress ?? 0)
          : j.stage === 'save'
            ? 0.9
            : j.stage === 'unpack'
              ? 0.15
              : 0.1
  }
  const finished = added + duplicate + failed
  return {
    total: jobs.length,
    finished,
    added,
    duplicate,
    failed,
    busy: finished < jobs.length,
    current: jobs.find((j) => j.status === 'working') ?? null,
    fraction: jobs.length ? fraction / jobs.length : 0,
  }
}

const update = (id: string, patch: Partial<ImportJob>) =>
  useImports.setState((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) }))

async function run(): Promise<void> {
  if (running) return
  running = true
  try {
    for (;;) {
      const job = useImports.getState().jobs.find((j) => j.status === 'queued')
      if (!job) break
      const src = sources.get(job.id)!
      update(job.id, { status: 'working', stage: 'copy' })
      try {
        const res = await importOne(src, (stage, progress) => update(job.id, { stage, progress }))
        update(job.id, { status: res.duplicate ? 'duplicate' : 'done', bookId: res.bookId, stage: undefined })
        // A duplicate can still have changed something (a link to the sync server).
        useImports.setState((s) => ({ version: s.version + 1 }))
      } catch (e) {
        const code = e instanceof BookImportError ? e.code : 'failed'
        const detail = e instanceof Error ? e.message : String(e)
        console.warn(`[import] ${src.name}: ${detail}`)
        update(job.id, { status: 'failed', error: { code, detail }, stage: undefined })
      } finally {
        sources.delete(job.id)
      }
    }
  } finally {
    running = false
  }
}

async function writeBytes(rel: string, bytes: Uint8Array): Promise<void> {
  const f = docFile(rel)
  f.create({ intermediates: true, overwrite: true })
  await f.write(bytes)
}

const extOf = (name: string) => /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]?.toLowerCase() ?? 'bin'

/** The file system path of a file:// URI (for native code). */
const pathOf = (uri: string) => decodeURIComponent(uri.replace(/^file:\/\//, ''))

const ARCHIVE_ERRORS: Record<string, ImportErrorCode> = {
  encrypted: 'encrypted',
  toolarge: 'tooLarge',
  unsupported: 'unsupported',
  damaged: 'damaged',
}

/**
 * Repacks a RAR (CBR) or 7z (CB7) comic as a ZIP in the cache, with the
 * native qingjian-archive module. Without it (a build that lacks the module)
 * the comic is refused as before.
 */
async function repackAsZip(file: File, format: 'cbr' | 'cb7'): Promise<File> {
  if (!QingjianArchive)
    throw new BookImportError(format === 'cbr' ? 'rar' : '7z', `${format} needs the qingjian-archive module`)
  const dir = new Directory(Paths.cache, 'import')
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true })
  const out = new File(dir, `${newId()}.cbz`)
  try {
    await QingjianArchive.toZip(pathOf(file.uri), pathOf(out.uri))
  } catch (e) {
    if (out.exists) out.delete()
    const detail = e instanceof Error ? e.message : String(e)
    throw new BookImportError(ARCHIVE_ERRORS[archiveErrorCode(detail) ?? 'damaged'] ?? 'damaged', detail)
  }
  return out
}

/** A file:// copy we may read and move (content:// URIs from other apps are copied first). */
async function stage(src: ImportSource): Promise<{ file: File; temp: boolean }> {
  if (src.uri.startsWith('file://')) return { file: new File(src.uri), temp: !!src.owned }
  const dir = new Directory(Paths.cache, 'import')
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true })
  const file = new File(dir, `${newId()}.${extOf(src.name)}`)
  await copyAsync({ from: src.uri, to: file.uri })
  return { file, temp: true }
}

export async function importOne(
  src: ImportSource,
  onStage: (stage: ImportStage, progress?: number) => void,
): Promise<{ bookId: string; duplicate: boolean }> {
  const { file, temp } = await stage(src)
  const created: string[] = []
  let repacked: File | null = null
  try {
    onStage('hash')
    const hash = (await file.digest('SHA-256')).toLowerCase()
    const existing = lib().bookByHash(hash)
    if (existing) {
      if (src.server && !existing.serverId)
        lib().updateBook(existing.id, { serverId: src.server.id, serverUrl: src.server.url })
      if (temp) file.delete()
      return { bookId: existing.id, duplicate: true }
    }

    onStage('parse')
    let r = fileReader(file)
    const size = r.size
    let parsed
    try {
      // RAR / 7z comics: repacked as a ZIP first, then read like a CBZ.
      const format = detectFormat(src.name, await r.read(0, Math.min(size, 128)))
      if (format === 'cbr' || format === 'cb7') {
        r.close()
        onStage('unpack')
        repacked = await repackAsZip(file, format)
        r = fileReader(repacked)
        onStage('parse')
        parsed = await parseBook(r.read, r.size, `${src.name.replace(/\.[^./]*$/, '')}.cbz`)
        parsed.meta.format = format
      } else {
        parsed = await parseBook(r.read, size, src.name)
      }
    } catch (e) {
      r.close()
      throw e
    }
    const { meta, comic } = parsed
    const id = newId()
    // A folder the user picked (设置 → 导入位置), or the App's own storage.
    const root = importRoot(lib())
    const series = src.series?.trim() ?? ''
    const place = root ? bookDir(root, series, series ? (src.volume ?? '') : '') : null
    ensureDir(BOOKS_DIR)
    let rel = `${BOOKS_DIR}/${id}.${meta.format === 'cbz' ? 'cbz' : extOf(src.name) === 'bin' ? meta.format : extOf(src.name)}`
    let cover = ''
    let pages: ComicPage[] | undefined

    if (comic) {
      // Pages to image files, one entry at a time.
      const pageDir = place
        ? place.createDirectory(
            freeName(
              safeName(meta.title || src.name.replace(/\.[^.]*$/, '')),
              new Set(place.list().map((e) => e.name)),
            ),
          )
        : null
      const dirRel = pageDir ? pageDir.uri : `${BOOKS_DIR}/${id}`
      if (!pageDir) ensureDir(dirRel)
      created.push(dirRel)
      pages = []
      const sizes: { width: number; height: number }[] = []
      try {
        for (let i = 0; i < comic.entries.length; i++) {
          onStage('pages', i / comic.entries.length)
          const bytes = await readZipEntry(r.read, comic.entries[i]!, 64 << 20)
          const type = sniffImage(bytes)
          const name = `${String(i).padStart(4, '0')}.${imageExtension(type)}`
          let pageFile = `${dirRel}/${name}`
          if (pageDir) pageFile = writeInto(pageDir, name, bytes, type).uri
          else await writeBytes(pageFile, bytes)
          const dim = imageSize(bytes) ?? { width: 0, height: 0 }
          sizes.push(dim)
          pages.push({ index: i, file: pageFile, ...dim, chapter: comic.layout.pages[i]!.chapter })
        }
      } finally {
        r.close()
      }
      if (meta.direction !== 'rtl' && isWebtoon(sizes, 5)) meta.direction = 'ttb'
      cover = pages[comic.coverPage]?.file ?? pages[0]?.file ?? ''
      rel = dirRel
      if (temp) file.delete()
      if (repacked?.exists) repacked.delete()
    } else {
      r.close()
      if (meta.cover) {
        ensureDir(COVERS_DIR)
        cover = `${COVERS_DIR}/${id}.${imageExtension(meta.cover.type)}`
        await writeBytes(cover, meta.cover.bytes)
        created.push(cover)
      }
      onStage('copy')
      if (place) {
        rel = (await copyInto(file, place, safeName(src.name))).uri
        created.push(rel)
        if (temp) file.delete()
      } else {
        const dest = docFile(rel)
        if (temp) await file.move(dest)
        else await file.copy(dest)
        created.push(rel)
      }
    }

    onStage('save')
    const book = lib().addBook(
      {
        id,
        hash,
        format: meta.format,
        type: meta.type,
        title: meta.title,
        authors: meta.authors,
        lang: meta.lang,
        series: src.series?.trim() || meta.series,
        volume: src.series?.trim() ? (src.volume?.trim() ?? '') : '',
        inSeries: !!src.series?.trim(),
        seriesIndex: meta.seriesIndex,
        description: meta.description,
        publisher: meta.publisher,
        subjects: meta.subjects,
        direction: meta.direction,
        pageCount: meta.pageCount,
        size,
        fileName: src.name,
        file: rel,
        cover,
        serverId: src.server?.id ?? null,
        serverUrl: src.server?.url ?? null,
      },
      comic && pages ? { pages, chapters: comic.layout.chapters } : undefined,
    )
    return { bookId: book.id, duplicate: false }
  } catch (e) {
    for (const p of created) removePath(p)
    if (temp && file.exists) file.delete()
    if (repacked?.exists) repacked.delete()
    throw e
  }
}

/** Removes a book and its files. */
export function deleteBookFiles(book: { file: string; cover: string }): void {
  removePath(book.file)
  if (book.cover && !book.cover.startsWith(`${book.file}/`)) removePath(book.cover)
}

/**
 * Imports whatever was placed in the inbox directory (adb pushes test books
 * there; nothing else can write into the App's private storage). Files are
 * moved into the library, so the inbox empties itself.
 */
export function importInbox(): number {
  const dir = docDir(INBOX_DIR)
  if (!dir.exists) return 0
  const files = dir.list().filter((f): f is File => f instanceof File)
  useImports.getState().add(files.map((f) => ({ uri: f.uri, name: f.name, owned: true })))
  return files.length
}

/**
 * Changes the import location (null: back to the App's private storage) and
 * moves every book there: each book is copied, the database pointed at the
 * copy, then the old files removed. A book that fails keeps its old files and
 * is counted in `failed`. Imports wait until the move is done.
 */
export async function moveLibrary(
  to: string | null,
  onProgress?: (done: number, total: number) => void,
): Promise<{ moved: number; failed: number }> {
  while (running) await new Promise((r) => setTimeout(r, 200))
  running = true
  try {
    const db = lib()
    const target = to ? new Directory(to) : null
    if (target && !target.exists) throw new Error('the folder is not there any more')
    db.setSetting(LOCATION_KEY, to)
    const books = db.books()
    let moved = 0
    let failed = 0
    for (const [i, b] of books.entries()) {
      onProgress?.(i, books.length)
      const already = to ? b.file.startsWith(to) : !/^[a-z][a-z0-9+.-]*:\/\//i.test(b.file)
      if (already) continue
      const pages = b.type === 'comic' ? db.comicLayout(b.id).pages : undefined
      try {
        const next = await copyBook({ ...b, pages }, target)
        db.relocateBook(b.id, next)
        removePath(b.file)
        moved++
      } catch (e) {
        console.warn(`[import] could not move ${b.fileName}: ${e instanceof Error ? e.message : String(e)}`)
        failed++
      }
    }
    onProgress?.(books.length, books.length)
    useImports.setState((s) => ({ version: s.version + 1 }))
    return { moved, failed }
  } finally {
    running = false
    void run() // imports queued while moving
  }
}
