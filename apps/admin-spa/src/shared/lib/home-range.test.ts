import { describe, expect, it } from 'vitest'
import { decodeHomeRange, encodeHomeRange, lastRange, rangeFor } from './home-range'

const NOW = new Date('2026-11-11T06:00:00Z')

describe('the remembered Home range', () => {
  it('keeps a custom range with its own dates and comparison', () => {
    const saved = encodeHomeRange(
      { preset: 'custom', from: '2026-11-01', to: '2026-11-10' },
      'year',
    )
    expect(decodeHomeRange(saved, NOW)).toEqual({
      range: { preset: 'custom', from: '2026-11-01', to: '2026-11-10' },
      compare: 'year',
    })
  })

  it('rolls a preset forward to today', () => {
    const saved = encodeHomeRange(rangeFor('7d', new Date('2026-11-01T06:00:00Z')), 'previous')
    expect(decodeHomeRange(saved, NOW)?.range).toEqual({
      preset: '7d',
      from: '2026-11-05',
      to: '2026-11-11',
    })
  })

  it('ignores a missing or broken cookie', () => {
    expect(decodeHomeRange(undefined, NOW)).toBeNull()
    expect(decodeHomeRange('nonsense', NOW)).toBeNull()
    expect(decodeHomeRange('custom.2026-11-10.2026-11-01.previous', NOW)).toBeNull()
    expect(decodeHomeRange('custom.2026-12-01.2026-12-02.previous', NOW)).toBeNull()
    expect(decodeHomeRange('7d.x.y.sideways', NOW)).toBeNull()
  })
})

describe("the picker's Last N row", () => {
  it('counts days and weeks back from today, or from yesterday without today', () => {
    expect(lastRange(30, 'days', true, NOW)).toEqual({ from: '2026-10-13', to: '2026-11-11' })
    expect(lastRange(7, 'days', false, NOW)).toEqual({ from: '2026-11-04', to: '2026-11-10' })
    expect(lastRange(2, 'weeks', true, NOW)).toEqual({ from: '2026-10-29', to: '2026-11-11' })
  })

  it('goes back whole months, clamping to a shorter month, and keeps at least one day', () => {
    expect(lastRange(1, 'months', true, NOW)).toEqual({ from: '2026-10-12', to: '2026-11-11' })
    const march31 = new Date('2026-03-31T06:00:00Z')
    expect(lastRange(1, 'months', true, march31)).toEqual({ from: '2026-03-01', to: '2026-03-31' })
    expect(lastRange(0, 'days', true, NOW)).toEqual({ from: '2026-11-11', to: '2026-11-11' })
  })
})
