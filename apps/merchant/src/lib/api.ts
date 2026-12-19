import { type ApiClientInterceptor, createApiClient } from '@commerce/api/client'
import { authApi } from './auth-api'
import { apiOrigin, RPC_PATH } from './config'
import { clearTokens, currentTokens, saveTokens } from './token-store'

/* One refresh at a time: a screen that fires five reads on an expired token refreshes once. */
let refreshing: Promise<boolean> | null = null

async function refreshOnce(): Promise<boolean> {
  if (!refreshing) {
    refreshing = (async () => {
      const tokens = currentTokens()
      if (!tokens) return false
      try {
        await saveTokens(await authApi.refresh(tokens.refreshToken))
        return true
      } catch {
        await clearTokens()
        return false
      }
    })().finally(() => {
      refreshing = null
    })
  }
  return refreshing
}

function isUnauthorized(err: unknown): boolean {
  const e = err as { status?: unknown; code?: unknown } | null
  return e?.status === 401 || e?.code === 'UNAUTHORIZED'
}

/**
 * A 401 means the access token ran out: refresh once and send the call again. The headers are
 * read per request, so the retry carries the new token. A failed refresh clears the tokens,
 * which sends the app back to sign-in.
 */
const refreshOn401: ApiClientInterceptor = async ({ next }) => {
  try {
    return await next()
  } catch (err) {
    if (!isUnauthorized(err) || !(await refreshOnce())) throw err
    return next()
  }
}

function bearer(): Record<string, string> {
  const tokens = currentTokens()
  return tokens ? { authorization: `Bearer ${tokens.accessToken}` } : {}
}

/** The admin API (oRPC over fetch), the same client the web admin uses, with a bearer token. */
export const api = createApiClient(`${apiOrigin()}${RPC_PATH}`, bearer, [refreshOn401])
