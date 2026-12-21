import { useQueryClient } from '@tanstack/react-query'
import { Link, Outlet, getRouteApi, useNavigate, useRouterState } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FILTERS, matchFilter, type ShelfFilter } from '../lib/format'
import { useGroupAction, useGroups } from '../lib/groups'
import { useAnnotations, useIdeas } from '../lib/notes'
import { keys, useBooks } from '../lib/queries'
import { useUI } from '../lib/store'
import { configureUploads } from '../lib/uploads'
import { putCover } from '../lib/api'
import { desktop } from '../lib/desktop'
import { coverFromPDFFile } from '@qingjian/reader'
import { Ambient } from './Ambient'
import { Icon } from './Icon'
import { Logo } from './Logo'
import s from './Shell.module.css'
import { SeriesPrompt } from './SeriesPrompt'
import { UploadPanel } from './UploadPanel'
import { UpdateNotice } from './UpdateNotice'

const authApi = getRouteApi('/auth')

/** Web layout: 240 sidebar (groups double as shelf filters) + content. */
export function Shell() {
  const { t } = useTranslation()
  const { me } = authApi.useRouteContext()
  const navigate = useNavigate()
  const { data } = useBooks()
  const loc = useRouterState({ select: (r) => r.location })
  const onShelf = loc.pathname === '/'
  const search = loc.search as { filter?: ShelfFilter; group?: string }
  const filter = (search.filter ?? 'all') as ShelfFilter
  const { data: groupsData } = useGroups()
  const groupAction = useGroupAction()
  const [newGroup, setNewGroup] = useState<string | null>(null)
  const createGroup = () => {
    const name = newGroup?.trim()
    setNewGroup(null)
    if (name)
      groupAction.mutate(
        { op: 'create', name },
        {
          onSuccess: (out) => {
            const g = out.groups.find((x) => x.name === name.split(/\s+/).join(' '))
            if (g) void navigate({ to: '/', search: { group: g.id } })
          },
        },
      )
  }
  const books = data?.books ?? []
  const name = desktop ? t('settings.localUser') : me.user.name
  const qc = useQueryClient()
  const { data: notesData } = useAnnotations()
  const { data: ideasData } = useIdeas()
  const focusIdea = useUI((u) => u.focusIdea)

  // ⌘⇧N: write an idea from anywhere (F-RD-09).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        void navigate({ to: '/ideas' }).then(focusIdea)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate, focusIdea])

  // Every finished upload refreshes the shelf (and the library counts).
  useEffect(() => {
    configureUploads({
      onResult: (r, file) => {
        void qc.invalidateQueries({ queryKey: keys.books })
        void qc.invalidateQueries({ queryKey: keys.libraries })
        void qc.invalidateQueries({ queryKey: keys.uploadSettings })
        // PDFs have no embedded cover the server can read: render page 1 here.
        if (r.book.format === 'pdf' && !r.book.hasCover) {
          void coverFromPDFFile(file)
            .then((blob) => blob && putCover(r.book.id, blob))
            .then(() => qc.invalidateQueries({ queryKey: keys.books }))
            .catch((e: unknown) => console.warn('cover', e))
        }
      },
    })
  }, [qc])

  return (
    <div className={s.app}>
      <Ambient />
      <aside className={s.side}>
        <div className={s.brand}>
          <Logo size={32} />
          <b>{t('app.name')}</b>
        </div>
        <Link
          to="/"
          className={`${s.navItem} ${onShelf ? s.on : ''}`}
          title={t('nav.shelf')}
          aria-label={t('nav.shelf')}
          aria-current={onShelf ? 'page' : undefined}
        >
          <Icon name="books" size={20} />
          <span>{t('nav.shelf')}</span>
          <em>{books.length || ''}</em>
        </Link>
        <Link
          to="/notes"
          className={`${s.navItem} ${loc.pathname === '/notes' ? s.on : ''}`}
          title={t('nav.notes')}
          aria-label={t('nav.notes')}
          aria-current={loc.pathname === '/notes' ? 'page' : undefined}
        >
          <Icon name="note" size={20} />
          <span>{t('nav.notes')}</span>
          <em>{notesData?.annotations.length || ''}</em>
        </Link>
        <Link
          to="/ideas"
          className={`${s.navItem} ${loc.pathname === '/ideas' ? s.on : ''}`}
          title={t('nav.ideas')}
          aria-label={t('nav.ideas')}
          aria-current={loc.pathname === '/ideas' ? 'page' : undefined}
        >
          <Icon name="bulb" size={20} />
          <span>{t('nav.ideas')}</span>
          <em>{ideasData?.ideas.length || ''}</em>
        </Link>
        <div className={s.groupTitle}>{t('nav.groups')}</div>
        {FILTERS.map((f) => (
          <button
            key={f}
            className={`${s.navItem} ${s.group} ${onShelf && !search.group && filter === f ? s.on : ''}`}
            onClick={() => void navigate({ to: '/', search: f === 'all' ? {} : { filter: f } })}
          >
            <span>{t(`filters.${f}`)}</span>
            <em>{books.filter((b) => matchFilter(b, f)).length}</em>
          </button>
        ))}
        <div className={s.groupTitle}>{t('groups.title')}</div>
        {(groupsData?.groups ?? []).map((g) => (
          <button
            key={g.id}
            className={`${s.navItem} ${s.group} ${onShelf && search.group === g.id ? s.on : ''}`}
            onClick={() => void navigate({ to: '/', search: { group: g.id } })}
            data-testid="group-nav"
            title={g.name}
          >
            <span>{g.name}</span>
            <em>{books.filter((b) => g.bookIds.includes(b.id)).length}</em>
          </button>
        ))}
        {newGroup === null ? (
          <button
            className={`${s.navItem} ${s.group}`}
            onClick={() => setNewGroup('')}
            data-testid="group-new"
            title={t('groups.new')}
          >
            {/* A text mark, not an Icon: the collapsed rail hides this row, and
                every .ic in the sidebar must stay laid out there. */}
            <span className={s.plus} aria-hidden="true">
              +
            </span>
            <span>{t('groups.new')}</span>
          </button>
        ) : (
          <input
            className={s.groupInput}
            autoFocus
            maxLength={64}
            value={newGroup}
            placeholder={t('groups.placeholder')}
            aria-label={t('groups.new')}
            data-testid="group-new-input"
            onChange={(e) => setNewGroup(e.target.value)}
            onBlur={createGroup}
            onKeyDown={(e) => {
              if (e.key === 'Enter') createGroup()
              else if (e.key === 'Escape') setNewGroup(null)
            }}
          />
        )}
        <div className={s.foot}>
          <div className={s.avatar}>{name.slice(0, 1).toUpperCase()}</div>
          <span>{name}</span>
          <Link
            to="/settings"
            className={`icon-btn ${loc.pathname === '/settings' ? 'on' : ''}`}
            aria-label={t('nav.settings')}
            title={t('nav.settings')}
          >
            <Icon name="settings" size={20} />
          </Link>
        </div>
      </aside>
      <main className={s.main}>
        <Outlet />
      </main>
      <UploadPanel />
      <SeriesPrompt />
      {desktop ? <UpdateNotice /> : null}
    </div>
  )
}
