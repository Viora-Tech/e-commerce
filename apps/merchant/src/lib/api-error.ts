type MaybeApiError = { code?: unknown; status?: unknown } | null

/** The member's role needs approval for this: nothing changed yet, a request was sent. */
export function isQueued(err: unknown): boolean {
  return (err as MaybeApiError)?.code === 'APPROVAL_QUEUED'
}

/**
 * The server may or may not have done it: the connection dropped, or something in between
 * answered for it. A refusal (4xx) is certain. Sending a stock change again after an unsure
 * answer could count it twice, so the screens read the stock again instead.
 */
export function isUnsure(err: unknown): boolean {
  const e = err as MaybeApiError
  return typeof e?.code !== 'string' || typeof e.status !== 'number' || e.status >= 500
}

/** The member's role may not read or do this; asking again does not help. */
export function isForbidden(err: unknown): boolean {
  return (err as MaybeApiError)?.code === 'FORBIDDEN'
}

/** For `retry`: a dropped connection is asked once more, a refusal is an answer. */
export function retryUnsure(tries: number, err: unknown): boolean {
  return tries < 1 && isUnsure(err)
}
