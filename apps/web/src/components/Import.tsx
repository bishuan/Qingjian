import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatBytes } from '../lib/format'
import { useUploadSettings } from '../lib/queries'
import { DEFAULT_EXTENSIONS, DEFAULT_MAX_BYTES, useUploads, type UploadLimits } from '../lib/uploads'
import { Icon } from './Icon'
import s from './Import.module.css'

/** Upload limits from the server, with built-in defaults while loading. */
export function useUploadLimits(): UploadLimits {
  const { data } = useUploadSettings()
  return {
    maxBytes: data?.maxBytes ?? DEFAULT_MAX_BYTES,
    extensions: data?.extensions ?? DEFAULT_EXTENSIONS,
  }
}

/** Returns a function that queues files for upload with the current limits. */
export function useAddFiles(): (files: File[]) => void {
  const limits = useUploadLimits()
  const add = useUploads((u) => u.add)
  const ref = useRef(limits)
  useEffect(() => {
    ref.current = limits
  })
  return useCallback((files: File[]) => add(files, ref.current), [add])
}

/** "导入书籍" button with a hidden multi-file picker. */
export function ImportButton({ variant = 'pri' }: { variant?: 'pri' | 'sec' }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const { extensions } = useUploadLimits()
  const addFiles = useAddFiles()
  return (
    <>
      <button
        type="button"
        className={`wbtn ${variant}`}
        onClick={() => input.current?.click()}
        title={t('shelf.importHint')}
        data-testid="import-button"
      >
        <Icon name="import" size={18} />
        {t('import.title')}
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={extensions.join(',')}
        data-testid="import-input"
        onChange={(e) => {
          const list = Array.from(e.target.files ?? [])
          e.target.value = '' // picking the same file again must fire change
          if (list.length) addFiles(list)
        }}
      />
    </>
  )
}

const hasFiles = (e: DragEvent): boolean =>
  !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')

/**
 * Listens for files dragged anywhere over the window and returns whether a
 * drag is in progress. Counting enter/leave pairs keeps the overlay from
 * flickering while the pointer crosses child elements.
 */
export function useFileDrop(onFiles: (files: File[]) => void): boolean {
  const [over, setOver] = useState(false)
  const cb = useRef(onFiles)
  useEffect(() => {
    cb.current = onFiles
  })
  useEffect(() => {
    let depth = 0
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth++
      setOver(true)
    }
    const dragover = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      e.dataTransfer!.dropEffect = 'copy'
    }
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setOver(false)
    }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setOver(false)
      const list = Array.from(e.dataTransfer!.files)
      if (list.length) cb.current(list)
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragover', dragover)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragover', dragover)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [])
  return over
}

const STACK: [string, string][] = [
  ['#1D4434', '#E4CD94'],
  ['#C08A3E', '#22170C'],
  ['#15223F', '#FFFFFF'],
]

/** Full-screen drop target shown while files are dragged over the shelf. */
export function DropOverlay() {
  const { t } = useTranslation()
  const { maxBytes } = useUploadLimits()
  return (
    <div className={s.drop} data-testid="drop-overlay" aria-hidden="true">
      <div className={s.dropCard}>
        <div className={s.stack}>
          {STACK.map(([bg, fg], i) => (
            <span key={bg} className={s.mini} style={{ background: bg, color: fg, ['--i' as string]: i }} />
          ))}
          <span className={s.arrow}>
            <Icon name="import" size={28} />
          </span>
        </div>
        <h3>{t('import.dropTitle')}</h3>
        <p>{t('import.dropDesc', { formats: t('import.formats') })}</p>
        <small>{t('import.dropLimit', { size: formatBytes(maxBytes) })}</small>
      </div>
    </div>
  )
}
