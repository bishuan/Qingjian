/**
 * One entry point for reading a book file's metadata on the device: picks
 * the parser from the name and the first bytes. Comics also get their page
 * plan; TXT and PDF books only get what the file name says (their text is
 * decoded / rendered by the reading page, which reports a PDF cover later).
 */
import type { BookFormat } from '@qingjian/api'
import { planComic, type ComicPlan } from './comic'
import { detectFormat, guessLang, isComicFormat, titleAuthorFromName, titleFromFilename } from './detect'
import { parseEPUB } from './epub'
import { parseFB2 } from './fb2'
import { emptyMeta, finishMeta, type BookMeta } from './meta'
import { parseMOBI } from './mobi'
import { readZipDirectory, type ReadAt } from './zip'

/** Why an import was refused; the App turns the code into a message. */
export type ImportErrorCode =
  'unsupported' | 'document' | 'rar' | '7z' | 'encrypted' | 'damaged' | 'empty' | 'tooLarge'

/** Office documents: ZIPs (or older binaries) that are not books, whatever their pictures. */
const DOCUMENT_EXT = /\.(docx?|xlsx?|pptx?|odt|ods|odp|rtf|wps|et|dps|pages|numbers|key)$/i

/** An OOXML (Word / Excel / PowerPoint) or OpenDocument archive. */
const isDocumentZip = (entries: { name: string }[]) =>
  entries.some((e) => e.name === '[Content_Types].xml' || /^(word|xl|ppt)\//.test(e.name)) ||
  (entries.some((e) => e.name === 'mimetype') && entries.some((e) => e.name === 'content.xml'))

export class BookImportError extends Error {
  constructor(
    readonly code: ImportErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'BookImportError'
  }
}

export interface ParsedBook {
  meta: BookMeta
  /** Set for comics: what to extract. */
  comic?: ComicPlan
}

/** Largest FB2 read whole (they are XML with embedded images). */
const MAX_FB2 = 64 << 20

export async function parseBook(read: ReadAt, size: number, fileName: string): Promise<ParsedBook> {
  if (size === 0) throw new BookImportError('empty', 'empty file')
  if (DOCUMENT_EXT.test(fileName)) throw new BookImportError('document', `office document: ${fileName}`)
  const head = await read(0, Math.min(size, 128))
  let format: BookFormat | null = detectFormat(fileName, head)
  let zip = null
  // A ZIP with no telling name: an EPUB, a comic, or something else entirely.
  const guessed = !format && head[0] === 0x50 && head[1] === 0x4b
  if (guessed) {
    zip = await readZipDirectory(read, size).catch(() => null)
    if (zip && isDocumentZip(zip)) throw new BookImportError('document', `office document: ${fileName}`)
    format = zip?.some((e) => e.name === 'META-INF/container.xml') ? 'epub' : 'cbz'
  }
  if (!format) throw new BookImportError('unsupported', `unsupported file: ${fileName}`)
  // RAR / 7z are repacked as ZIP before they get here (the Android app's
  // qingjian-archive module); without that step they cannot be read.
  if (format === 'cbr') throw new BookImportError('rar', 'RAR comics must be repacked as ZIP first')
  if (format === 'cb7') throw new BookImportError('7z', '7z comics must be repacked as ZIP first')
  try {
    switch (format) {
      case 'epub':
        return { meta: finishMeta(await parseEPUB(read, size, zip ?? undefined), fileName) }
      case 'mobi':
      case 'azw3':
        return { meta: finishMeta(await parseMOBI(read, size, format), fileName) }
      case 'fb2': {
        if (size > MAX_FB2) throw new BookImportError('tooLarge', 'FB2 file too large')
        return { meta: finishMeta(parseFB2(await read(0, size)), fileName) }
      }
      case 'txt': {
        const m = emptyMeta('txt')
        const named = titleAuthorFromName(titleFromFilename(fileName))
        m.title = named.title
        m.authors = named.authors
        // Only UTF-8 can be read here; GBK texts are recognised by the reading page.
        m.lang = guessLang(new TextDecoderLite().decode(await read(0, Math.min(size, 16384))))
        return { meta: finishMeta(m, fileName) }
      }
      case 'pdf':
        return { meta: finishMeta(emptyMeta('pdf'), fileName) }
      default: {
        if (!isComicFormat(format)) throw new BookImportError('unsupported', `unsupported file: ${fileName}`)
        const entries = zip ?? (await readZipDirectory(read, size))
        if (isDocumentZip(entries)) throw new BookImportError('document', `office document: ${fileName}`)
        const plan = await planComic(read, entries).catch((e: unknown) => {
          // A ZIP that was only guessed to be a comic and holds no pictures is not a book.
          if (guessed) throw new BookImportError('unsupported', `not a book: ${fileName}`)
          throw e
        })
        finishMeta(plan.meta, fileName)
        return { meta: plan.meta, comic: plan }
      }
    }
  } catch (e) {
    if (e instanceof BookImportError) throw e
    throw new BookImportError('damaged', e instanceof Error ? e.message : String(e))
  }
}

/** UTF-8 only, never throws (a GBK text guesses no language here). */
class TextDecoderLite {
  decode(b: Uint8Array): string {
    let s = ''
    for (let i = 0; i < b.length; i++) {
      const c = b[i]!
      if (c < 0x80) s += String.fromCharCode(c)
      else if (c >= 0xe0 && c < 0xf0 && i + 2 < b.length)
        s += String.fromCharCode(((c & 15) << 12) | ((b[++i]! & 63) << 6) | (b[++i]! & 63))
    }
    return s
  }
}
