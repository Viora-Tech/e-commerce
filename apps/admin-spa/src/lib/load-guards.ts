/**
 * How the SPA's reads treat the API's refusals, the way the Next pages' `@/lib/store-guard` did.
 * React-free: query functions use these, route loaders turn them into redirects (shell/store-guard).
 */

/** The call failed only because there is no store to work in (none picked, no longer a member). */
export function isNoStoreError(error: unknown): boolean {
  const data = (error as { data?: { reason?: unknown } } | null)?.data
  return data?.reason === 'no_store'
}

/**
 * A record that is not there or a malformed id in the address: null, so the page shows "not
 * found". "No store" (which can also come back as NOT_FOUND) and every other error are rethrown.
 */
export function orGone(error: unknown): null {
  if (isNoStoreError(error)) throw error
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'NOT_FOUND' || code === 'BAD_REQUEST') return null
  throw error
}
