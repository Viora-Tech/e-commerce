// @vitest-environment jsdom
/** SOURCE OF TRUTH: tests for an add from the cart drawer — WHAT: a refused suggestion says the server's reason on its card and stays there; a lost connection says it could not be added / WHY: the answer was thrown away, so the shopper pressed Add and nothing happened */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ add: vi.fn(), read: vi.fn() }))
vi.mock('@/lib/cart-upsell-actions', () => ({
  cartUpsellAddAction: m.add,
  cartUpsellDrawerAction: m.read,
  cartUpsellSeenAction: vi.fn(),
  swapLineVariantAction: vi.fn(),
}))
vi.mock('@/lib/cart-actions', () => ({ addLineAction: vi.fn(), setQuantityAction: vi.fn() }))
vi.mock('@/lib/discount-actions', () => ({
  applyDiscountAction: vi.fn(),
  removeDiscountAction: vi.fn(),
}))
const { default: CartUpsellDrawer } = await import('./cart-upsell-drawer')

const look = {
  sections: [
    { key: 'recommendations', enabled: true },
    { key: 'upsells', enabled: true },
  ],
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
  design: { overlayOpacity: 40 },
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
  lineItems: {},
  footer: { paymentIcons: [] },
  notes: {},
  custom: { css: '', html: '' },
  timer: { minutes: 15 },
}
const data = {
  lines: [],
  itemCount: 0,
  subtotalPaise: 0,
  discounts: [],
  code: null,
  rewards: null,
  addons: [],
  upsells: [
    {
      productId: 'p1',
      handle: 'grip',
      title: 'Grip tape',
      imageUrl: null,
      compareAtPaise: null,
      variants: [{ id: 'v1', title: 'Default', pricePaise: 100, available: true }],
    },
  ],
}

let root: Root
let host: HTMLElement
const alerts = () => [...host.querySelectorAll('[role="alert"]')].map((e) => e.textContent)
const pressAdd = () =>
  act(async () =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === 'Add')?.click(),
  )

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  m.add.mockReset()
  m.read.mockReset().mockResolvedValue(data)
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
  await act(async () => window.dispatchEvent(new Event('commerce:cart-added')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

it('says why a suggestion was refused, then clears it when it goes in', async () => {
  m.add.mockResolvedValue({ error: 'This item has just sold out.' })
  await pressAdd()
  expect(m.add).toHaveBeenCalledWith('v1', 'upsell')
  expect(alerts()).toEqual(['This item has just sold out.'])
  expect(host.textContent).toContain('Grip tape')
  m.add.mockResolvedValue(undefined)
  await pressAdd()
  expect(alerts()).toEqual([])
})

it('says it could not be added when the request fails', async () => {
  m.add.mockRejectedValue(new Error('offline'))
  await pressAdd()
  expect(alerts()).toEqual(['That could not be added. Try again.'])
})
