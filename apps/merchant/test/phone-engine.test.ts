import { describe, expect, it } from 'vitest'
import { addArrayFallbacks } from '@/lib/engine-fallbacks'
import { daysAgo, shortDate } from '@/lib/format'
import { serverDate } from '@/lib/server-date'

describe('serverDate', () => {
  it("reads Postgres's own format, which the phone cannot", () => {
    const iso = '2026-12-10T10:00:00.000Z'
    expect(serverDate('2026-12-10 10:00:00+00').toISOString()).toBe(iso)
    expect(serverDate('2026-12-10 10:00:00').toISOString()).toBe(iso)
    expect(serverDate('2026-12-10 15:30:00+05:30').toISOString()).toBe(iso)
    expect(serverDate('2026-12-10 10:00:00.123456+00').toISOString()).toBe(
      '2026-12-10T10:00:00.123Z',
    )
  })

  it('keeps ISO times and dates as they are', () => {
    const d = new Date('2026-12-10T10:00:00Z')
    expect(serverDate(d)).toBe(d)
    expect(serverDate('2026-12-10T10:00:00Z')).toEqual(d)
    expect(serverDate('2026-12-10').toISOString()).toBe('2026-12-10T00:00:00.000Z')
  })

  it('is what the labels use', () => {
    expect(shortDate('2026-12-10 10:00:00+00')).toBe('10 Dec')
    expect(daysAgo('2026-12-10 10:00:00+00', new Date('2026-12-11T10:00:00Z'))).toBe(1)
  })
})

describe('addArrayFallbacks', () => {
  type Copying = {
    toSorted(compare: (a: number, b: number) => number): number[]
    toReversed(): number[]
    toSpliced(at: number, drop: number, ...add: number[]): number[]
  }

  it('fills in copies that leave the list alone', () => {
    const proto = {}
    addArrayFallbacks(proto)
    const { toSorted, toReversed, toSpliced } = proto as Copying
    const list = [3, 1, 2]
    expect(toSorted.call(list as never, (a, b) => a - b)).toEqual([1, 2, 3])
    expect(toReversed.call(list as never)).toEqual([2, 1, 3])
    expect(toSpliced.call(list as never, 1, 1, 9, 8)).toEqual([3, 9, 8, 2])
    expect(list).toEqual([3, 1, 2])
  })

  it('never replaces what the engine has', () => {
    const own = () => []
    const proto = { toSorted: own }
    addArrayFallbacks(proto)
    expect(proto.toSorted).toBe(own)
  })
})
