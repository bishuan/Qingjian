/**
 * Where imported books are kept (设置 → 书库 → 导入位置).
 *
 * By default a book is copied into the App's private storage (books/<id>…,
 * a path relative to the document directory, see files.ts). The user can pick
 * a folder instead — on the phone or an SD card, through the system folder
 * picker (Storage Access Framework). Books imported then are copied into that
 * folder, laid out as on the server: `<系列>/<分组>/<文件>` for a series, the
 * file at the top otherwise, a comic's pages in a folder of their own. Their
 * library paths are then the files' content:// URIs.
 *
 * Changing the location moves the books already imported (files, comic pages,
 * and a comic's cover, which is one of its pages) and then removes them from
 * the old place; a book that could not be moved stays where it was.
 */
import { Directory, FileMode, Paths, type File } from 'expo-file-system'
import { BOOKS_DIR, docDir, docFile, ensureDir, fileReader, isUri, removePath } from './files'

/** The settings key holding the picked folder's URI (absent: private storage). */
export const LOCATION_KEY = 'import.location'

export interface LocationStore {
  setting(key: string): string | null
  setSetting(key: string, value: string | null): void
}

/** The picked folder, or null for the App's private storage. */
export function importRoot(store: LocationStore): Directory | null {
  const uri = store.setting(LOCATION_KEY)
  return uri ? new Directory(uri) : null
}

/** A readable name for a folder URI (the last path segment, decoded). */
export function locationLabel(uri: string | null): string | null {
  if (!uri) return null
  const tail = decodeURIComponent(uri).replace(/\/+$/, '').split(/[/:]/).filter(Boolean)
  return tail[tail.length - 1] ?? uri
}

/** A file or folder name that is safe on every file system. */
export function safeName(name: string): string {
  const s = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return s.replace(/^\.+/, '').slice(0, 120) || '未命名'
}

/** `name`, or `name (2)`, `name (3)`… — the first one not in `taken`. */
export function freeName(name: string, taken: Set<string>): string {
  if (!taken.has(name)) return name
  const dot = name.lastIndexOf('.')
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  for (let n = 2; ; n++) {
    const next = `${base} (${n})${ext}`
    if (!taken.has(next)) return next
  }
}

const names = (dir: Directory) => new Set(dir.list().map((e) => e.name))

/** The child folder `name` of `parent`, created when it is not there. */
export function childDir(parent: Directory, name: string): Directory {
  const hit = parent.list().find((e): e is Directory => e instanceof Directory && e.name === name)
  return hit ?? parent.createDirectory(name)
}

/** Where a book goes inside the picked folder: `<系列>/<分组>/` or the top. */
export function bookDir(root: Directory, series?: string, volume?: string): Directory {
  let dir = root
  if (series?.trim()) {
    dir = childDir(dir, safeName(series))
    if (volume?.trim()) dir = childDir(dir, safeName(volume))
  }
  return dir
}

const CHUNK = 4 << 20

/** Copies a file's bytes into a new file `name` in `dir` (works for content:// on both ends). */
export async function copyInto(
  src: File,
  dir: Directory,
  name: string,
  mime: string | null = null,
): Promise<File> {
  const dest = dir.createFile(freeName(name, names(dir)), mime)
  const r = fileReader(src)
  const out = dest.open(FileMode.WriteOnly)
  try {
    for (let at = 0; at < r.size; at += CHUNK) out.writeBytes(await r.read(at, CHUNK))
  } catch (e) {
    out.close()
    r.close()
    try {
      dest.delete()
    } catch {
      /* already gone */
    }
    throw e
  } finally {
    r.close()
  }
  out.close()
  return dest
}

/** Writes bytes to a new file `name` in `dir`. */
export function writeInto(dir: Directory, name: string, bytes: Uint8Array, mime: string | null = null): File {
  const dest = dir.createFile(freeName(name, names(dir)), mime)
  const out = dest.open(FileMode.WriteOnly)
  try {
    out.writeBytes(bytes)
  } finally {
    out.close()
  }
  return dest
}

export interface MovableBook {
  id: string
  title: string
  fileName: string
  file: string
  cover: string
  series: string
  volume: string
  inSeries: boolean
  pages?: { index: number; file: string }[]
}

export interface Moved {
  file: string
  cover: string
  pages?: { index: number; file: string }[]
}

const extOf = (name: string) => /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]?.toLowerCase()

/**
 * Copies one book to `to` (null: the private storage) and says where its
 * files now are; the old copy is left for the caller to remove once the
 * database points at the new one.
 */
export async function copyBook(b: MovableBook, to: Directory | null): Promise<Moved> {
  const coverIsPage = !!b.pages?.some((p) => p.file === b.cover)
  if (b.pages) {
    // A comic: its pages, one by one, into a folder of their own.
    let dir: Directory
    let dirPath: string
    if (to) {
      const parent = bookDir(to, b.inSeries ? b.series : '', b.inSeries ? b.volume : '')
      dir = parent.createDirectory(
        freeName(safeName(b.title || b.fileName.replace(/\.[^.]*$/, '')), names(parent)),
      )
      dirPath = dir.uri
    } else {
      dirPath = `${BOOKS_DIR}/${b.id}`
      dir = ensureDir(dirPath)
    }
    const pages: { index: number; file: string }[] = []
    try {
      for (const p of b.pages) {
        const src = docFile(p.file)
        const name = src.name || `${String(p.index).padStart(4, '0')}.jpg`
        const f = await copyInto(src, dir, name)
        pages.push({ index: p.index, file: to ? f.uri : `${dirPath}/${f.name}` })
      }
    } catch (e) {
      removePath(dirPath)
      throw e
    }
    const cover = coverIsPage ? (pages[b.pages.findIndex((p) => p.file === b.cover)]?.file ?? '') : b.cover
    return { file: dirPath, cover, pages }
  }
  const src = docFile(b.file)
  if (to) {
    const dir = bookDir(to, b.inSeries ? b.series : '', b.inSeries ? b.volume : '')
    const f = await copyInto(src, dir, safeName(b.fileName || src.name))
    return { file: f.uri, cover: b.cover }
  }
  ensureDir(BOOKS_DIR)
  const f = await copyInto(src, docDir(BOOKS_DIR), `${b.id}.${extOf(b.fileName) ?? extOf(src.name) ?? 'bin'}`)
  return { file: `${BOOKS_DIR}/${f.name}`, cover: b.cover }
}

/** Is this library path inside the App's private storage? */
export const isPrivate = (path: string): boolean => !isUri(path) || path.startsWith(Paths.document.uri)
