import { ApiError, createApi, unwrap, type ApiClient } from '@qingjian/api'
import { useMemo } from 'react'
import { useSession } from './session'

export { ApiError, unwrap }

/**
 * openapi-fetch hands fetch() a Request; React Native's fetch is happiest with
 * (url, init), so unpack it.
 */
const rnFetch = async (input: Request): Promise<Response> => {
  const method = input.method.toUpperCase()
  const body = method === 'GET' || method === 'HEAD' ? undefined : await input.text()
  return fetch(input.url, { method, headers: input.headers, body: body || undefined })
}

function client(server: string, token: string | null): ApiClient {
  return createApi({
    baseUrl: server,
    token: token ?? undefined,
    fetch: rnFetch as typeof fetch,
    // The token expired or was revoked: back to the login screen.
    onUnauthorized: () => {
      if (useSession.getState().token) void useSession.getState().signOut(true)
    },
  })
}

/** The API client for the current server and token. */
export function useApi(): ApiClient {
  const server = useSession((s) => s.server)
  const token = useSession((s) => s.token)
  return useMemo(() => client(server ?? '', token), [server, token])
}

/** A client outside React (login before a token exists). */
export const apiFor = (server: string, token: string | null = null): ApiClient => client(server, token)

export const errorMessage = (e: unknown, fallback: string): string =>
  e instanceof ApiError ? e.message : e instanceof Error && e.message ? e.message : fallback
