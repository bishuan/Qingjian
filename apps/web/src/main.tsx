import '@qingjian/tokens/tokens.css'
import './styles/base.css'
import { createI18n, detectLanguage } from '@qingjian/i18n'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { isUnauthorized } from './lib/api'
import { useSettings } from './lib/store'
import { makeRouter } from './router'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      retry: (n, e) => !isUnauthorized(e) && n < 2,
    },
  },
})
const router = makeRouter(queryClient)

function DarkModeSync() {
  const dark = useSettings((s) => s.darkMode)
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  }, [dark])
  return null
}

const i18n = await createI18n(detectLanguage(navigator.languages))
document.documentElement.lang = i18n.language

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <DarkModeSync />
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  </StrictMode>,
)
