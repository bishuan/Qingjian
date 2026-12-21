import { type Book, urls } from '@qingjian/api'
import { compareTitles, sortShelf, type ShelfSort } from '@qingjian/core'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import sparkles from '../assets/icons/ic_sparkles.svg'
import { useCoverTint } from '../components/Ambient'
import { Confirm } from '../components/Confirm'
import { Cover } from '../components/Cover'
import {
  ServerBooks,
  TransferStatus,
  transferFor,
  useSyncBooks,
  useTransferActions,
} from '../components/DesktopBooks'
import { Icon } from '../components/Icon'
import { DropOverlay, ImportButton, useAddFiles, useFileDrop } from '../components/Import'
import { FILTERS, coverColors, greetingKey, matchFilter, percent } from '../lib/format'
import { movedPosition, useGroupAction, useGroups } from '../lib/groups'
import { useBooks, useDeleteBook, useStats } from '../lib/queries'
import { useSettings, useUI } from '../lib/store'
import { useUploads } from '../lib/uploads'
import { desktop } from '../lib/desktop'
import s from './Shelf.module.css'

const authApi = getRouteApi('/auth')
const shelfApi = getRouteApi('/auth/shell/')

export const bookPath = (b: Pick<Book, 'id' | 'type'>) =>
  b.type === 'comic'
    ? ({ to: '/comic/$bookId', params: { bookId: b.id } } as const)
    : ({ to: '/read/$bookId', params: { bookId: b.id } } as const)

function status(b: Book, t: TFunction) {
  if (b.error) return <small className={s.broken}>{t('shelf.broken')}</small>
  if (b.progress?.finished) return <small className={s.done}>{t('shelf.finished')}</small>
  if (b.progress && b.progress.percent > 0)
    return <small>{t('shelf.read', { percent: Math.max(1, percent(b.progress.percent)) })}</small>
  return <small>{t('shelf.notStarted')}</small>
}

export function ShelfPage() {
  const { t } = useTranslation()
  const { me } = authApi.useRouteContext()
  const { filter = 'all', group: groupId, series: seriesName } = shelfApi.useSearch()
  const { data: groupsData } = useGroups()
  const groupList = groupsData?.groups ?? []
  const groupAction = useGroupAction()
  const group = groupList.find((g) => g.id === groupId) ?? null
  const [renaming, setRenaming] = useState<string | null>(null)
  const [deletingGroup, setDeletingGroup] = useState(false)
  const navigate = useNavigate()
  const showToast = useUI((u) => u.showToast)
  const { data, isLoading } = useBooks()
  const { data: stats } = useStats()
  const [q, setQ] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const addFiles = useAddFiles()
  const dragging = useFileDrop(addFiles)
  const fresh = useUploads((u) => u.fresh)
  const clearFresh = useUploads((u) => u.clearFresh)
  const isAdmin = me.user.role === 'admin'
  const [menu, setMenu] = useState<string | null>(null)
  const [removing, setRemoving] = useState<Book | null>(null)
  const del = useDeleteBook()
  // Desktop connection mode: books only here can go up to the sync server.
  const { data: syncBooks } = useSyncBooks()
  const transfer = useTransferActions()

  // Close the book menu on any click outside it.
  useEffect(() => {
    if (!menu) return
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('[data-book-menu]')) setMenu(null)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null)
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', esc)
    }
  }, [menu])

  const confirmRemove = () => {
    if (!removing) return
    del.mutate(removing.id, {
      onSuccess: () => {
        setRemoving(null)
        showToast(t('shelf.removed'))
      },
      onError: (e) => showToast(e.message),
    })
  }

  // ⌘K / Ctrl+K focuses search (F-SH-07)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const books = useMemo(() => data?.books ?? [], [data])
  const shelfSort = useSettings((st) => st.shelfSort)
  const setShelfSort = useSettings((st) => st.setShelfSort)
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const hits = books.filter(
      (b) =>
        (seriesName
          ? b.inSeries && b.series === seriesName
          : groupId
            ? !!group?.bookIds.includes(b.id)
            : matchFilter(b, filter)) &&
        (!needle ||
          b.title.toLowerCase().includes(needle) ||
          b.authors.some((a) => a.toLowerCase().includes(needle))),
    )
    return sortShelf(
      hits.map((b) => ({ ...b, readAt: b.progress?.updatedAt ?? 0 })),
      shelfSort,
    )
  }, [books, filter, q, groupId, group, shelfSort, seriesName])

  // 系列: the books filed in a series share one tile on the shelf (not while
  // searching or in a group); inside a series they are listed by middle level.
  const entries = useMemo((): ShelfEntry[] => {
    if (q.trim() || groupId || seriesName) return shown.map((book) => ({ kind: 'book', book }))
    const out: ShelfEntry[] = []
    const tiles = new Map<string, Book[]>()
    for (const book of shown) {
      if (!book.inSeries) {
        out.push({ kind: 'book', book })
        continue
      }
      let list = tiles.get(book.series)
      if (!list) {
        list = []
        tiles.set(book.series, list)
        out.push({ kind: 'series', name: book.series, books: list })
      }
      list.push(book)
    }
    for (const list of tiles.values()) list.splice(0, list.length, ...sortSeries(list))
    return out
  }, [shown, q, groupId, seriesName])
  const seriesView = useMemo(() => (seriesName ? volumesOf(shown) : null), [seriesName, shown])

  // Bring the newest imported book into view once it is on the shelf, and
  // let its highlight fade after a few seconds.
  const freshIds = Object.keys(fresh)
  const newest = freshIds.sort((a, b) => fresh[b]! - fresh[a]!)[0]
  const newestShown = !!newest && shown.some((b) => b.id === newest)
  useEffect(() => {
    if (!newest || !newestShown) return
    document
      .querySelector(`[data-book-id="${CSS.escape(newest)}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [newest, newestShown])
  useEffect(() => {
    if (!freshIds.length) return
    const timers = freshIds.map((id) =>
      setTimeout(() => clearFresh(id), Math.max(0, fresh[id]! + 6000 - Date.now())),
    )
    return () => timers.forEach(clearTimeout)
  }, [fresh]) // eslint-disable-line react-hooks/exhaustive-deps

  const hero =
    books.find((b) => b.progress && !b.progress.finished && !b.error) ?? books.find((b) => !b.error)
  const open = (b: Book) => void navigate(bookPath(b))

  // Let the continue-reading cover tint the ambient light behind the glass.
  const tint = useCoverTint(
    hero?.hasCover ? urls.cover(hero.id) : null,
    hero ? coverColors(hero.title)[0] : null,
  )
  const setAmbientTint = useUI((u) => u.setAmbientTint)
  useEffect(() => {
    setAmbientTint(tint)
    return () => setAmbientTint(null)
  }, [tint, setAmbientTint])
  const greeting = desktop
    ? t(`greetingLocal.${greetingKey(new Date().getHours())}`)
    : t(`greeting.${greetingKey(new Date().getHours())}`, { name: me.user.name })
  const todayPct = stats ? Math.min(100, Math.round((stats.todayMinutes / stats.goalMinutes) * 100)) : 0

  const bookCell = (b: Book) => (
    <div
      key={b.id}
      className={`${s.cell} ${menu === b.id ? s.menuOpen : ''}`}
      data-book-menu={menu === b.id || undefined}
    >
      <button
        className={`${s.book} ${fresh[b.id] ? s.fresh : ''}`}
        onClick={() => open(b)}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu(b.id)
        }}
        data-testid="book"
        data-book-id={b.id}
        data-fresh={fresh[b.id] ? 'true' : undefined}
        title={b.title}
      >
        <Cover book={b} />
        <p>{b.title}</p>
        {status(b, t)}
      </button>
      {transferFor(syncBooks, 'upload', b.id) ? (
        <TransferStatus t={transferFor(syncBooks, 'upload', b.id)!} />
      ) : null}
      <button
        className={s.more}
        aria-label={t('shelf.more')}
        title={t('shelf.more')}
        aria-haspopup="menu"
        aria-expanded={menu === b.id}
        data-testid="book-more"
        data-book-menu
        onClick={() => setMenu(menu === b.id ? null : b.id)}
      >
        <Icon name="more" size={18} />
      </button>
      {menu === b.id ? (
        <div className={s.menu} role="menu" data-book-menu>
          {b.type !== 'comic' ? (
            <button
              role="menuitem"
              data-testid="book-ai-guide"
              onClick={() => {
                setMenu(null)
                void navigate({
                  to: '/read/$bookId',
                  params: { bookId: b.id },
                  search: { ai: 'guide' },
                })
              }}
            >
              <span className={s.ai} style={{ ['--icon' as string]: `url("${sparkles}")` }} />
              {t('shelf.aiGuide')}
            </button>
          ) : null}
          {groupList.length ? <small className={s.menuTitle}>{t('groups.addTo')}</small> : null}
          {groupList.map((g) => {
            const on = g.bookIds.includes(b.id)
            return (
              <button
                key={g.id}
                role="menuitemcheckbox"
                aria-checked={on}
                data-testid="book-group"
                onClick={() => groupAction.mutate({ op: 'member', id: g.id, bookId: b.id, in: !on })}
              >
                <Icon name={on ? 'check' : 'plus'} size={18} />
                {g.name}
              </button>
            )
          })}
          {syncBooks?.connected &&
          syncBooks.localOnly.includes(b.id) &&
          !['queued', 'running'].includes(transferFor(syncBooks, 'upload', b.id)?.state ?? '') ? (
            <button
              role="menuitem"
              data-testid="book-upload"
              onClick={() => {
                setMenu(null)
                void transfer.upload(b.id)
              }}
            >
              <Icon name="export" size={18} />
              {t('desktop.upload')}
            </button>
          ) : null}
          {/* Every item above is for any reader; deleting a book from the libraries is the admin's. */}
          {isAdmin ? (
            <button
              role="menuitem"
              className={s.danger}
              data-testid="book-remove"
              onClick={() => {
                setMenu(null)
                setRemoving(b)
              }}
            >
              <Icon name="trash" size={18} />
              {t('shelf.remove')}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )

  return (
    <>
      <header className={s.head}>
        <h2>{greeting}</h2>
        <label className={s.search}>
          <Icon name="search" size={18} />
          <input
            ref={searchRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('shelf.search')}
            aria-label={t('shelf.search')}
          />
          <kbd>⌘K</kbd>
        </label>
        <ImportButton />
      </header>
      {dragging ? <DropOverlay /> : null}
      <div className={s.scroll}>
        {hero ? (
          <section className={s.hero} aria-label={t('shelf.continue')}>
            <button onClick={() => open(hero)} style={{ alignSelf: 'flex-start' }} aria-label={hero.title}>
              <Cover book={hero} width={132} />
            </button>
            <div className={s.info}>
              <span className={s.eyebrow}>{t('shelf.continue')}</span>
              <h3>{hero.title}</h3>
              <span className={s.chapter}>
                {[hero.authors.join(' / '), hero.progress?.chapter].filter(Boolean).join(' · ') || '\u00a0'}
              </span>
              <div className={s.prog}>
                <div className="bar">
                  <i style={{ width: `${percent(hero.progress?.percent)}%` }} />
                </div>
                {t('shelf.left', { percent: percent(hero.progress?.percent) })}
              </div>
              <div className={s.acts}>
                <button className="wbtn pri" onClick={() => open(hero)}>
                  <Icon name="open" size={18} />
                  {t('shelf.continue')}
                </button>
                <button
                  className="wbtn sec"
                  onClick={() =>
                    void navigate({
                      to: '/read/$bookId',
                      params: { bookId: hero.id },
                      search: { listen: 1 },
                    })
                  }
                  disabled={hero.type === 'comic' || hero.format === 'pdf'}
                  data-testid="shelf-listen"
                >
                  <Icon name="headphones" size={18} />
                  {t('shelf.listen')}
                </button>
                <button
                  className="wbtn ghost"
                  onClick={() =>
                    void navigate({
                      to: '/read/$bookId',
                      params: { bookId: hero.id },
                      search: { ai: 'guide' },
                    })
                  }
                  disabled={hero.type === 'comic'}
                  data-testid="shelf-ai-guide"
                >
                  <span className={s.ai} style={{ ['--icon' as string]: `url("${sparkles}")` }} />
                  {t('shelf.aiGuide')}
                </button>
              </div>
            </div>
            <div className={s.stat}>
              <div className={s.today}>
                <div className="ring" style={{ ['--p' as string]: todayPct }} aria-hidden="true" />
                <div>
                  <b>
                    {stats?.todayMinutes ?? 0}
                    <span> 分钟</span>
                  </b>
                  <small>{t('shelf.today', { goal: stats?.goalMinutes ?? 45 })}</small>
                </div>
              </div>
              <div>
                <b>
                  {Math.floor((stats?.weekMinutes ?? 0) / 60) > 0 ? (
                    <>
                      {Math.floor((stats?.weekMinutes ?? 0) / 60)}
                      <span> 小时 </span>
                      {(stats?.weekMinutes ?? 0) % 60}
                      <span> 分</span>
                    </>
                  ) : (
                    <>
                      {stats?.weekMinutes ?? 0}
                      <span> 分钟</span>
                    </>
                  )}
                </b>
                <small>{t('shelf.week')}</small>
              </div>
              <div>
                <b>
                  {stats?.streakDays ?? 0}
                  <span> 天</span>
                </b>
                <small>{t('shelf.streak')}</small>
              </div>
            </div>
          </section>
        ) : null}

        <div className={s.filter}>
          {seriesName ? (
            <>
              <button className="chip" onClick={() => void navigate({ to: '/' })} data-testid="series-back">
                {t('series.backToShelf')}
              </button>
              <h3 data-testid="series-title">{seriesName}</h3>
            </>
          ) : group ? (
            renaming !== null ? (
              <input
                className={s.groupName}
                autoFocus
                maxLength={64}
                value={renaming}
                aria-label={t('groups.rename')}
                data-testid="group-rename-input"
                onChange={(e) => setRenaming(e.target.value)}
                onBlur={() => setRenaming(null)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && renaming.trim()) {
                    groupAction.mutate({ op: 'rename', id: group.id, name: renaming })
                    setRenaming(null)
                  } else if (e.key === 'Escape') setRenaming(null)
                }}
              />
            ) : (
              <h3 data-testid="group-title">{group.name}</h3>
            )
          ) : (
            <h3>{filter === 'all' ? t('shelf.allBooks') : t(`filters.${filter}`)}</h3>
          )}
          {seriesName ? null : group ? (
            <>
              <button className="chip" data-testid="group-rename" onClick={() => setRenaming(group.name)}>
                {t('groups.rename')}
              </button>
              {([-1, 1] as const).map((dir) => {
                const i = groupList.findIndex((g) => g.id === group.id)
                const position = movedPosition(groupList, i, dir)
                return (
                  <button
                    key={dir}
                    className="chip"
                    data-testid={dir < 0 ? 'group-up' : 'group-down'}
                    disabled={position === null}
                    onClick={() =>
                      position !== null && groupAction.mutate({ op: 'move', id: group.id, position })
                    }
                  >
                    {t(dir < 0 ? 'groups.moveUp' : 'groups.moveDown')}
                  </button>
                )
              })}
              <button className="chip" data-testid="group-delete" onClick={() => setDeletingGroup(true)}>
                {t('groups.delete')}
              </button>
            </>
          ) : (
            FILTERS.map((f) => (
              <button
                key={f}
                className={`chip ${filter === f ? 'on' : ''}`}
                onClick={() => void navigate({ to: '/', search: f === 'all' ? {} : { filter: f } })}
              >
                {t(`filters.${f}`)}
                <em>{books.filter((b) => matchFilter(b, f)).length}</em>
              </button>
            ))
          )}
          <span className={s.sp} />
          <select
            className={s.sortSelect}
            value={shelfSort}
            onChange={(e) => setShelfSort(e.target.value as ShelfSort)}
            aria-label={t('shelf.sort.label')}
            title={t('shelf.sort.label')}
            data-testid="shelf-sort"
          >
            {(['title', 'recent', 'added'] as const).map((k) => (
              <option key={k} value={k}>
                {t(`shelf.sort.${k}`)}
              </option>
            ))}
          </select>
        </div>

        {isLoading ? (
          <div className={s.grid}>
            {Array.from({ length: 7 }, (_, i) => (
              <div key={i} className={`skeleton ${s.skel}`} />
            ))}
          </div>
        ) : books.length === 0 ? (
          <div className="empty">
            <Icon name="books" size={28} />
            <h3>{t('shelf.emptyTitle')}</h3>
            <p>{t('shelf.emptyDesc')}</p>
            <div className={s.emptyActs}>
              <ImportButton />
              {me.user.role === 'admin' ? (
                <button
                  className="wbtn sec"
                  onClick={() => void navigate({ to: '/settings', search: { tab: 'libraries' } })}
                >
                  <Icon name="books" size={18} />
                  {t('shelf.emptyAction')}
                </button>
              ) : null}
            </div>
          </div>
        ) : shown.length === 0 ? (
          <div className="empty">
            <p>{t('shelf.noMatch')}</p>
          </div>
        ) : (
          <ShelfGrid
            entries={entries}
            seriesView={seriesView}
            bookCell={bookCell}
            onSeries={(name) => void navigate({ to: '/', search: { series: name } })}
          />
        )}
        {!groupId && !q.trim() ? <ServerBooks /> : null}
      </div>
      {deletingGroup && group ? (
        <Confirm
          title={t('groups.deleteTitle', { name: group.name })}
          body={t('groups.deleteBody')}
          action={t('common.delete')}
          busy={groupAction.isPending}
          onConfirm={() =>
            groupAction.mutate(
              { op: 'delete', id: group.id },
              {
                onSuccess: () => {
                  setDeletingGroup(false)
                  void navigate({ to: '/' })
                },
              },
            )
          }
          onCancel={() => setDeletingGroup(false)}
        />
      ) : null}
      {removing ? (
        <Confirm
          title={t('shelf.removeTitle', { title: removing.title })}
          body={removing.uploaded ? t('shelf.removeUploaded') : t('shelf.removeLibrary')}
          action={t('common.delete')}
          busy={del.isPending}
          onConfirm={confirmRemove}
          onCancel={() => setRemoving(null)}
        />
      ) : null}
    </>
  )
}

type ShelfEntry = { kind: 'book'; book: Book } | { kind: 'series'; name: string; books: Book[] }

/** A series' books: by middle level, then title, both in 自然排序. */
function sortSeries(books: Book[]): Book[] {
  return [...books].sort((a, b) => compareTitles(a.volume, b.volume) || compareTitles(a.title, b.title))
}

/** A series' books grouped by middle level (books with none first). */
function volumesOf(books: Book[]): { volume: string; books: Book[] }[] {
  const m = new Map<string, Book[]>()
  for (const b of sortSeries(books)) {
    const list = m.get(b.volume) ?? []
    list.push(b)
    m.set(b.volume, list)
  }
  return [...m].map(([volume, list]) => ({ volume, books: list }))
}

/** The shelf grid: books and series tiles, or one series by middle level. */
function ShelfGrid({
  entries,
  seriesView,
  bookCell,
  onSeries,
}: {
  entries: ShelfEntry[]
  seriesView: { volume: string; books: Book[] }[] | null
  bookCell: (b: Book) => React.ReactNode
  onSeries: (name: string) => void
}) {
  const { t } = useTranslation()
  if (seriesView)
    return (
      <>
        {seriesView.map((sec) => (
          <section
            key={sec.volume}
            className={s.volume}
            data-testid="series-section"
            data-volume={sec.volume}
          >
            <h4>
              {sec.volume || t('series.noVolume')}
              <em>{sec.books.length}</em>
            </h4>
            <div className={s.grid}>{sec.books.map((b) => bookCell(b))}</div>
          </section>
        ))}
      </>
    )
  return (
    <div className={s.grid}>
      {entries.map((e) =>
        e.kind === 'book' ? (
          bookCell(e.book)
        ) : (
          <div key={`series:${e.name}`} className={s.cell}>
            <button
              className={`${s.book} ${s.seriesTile}`}
              onClick={() => onSeries(e.name)}
              data-testid="series"
              data-series={e.name}
              title={e.name}
            >
              <span className={s.seriesStack}>
                <Cover book={e.books[0]!} />
              </span>
              <p>{e.name}</p>
              <small>{t('series.count', { count: e.books.length })}</small>
            </button>
          </div>
        ),
      )}
    </div>
  )
}
