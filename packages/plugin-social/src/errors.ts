/** SOURCE OF TRUTH: Meta error sorting for Social posting — WHAT: which Graph errors are worth another try, which end the post, and which mean the account must be connected again / WHY: a retry that can never work wastes the queue, and a lost token must stop every post for that account */
import type { SocialMessageCode } from './copy'
import { MetaGraphError } from './meta-error'

export type MetaErrorKind =
  /** Try again later: Meta was down or busy, or the picture is not ready yet. */
  | 'retry'
  /** Meta asked us to slow down: move this account's posts back, do not spend a retry. */
  | 'slow_down'
  /** The token no longer works: the account needs connecting again. */
  | 'reconnect'
  /** This post will never go out as it is. */
  | 'final'

export type MetaErrorClass = { kind: MetaErrorKind; code: SocialMessageCode }

/** Graph throttling codes: app, user, Page and per-call limits. */
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613])

/**
 * Sort a failed Graph call (Graph API error handling guide and the Instagram content
 * publishing error codes). Anything unknown that Meta answered with a 4xx is final; anything
 * we could not even send is worth another try.
 */
export function classifyMetaError(err: unknown): MetaErrorClass {
  if (!(err instanceof MetaGraphError)) return { kind: 'retry', code: 'meta_unreachable' }
  const { status, code, subcode, isTransient } = err
  if (code === 190 || subcode === 463 || subcode === 467) {
    return { kind: 'reconnect', code: 'token_invalid' }
  }
  if (code !== null && RATE_LIMIT_CODES.has(code)) {
    return { kind: 'slow_down', code: 'rate_limit_moved' }
  }
  if (code === 9007) return { kind: 'retry', code: 'not_ready_moved' }
  if (code === 36003) return { kind: 'final', code: 'aspect_ratio' }
  if (code === 9004) return { kind: 'final', code: 'image_fetch' }
  if (code === 10 || (code !== null && code >= 200 && code <= 299)) {
    return { kind: 'final', code: 'permission' }
  }
  if (status === 0 || status >= 500 || isTransient || code === 1 || code === 2) {
    return { kind: 'retry', code: 'meta_unreachable' }
  }
  return { kind: 'final', code: 'meta_refused' }
}
