import { afterEach, describe, expect, it, vi } from 'vitest'
import { CONSENT_BANNER_MODULE, MARKET_BANNER_MODULE } from './banner-modules'
import { CHATWOOT_MODULE } from './chatwoot-module'
import { islandScript } from './islands'

const base = {
  bannerVersion: 2,
  region: 'ask' as const,
  tracking: { ga4: '', gtm: '', metaPixel: '', googleAds: '' },
  umami: null,
}

describe('banner and Chatwoot island modules', () => {
  it('are valid JavaScript', () => {
    for (const code of [CONSENT_BANNER_MODULE, MARKET_BANNER_MODULE, CHATWOOT_MODULE]) {
      expect(() => new Function(code)).not.toThrow()
    }
  })

  it('the inline island carries our cookie banner only for a theme without one, with its copy', () => {
    expect(islandScript(base)).not.toContain('/api/islands/consent.js')
    const code = islandScript({ ...base, consentBanner: { message: 'We use <b>cookies</b>' } })
    expect(code).toContain('/api/islands/consent.js?v=')
    expect(code).toContain('Necessary only')
    expect(code).not.toContain('<b>')
    expect(() => new Function(code)).not.toThrow()
  })

  it('the market pop-up gets its copy as templates, in the page language', () => {
    const code = islandScript({ ...base, marketBanner: true })
    expect(code).toContain('/api/islands/market.js?v=')
    expect(code).toContain('Shopping from {country}?')
    expect(code).toContain('Continue to {store} ({symbol})')
    expect(code).toContain('Stay on {store} ({symbol})')
    expect(code).toContain('{country} store')
    const hindi = islandScript({ ...base, marketBanner: true, locale: 'hi' })
    expect(hindi).toContain('{store} पर जाएँ ({symbol})')
  })

  it('Chatwoot waits for the category the store picked', () => {
    const code = islandScript({
      ...base,
      chatwoot: {
        widget: { baseUrl: 'https://chat.example', websiteToken: 'tok', consent: 'analytics' },
        identity: null,
      } as never,
    })
    expect(code).toContain('"consent":"analytics"')
    expect(code).toContain('/api/islands/chatwoot.js?v=')
  })
})

describe('the kept ad landing on plain pages', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  /** Runs the island with this consent cookie and returns the beacon bodies it sent. */
  function beacons(cookie: string, kept: object | null): Record<string, unknown>[] {
    const sent: { url: string; body: string }[] = []
    const storage = new Map(kept ? [['wc_ad_click', JSON.stringify(kept)]] : [])
    const page = {
      cookie,
      readyState: 'complete',
      referrer: '',
      currentScript: null,
      addEventListener: () => {},
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: () => null,
      documentElement: { getAttribute: () => null },
    }
    vi.stubGlobal('document', page)
    vi.stubGlobal('location', { href: 'https://w.in/cart', pathname: '/cart', search: '' })
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    })
    vi.stubGlobal('window', {
      addEventListener: () => {},
      requestIdleCallback: (f: () => void) => f(),
    })
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
      sent.push({ url, body: init.body })
      return new Response(null, { status: 204 })
    })
    new Function(islandScript(base))()
    return sent.filter((s) => s.url === '/api/beacon').map((s) => JSON.parse(String(s.body)))
  }

  const kept = {
    fbclid: 'IwAR1',
    at: Date.now() - 60_000,
    landingUrl: 'https://w.in/products/pad?utm_source=ig&utm_medium=paid_social',
  }

  it('goes with the visit after a yes to both, and never before or after a no', () => {
    const yes = beacons('wc_consent=a1m1.v2.t1792800000', kept)
    expect(yes).toHaveLength(1)
    expect(yes[0]).toMatchObject({ adClick: { url: kept.landingUrl, at: kept.at } })
    for (const cookie of ['', 'wc_consent=a0m0.v2.t1792800000', 'wc_consent=a1m0.v2.t1792800000']) {
      for (const body of beacons(cookie, kept)) expect(body).not.toHaveProperty('adClick')
    }
    const none = beacons('wc_consent=a1m1.v2.t1792800000', null)
    expect(none[0]).not.toHaveProperty('adClick')
  })
})

describe('plain page region check', () => {
  it('falls back to no banner when the check fails or is slow', () => {
    const code = islandScript({ ...base, region: 'pending' })
    expect(() => new Function(code)).not.toThrow()
    expect(code).toContain('"fallback":"open"')
    expect(code).toContain('"regionTimeout":3000')
    expect(code).toContain('settle(c.fallback, false)')
  })
})

describe('market pop-up module', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('opens a modal dialog with the flag, heading, Continue and Stay; Escape stays', async () => {
    const page = fakePage({
      suggestion: {
        country: 'US',
        currency: 'USD',
        current: { country: 'IN', currency: 'INR', language: 'en' },
      },
    })
    const island = islandScript({ ...base, marketBanner: true })
    const config = JSON.parse(island.split('var c = ')[1]?.split(';\n')[0] ?? '{}').market.config
    page.run(MARKET_BANNER_MODULE, config)
    await new Promise((r) => setTimeout(r, 0))

    const dialog = page.body.children[0]
    expect(dialog?.tag).toBe('dialog')
    expect(dialog?.attrs['aria-modal']).toBe('true')
    expect(dialog?.attrs['aria-labelledby']).toBe('wc-market-h')
    expect(dialog?.modal).toBe(true)
    const texts = page.texts(dialog)
    expect(texts).toContain('🇺🇸')
    expect(texts).toContain('Shopping from United States?')
    expect(texts).toContain('Continue to United States store ($)')
    expect(texts).toContain('Stay on India store (₹)')
    expect(page.focused?.attrs.type).toBe('submit')

    dialog?.fire('cancel')
    expect(page.posts).toEqual([{ country_code: 'IN', language_code: 'en' }])
    expect(page.body.children).toHaveLength(0)
  })

  it('a click on the dimmed page stays; a click inside the panel does not', async () => {
    const page = fakePage({
      suggestion: {
        country: 'US',
        currency: 'USD',
        current: { country: 'IN', currency: 'INR', language: 'en' },
      },
    })
    const island = islandScript({ ...base, marketBanner: true })
    const config = JSON.parse(island.split('var c = ')[1]?.split(';\n')[0] ?? '{}').market.config
    page.run(MARKET_BANNER_MODULE, config)
    await new Promise((r) => setTimeout(r, 0))

    const dialog = page.body.children[0]
    dialog?.fire('click', dialog.children[0])
    expect(page.posts).toEqual([])
    dialog?.fire('click')
    expect(page.posts).toHaveLength(1)
    expect(page.body.children).toHaveLength(0)
  })
})

type FakeNode = {
  tag: string
  attrs: Record<string, string>
  children: FakeNode[]
  textContent: string
  modal: boolean
  fire: (type: string, target?: FakeNode) => void
}

/** Just enough of a browser to run the market module: elements, fetch and a modal dialog. */
function fakePage(answer: unknown) {
  const posts: Record<string, string>[] = []
  const state = { focused: null as FakeNode | null }
  const make = (tag: string): FakeNode => {
    const listeners: Record<string, ((e: unknown) => void)[]> = {}
    let parent: FakeNode | null = null
    const node = {
      tag,
      attrs: {} as Record<string, string>,
      children: [] as FakeNode[],
      textContent: '',
      innerHTML: '',
      modal: false,
      open: false,
      fire: (type: string, target?: FakeNode) => {
        for (const fn of listeners[type] ?? []) fn({ target: target ?? node, preventDefault() {} })
      },
      setAttribute: (k: string, v: string) => {
        node.attrs[k] = v
      },
      appendChild: (kid: FakeNode & { setParent: (p: FakeNode) => void }) => {
        kid.setParent(node)
        node.children.push(kid)
      },
      setParent: (p: FakeNode) => {
        parent = p
      },
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        listeners[type] = [...(listeners[type] ?? []), fn]
      },
      remove: () => {
        if (parent) parent.children = parent.children.filter((k) => k !== node)
      },
      showModal: () => {
        node.modal = true
        node.open = true
      },
      close: () => {
        node.open = false
      },
      focus: () => {
        state.focused = node
      },
    }
    return node
  }
  const body = make('body')
  return {
    body,
    posts,
    get focused() {
      return state.focused
    },
    texts: function texts(node: FakeNode | undefined): string[] {
      if (!node) return []
      return [node.textContent, ...node.children.flatMap((kid) => texts(kid))].filter(Boolean)
    },
    run: (code: string, config: unknown) => {
      vi.stubGlobal('window', {
        self: 1,
        top: 1,
        __commerceIsland: (_: string, fn: (c: unknown) => void) => fn(config),
      })
      vi.stubGlobal('location', { pathname: '/products/tee', search: '' })
      vi.stubGlobal('document', {
        documentElement: { lang: 'en' },
        head: make('head'),
        body,
        createElement: make,
      })
      vi.stubGlobal('fetch', (_url: string, init?: { body?: FormData }) => {
        if (init?.body) {
          posts.push({
            country_code: String(init.body.get('country_code')),
            language_code: String(init.body.get('language_code')),
          })
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve(answer) })
      })
      new Function(code)()
    },
  }
}
