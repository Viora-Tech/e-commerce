// @vitest-environment jsdom
/** SOURCE OF TRUTH: tests for the cart frame loader and the add-to-cart animation on pages with no React — WHAT: with no drawer an add opens the cart page (as `ThemeCartAdded`); with a drawer the loader opens the frame, passes adds and bag clicks to it, shows it only while open, and falls back to the cart page when the frame has no drawer; the animation leaves the page alone when Off or under reduced motion / WHY: Rust pages added to the cart and nothing opened (owner, 31 Dec 2026) */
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
function boot(cartFrame: boolean, prefix = '') {
  recordListeners(window)
  recordListeners(document)
  new Function('config', 'prefix', 'location', CART_FRAME_LOADER)(
    { cartFrame },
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
})

describe('the frame address', () => {
  it('is rewritten to the frame route, which is never reached directly', () => {
    expect(routeForStore('s1', CART_FRAME_PATH)).toEqual({ kind: 'rewrite', path: '/-d/s1' })
    expect(routeForStore('s1', '/-d/s1')).toEqual({ kind: 'forbidden' })
  })
})
