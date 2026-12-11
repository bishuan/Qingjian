/**
 * CBR / CB7 on the phone (Android, android/src/main/java/…/archive): a RAR
 * or 7z comic is repacked as a ZIP by the server's own pure-Go archive code
 * (server/pkg/comicarchive, bound with gomobile; go/), then imported like a
 * CBZ. Null where the module is not linked (unit tests, other platforms).
 */
import { requireOptionalNativeModule } from 'expo'

interface QingjianArchiveModule {
  /**
   * Writes every file of the RAR / 7z archive at src (a file path, not a URI)
   * into a new ZIP at dst; resolves with the number of files. Rejects with a
   * message containing "encrypted:", "toolarge:", "unsupported:" or "damaged:".
   */
  toZip(src: string, dst: string): Promise<number>
}

export const QingjianArchive = requireOptionalNativeModule<QingjianArchiveModule>('QingjianArchive')

export type ArchiveErrorCode = 'encrypted' | 'toolarge' | 'unsupported' | 'damaged'

/** The code at the start of the Go error inside a rejection message, if any. */
export function archiveErrorCode(message: string): ArchiveErrorCode | null {
  const m = /\b(encrypted|toolarge|unsupported|damaged):/.exec(message)
  return m ? (m[1] as ArchiveErrorCode) : null
}
