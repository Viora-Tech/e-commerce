/** SOURCE OF TRUTH: checkout shadow summary tests — WHAT: the reason vocabulary, path split, per-step counts, top differences and agreement share / WHY: the owner reads this page to decide whether Rust may take payments, so a miscount must fail here */
import { describe, expect, it } from 'vitest'
import {
  agreementPercent,
  CHECKOUT_SHADOW_PATHS,
  type CheckoutShadowRow,
  shadowVerdict,
  splitShadowPath,
  summarizeCheckoutShadow,
  TOP_DIFFS,
} from './checkout-shadow'

const row = (
  path: string,
  reason: string,
  week: number,
  today = 0,
  lastAt: string | null = '2027-01-02T10:00:00Z',
): CheckoutShadowRow => ({ path, reason, week, today, lastAt })

describe('shadowVerdict', () => {
  it('reads every reason the shadows write', () => {
    for (const r of ['same', 'same:order', 'same:refused', 'same:replay', 'same:draft']) {
      expect(shadowVerdict(r)).toBe('same')
    }
    for (const r of ['differs', 'differs:order', 'differs:refused']) {
      expect(shadowVerdict(r)).toBe('differs')
    }
    for (const r of ['raced', 'rate-limited', 'confirm-failed', 'asked', 'ts-error']) {
      expect(shadowVerdict(r)).toBe('skipped')
    }
    for (const r of [
      'timeout',
      'unreachable',
      'not-configured',
      'status-413',
      'answer not JSON',
      'answer not a plan',
      'no plan',
      'no decision',
      'order not found',
      'market prices',
      'sameish',
    ]) {
      expect(shadowVerdict(r)).toBe('noAnswer')
    }
  })
})

describe('splitShadowPath', () => {
  it('tells tallies from difference rows', () => {
    expect(splitShadowPath('page-plan')).toEqual({ tally: 'page-plan', field: null })
    expect(splitShadowPath('pay-plan:retry')).toEqual({ tally: 'pay-plan:retry', field: null })
    expect(splitShadowPath('page-plan:html')).toEqual({ tally: 'page-plan', field: 'html' })
    expect(splitShadowPath('pay-plan:shopper-paid:status')).toEqual({
      tally: 'pay-plan:shopper-paid',
      field: 'status',
    })
    expect(splitShadowPath('place-order:start.razorpay.notes:x')).toEqual({
      tally: 'place-order',
      field: 'start.razorpay.notes:x',
    })
  })

  it('leaves out rows that are not the shadow', () => {
    for (const p of ['place', 'place:unknown', 'checkout/place', '/products/x', 'pay-plan']) {
      expect(splitShadowPath(p)).toBeNull()
    }
  })

  it('matches the SQL pattern on the same paths', () => {
    const re = new RegExp(CHECKOUT_SHADOW_PATHS)
    for (const p of ['page-plan', 'page-plan:html', 'pay-plan:retry:status', 'place-order']) {
      expect(re.test(p)).toBe(true)
      expect(splitShadowPath(p)).not.toBeNull()
    }
    for (const p of ['place', 'checkout/place', 'pay-plan']) expect(re.test(p)).toBe(false)
  })
})

describe('summarizeCheckoutShadow', () => {
  it('counts each step and lists them in plan order', () => {
    const steps = summarizeCheckoutShadow([
      row('place-order', 'same:order', 40, 5),
      row('place-order', 'same:refused', 3, 1),
      row('place-order', 'differs:order', 2, 1, '2027-01-02T12:00:00Z'),
      row('place-order:money.shippingPaise', 'ts=0 rs=4900', 2),
      row('place-order', 'raced', 1),
      row('place-order', 'timeout', 4),
      row('page-plan', 'same', 100, 20),
      row('back-plan', 'rate-limited', 2),
      row('back-plan', 'same', 8),
      row('pay-plan:retry', 'same', 6),
      row('start-plan', 'same', 1),
      row('place', 'placed', 99),
    ])
    expect(steps.map((s) => [s.step, s.path])).toEqual([
      ['8', 'pay-plan:retry'],
      ['9', 'start-plan'],
      ['9', 'back-plan'],
      ['10', 'page-plan'],
      ['11', 'place-order'],
    ])
    const order = steps.find((s) => s.path === 'place-order')
    expect(order?.week).toEqual({ same: 43, differs: 2, skipped: 1, noAnswer: 4 })
    expect(order?.today).toEqual({ same: 6, differs: 1, skipped: 0, noAnswer: 0 })
    expect(order?.topDiffs).toEqual([
      {
        field: 'money.shippingPaise',
        reason: 'ts=0 rs=4900',
        week: 2,
        lastAt: new Date('2027-01-02T10:00:00Z'),
      },
    ])
    expect(order?.noAnswer).toEqual([{ reason: 'timeout', week: 4 }])
    expect(order?.lastAt).toEqual(new Date('2027-01-02T12:00:00Z'))
    expect(steps.find((s) => s.path === 'back-plan')?.week.skipped).toBe(2)
  })

  it('keeps the busiest differences only', () => {
    const rows = Array.from({ length: TOP_DIFFS + 3 }, (_, i) =>
      row(`page-plan:field${i}`, `ts=${i} rs=x`, i + 1),
    )
    const [page] = summarizeCheckoutShadow([row('page-plan', 'differs', 9), ...rows])
    expect(page?.topDiffs).toHaveLength(TOP_DIFFS)
    expect(page?.topDiffs[0]?.field).toBe(`field${TOP_DIFFS + 2}`)
  })

  it('is empty with no shadow rows', () => {
    expect(summarizeCheckoutShadow([row('place', 'placed', 3)])).toEqual([])
  })
})

describe('agreementPercent', () => {
  it('is the share of compared checks that matched, never rounded up to 100', () => {
    expect(agreementPercent({ same: 0, differs: 0, skipped: 5, noAnswer: 5 })).toBeNull()
    expect(agreementPercent({ same: 10, differs: 0, skipped: 0, noAnswer: 3 })).toBe(100)
    expect(agreementPercent({ same: 9999, differs: 1, skipped: 0, noAnswer: 0 })).toBe(99.9)
    expect(agreementPercent({ same: 1, differs: 3, skipped: 0, noAnswer: 0 })).toBe(25)
  })
})
