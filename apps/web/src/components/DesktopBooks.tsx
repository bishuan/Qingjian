/**
 * Book files in the desktop's connection mode: the books only on the sync
 * server (下载到本机), the books only here (上传到服务器) and the files on
 * their way. Matched by content hash on the desktop side, so a book is never
 * duplicated; once both sides have it, its progress and notes sync.
 */
import type { Book } from '@qingjian/api'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  desktop,
  getSyncBooks,
  startDownload,
  startUpload,
  transferPercent,
  type ServerBook,
  type SyncBooks,
  type Transfer,
} from '../lib/desktop'
import { keys } from '../lib/queries'
import { useUI } from '../lib/store'
import s from '../routes/Shelf.module.css'
import { Cover } from './Cover'

export const syncBooksKey = ['desktop', 'books'] as const

const moving = (t: Transfer) => t.state === 'queued' || t.state === 'running'

/** Which books are where; polls quickly while files move. Disabled outside the desktop app. */
export function useSyncBooks() {
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: syncBooksKey,
    queryFn: getSyncBooks,
    enabled: !!desktop,
    refetchInterval: (query) => (query.state.data?.transfers.some(moving) ? 700 : 15_000),
  })
  // A finished transfer changes the shelf: show the downloaded book.
  const finished = (q.data?.transfers ?? []).filter((t) => t.state === 'done').length
  const seen = useRef(finished)
  useEffect(() => {
    if (finished > seen.current) void qc.invalidateQueries({ queryKey: keys.books })
    seen.current = finished
  }, [finished, qc])
  return q
}

export function useTransferActions() {
  const qc = useQueryClient()
  const showToast = useUI((u) => u.showToast)
  const run = async (f: () => Promise<Transfer>) => {
    try {
      const t = await f()
      qc.setQueryData<SyncBooks>(syncBooksKey, (v) =>
        v
          ? {
              ...v,
              transfers: [t, ...v.transfers.filter((x) => !(x.id === t.id && x.direction === t.direction))],
            }
          : v,
      )
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err))
    }
    void qc.invalidateQueries({ queryKey: syncBooksKey })
  }
  return {
    download: (id: string) => run(() => startDownload(id)),
    upload: (id: string) => run(() => startUpload(id)),
  }
}

export function transferFor(v: SyncBooks | undefined, direction: Transfer['direction'], id: string) {
  return v?.transfers.find((t) => t.direction === direction && t.id === id)
}

/** One line of status for a transfer: waiting, n %, done or the error. */
export function transferLabel(t: Transfer, tr: TFunction): string {
  const up = t.direction === 'upload'
  switch (t.state) {
    case 'queued':
      return tr('desktop.queued')
    case 'running':
      return tr(up ? 'desktop.uploading' : 'desktop.downloading', { pct: transferPercent(t) })
    case 'done':
      return tr(up ? 'desktop.uploaded' : 'desktop.downloaded')
    case 'failed':
      return tr('desktop.transferFailed', { detail: t.error ?? '' })
  }
}

export function TransferStatus({ t }: { t: Transfer }) {
  const { t: tr } = useTranslation()
  return (
    <div className={s.transfer} data-testid="transfer" data-state={t.state} data-direction={t.direction}>
      {moving(t) ? (
        <div
          className={s.transferBar}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={transferPercent(t)}
        >
          <i style={{ width: `${transferPercent(t)}%` }} />
        </div>
      ) : null}
      <small className={t.state === 'failed' ? s.broken : t.state === 'done' ? s.done : undefined}>
        {transferLabel(t, tr)}
      </small>
    </div>
  )
}

const asBook = (b: ServerBook) =>
  ({
    id: b.id,
    title: b.title,
    authors: b.authors ?? [],
    type: b.type,
    format: b.format,
    hasCover: false,
    series: '',
    lang: '',
    direction: 'ltr',
    pageCount: 0,
    addedAt: 0,
    uploaded: false,
    hash: b.hash,
  }) as Book

/** 服务器上的书: the books only on the sync server, each with 下载到本机. */
export function ServerBooks() {
  const { t } = useTranslation()
  const { data } = useSyncBooks()
  const { download } = useTransferActions()
  if (!data?.connected) return null
  const books = data.remote
  if (!books.length && !data.error) return null
  return (
    <section className={s.serverBooks} data-testid="server-books">
      <div className={s.filter}>
        <h3>{t('desktop.serverBooks')}</h3>
        <span className={s.sp} />
      </div>
      <p className={s.serverDesc}>
        {data.error ? t('desktop.serverBooksError', { detail: data.error }) : t('desktop.serverBooksDesc')}
      </p>
      <div className={s.grid}>
        {books.map((b) => {
          const tr = transferFor(data, 'download', b.id)
          return (
            <div key={b.id} className={s.cell} data-testid="server-book" data-server-book-id={b.id}>
              <div className={s.book}>
                <Cover book={asBook(b)} />
                <p title={b.title}>{b.title}</p>
              </div>
              {tr ? <TransferStatus t={tr} /> : null}
              {!tr || tr.state === 'failed' ? (
                <button
                  className="wbtn sec"
                  style={{ marginTop: 6, height: 30, fontSize: 13 }}
                  onClick={() => void download(b.id)}
                  data-testid="server-book-download"
                >
                  {tr?.state === 'failed' ? t('desktop.retry') : t('desktop.download')}
                </button>
              ) : null}
            </div>
          )
        })}
      </div>
    </section>
  )
}
