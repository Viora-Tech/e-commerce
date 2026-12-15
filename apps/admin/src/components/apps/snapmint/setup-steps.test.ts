import { describe, expect, it, vi } from 'vitest'
import { markDetailsSent, readDetailsSent, snapmintSteps } from './setup-steps'

const empty = { merchantId: '', merchantKey: '', merchantToken: '' }
const keys = { merchantId: '1', merchantKey: 'k', merchantToken: 't' }
const base = {
  values: empty,
  savedValues: empty,
  enabled: false,
  testPassed: false,
  opened: false,
  sent: false,
}

describe('snapmintSteps', () => {
  it('starts with nothing done', () => {
    expect(snapmintSteps(base)).toEqual({ one: false, two: false, three: false })
  })

  it('keeps the pasted step done after a reload, with saved keys and no fresh test', () => {
    expect(snapmintSteps({ ...base, values: keys, savedValues: keys }).three).toBe(true)
  })

  it('does not tick pasting for typed keys that are neither saved nor tested', () => {
    expect(snapmintSteps({ ...base, values: keys }).three).toBe(false)
    expect(snapmintSteps({ ...base, values: keys, testPassed: true }).three).toBe(true)
  })

  it('ticks sending when the merchant says so, before Snapmint is on', () => {
    expect(snapmintSteps({ ...base, sent: true }).two).toBe(true)
    expect(snapmintSteps({ ...base, values: keys, savedValues: keys }).two).toBe(false)
    expect(snapmintSteps({ ...base, savedValues: keys, enabled: true }).two).toBe(true)
  })
})

describe('the "sent" mark', () => {
  it('is remembered for this store only', () => {
    const kept = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => kept.set(k, v),
    })
    markDetailsSent({ storeId: 'a', userId: 'u' })
    expect(readDetailsSent({ storeId: 'a', userId: 'other' })).toBe(true)
    expect(readDetailsSent({ storeId: 'b', userId: 'u' })).toBe(false)
    expect(readDetailsSent(null)).toBe(false)
    vi.unstubAllGlobals()
  })
})
