import { describe, expect, it } from 'vitest'
import { maskEmail, returnsToken, returnsTokenOrder } from './returns-access'

const SECRET = 'test-secret-for-returns-access-0123456789'
const NOW = new Date('2026-12-22T10:00:00Z')
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)

describe('returns access token', () => {
  it('opens the one order it was made for, on its own store', () => {
    const t = returnsToken('access', 's1', 'order-1', SECRET, NOW)
    expect(returnsTokenOrder('access', 's1', t, SECRET, later(1))).toBe('order-1')
  })
  it('is refused on another store, for another purpose, or once 30 minutes have passed', () => {
    const t = returnsToken('access', 's1', 'order-1', SECRET, NOW)
    expect(returnsTokenOrder('access', 's2', t, SECRET, later(1))).toBeNull()
    expect(returnsTokenOrder('pending', 's1', t, SECRET, later(1))).toBeNull()
    expect(returnsTokenOrder('access', 's1', t, SECRET, later(31))).toBeNull()
  })
  it('lives 10 minutes while the code is pending', () => {
    const t = returnsToken('pending', 's1', 'order-1', SECRET, NOW)
    expect(returnsTokenOrder('pending', 's1', t, SECRET, later(9))).toBe('order-1')
    expect(returnsTokenOrder('pending', 's1', t, SECRET, later(11))).toBeNull()
  })
  it('refuses a missing, forged or swapped token', () => {
    const t = returnsToken('access', 's1', 'order-1', SECRET, NOW)
    expect(returnsTokenOrder('access', 's1', undefined, SECRET, NOW)).toBeNull()
    expect(returnsTokenOrder('access', 's1', 'junk', SECRET, NOW)).toBeNull()
    expect(
      returnsTokenOrder('access', 's1', t.replace('order-1', 'order-2'), SECRET, NOW),
    ).toBeNull()
    expect(returnsTokenOrder('access', 's1', t, 'another-secret', NOW)).toBeNull()
  })
})

describe('maskEmail', () => {
  it('keeps the first letter and the domain', () => {
    expect(maskEmail('aman@gmail.com')).toBe('a••••@gmail.com')
    expect(maskEmail(' Riya.K@shop.in ')).toBe('R••••@shop.in')
  })
  it('hides anything that is not an email', () => {
    expect(maskEmail('nope')).toBe('••••')
  })
})
