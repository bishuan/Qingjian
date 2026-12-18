import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import type { i18n } from 'i18next'
import { useEffect, useMemo, useState } from 'react'
import { I18nextProvider, useTranslation } from 'react-i18next'
import { AppState, useColorScheme } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { initI18n, resolveLanguage } from '../lib/i18n'
import { ImportDialog } from '../components/ImportDialog'
import { TtsHost } from '../components/TtsHost'
import { importInbox, useImports } from '../lib/library/importer'
import { refreshLibrary } from '../lib/queries'
import { useSession } from '../lib/session'
import { useSettings } from '../lib/settings'
import { startLiveSync } from '../lib/sync/live'
import { PaletteContext, palette, type Palette } from '../theme'

void SplashScreen.preventAutoHideAsync()

// Re-read the library when the app comes back to the foreground.
AppState.addEventListener('change', (s) => focusManager.setFocused(s === 'active'))

// The library is on the phone: queries and mutations never wait for a network.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { networkMode: 'always', retry: false, staleTime: 0 },
    mutations: { networkMode: 'always' },
  },
})

// Imports (picker, folder, "open with", downloads) refresh the shelf when they land.
useImports.subscribe((s, prev) => {
  if (s.version !== prev.version) refreshLibrary(queryClient)
})

export default function RootLayout() {
  const appearance = useSettings((s) => s.appearance)
  const language = useSettings((s) => s.language)
  const system = useColorScheme()
  const dark = appearance === 'dark' || (appearance === 'system' && system === 'dark')
  const p = useMemo(() => palette(dark), [dark])
  const [i18n, setI18n] = useState<i18n | null>(null)
  const [hydrated, setHydrated] = useState(useSettings.persist.hasHydrated())

  useEffect(() => {
    // The optional sync server's address and token (nothing waits for them).
    void useSession.getState().load()
    return useSettings.persist.onFinishHydration(() => setHydrated(true))
  }, [])
  useEffect(() => {
    if (!hydrated) return
    if (i18n) void i18n.changeLanguage(resolveLanguage(language))
    else void initI18n(language).then(setI18n)
  }, [hydrated, language, i18n])

  const ready = hydrated && !!i18n
  useEffect(() => {
    if (!ready) return
    void SplashScreen.hideAsync()
    try {
      importInbox()
    } catch (e) {
      console.warn(`[import] inbox: ${e instanceof Error ? e.message : String(e)}`)
    }
    // Live sync with the optional server (nothing happens without one).
    startLiveSync(queryClient)
  }, [ready])
  if (!ready) return null

  return (
    <SafeAreaProvider>
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <PaletteContext.Provider value={p}>
            <StatusBar style={dark ? 'light' : 'dark'} />
            <Screens p={p} />
            <ImportDialog />
            <TtsHost queryClient={queryClient} />
          </PaletteContext.Provider>
        </QueryClientProvider>
      </I18nextProvider>
    </SafeAreaProvider>
  )
}

/** The shelf opens first; sync screens are optional and reached from Settings. */
function Screens({ p }: { p: Palette }) {
  const { t } = useTranslation()
  const header = {
    headerShown: true,
    headerStyle: { backgroundColor: p.bg },
    headerTintColor: p.text1,
    headerShadowVisible: false,
    headerTitleStyle: { fontSize: 17, fontWeight: '600' as const },
    animation: 'slide_from_right' as const,
  }
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: p.bg } }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="read/[id]" options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="comic/[id]" options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="idea/[id]" options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="sync/index" options={{ ...header, title: t('mobile.sync') }} />
      <Stack.Screen name="sync/server" options={{ ...header, title: t('mobile.serverTitle') }} />
      <Stack.Screen name="sync/login" options={{ ...header, title: t('auth.login') }} />
      <Stack.Screen name="sync/library" options={{ ...header, title: t('mobile.serverLibrary') }} />
      <Stack.Screen name="ai" options={{ ...header, title: t('ai.settings.title') }} />
      <Stack.Screen name="listen" options={{ animation: 'slide_from_bottom' }} />
      <Stack.Screen name="tts" options={{ ...header, title: t('tts.settings.title') }} />
      <Stack.Screen name="teach/[id]" options={{ ...header, title: t('teach.title') }} />
      <Stack.Screen name="lesson/[id]" options={{ ...header, title: t('teach.title') }} />
    </Stack>
  )
}
