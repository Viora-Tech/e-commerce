/**
 * `@/lib/store-guard` for the SPA: the same rules, reading the browser client's error (the
 * server package's `isNoStoreError` checks the server error class, so it is matched by shape).
 */

/** The API refused the call because there is no store to work in. */
function isNoStoreError(error: unknown): boolean {
  const data = (error as { data?: { reason?: unknown } } | null)?.data
  return data?.reason === 'no_store'
}

/**
 * The API refused the call's input (e.g. an id that is not a UUID). In the browser the client
 * reports the field's own message ("Id: not a valid ID") with the issues, not the server's
 * "Input validation failed", so both are accepted.
 */
function isInvalidInput(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const e = error as { code?: unknown; message?: unknown; data?: { issues?: unknown } }
  if (e.code !== 'BAD_REQUEST') return false
  return (
    /input validation|not a valid/i.test(String(e.message ?? '')) || Array.isArray(e.data?.issues)
  )
}

export function orNoStore<T>(fallback: T) {
  return (error: unknown): T => {
    if (isNoStoreError(error)) return fallback
    throw error
  }
}

export function orNoStoreOrMissing<T>(fallback: T) {
  return (error: unknown): T | null => {
    if (isInvalidInput(error)) return null
    return orNoStore(fallback)(error)
  }
}

export function orMissing(error: unknown): null {
  if (isInvalidInput(error)) return null
  throw error
}
