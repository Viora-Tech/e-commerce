import { describe, expect, it } from 'vitest'
import { classifyMetaError } from '../src/errors'
import {
  composeCaption,
  dailyLimitDecision,
  IG_DAILY_LIMIT,
  INSTAGRAM_LINK_LINE,
  shouldAskMetaQuota,
  slowDownUntil,
} from '../src/limits'
import { MetaGraphError } from '../src/meta-error'
import { postStatusFrom } from '../src/rollup'
import { isSoldOut, type PostableProduct, unpostableReason } from '../src/stock-rules'

const meta = (
  status: number,
  code: number | null,
  subcode: number | null = null,
  transient = false,
) => new MetaGraphError('x', status, code, subcode, transient)

describe('classifyMetaError (retry or final)', () => {
  it('retries what may work later', () => {
    expect(classifyMetaError(meta(0, null, null, true)).kind).toBe('retry')
    expect(classifyMetaError(meta(500, null)).kind).toBe('retry')
    expect(classifyMetaError(meta(400, 2)).kind).toBe('retry')
    expect(classifyMetaError(meta(400, 99, null, true)).kind).toBe('retry')
    expect(classifyMetaError(meta(400, 9007))).toEqual({ kind: 'retry', code: 'not_ready_moved' })
    expect(classifyMetaError(new Error('socket hang up')).kind).toBe('retry')
  })

  it('slows down on rate limits instead of spending a retry', () => {
    for (const code of [4, 17, 32, 613]) {
      expect(classifyMetaError(meta(400, code))).toEqual({
        kind: 'slow_down',
        code: 'rate_limit_moved',
      })
    }
  })

  it('asks for reconnecting when the token is invalid', () => {
    expect(classifyMetaError(meta(400, 190))).toEqual({ kind: 'reconnect', code: 'token_invalid' })
    expect(classifyMetaError(meta(400, 102, 463)).kind).toBe('reconnect')
  })

  it('ends the post for refusals that never change', () => {
    expect(classifyMetaError(meta(400, 10)).code).toBe('permission')
    expect(classifyMetaError(meta(403, 200)).code).toBe('permission')
    expect(classifyMetaError(meta(400, 36003)).code).toBe('aspect_ratio')
    expect(classifyMetaError(meta(400, 9004)).code).toBe('image_fetch')
    expect(classifyMetaError(meta(400, 100))).toEqual({ kind: 'final', code: 'meta_refused' })
  })
})

describe('Instagram 100 posts a day', () => {
  const now = new Date('2026-12-01T12:00:00Z')
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000)

  it('allows posting below the limit', () => {
    const times = Array.from({ length: IG_DAILY_LIMIT - 1 }, (_, i) => hoursAgo(1 + i / 10))
    expect(dailyLimitDecision(times, now)).toEqual({ ok: true })
  })

  it('ignores publishes older than 24 hours', () => {
    const times = Array.from({ length: 150 }, () => hoursAgo(25))
    expect(dailyLimitDecision(times, now)).toEqual({ ok: true })
  })

  it('at 100 moves the post to just after the oldest leaves the window', () => {
    const oldest = hoursAgo(20)
    const times = [oldest, ...Array.from({ length: 99 }, () => hoursAgo(1))]
    const d = dailyLimitDecision(times, now)
    expect(d.ok).toBe(false)
    if (d.ok) return
    expect(d.retryAt.getTime()).toBe(oldest.getTime() + 24 * 3_600_000 + 60_000)
  })

  it('uses Meta’s own count when it is higher than ours', () => {
    const d = dailyLimitDecision([hoursAgo(2)], now, 100)
    expect(d.ok).toBe(false)
    if (d.ok) return
    expect(d.retryAt.getTime()).toBe(hoursAgo(2).getTime() + 24 * 3_600_000 + 60_000)
    expect(dailyLimitDecision([], now, 100)).toEqual({
      ok: false,
      retryAt: new Date(now.getTime() + 3_600_000),
    })
  })

  it('asks Meta from 95 of our own', () => {
    expect(shouldAskMetaQuota(94)).toBe(false)
    expect(shouldAskMetaQuota(95)).toBe(true)
  })

  it('waits 10 minutes above 80% of Meta’s rate limit', () => {
    expect(slowDownUntil(80, now)).toBeNull()
    expect(slowDownUntil(81, now)?.getTime()).toBe(now.getTime() + 10 * 60_000)
  })
})

describe('sold-out skip', () => {
  const variant = { trackInventory: true, available: 0, hiddenOnStore: false, preorderOff: false }
  const live = (over: Partial<PostableProduct> = {}): PostableProduct => ({
    status: 'active',
    preorder: false,
    imageCount: 1,
    variants: [variant],
    ...over,
  })

  it('is sold out when no variant can be bought', () => {
    expect(isSoldOut(live())).toBe(true)
    expect(unpostableReason(live())).toBe('sold_out')
    expect(isSoldOut(live({ variants: [] }))).toBe(true)
  })

  it('is not sold out with stock, untracked stock or pre-order', () => {
    expect(isSoldOut(live({ variants: [variant, { ...variant, available: 2 }] }))).toBe(false)
    expect(isSoldOut(live({ variants: [{ ...variant, trackInventory: false }] }))).toBe(false)
    expect(isSoldOut(live({ preorder: true }))).toBe(false)
  })

  it('a variant that turned pre-order off, or is hidden, does not count', () => {
    expect(isSoldOut(live({ preorder: true, variants: [{ ...variant, preorderOff: true }] }))).toBe(
      true,
    )
    expect(isSoldOut(live({ variants: [{ ...variant, available: 5, hiddenOnStore: true }] }))).toBe(
      true,
    )
  })

  it('skips archived, missing and picture-less products first', () => {
    expect(unpostableReason(null)).toBe('product_gone')
    expect(unpostableReason(live({ status: 'archived' }))).toBe('product_gone')
    expect(unpostableReason(live({ imageCount: 0 }))).toBe('no_image')
    expect(unpostableReason(live(), { skipSoldOut: false })).toBeNull()
  })
})

describe('post status from its targets', () => {
  it('rolls up', () => {
    expect(postStatusFrom(['scheduled', 'scheduled'], 'scheduled')).toBe('scheduled')
    expect(postStatusFrom(['published', 'scheduled'], 'scheduled')).toBe('publishing')
    // An X copy waiting for the merchant's Post on X keeps the post going, not published.
    expect(postStatusFrom(['published', 'ready_manual'], 'publishing')).toBe('publishing')
    expect(postStatusFrom(['published', 'published'], 'publishing')).toBe('published')
    expect(postStatusFrom(['published', 'failed'], 'publishing')).toBe('partly_failed')
    expect(postStatusFrom(['failed', 'skipped'], 'publishing')).toBe('failed')
    expect(postStatusFrom(['skipped'], 'publishing')).toBe('cancelled')
    expect(postStatusFrom(['published', 'cancelled'], 'publishing')).toBe('published')
    expect(postStatusFrom([], 'draft')).toBe('draft')
  })
})

describe('captions', () => {
  it('Instagram gets "link in bio" and no URL; Facebook gets the link', () => {
    const ig = composeCaption({
      network: 'instagram',
      caption: 'New mouse pad',
      hashtags: ['deskSetup', '#gaming'],
      linkUrl: 'https://shop.test/products/pad',
    })
    expect(ig).toBe(`New mouse pad\n\n${INSTAGRAM_LINK_LINE}\n\n#deskSetup #gaming`)
    const fb = composeCaption({
      network: 'facebook',
      caption: 'New mouse pad',
      hashtags: [],
      linkUrl: 'https://shop.test/products/pad',
    })
    expect(fb).toBe('New mouse pad\n\nhttps://shop.test/products/pad')
  })

  it('clamps Instagram to 2,200 characters and 30 hashtags', () => {
    const tags = Array.from({ length: 40 }, (_, i) => `tag${i}`)
    const out = composeCaption({ network: 'instagram', caption: 'a'.repeat(5000), hashtags: tags })
    expect(out.length).toBeLessThanOrEqual(2200)
    expect(out.match(/#tag/g)).toHaveLength(30)
    expect(out.endsWith('#tag29')).toBe(true)
  })
})
