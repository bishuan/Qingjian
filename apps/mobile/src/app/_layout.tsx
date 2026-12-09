import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import type { i18n } from 'i18next'
import { useEffect, useMemo, useState } from 'react'
import { I18nextProvider } from 'react-i18next'
import { AppState, useColorScheme } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { initI18n, resolveLanguage } from '../lib/i18n'
import { useSession } from '../lib/session'
import { useSettings } from '../lib/settings'
import { PaletteContext, palette } from '../theme'

void SplashScreen.preventAutoHideAsync()

// Refetch stale queries when the app comes back to the foreground.
AppState.addEventListener('change', (s) => focusManager.setFocused(s === 'active'))

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: (n, e) => n < 2 && (e as { status?: number }).status !== 401, staleTime: 30_000 },
  },
})

export default function RootLayout() {
  const loaded = useSession((s) => s.loaded)
  const signedIn = useSession((s) => !!s.server && !!s.token)
  const appearance = useSettings((s) => s.appearance)
  const language = useSettings((s) => s.language)
  const system = useColorScheme()
  const dark = appearance === 'dark' || (appearance === 'system' && system === 'dark')
  const p = useMemo(() => palette(dark), [dark])
  const [i18n, setI18n] = useState<i18n | null>(null)
  const [hydrated, setHydrated] = useState(useSettings.persist.hasHydrated())

  useEffect(() => {
    void useSession.getState().load()
    return useSettings.persist.onFinishHydration(() => setHydrated(true))
  }, [])
  useEffect(() => {
    if (!hydrated) return
    if (i18n) void i18n.changeLanguage(resolveLanguage(language))
    else void initI18n(language).then(setI18n)
  }, [hydrated, language, i18n])
  // Signing out (or a 401) drops everything cached for the old session.
  useEffect(() => {
    if (!signedIn) queryClient.clear()
  }, [signedIn])

  const ready = loaded && hydrated && !!i18n
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync()
  }, [ready])
  if (!ready) return null

  return (
    <SafeAreaProvider>
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <PaletteContext.Provider value={p}>
            <StatusBar style={dark ? 'light' : 'dark'} />
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: p.bg } }}>
              <Stack.Protected guard={signedIn}>
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="read/[id]" options={{ animation: 'slide_from_right' }} />
                <Stack.Screen name="comic/[id]" options={{ animation: 'slide_from_right' }} />
              </Stack.Protected>
              <Stack.Protected guard={!signedIn}>
                <Stack.Screen name="login" />
                <Stack.Screen name="server" />
              </Stack.Protected>
            </Stack>
          </PaletteContext.Provider>
        </QueryClientProvider>
      </I18nextProvider>
    </SafeAreaProvider>
  )
}
