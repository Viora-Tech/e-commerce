// @vitest-environment jsdom
/** SOURCE OF TRUTH: tests for the cart frame loader and the add-to-cart animation on pages with no React — WHAT: with no drawer an add opens the cart page (as `ThemeCartAdded`), except on a Blocks page (`cartStay`), where the shopper stays and a card Quick add's picture flies to the header's cart icon; with a drawer the loader opens the frame, passes adds and bag clicks to it, shows it only while open, and falls back to the cart page when the frame has no drawer; the animation leaves the page alone when Off or under reduced motion / WHY: Rust pages added to the cart and nothing opened (owner, 31 Dec 2026) */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CART_FRAME_LOADER, CART_FRAME_PATH } from './cart-frame'
import { CART_MOTION_SCRIPT } from './cart-motion'
import { routeForStore } from './routing'

type Win = Window & { __commerceCartFrame?: { owns: () => boolean }; __commerceCartMotion?: string }

let assigned: string[] = []
const fakeLocation = () =>
  new Proxy(window.location, {
    get: (target, key) => (key === 'origin' ? target.origin : Reflect.get(target, key)),
    set: (_, key, value) => {
      if (key === 'href') assigned.push(String(value))
      return true
    },
  })

/** Listeners a boot added, taken off after each test so one test's loader never hears the next. */
let undo: (() => void)[] = []
function recordListeners(target: Window | Document) {
  const add = target.addEventListener.bind(target)
  vi.spyOn(target, 'addEventListener').mockImplementation((type, fn, options) => {
    add(type, fn, options)
    undo.push(() => target.removeEventListener(type, fn, options))
  })
}

/** Runs the loader as the shim does: inside its function, with `config` and `prefix`. */
function boot(cartFrame: boolean, prefix = '', cartStay = false) {
  recordListeners(window)
  recordListeners(document)
  new Function('config', 'prefix', 'location', CART_FRAME_LOADER)(
    { cartFrame, cartStay },
    prefix,
    fakeLocation(),
  )
  vi.restoreAllMocks()
}

const added = (detail: Record<string, unknown> = {}) =>
  window.dispatchEvent(new CustomEvent('commerce:cart-added', { detail }))

/** A message from the frame, as its `postMessage` arrives. */
function fromFrame(data: Record<string, unknown>) {
  const frame = document.getElementById('wc-cart-frame') as HTMLIFrameElement
  window.dispatchEvent(
    new MessageEvent('message', { data, origin: window.location.origin, source: frame.contentWindow }),
  )
}

beforeEach(() => {
  assigned = []
  document.body.innerHTML = '<a href="/cart" id="bag">Bag</a><button id="add">Add</button>'
})
afterEach(() => {
  for (const off of undo.splice(0)) off()
  delete (window as Win).__commerceCartFrame
  delete (window as Win).__commerceCartMotion
  document.querySelectorAll('style').forEach((el) => el.remove())
  document.getElementById('wc-cart-frame')?.remove()
  document.documentElement.className = ''
  document.documentElement.removeAttribute('style')
  vi.useRealTimers()
})

describe('no Cart drawer app (cartFrame false)', () => {
  it('opens the cart page after an add, in the market', () => {
    boot(false, '/ae')
    added()
    expect(assigned).toEqual(['/ae/cart'])
    expect(document.getElementById('wc-cart-frame')).toBeNull()
  })

  it('keeps the shopper on a Blocks page (cartStay) after a product or card add', () => {
    boot(false, '/ae', true)
    added({ button: document.getElementById('add'), variantId: 'v1' })
    added({ variantId: 'v2' })
    expect(assigned).toEqual([])
  })

  it("still opens the cart page for the imported shell's own form on a Blocks page", () => {
    boot(false, '', true)
    added({ button: null, theme: true })
    expect(assigned).toEqual(['/cart'])
  })
})

describe('a published drawer (cartFrame true)', () => {
  it('loads the frame on an add and passes the add on once it is ready', () => {
    boot(true, '/ae')
    added({ variantId: 'v1' })
    const frame = document.getElementById('wc-cart-frame') as HTMLIFrameElement
    expect(frame.getAttribute('src')).toBe(`/ae${CART_FRAME_PATH}`)
    const sent: unknown[] = []
    vi.spyOn(frame.contentWindow as Window, 'postMessage').mockImplementation((m) => {
      sent.push(m)
    })
    fromFrame({ wcCart: 'ready', drawer: true, openOnAdd: true, motion: 'fly' })
    expect(sent).toEqual([{ wcCart: 'added', variantId: 'v1', rect: null, src: null }])
    expect((window as Win).__commerceCartMotion).toBe('fly')
    expect((window as Win).__commerceCartFrame?.owns()).toBe(true)
    expect(assigned).toEqual([])
  })

  it('shows the frame only while the drawer is open, and locks the page', () => {
    boot(true)
    added()
    fromFrame({ wcCart: 'ready', drawer: true, openOnAdd: true, motion: 'simple' })
    const frame = document.getElementById('wc-cart-frame') as HTMLIFrameElement
    fromFrame({ wcCart: 'open' })
    expect(frame.classList.contains('is-open')).toBe(true)
    expect(document.documentElement.classList.contains('cart-drawer-open')).toBe(true)
    fromFrame({ wcCart: 'closed' })
    expect(frame.classList.contains('is-open')).toBe(false)
    expect(document.documentElement.style.overflow).toBe('')
  })

  it('opens the drawer from the header bag instead of the cart page', () => {
    boot(true)
    const bag = document.getElementById('bag') as HTMLAnchorElement
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    bag.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(true)
    const frame = document.getElementById('wc-cart-frame') as HTMLIFrameElement
    const sent: unknown[] = []
    vi.spyOn(frame.contentWindow as Window, 'postMessage').mockImplementation((m) => {
      sent.push(m)
    })
    fromFrame({ wcCart: 'ready', drawer: true, openOnAdd: false, motion: 'simple' })
    expect(sent).toEqual([{ wcCart: 'open' }])
  })

  it('opens the cart page when this shopper gets no drawer', () => {
    boot(true)
    added()
    fromFrame({ wcCart: 'ready', drawer: false, openOnAdd: false, motion: 'simple' })
    expect(assigned).toEqual(['/cart'])
  })

  it('opens the cart page when the frame never answers', () => {
    vi.useFakeTimers()
    boot(true)
    added()
    vi.advanceTimersByTime(6000)
    expect(assigned).toEqual(['/cart'])
  })

  it('keeps the shopper on a Blocks page when this shopper gets no drawer', () => {
    boot(true, '', true)
    added({ variantId: 'v1' })
    fromFrame({ wcCart: 'ready', drawer: false, openOnAdd: false, motion: 'fly' })
    expect(assigned).toEqual([])
    // A shopper with no drawer keeps the default animation, not the drawer's setting.
    expect((window as Win).__commerceCartMotion).toBeUndefined()
    expect((window as Win).__commerceCartFrame?.owns()).toBe(false)
  })

  it('keeps the shopper on a Blocks page when the frame never answers', () => {
    vi.useFakeTimers()
    boot(true, '', true)
    added({ variantId: 'v1' })
    vi.advanceTimersByTime(6000)
    expect(assigned).toEqual([])
  })

  it('passes a card Quick add on to the drawer', () => {
    boot(true, '', true)
    document.body.insertAdjacentHTML(
      'beforeend',
      '<button data-slot="button" data-variant-id="v9" id="quick">Quick add</button>',
    )
    added({ button: document.getElementById('quick'), variantId: 'v9' })
    const frame = document.getElementById('wc-cart-frame') as HTMLIFrameElement
    const sent: unknown[] = []
    vi.spyOn(frame.contentWindow as Window, 'postMessage').mockImplementation((m) => {
      sent.push(m)
    })
    fromFrame({ wcCart: 'ready', drawer: true, openOnAdd: true, motion: 'simple' })
    expect(sent).toEqual([{ wcCart: 'added', variantId: 'v9', rect: null, src: null }])
    expect(assigned).toEqual([])
  })
})

describe('the drawer opens at the press (cart-adding)', () => {
  const adding = (detail: Record<string, unknown>) =>
    window.dispatchEvent(new CustomEvent('commerce:cart-adding', { detail }))
  const failedAdd = (detail: Record<string, unknown>) =>
    window.dispatchEvent(new CustomEvent('commerce:cart-add-failed', { detail }))
  const line = {
    variantId: 'v9',
    title: 'Glass pad',
    imageUrl: 'https://cdn.test/pad.png',
    handle: 'glass-pad',
    quantity: 1,
    priceText: 'Rs. 2,499',
    variantTitle: null,
  }

  it("passes the variant's name on (a product page with several variants)", () => {
    boot(true)
    adding({ ...line, variantTitle: 'Black / Large', quantity: 2, priceText: null })
    const frame = document.getElementById('wc-cart-frame') as HTMLIFrameElement
    const sent: unknown[] = []
    vi.spyOn(frame.contentWindow as Window, 'postMessage').mockImplementation((m) => {
      sent.push(m)
    })
    fromFrame({ wcCart: 'ready', drawer: true, openOnAdd: true, motion: 'simple' })
    expect(sent).toEqual([
      { wcCart: 'adding', line: { ...line, variantTitle: 'Black / Large', quantity: 2, priceText: null } },
    ])
  })

  it('passes the line on before the answer, then the answer, in that order', () => {
    boot(true, '', true)
    adding({ ...line, linePaise: null })
    added({ variantId: 'v9' })
    const frame = document.getElementById('wc-cart-frame') as HTMLIFrameElement
    const sent: unknown[] = []
    vi.spyOn(frame.contentWindow as Window, 'postMessage').mockImplementation((m) => {
      sent.push(m)
    })
    fromFrame({ wcCart: 'ready', drawer: true, openOnAdd: true, motion: 'fly' })
    expect(sent).toEqual([
      { wcCart: 'adding', line },
      { wcCart: 'added', variantId: 'v9', rect: null, src: null },
    ])
  })

  it('passes a refusal on, so the drawer drops the line', () => {
    boot(true)
    adding(line)
    failedAdd({ variantId: 'v9', error: 'Sold out' })
    const frame = document.getElementById('wc-cart-frame') as HTMLIFrameElement
    const sent: unknown[] = []
    vi.spyOn(frame.contentWindow as Window, 'postMessage').mockImplementation((m) => {
      sent.push(m)
    })
    fromFrame({ wcCart: 'ready', drawer: true, openOnAdd: true, motion: 'simple' })
    expect(sent).toEqual([
      { wcCart: 'adding', line },
      { wcCart: 'failed', variantId: 'v9', error: 'Sold out' },
    ])
    expect(assigned).toEqual([])
  })

  it('sends nothing early when the drawer does not open on add, or there is none', () => {
    boot(true)
    adding(line)
    const frame = document.getElementById('wc-cart-frame') as HTMLIFrameElement
    const sent: unknown[] = []
    vi.spyOn(frame.contentWindow as Window, 'postMessage').mockImplementation((m) => {
      sent.push(m)
    })
    fromFrame({ wcCart: 'ready', drawer: true, openOnAdd: false, motion: 'simple' })
    expect(sent).toEqual([])
    for (const off of undo.splice(0)) off()
    document.getElementById('wc-cart-frame')?.remove()
    boot(false, '', true)
    adding(line)
    expect(assigned).toEqual([])
    expect(document.getElementById('wc-cart-frame')).toBeNull()
  })
})

describe('warming the frame after the page loads', () => {
  const QUICK_ADD = '<button data-slot="button" data-variant-id="v1">Quick add</button>'
  const frameEl = () => document.getElementById('wc-cart-frame') as HTMLIFrameElement | null
  const setConnection = (value: unknown) =>
    Object.defineProperty(navigator, 'connection', { value, configurable: true })
  const setDoc = (key: 'readyState' | 'visibilityState', value: string) =>
    Object.defineProperty(document, key, { value, configurable: true })
  beforeEach(() => {
    vi.useFakeTimers()
    document.body.innerHTML = `<a href="/cart" id="bag">Bag</a>${QUICK_ADD}`
  })
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'connection')
    Reflect.deleteProperty(document, 'readyState')
    Reflect.deleteProperty(document, 'visibilityState')
    Reflect.deleteProperty(window, 'requestIdleCallback')
  })

  it('builds the hidden frame when idle, and sends, shows and records nothing', () => {
    const beacon = vi.fn(() => true)
    Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true })
    boot(true, '/ae')
    // After the boot, which restores every spy.
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(() => {}))
    expect(frameEl()).toBeNull()
    vi.advanceTimersByTime(1500)
    const frame = frameEl() as HTMLIFrameElement
    expect(frame.getAttribute('src')).toBe(`/ae${CART_FRAME_PATH}`)
    expect(frame.getAttribute('tabindex')).toBe('-1')
    const sent: unknown[] = []
    vi.spyOn(frame.contentWindow as Window, 'postMessage').mockImplementation((m) => {
      sent.push(m)
    })
    fromFrame({ wcCart: 'ready', drawer: true, openOnAdd: true, motion: 'simple' })
    expect(sent).toEqual([])
    expect(frame.classList.contains('is-open')).toBe(false)
    expect(document.documentElement.classList.contains('cart-drawer-open')).toBe(false)
    expect(beacon).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(assigned).toEqual([])
    // The first add then goes straight to the ready frame.
    window.dispatchEvent(
      new CustomEvent('commerce:cart-adding', {
        detail: { variantId: 'v1', title: 'Pad', quantity: 1, priceText: 'Rs. 99' },
      }),
    )
    expect(sent).toHaveLength(1)
    Reflect.deleteProperty(navigator, 'sendBeacon')
  })

  it("uses the browser's idle callback, with a time limit", () => {
    const calls: { fn: () => void; options: unknown }[] = []
    Object.defineProperty(window, 'requestIdleCallback', {
      value: (fn: () => void, options: unknown) => calls.push({ fn, options }),
      configurable: true,
    })
    boot(true)
    vi.advanceTimersByTime(5000)
    expect(frameEl()).toBeNull()
    expect(calls).toHaveLength(1)
    expect(calls[0]?.options).toEqual({ timeout: 3000 })
    calls[0]?.fn()
    expect(frameEl()).not.toBeNull()
  })

  it('waits for the page to finish loading', () => {
    setDoc('readyState', 'interactive')
    boot(true)
    vi.advanceTimersByTime(5000)
    expect(frameEl()).toBeNull()
    window.dispatchEvent(new Event('load'))
    vi.advanceTimersByTime(1500)
    expect(frameEl()).not.toBeNull()
  })

  it('waits until a background tab is shown', () => {
    setDoc('visibilityState', 'hidden')
    boot(true)
    vi.advanceTimersByTime(5000)
    expect(frameEl()).toBeNull()
    setDoc('visibilityState', 'visible')
    document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(1500)
    expect(frameEl()).not.toBeNull()
  })

  it.each([
    ['Save-Data', { saveData: true, effectiveType: '4g' }],
    ['a 2G link', { saveData: false, effectiveType: '2g' }],
    ['a slow 2G link', { effectiveType: 'slow-2g' }],
  ])('skips warming on %s, and the press still builds it', (_, connection) => {
    setConnection(connection)
    boot(true)
    vi.advanceTimersByTime(5000)
    expect(frameEl()).toBeNull()
    const button = document.querySelector('button') as HTMLButtonElement
    button.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(frameEl()).not.toBeNull()
  })

  it('warms on a 3G or better link without Save-Data', () => {
    setConnection({ saveData: false, effectiveType: '3g' })
    boot(true)
    vi.advanceTimersByTime(1500)
    expect(frameEl()).not.toBeNull()
  })

  it.each([
    ['a product form', '<form action="/cart/add" method="post"><button name="add">Add</button></form>'],
    ['Blocks buy buttons', '<div data-slot="buy-buttons"><button>Add to cart</button></div>'],
    [
      "an imported theme's card form, as the renderer writes it",
      '<form method="post" action="/theme-actions/cart-add"><button type="submit">Add</button></form>',
    ],
  ])('warms on a page with %s', (_, html) => {
    document.body.innerHTML = html
    boot(true)
    vi.advanceTimersByTime(1500)
    expect(frameEl()).not.toBeNull()
  })

  describe('a crawler that runs scripts (owner, 1 Jan 2027)', () => {
    const setNavigator = (key: 'userAgent' | 'webdriver', value: unknown) =>
      Object.defineProperty(navigator, key, { value, configurable: true })
    afterEach(() => {
      Reflect.deleteProperty(navigator, 'userAgent')
      Reflect.deleteProperty(navigator, 'webdriver')
    })
    const CHROME =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

    it.each([
      ['Googlebot', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'],
      ['Bingbot', 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)'],
      ['headless Chrome', CHROME.replace('Chrome/', 'HeadlessChrome/')],
      ['Lighthouse', `${CHROME} Chrome-Lighthouse`],
      ['no user agent', ''],
    ])('skips warming for %s, and the press still builds it', (_, ua) => {
      setNavigator('userAgent', ua)
      boot(true)
      vi.advanceTimersByTime(5000)
      expect(frameEl()).toBeNull()
      const button = document.querySelector('button') as HTMLButtonElement
      button.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      expect(frameEl()).not.toBeNull()
    })

    it('skips warming when the browser is automated (navigator.webdriver)', () => {
      setNavigator('userAgent', CHROME)
      setNavigator('webdriver', true)
      boot(true)
      vi.advanceTimersByTime(5000)
      expect(frameEl()).toBeNull()
    })

    it("warms for a shopper's browser", () => {
      setNavigator('userAgent', CHROME)
      setNavigator('webdriver', false)
      boot(true)
      vi.advanceTimersByTime(1500)
      expect(frameEl()).not.toBeNull()
    })
  })

  it('does not warm a page with nothing to add, nor with no drawer', () => {
    document.body.innerHTML = '<a href="/cart">Bag</a><button>Menu</button>'
    boot(true)
    vi.advanceTimersByTime(5000)
    expect(frameEl()).toBeNull()
    for (const off of undo.splice(0)) off()
    document.body.innerHTML = QUICK_ADD
    boot(false, '', true)
    vi.advanceTimersByTime(5000)
    expect(frameEl()).toBeNull()
  })
})

describe('the add-to-cart animation', () => {
  const animate = vi.fn(() => ({ onfinish: null, oncancel: null, cancel: vi.fn() }))
  beforeEach(() => {
    animate.mockClear()
    ;(Element.prototype as unknown as { animate: typeof animate }).animate = animate
    new Function(CART_MOTION_SCRIPT)()
  })

  it('presses the button on Simple', () => {
    ;(window as Win).__commerceCartMotion = 'simple'
    window.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia
    added({ button: document.getElementById('add') })
    expect(animate).toHaveBeenCalled()
  })

  it('does nothing when Off', () => {
    ;(window as Win).__commerceCartMotion = 'off'
    added({ button: document.getElementById('add') })
    expect(animate).not.toHaveBeenCalled()
  })

  it('does nothing under reduced motion', () => {
    ;(window as Win).__commerceCartMotion = 'fly'
    window.matchMedia = vi.fn(() => ({ matches: true })) as unknown as typeof window.matchMedia
    added({ button: document.getElementById('add') })
    expect(animate).not.toHaveBeenCalled()
  })

  it("flies a card Quick add's picture to the header's cart icon when no drawer opens", async () => {
    ;(window as Win).__commerceCartMotion = 'fly'
    window.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div class="card"><img src="/p.jpg" alt=""><div><button data-slot="button" data-variant-id="v9" id="quick">Quick add</button></div></div>',
    )
    const rect = { left: 10, top: 10, right: 110, bottom: 110, width: 100, height: 100, x: 10, y: 10 }
    const boxes = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockReturnValue({ ...rect, toJSON: () => rect } as DOMRect)
    added({ button: document.getElementById('quick'), variantId: 'v9' })
    await new Promise((done) => setTimeout(done, 0))
    const flights = animate.mock.calls.filter((call) =>
      JSON.stringify(call).includes('translate('),
    )
    expect(flights.length).toBeGreaterThan(0)
    boxes.mockRestore()
  })
})

describe('the frame address', () => {
  it('is rewritten to the frame route, which is never reached directly', () => {
    expect(routeForStore('s1', CART_FRAME_PATH)).toEqual({ kind: 'rewrite', path: '/-d/s1' })
    expect(routeForStore('s1', '/-d/s1')).toEqual({ kind: 'forbidden' })
  })
})
