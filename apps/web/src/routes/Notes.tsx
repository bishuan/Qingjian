import type { Annotation } from '@qingjian/api'
import { NOTE_FILTERS, groupByBook, matchNote, noteCounts, type NoteFilter } from '@qingjian/core'
import { useNavigate } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Confirm } from '../components/Confirm'
import { Icon } from '../components/Icon'
import { NoteCard } from '../components/notes/NoteCard'
import { NoteEditor } from '../components/notes/NoteEditor'
import { errorMessage } from '../lib/api'
import { downloadMarkdown, useAnnotations, useDeleteAnnotation, useUpdateAnnotation } from '../lib/notes'
import { useUI } from '../lib/store'
import s from './Notes.module.css'

/** 笔记 (PRD §4.6): every highlight, thought and AI note, by book and chapter. */
export function NotesPage() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const showToast = useUI((u) => u.showToast)
  const { data, isLoading } = useAnnotations()
  const del = useDeleteAnnotation()
  const update = useUpdateAnnotation()
  const [filter, setFilter] = useState<NoteFilter>('all')
  const [book, setBook] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [removing, setRemoving] = useState<Annotation | null>(null)
  const [editing, setEditing] = useState<Annotation | null>(null)

  const all = useMemo(() => data?.annotations ?? [], [data])
  const books = useMemo(() => groupByBook(all), [all])
  const inBook = useMemo(() => (book ? all.filter((a) => a.bookId === book) : all), [all, book])
  const counts = noteCounts(inBook)
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return inBook.filter(
      (a) =>
        matchNote(a, filter) &&
        (!needle ||
          [a.quote, a.body, a.chapter, a.bookTitle, ...a.tags].some((x) => x.toLowerCase().includes(needle))),
    )
  }, [inBook, filter, q])
  const groups = useMemo(() => groupByBook(shown), [shown])
  const selected = books.find((b) => b.bookId === book)

  const open = (a: Annotation) =>
    void navigate({ to: '/read/$bookId', params: { bookId: a.bookId }, search: { at: a.locator } })
  const exportMd = () =>
    downloadMarkdown('annotations', {
      bookId: book ?? undefined,
      lang: i18n.language === 'en' ? 'en' : 'zh-CN',
    })
      .then(() => showToast(t('notes.exported')))
      .catch((e: unknown) => showToast(errorMessage(e)))

  return (
    <>
      <div className={s.head}>
        <h2>{t('notes.title')}</h2>
        <label className={s.search}>
          <Icon name="search" size={18} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('notes.search')}
            aria-label={t('notes.search')}
          />
        </label>
        <div className={`segc ${s.filters}`} role="tablist" aria-label={t('notes.title')}>
          {NOTE_FILTERS.map((f) => (
            <button
              key={f}
              role="tab"
              aria-selected={filter === f}
              className={filter === f ? 'on' : ''}
              onClick={() => setFilter(f)}
              data-testid={`notes-filter-${f}`}
            >
              {t(`notes.filters.${f}`)}
              <em className={s.n}>{counts[f]}</em>
            </button>
          ))}
        </div>
        <button
          className="wbtn sec"
          onClick={() => void exportMd()}
          disabled={!inBook.length}
          title={t(book ? 'notes.exportBook' : 'notes.exportAll')}
          data-testid="notes-export"
        >
          <Icon name="export" size={18} />
          {t('notes.export')}
        </button>
      </div>

      {!isLoading && !all.length ? (
        <div className="empty" data-testid="notes-empty">
          <Icon name="note" size={28} />
          <h3>{t('notes.emptyTitle')}</h3>
          <p>{t('notes.emptyDesc')}</p>
        </div>
      ) : (
        <div className={s.body}>
          <nav className={s.books} aria-label={t('notes.allBooks')}>
            <button className={`${s.bookItem} ${!book ? s.on : ''}`} onClick={() => setBook(null)}>
              <span>{t('notes.allBooks')}</span>
              <em>{all.length}</em>
            </button>
            {books.map((b) => (
              <button
                key={b.bookId}
                className={`${s.bookItem} ${book === b.bookId ? s.on : ''}`}
                onClick={() => setBook(b.bookId)}
                title={b.title}
                data-testid="notes-book"
              >
                <span>{b.title}</span>
                <em>{b.count}</em>
              </button>
            ))}
          </nav>
          <div className={s.list} data-testid="notes-list">
            {!shown.length && !isLoading ? <div className={s.none}>{t('notes.emptyFilter')}</div> : null}
            {groups.map((g) => (
              <section key={g.bookId} className={s.bookGroup}>
                {!selected ? <h3 className={s.bookTitle}>{g.title}</h3> : null}
                {g.chapters.map((c, i) => (
                  <div key={`${c.chapter}-${i}`} className={s.chapter}>
                    <div className={s.chapterTitle}>{c.chapter || t('notes.noChapter')}</div>
                    {c.items.map((a) => (
                      <NoteCard
                        key={a.id}
                        note={a}
                        onOpen={() => open(a)}
                        onEdit={a.kind === 'ai' ? undefined : () => setEditing(a)}
                        onDelete={() => setRemoving(a)}
                      />
                    ))}
                  </div>
                ))}
              </section>
            ))}
          </div>
        </div>
      )}

      {editing ? (
        <div className={s.mask} onMouseDown={(e) => e.target === e.currentTarget && setEditing(null)}>
          <div className={`pop ${s.dialog}`} role="dialog" aria-label={t('notes.editTitle')}>
            <NoteEditor
              quote={editing.quote}
              initialBody={editing.body}
              initialTags={editing.tags}
              editing
              onCancel={() => setEditing(null)}
              onSave={(body, tags) => {
                update.mutate(
                  { id: editing.id, body, tags },
                  {
                    onSuccess: () => showToast(t('notes.saved')),
                    onError: (e) => showToast(errorMessage(e)),
                  },
                )
                setEditing(null)
              }}
            />
          </div>
        </div>
      ) : null}
      {removing ? (
        <Confirm
          title={t('notes.deleteConfirm')}
          body={removing.quote.length > 120 ? `${removing.quote.slice(0, 120)}…` : removing.quote}
          action={t('notes.delete')}
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            del.mutate(removing.id, {
              onSuccess: () => showToast(t('notes.deleted')),
              onError: (e) => showToast(errorMessage(e)),
            })
            setRemoving(null)
          }}
        />
      ) : null}
    </>
  )
}
