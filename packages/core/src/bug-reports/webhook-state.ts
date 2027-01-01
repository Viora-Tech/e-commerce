/** SOURCE OF TRUTH: GitHub webhook state — WHAT: the route's rate limit rule and its "seen delivery ids" list, kept in Redis under fixed keys / WHY: every process serving `/api/github/webhook` (the Next admin, api-rs) must see the same counts and the same ids, which an in-process Set or memory limiter cannot give */
import { type RateLimitRule, rateLimitKey } from '../rate-limit/limiter'

/** GitHub sends a burst on a release (push + pull request + issue closes); this is far above it. */
export const GITHUB_WEBHOOK_RULE: RateLimitRule = { limit: 300, windowMs: 60_000 }

/**
 * The one rate limit for every delivery: `ratelimit:github-webhook:deliveries`, a sorted set
 * written by `createRedisRateLimitStore` (member `<ms>-<random>`, score the time in ms).
 */
export const GITHUB_WEBHOOK_RATE_KEY = rateLimitKey('github-webhook', 'deliveries')

/**
 * Recent delivery ids (GitHub's "Redeliver" and its own retries repeat one): the sorted set
 * `github-webhook:seen`, member the `X-GitHub-Delivery` id, score the time it was applied in
 * ms. At most `GITHUB_SEEN_MAX` ids stay: the oldest go first, as the in-process Set did.
 */
export const GITHUB_SEEN_KEY = 'github-webhook:seen'
export const GITHUB_SEEN_MAX = 500

/** The Redis calls this needs (ioredis's shape). */
type SeenPipeline = {
  zadd(key: string, mode: 'NX', score: number, member: string): SeenPipeline
  zremrangebyrank(key: string, start: number, stop: number): SeenPipeline
  exec(): Promise<unknown>
}
export type SeenRedis = {
  zscore(key: string, member: string): Promise<string | null>
  pipeline(): SeenPipeline
}

/** True when this delivery id was already applied. */
export async function githubDeliverySeen(redis: SeenRedis, id: string): Promise<boolean> {
  return (await redis.zscore(GITHUB_SEEN_KEY, id)) !== null
}

/** Notes an applied delivery id and drops the oldest beyond `GITHUB_SEEN_MAX`. */
export async function rememberGithubDelivery(
  redis: SeenRedis,
  id: string,
  now = Date.now(),
): Promise<void> {
  await redis
    .pipeline()
    .zadd(GITHUB_SEEN_KEY, 'NX', now, id)
    .zremrangebyrank(GITHUB_SEEN_KEY, 0, -(GITHUB_SEEN_MAX + 1))
    .exec()
}
