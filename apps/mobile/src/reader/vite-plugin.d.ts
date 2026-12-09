declare module '@qingjian/reader/vite' {
  import type { Plugin } from 'vite'
  export const FOLIATE_DIR: string
  export const FOLIATE_PATCHES: Record<string, [string, string][]>
  export function patchFoliate(rel: string, source: string): string
  export function foliate(opts?: { base?: string; copy?: boolean }): Plugin
}
