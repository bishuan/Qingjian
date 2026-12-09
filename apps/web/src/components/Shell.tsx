import { useQueryClient } from '@tanstack/react-query'
import { Link, Outlet, getRouteApi, useNavigate, useRouterState } from '@tanstack/react-router'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { FILTERS, matchFilter, type ShelfFilter } from '../lib/format'
import { keys, useBooks } from '../lib/queries'
import { configureUploads } from '../lib/uploads'
import { putCover } from '../lib/api'
import { coverFromPDFFile } from '@qingjian/reader'
import { Ambient } from './Ambient'
import { Icon } from './Icon'
import { Logo } from './Logo'
import s from './Shell.module.css'
import { UploadPanel } from './UploadPanel'

const authApi = getRouteApi('/auth')

/** Web layout: 240 sidebar (groups double as shelf filters) + content. */
export function Shell() {
  const { t } = useTranslation()
  const { me } = authApi.useRouteContext()
  const navigate = useNavigate()
  const { data } = useBooks()
  const loc = useRouterState({ select: (r) => r.location })
  const onShelf = loc.pathname === '/'
  const filter = ((loc.search as { filter?: ShelfFilter }).filter ?? 'all') as ShelfFilter
  const books = data?.books ?? []
  const name = me.user.name
  const qc = useQueryClient()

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
        <button className={s.navItem} disabled title={`${t('nav.notes')} · ${t('nav.soon')}`}>
          <Icon name="note" size={20} />
          <span>{t('nav.notes')}</span>
          <em>{t('nav.soon')}</em>
        </button>
        <button className={s.navItem} disabled title={`${t('nav.ideas')} · ${t('nav.soon')}`}>
          <Icon name="bulb" size={20} />
          <span>{t('nav.ideas')}</span>
          <em>{t('nav.soon')}</em>
        </button>
        <div className={s.groupTitle}>{t('nav.groups')}</div>
        {FILTERS.map((f) => (
          <button
            key={f}
            className={`${s.navItem} ${s.group} ${onShelf && filter === f ? s.on : ''}`}
            onClick={() => void navigate({ to: '/', search: f === 'all' ? {} : { filter: f } })}
          >
            <span>{t(`filters.${f}`)}</span>
            <em>{books.filter((b) => matchFilter(b, f)).length}</em>
          </button>
        ))}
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
    </div>
  )
}
