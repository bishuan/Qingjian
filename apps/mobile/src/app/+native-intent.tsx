/**
 * "Open with 青简": a file another app hands over (a content:// or file://
 * URI from the VIEW intent filters in app.config.js) is imported into the
 * local library, and the App shows the shelf instead of routing to the URI.
 */
import { File } from 'expo-file-system'
import { useImports } from '../lib/library/importer'

const fileName = (uri: string): string => {
  try {
    const name = new File(uri).name
    if (name) return name
  } catch {
    /* a provider without a display name */
  }
  return decodeURIComponent(uri.split(/[/?#]/).filter(Boolean).pop() ?? 'book')
}

export function redirectSystemPath({ path }: { path: string; initial: boolean }): string | null {
  try {
    if (/^(content|file):\/\//i.test(path)) {
      useImports.getState().add([{ uri: path, name: fileName(path) }])
      return '/'
    }
  } catch (e) {
    console.warn(`[import] open with: ${e instanceof Error ? e.message : String(e)}`)
    return '/'
  }
  return path
}
