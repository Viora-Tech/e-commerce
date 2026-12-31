// @vitest-environment jsdom
/** SOURCE OF TRUTH: tests for the instant cart drawer — WHAT: an Add to cart press opens the drawer in the same task with the added line and placeholders, before any request; the cart's answer replaces them (same line element, no placeholder left where the answer has no part); a refusal takes the line out (closing when nothing else is in the cart); the stats go by beacon after the read is sent, never through the action queue; a read that fails or takes over 4 s leaves the line with Checkout and the cart page / WHY: the drawer opened only after the add and a stats write, ~1.36 s after the press (owner, 31 Dec 2026) */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ read: vi.fn(), seen: vi.fn(), calls: [] as string[] }))
vi.mock('@/lib/cart-upsell-actions', () => ({
  cartUpsellAddAction: vi.fn(),
  cartUpsellDrawerAction: m.read,
  cartUpsellSeenAction: m.seen,
  swapLineVariantAction: vi.fn(),
}))
vi.mock('@/lib/cart-actions', () => ({ addLineAction: vi.fn(), setQuantityAction: vi.fn() }))
vi.mock('@/lib/discount-actions', () => ({
  applyDiscountAction: vi.fn(),
  removeDiscountAction: vi.fn(),
}))
const { default: CartUpsellDrawer } = await import('./cart-upsell-drawer')

const look = {
  sections: ['rewards', 'lineItems', 'upsells', 'discountCode', 'checkout'].map((key) => ({
    key,
    enabled: true,
  })),
  settings: {
    layout: 'classic',
    position: 'right',
    style: 'attached',
    widthRem: 26,
    radiusRem: 0.75,
    title: 'Your cart',
    showCount: true,
    emptyTitle: 'Empty',
    emptyButton: 'Shop',
    emptyUrl: '/',
    openOnAdd: true,
  },
  design: { overlayOpacity: 40, addAnimation: 'fly' },
  announcement: { text: '' },
  rewards: { showOnEmpty: false },
  upsells: {
    layout: 'list',
    placement: 'inside',
    showRating: false,
    title: 'You may also like',
    buttonText: 'Add',
    emptyCart: true,
    emptyTitle: 'Popular picks',
  },
  lineItems: { variantSwitch: false, compareAt: false, lineSavings: false },
  footer: {
    codeLinkText: 'Have a code?',
    savingsText: '',
    trustText: '',
    paymentIcons: [],
    checkoutText: 'Checkout',
    note: '',
  },
  notes: { title: '', placeholder: '' },
  custom: { css: '', html: '' },
  timer: { minutes: 15, text: '', end: 'hide', endText: '' },
}

const serverLine = (variantId: string, title: string) => ({
  id: `line-${variantId}`,
  variantId,
  productId: `p-${variantId}`,
  handle: title.toLowerCase().replaceAll(' ', '-'),
  title,
  variantTitle: null,
  imageUrl: `https://cdn.test/${variantId}.png`,
  quantity: 1,
  unitPricePaise: 249_900,
  linePaise: 249_900,
  compareAtPaise: null,
  available: 5,
  variants: [],
})
const cart = (lines: ReturnType<typeof serverLine>[]) => ({
  lines,
  itemCount: lines.length,
  subtotalPaise: 0,
  totalPaise: 249_900 * lines.length,
  savingsPaise: 0,
  discounts: [],
  code: null,
  rewards: null,
  addons: [],
  upsells: [],
})
const press = {
  variantId: 'v9',
  title: 'Glass pad',
  variantTitle: null,
  imageUrl: 'https://cdn.test/v9.png',
  handle: 'glass-pad',
  quantity: 1,
  linePaise: 249_900,
}

/** A read the test answers when it wants. */
function deferred<T>() {
  let resolve: (v: T) => void = () => undefined
  let reject: (e: unknown) => void = () => undefined
  const promise = new Promise<T>((a, b) => {
    resolve = a
    reject = b
  })
  return { promise, resolve, reject }
}

let root: Root
let host: HTMLElement
const fire = (type: string, detail?: unknown) =>
  act(async () => window.dispatchEvent(new CustomEvent(type, { detail })))
const dialog = () => host.querySelector('dialog') as HTMLDialogElement
const skeletons = () => host.querySelectorAll('[data-slot="skeleton"]').length
const lines = (variantId: string) => host.querySelectorAll(`[data-cu-line="${variantId}"]`)

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
  m.calls.length = 0
  m.read.mockReset()
  m.seen.mockReset()
  m.read.mockImplementation(() => {
    m.calls.push('read')
    return new Promise(() => undefined)
  })
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    value: vi.fn((url: string) => {
      m.calls.push(`beacon ${url}`)
      return true
    }),
  })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () =>
    root.render(
      createElement(CartUpsellDrawer, {
        drawer: { config: look, preview: false, theme: null },
        prefix: '',
      } as unknown as Parameters<typeof CartUpsellDrawer>[0]),
    ),
  )
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  document.documentElement.className = ''
  vi.useRealTimers()
  vi.unstubAllGlobals()
  delete (navigator as { sendBeacon?: unknown }).sendBeacon
})

it('opens at the press with the added line and placeholders, before any request', async () => {
  const t0 = performance.now()
  // `act` flushes React's render of this one event synchronously: no request, no timer.
  act(() => {
    window.dispatchEvent(new CustomEvent('commerce:cart-adding', { detail: press }))
  })
  const ms = performance.now() - t0
  expect(dialog().hasAttribute('open')).toBe(true)
  expect(lines('v9')).toHaveLength(1)
  expect(lines('v9')[0]?.textContent).toContain('Glass pad')
  expect(lines('v9')[0]?.querySelector('img')?.getAttribute('src')).toBe('https://cdn.test/v9.png')
  // Rewards bar, two upsell cards' boxes and the footer stand in.
  expect(skeletons()).toBeGreaterThan(5)
  // Nothing was asked of the server: the contents read waits for the add's answer.
  expect(m.read).not.toHaveBeenCalled()
  expect(m.seen).not.toHaveBeenCalled()
  console.info(`drawer shown with the line ${ms.toFixed(1)} ms after the press (same task)`)
  expect(ms).toBeLessThan(100)
})

it('replaces the placeholders with the answer, keeping the same line element', async () => {
  const read = deferred<unknown>()
  m.read.mockImplementation(() => read.promise)
  await fire('commerce:cart-adding', press)
  const drawn = lines('v9')[0]
  await fire('commerce:cart-added', { variantId: 'v9' })
  expect(m.read).toHaveBeenCalledTimes(1)
  // Still waiting: the line and placeholders stay.
  expect(skeletons()).toBeGreaterThan(0)
  await act(async () => read.resolve(cart([serverLine('v1', 'Mouse'), serverLine('v9', 'Glass pad')])))
  // No rewards and no upsells in the answer: their placeholders simply go, nothing empty left.
  expect(skeletons()).toBe(0)
  expect(host.textContent).not.toContain('You may also like')
  expect(lines('v9')).toHaveLength(1)
  expect(lines('v9')[0]).toBe(drawn)
  expect(lines('v1')).toHaveLength(1)
  expect(host.querySelector('a[href="/checkout"]')?.textContent).toContain('Checkout')
})

it('takes the line out and closes when the cart refuses and holds nothing else', async () => {
  await fire('commerce:cart-adding', press)
  expect(lines('v9')).toHaveLength(1)
  await fire('commerce:cart-add-failed', { variantId: 'v9', error: 'Sold out' })
  expect(lines('v9')).toHaveLength(0)
  expect(document.documentElement.classList.contains('cart-drawer-open')).toBe(false)
  await act(async () => new Promise((r) => setTimeout(r, 320)))
  expect(dialog().hasAttribute('open')).toBe(false)
})

it('takes the line out and says why when the cart holds other lines', async () => {
  m.read.mockResolvedValue(cart([serverLine('v1', 'Mouse')]))
  await fire('commerce:cart-open')
  expect(lines('v1')).toHaveLength(1)
  await fire('commerce:cart-adding', press)
  expect(lines('v9')).toHaveLength(1)
  await fire('commerce:cart-add-failed', { variantId: 'v9', error: 'Sold out' })
  expect(lines('v9')).toHaveLength(0)
  expect(lines('v1')).toHaveLength(1)
  expect([...host.querySelectorAll('[role="alert"]')].map((e) => e.textContent)).toEqual([
    'Sold out',
  ])
  expect(dialog().hasAttribute('open')).toBe(true)
})

it('sends the read first and the stats by beacon, never as a server action', async () => {
  await fire('commerce:cart-open')
  expect(m.calls).toEqual(['read', 'beacon /api/cart-seen'])
  expect(m.seen).not.toHaveBeenCalled()
})

it('keeps the line with Checkout and the cart page when the read takes over 4 s', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await fire('commerce:cart-adding', press)
  await fire('commerce:cart-added', { variantId: 'v9' })
  expect(skeletons()).toBeGreaterThan(0)
  await act(async () => vi.advanceTimersByTime(4000))
  expect(skeletons()).toBe(0)
  expect(lines('v9')).toHaveLength(1)
  expect(host.querySelector('a[href="/checkout"]')?.textContent).toBe('Checkout')
  expect(host.querySelector('a[href="/cart"]')?.textContent).toBe('View cart')
  expect(host.textContent).not.toContain('could not load')
})

it('keeps the line with Checkout when the read fails', async () => {
  m.read.mockRejectedValue(new Error('offline'))
  await fire('commerce:cart-adding', press)
  await fire('commerce:cart-added', { variantId: 'v9' })
  expect(skeletons()).toBe(0)
  expect(lines('v9')).toHaveLength(1)
  expect(host.querySelector('a[href="/checkout"]')).not.toBeNull()
})
