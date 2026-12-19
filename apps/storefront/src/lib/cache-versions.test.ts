import { describe, expect, it } from 'vitest'
import { STOCK_WINDOW_MS, StoreVersions } from './cache-versions'

const A = '01a0de8f-0350-7522-8375-547613dcae7f'
const B = '75e01395-6ec0-b430-6e53-5cff76fa525d'

function versions(start = 1_000) {
  let now = start
  const v = new StoreVersions({ now: () => now, softDelayMs: 60_000 })
  return { v, tick: (ms: number) => (now += ms), at: () => now }
}

describe('StoreVersions', () => {
  it('caches nothing until the listener is connected, nor after it drops', () => {
    const { v } = versions()
    expect(v.stamp(A)).toBeNull()
    v.connected()
    expect(v.stamp(A)).toBe('1.0')
    v.disconnected()
    expect(v.stamp(A)).toBeNull()
  })

  it('a reconnect starts a new epoch, so nothing from before the gap is reused', () => {
    const { v } = versions()
    v.connected()
    v.notify(A, 'hard')
    expect(v.stamp(A)).toBe('1.1')
    v.disconnected()
    v.connected()
    expect(v.stamp(A)).toBe('2.0')
  })

  it('a hard notification bumps only that store, at once', () => {
    const { v } = versions()
    v.connected()
    const a = v.stamp(A)
    const b = v.stamp(B)
    v.notify(A, 'hard')
    expect(v.stamp(A)).not.toBe(a)
    expect(v.stamp(B)).toBe(b)
  })

  it('soft notifications wait for the batch to go quiet, then apply once', () => {
    const { v, tick } = versions()
    v.connected()
    const before = v.stamp(A)
    v.notify(A, 'soft')
    tick(30_000)
    v.notify(A, 'soft')
    tick(30_000)
    // 60 s after the first, but only 30 s after the last: still waiting.
    expect(v.stamp(A)).toBe(before)
    tick(30_000)
    const after = v.stamp(A)
    expect(after).not.toBe(before)
    tick(120_000)
    expect(v.stamp(A)).toBe(after)
  })

  it('a long stream of soft notifications still applies every ten minutes (#1471)', () => {
    const { v, tick } = versions()
    v.connected()
    const before = v.stamp(A)
    // An image finishing every 40 s for 16 minutes, like a staff bulk upload.
    let bumps = 0
    let last = before
    for (let t = 0; t < 16 * 60_000; t += 40_000) {
      v.notify(A, 'soft')
      tick(40_000)
      const now = v.stamp(A)
      if (now !== last) bumps++
      last = now
    }
    expect(bumps).toBe(1)
    tick(60_000)
    expect(v.stamp(A)).not.toBe(last)
  })

  it('a hard notification covers a pending soft one', () => {
    const { v, tick } = versions()
    v.connected()
    v.notify(A, 'soft')
    v.notify(A, 'hard')
    const hard = v.stamp(A)
    tick(60_000)
    expect(v.stamp(A)).toBe(hard)
  })

  it('a scheduled change ends the version when it passes', () => {
    const { v, tick, at } = versions()
    v.connected()
    const stamp = v.stamp(A) as string
    expect(v.needsBoundary(A)).toBe(true)
    v.setBoundary(A, stamp, at() + 5_000)
    expect(v.needsBoundary(A)).toBe(false)
    tick(4_999)
    expect(v.stamp(A)).toBe(stamp)
    tick(1)
    expect(v.stamp(A)).not.toBe(stamp)
    expect(v.needsBoundary(A)).toBe(true)
  })

  it('ignores a boundary looked up before a write', () => {
    const { v, at } = versions()
    v.connected()
    const stamp = v.stamp(A) as string
    v.notify(A, 'hard')
    v.setBoundary(A, stamp, at() + 5_000)
    expect(v.needsBoundary(A)).toBe(true)
  })

  it('no scheduled change: the version stays', () => {
    const { v, tick } = versions()
    v.connected()
    const stamp = v.stamp(A) as string
    v.setBoundary(A, stamp, null)
    tick(10 * 86_400_000)
    expect(v.stamp(A)).toBe(stamp)
  })
})

describe('a stock change (a sale)', () => {
  /** A store whose pages are being kept: the next scheduled change is known. */
  const settled = () => {
    const t = versions()
    t.v.connected()
    const before = t.v.stamp(A) as string
    t.v.setBoundary(A, before, null)
    return { ...t, before }
  }

  it('starts a new version at once, and the one before may be shown for the window only', () => {
    const { v, tick, before } = settled()
    v.notify(A, 'stock')
    expect(v.stamp(A)).not.toBe(before)
    expect(v.servable(A, before)).toBe(true)
    tick(STOCK_WINDOW_MS - 1)
    expect(v.servable(A, before)).toBe(true)
    tick(1)
    expect(v.servable(A, before)).toBe(false)
  })

  it('an endless run of sales never keeps a copy past the window from its own first sale', () => {
    const { v, tick, before } = settled()
    for (let t = 0; t < STOCK_WINDOW_MS; t += 1_000) {
      v.notify(A, 'stock')
      tick(1_000)
    }
    expect(v.servable(A, before)).toBe(false)
    // A copy drawn 5 s ago is still good, a second sale or not.
    const recent = v.stamp(A) as string
    v.notify(A, 'stock')
    tick(5_000)
    v.notify(A, 'stock')
    expect(v.servable(A, recent)).toBe(true)
  })

  it('keeps what is known of the next scheduled change, so the new version is kept too', () => {
    const { v, tick, at, before } = settled()
    v.setBoundary(A, before, at() + 10_000)
    v.notify(A, 'stock')
    expect(v.needsBoundary(A)).toBe(false)
    // The launch itself ends every older copy.
    tick(10_000)
    expect(v.servable(A, before)).toBe(false)
    expect(v.needsBoundary(A)).toBe(true)
  })

  it.each(['hard', 'soft'] as const)('a %s change ends every older copy', (kind) => {
    const { v, tick, before } = settled()
    tick(100)
    v.notify(A, kind)
    v.notify(A, 'stock')
    if (kind === 'soft') {
      expect(v.servable(A, before)).toBe(true)
      for (let t = 0; t < 60_000; t += 1_000) {
        v.notify(A, 'stock')
        tick(1_000)
      }
      const late = v.stamp(A) as string
      expect(v.needsBoundary(A)).toBe(true)
      expect(v.servable(A, late)).toBe(true)
    }
    expect(v.servable(A, before)).toBe(false)
  })

  it('a price edit after a sale, or before it, is never hidden by an older copy', () => {
    const { v, before } = settled()
    v.notify(A, 'stock')
    v.notify(A, 'hard')
    expect(v.servable(A, before)).toBe(false)
    const edited = v.stamp(A) as string
    v.setBoundary(A, edited, null)
    v.notify(A, 'stock')
    expect(v.servable(A, before)).toBe(false)
    // Drawn after the edit, before the sale: it shows the edit.
    expect(v.servable(A, edited)).toBe(true)
  })

  it('is per store, and ends when the listener is lost', () => {
    const { v, before } = settled()
    v.notify(A, 'stock')
    expect(v.servable(B, '1.5')).toBe(false)
    v.disconnected()
    expect(v.servable(A, before)).toBe(false)
    v.connected()
    expect(v.servable(A, before)).toBe(false)
  })
})
