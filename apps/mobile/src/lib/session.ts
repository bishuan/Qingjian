/**
 * Who the App talks to and as whom: the server base URL and the bearer token,
 * kept in the Android keystore through expo-secure-store.
 */
import type { User } from '@qingjian/api'
import * as SecureStore from 'expo-secure-store'
import { create } from 'zustand'

const KEYS = { server: 'qj.server', token: 'qj.token', user: 'qj.user' } as const

interface Session {
  loaded: boolean
  server: string | null
  /** Server version from the last probe (shown in settings). */
  serverVersion: string | null
  token: string | null
  user: User | null
  /** Set when the server answered 401: the login screen explains why. */
  expired: boolean
  load(): Promise<void>
  /** Remembers a (probed) server; a different server signs out. */
  setServer(url: string, version: string): Promise<void>
  signIn(token: string, user: User): Promise<void>
  /** Forget the token (logout or 401). */
  signOut(expired?: boolean): Promise<void>
  /** Forget the server too ("change server"). */
  forgetServer(): Promise<void>
}

const parseUser = (s: string | null): User | null => {
  try {
    return s ? (JSON.parse(s) as User) : null
  } catch {
    return null
  }
}

export const useSession = create<Session>()((set, get) => ({
  loaded: false,
  server: null,
  serverVersion: null,
  token: null,
  user: null,
  expired: false,
  async load() {
    const [server, token, user] = await Promise.all([
      SecureStore.getItemAsync(KEYS.server),
      SecureStore.getItemAsync(KEYS.token),
      SecureStore.getItemAsync(KEYS.user),
    ])
    set({
      loaded: true,
      server,
      token: server ? token : null,
      user: server && token ? parseUser(user) : null,
    })
  },
  async setServer(url, version) {
    if (get().server !== url) await get().signOut()
    await SecureStore.setItemAsync(KEYS.server, url)
    set({ server: url, serverVersion: version })
  },
  async signIn(token, user) {
    await SecureStore.setItemAsync(KEYS.token, token)
    await SecureStore.setItemAsync(KEYS.user, JSON.stringify(user))
    set({ token, user, expired: false })
  },
  async signOut(expired = false) {
    await SecureStore.deleteItemAsync(KEYS.token)
    await SecureStore.deleteItemAsync(KEYS.user)
    set({ token: null, user: null, expired })
  },
  async forgetServer() {
    await get().signOut()
    await SecureStore.deleteItemAsync(KEYS.server)
    set({ server: null, serverVersion: null })
  },
}))

/** Authorization header for requests made outside the API client (images, the reader page). */
export const authHeaders = (token: string | null): Record<string, string> =>
  token ? { Authorization: `Bearer ${token}` } : {}
