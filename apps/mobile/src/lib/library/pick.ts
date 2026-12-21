/** Choosing books on the phone: the system document picker, or a whole folder. */
import { formatOf } from '@qingjian/core/formats'
import * as DocumentPicker from 'expo-document-picker'
import { Directory, File } from 'expo-file-system'
import type { ImportSource } from './importer'
import { useSeriesAsk } from './seriesAsk'

/** Opens the system picker (several files at once) and imports what was chosen. */
export async function pickFiles(): Promise<number> {
  // Android filters by MIME type, and MOBI / AZW3 / FB2 / CBZ files often have
  // none: offer every file and let the importer say what it cannot read.
  const res = await DocumentPicker.getDocumentAsync({
    type: '*/*',
    multiple: true,
    copyToCacheDirectory: true,
  })
  if (res.canceled) return 0
  const list: ImportSource[] = res.assets.map((a) => ({ uri: a.uri, name: a.name, owned: true }))
  useSeriesAsk.getState().ask(list) // 是否是系列书籍？ then import
  return list.length
}

/** Lists book files in a folder (and its sub-folders, three levels deep). */
export function booksIn(dir: Directory, depth = 3): ImportSource[] {
  const out: ImportSource[] = []
  for (const entry of dir.list()) {
    if (entry instanceof File) {
      if (formatOf(entry.name)) out.push({ uri: entry.uri, name: entry.name })
    } else if (depth > 1) {
      out.push(...booksIn(entry, depth - 1))
    }
  }
  return out
}

/** Asks for a folder (Storage Access Framework) and imports every book in it; null when cancelled. */
export async function pickFolder(): Promise<number | null> {
  let dir: Directory
  try {
    dir = await Directory.pickDirectoryAsync()
  } catch {
    return null // cancelled
  }
  const list = booksIn(dir)
  useSeriesAsk.getState().ask(list)
  return list.length
}
