/** SOURCE OF TRUTH: a post's status from its targets — WHAT: published, partly failed, failed or still going, from each account's own result / WHY: the queue shows one status per post while each network publishes on its own */
import type { SocialPostStatus, SocialTargetStatus } from './schema'

export function postStatusFrom(
  targets: readonly SocialTargetStatus[],
  current: SocialPostStatus,
): SocialPostStatus {
  const live = targets.filter((t) => t !== 'cancelled')
  if (!live.length) return targets.length ? 'cancelled' : current
  if (live.some((t) => t === 'scheduled' || t === 'publishing' || t === 'ready_manual')) {
    const started = live.some((t) => t !== 'scheduled') || current === 'publishing'
    // Waiting for its caption or the merchant's approval: held targets do not schedule it.
    if (!started && (current === 'draft' || current === 'needs_approval')) return current
    return started ? 'publishing' : 'scheduled'
  }
  const published = live.filter((t) => t === 'published').length
  const failed = live.filter((t) => t === 'failed').length
  if (published === live.length) return 'published'
  if (published > 0) return 'partly_failed'
  // Nothing went out: failed when Meta refused one, cancelled when every one was skipped.
  return failed > 0 ? 'failed' : 'cancelled'
}
