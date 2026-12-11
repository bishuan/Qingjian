/**
 * Where the library keeps its files: everything lives in the App's private
 * document directory, under paths stored relative to it in the database.
 *
 *   books/<id>.<ext>      book files (EPUB, TXT, PDF, MOBI, AZW3, FB2)
 *   books/<id>/NNNN.<ext> comic pages, extracted on import
 *   covers/<id>.<ext>     covers taken from the book
 *   inbox/                files placed here are imported on start (see importer)
 */
import { Directory, File, Paths } from 'expo-file-system'
import type { ReadAt } from '@qingjian/core/formats'

export const BOOKS_DIR = 'books'
export const COVERS_DIR = 'covers'
export const INBOX_DIR = 'inbox'

/** A file under the document directory. */
export const docFile = (rel: string): File => new File(Paths.document, rel)
export const docDir = (rel: string): Directory => new Directory(Paths.document, rel)
/** file:// URI of a library path (for expo-image and the reading page). */
export const docUri = (rel: string): string => docFile(rel).uri

export function ensureDir(rel: string): Directory {
  const d = docDir(rel)
  if (!d.exists) d.create({ intermediates: true, idempotent: true })
  return d
}

/** Deletes a library path (file or directory); missing paths are fine. */
export function removePath(rel: string): void {
  if (!rel) return
  try {
    const d = docDir(rel)
    if (d.exists) {
      d.delete()
      return
    }
  } catch {
    /* not a directory */
  }
  try {
    const f = docFile(rel)
    if (f.exists) f.delete()
  } catch {
    /* already gone */
  }
}

/**
 * Random access to a file through one handle (reads are queued: a handle
 * has a single position). close() may be called more than once.
 */
export function fileReader(file: File): { read: ReadAt; size: number; close(): void } {
  const handle = file.open()
  const size = handle.size ?? file.size
  let queue: Promise<unknown> = Promise.resolve()
  const read: ReadAt = (offset, length) => {
    const p = queue.then(async () => {
      const n = Math.max(0, Math.min(length, size - offset))
      if (n === 0) return new Uint8Array(0)
      handle.offset = offset
      return handle.readBytes(n)
    })
    queue = p.catch(() => undefined)
    return p
  }
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    handle.close()
  }
  return { read, size, close }
}
