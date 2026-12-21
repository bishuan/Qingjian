import type { QueryClient } from '@tanstack/react-query'
import {
  Outlet,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  redirect,
} from '@tanstack/react-router'
import { Shell } from './components/Shell'
import { Splash } from './components/Splash'
import { Toast } from './components/Toast'
import { isUnauthorized, setUnauthorizedHandler } from './lib/api'
import { FILTERS, type ShelfFilter } from './lib/format'
import { keys, meQuery, setupQuery } from './lib/queries'
import { usePrefsSync } from './lib/prefsSync'
import { useSyncEvents } from './lib/syncEvents'
import { ComicPage } from './routes/Comic'
import { LoginPage, SetupPage } from './routes/Auth'
import { IdeasPage } from './routes/Ideas'
import { NotesPage } from './routes/Notes'
import { ReaderPage } from './routes/Reader'
import { SettingsPage, type SettingsTab } from './routes/Settings'
import { ShelfPage } from './routes/Shelf'

interface Ctx {
  queryClient: QueryClient
}

const rootRoute = createRootRouteWithContext<Ctx>()({
  component: () => (
    <>
      <Outlet />
      <Toast />
    </>
  ),
})

/** Public pages: first-run setup and sign-in. */
const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/setup',
  beforeLoad: async ({ context }) => {
    const s = await context.queryClient.fetchQuery(setupQuery)
    if (!s.needsSetup) throw redirect({ to: '/login' })
  },
  component: SetupPage,
})

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: (s: Record<string, unknown>): { next?: string } =>
    typeof s.next === 'string' && s.next.startsWith('/') ? { next: s.next } : {},
  beforeLoad: async ({ context }) => {
    const s = await context.queryClient.fetchQuery(setupQuery)
    if (s.needsSetup) throw redirect({ to: '/setup' })
  },
  component: LoginPage,
})

/** Everything else requires a session. */
const authRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'auth',
  beforeLoad: async ({ context, location }) => {
    try {
      const me = await context.queryClient.ensureQueryData(meQuery)
      return { me }
    } catch (e) {
      if (!isUnauthorized(e)) throw e
      context.queryClient.removeQueries({ queryKey: keys.me })
      const s = await context.queryClient.fetchQuery({ ...setupQuery, staleTime: 0 })
      if (s.needsSetup) throw redirect({ to: '/setup' })
      throw redirect({ to: '/login', search: { next: location.href } })
    }
  },
  component: SignedIn,
})

/** Every signed-in page: the splash, and live updates from other devices. */
function SignedIn() {
  useSyncEvents()
  usePrefsSync()
  return (
    <>
      <Splash />
      <Outlet />
    </>
  )
}

const shellRoute = createRoute({ getParentRoute: () => authRoute, id: 'shell', component: Shell })

const shelfRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/',
  validateSearch: (s: Record<string, unknown>): { filter?: ShelfFilter; group?: string; series?: string } =>
    typeof s.series === 'string' && s.series
      ? { series: s.series }
      : typeof s.group === 'string' && s.group
        ? { group: s.group }
        : FILTERS.includes(s.filter as ShelfFilter) && s.filter !== 'all'
          ? { filter: s.filter as ShelfFilter }
          : {},
  component: ShelfPage,
})

const notesRoute = createRoute({ getParentRoute: () => shellRoute, path: '/notes', component: NotesPage })
const ideasRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/ideas',
  // ?idea=<id>: that idea opened over the list; &edit=1 opens it editing.
  validateSearch: (s: Record<string, unknown>): { idea?: string; edit?: 1 } =>
    typeof s.idea === 'string' && s.idea
      ? { idea: s.idea, ...(s.edit === 1 || s.edit === '1' || s.edit === true ? { edit: 1 as const } : {}) }
      : {},
  component: IdeasPage,
})

const TABS: SettingsTab[] = ['libraries', 'appearance', 'comic', 'ai', 'tts', 'sync', 'desktop', 'account']
const settingsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/settings',
  validateSearch: (s: Record<string, unknown>): { tab?: SettingsTab } =>
    TABS.includes(s.tab as SettingsTab) ? { tab: s.tab as SettingsTab } : {},
  component: SettingsPage,
})

const readRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/read/$bookId',
  // ?at=<CFI>: open at a note's passage and flash it (F-NT-04).
  // ?ai=guide: 让 AI 带读本章 from the shelf's continue card (F-AI-01).
  // ?listen=1: 听书 from the shelf's continue card (F-TT-01).
  validateSearch: (s: Record<string, unknown>): { at?: string; ai?: 'guide'; listen?: 1 } => ({
    ...(typeof s.at === 'string' && s.at ? { at: s.at } : {}),
    ...(s.ai === 'guide' ? { ai: 'guide' as const } : {}),
    ...(s.listen === 1 || s.listen === '1' || s.listen === true ? { listen: 1 as const } : {}),
  }),
  component: ReaderPage,
})
const comicRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/comic/$bookId',
  component: ComicPage,
})

const routeTree = rootRoute.addChildren([
  setupRoute,
  loginRoute,
  authRoute.addChildren([
    shellRoute.addChildren([shelfRoute, notesRoute, ideasRoute, settingsRoute]),
    readRoute,
    comicRoute,
  ]),
])

export function makeRouter(queryClient: QueryClient) {
  const router = createRouter({ routeTree, context: { queryClient }, defaultPreload: 'intent' })
  setUnauthorizedHandler(() => {
    const path = router.state.location.pathname
    if (path === '/login' || path === '/setup') return
    queryClient.removeQueries({ queryKey: keys.me })
    void router.navigate({ to: '/login', search: { next: router.state.location.href } })
  })
  return router
}

export type AppRouter = ReturnType<typeof makeRouter>

declare module '@tanstack/react-router' {
  interface Register {
    router: AppRouter
  }
}

export { shelfRoute, notesRoute, ideasRoute, settingsRoute, readRoute, comicRoute, loginRoute, authRoute }
