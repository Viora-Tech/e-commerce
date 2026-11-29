import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyAdClickCookie, forgetAdClick, keptAdClick, rememberAdClick } from './ad-click'

const DAY = 24 * 60 * 60 * 1000
const store = new Map<string, string>()
let cookie = ''
const landing = 'https://w.in/collections/sale?utm_source=facebook&fbclid=IwAR1&email=a%40b.in#x'

beforeEach(() => {
  store.clear()
  cookie = ''
  vi.stubGlobal('window', {
    location: { protocol: 'https:' },
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  })
  vi.stubGlobal('document', {
    get cookie() {
      return cookie
    },
    set cookie(v: string) {
      cookie = v
    },
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ad click kept until consent', () => {
  it('keeps the click id, first-seen time and campaign-only landing page', () => {
    const t0 = new Date('2026-11-29T10:00:00Z')
    rememberAdClick(landing, t0)
    // The same click on a later page keeps its first-seen time.
    rememberAdClick(landing, new Date(t0.getTime() + 60_000))
    expect(keptAdClick(new Date(t0.getTime() + DAY))).toEqual({
      fbclid: 'IwAR1',
      at: t0.getTime(),
      landingUrl: 'https://w.in/collections/sale?utm_source=facebook&fbclid=IwAR1',
    })
  })

  it('keeps nothing without a click id, and drops a click older than 7 days', () => {
    const t0 = new Date('2026-11-29T10:00:00Z')
    rememberAdClick('https://w.in/collections/sale?utm_source=facebook', t0)
    expect(store.size).toBe(0)
    rememberAdClick(landing, t0)
    expect(keptAdClick(new Date(t0.getTime() + 8 * DAY))).toBeNull()
    expect(store.size).toBe(0)
  })

  it('a no deletes it', () => {
    rememberAdClick(landing)
    forgetAdClick()
    expect(keptAdClick()).toBeNull()
  })

  it('after a yes, writes _fbc with the first-seen time for what is left of the 7 days', () => {
    const t0 = new Date('2026-11-29T10:00:00Z')
    rememberAdClick(landing, t0)
    applyAdClickCookie(new Date(t0.getTime() + DAY))
    expect(cookie).toBe(
      `_fbc=fb.1.${t0.getTime()}.IwAR1; path=/; max-age=${(6 * DAY) / 1000}; samesite=lax; secure`,
    )
  })

  it('leaves a _fbc for the same click or a newer one alone', () => {
    const t0 = new Date('2026-11-29T10:00:00Z')
    rememberAdClick(landing, t0)
    cookie = `_fbc=fb.1.${t0.getTime() + 5000}.IwOTHER`
    applyAdClickCookie(new Date(t0.getTime() + 10_000))
    expect(cookie).toBe(`_fbc=fb.1.${t0.getTime() + 5000}.IwOTHER`)
  })
})
