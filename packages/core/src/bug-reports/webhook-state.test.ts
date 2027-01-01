import { describe, expect, it } from 'vitest'
import {
  GITHUB_SEEN_KEY,
  GITHUB_SEEN_MAX,
  GITHUB_WEBHOOK_RATE_KEY,
  githubDeliverySeen,
  rememberGithubDelivery,
  type SeenRedis,
} from './webhook-state'

/** A sorted set per key, enough for ZSCORE / ZADD NX / ZREMRANGEBYRANK. */
function fakeRedis() {
  const sets = new Map<string, Map<string, number>>()
  const set = (k: string) => {
    const found = sets.get(k)
    if (found) return found
    const made = new Map<string, number>()
    sets.set(k, made)
    return made
  }
  const redis: SeenRedis = {
    async zscore(k, m) {
      const s = set(k).get(m)
      return s === undefined ? null : String(s)
    },
    pipeline() {
      const ops: (() => void)[] = []
      const p = {
        zadd(k: string, _nx: 'NX', score: number, m: string) {
          ops.push(() => {
            if (!set(k).has(m)) set(k).set(m, score)
          })
          return p
        },
        zremrangebyrank(k: string, start: number, stop: number) {
          ops.push(() => {
            const sorted = [...set(k)].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1))
            const n = sorted.length
            // Redis: negative ranks count from the end; an empty range removes nothing.
            const from = Math.max(0, start < 0 ? n + start : start)
            const to = Math.min(n - 1, stop < 0 ? n + stop : stop)
            if (from > to) return
            for (const [m] of sorted.slice(from, to + 1)) set(k).delete(m)
          })
          return p
        },
        async exec() {
          for (const op of ops) op()
          return []
        },
      }
      return p
    },
  }
  return { redis, sets }
}

describe('GitHub webhook state in Redis', () => {
  it('uses the documented keys', () => {
    expect(GITHUB_WEBHOOK_RATE_KEY).toBe('ratelimit:github-webhook:deliveries')
    expect(GITHUB_SEEN_KEY).toBe('github-webhook:seen')
  })

  it('remembers an applied delivery and keeps only the newest 500', async () => {
    const { redis, sets } = fakeRedis()
    expect(await githubDeliverySeen(redis, 'd-1')).toBe(false)
    for (let i = 1; i <= GITHUB_SEEN_MAX + 2; i++) await rememberGithubDelivery(redis, `d-${i}`, i)
    expect(sets.get(GITHUB_SEEN_KEY)?.size).toBe(GITHUB_SEEN_MAX)
    expect(await githubDeliverySeen(redis, 'd-1')).toBe(false)
    expect(await githubDeliverySeen(redis, 'd-2')).toBe(false)
    expect(await githubDeliverySeen(redis, 'd-3')).toBe(true)
    expect(await githubDeliverySeen(redis, `d-${GITHUB_SEEN_MAX + 2}`)).toBe(true)
  })

  it('does not move an id already remembered', async () => {
    const { redis, sets } = fakeRedis()
    await rememberGithubDelivery(redis, 'x', 5)
    await rememberGithubDelivery(redis, 'x', 9)
    expect(sets.get(GITHUB_SEEN_KEY)?.get('x')).toBe(5)
  })
})
