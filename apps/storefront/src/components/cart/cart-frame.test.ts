// @vitest-environment jsdom
/** SOURCE OF TRUTH: tests for the cart frame's side of the messages — WHAT: the page's `adding` and `failed` messages become the drawer's `commerce:cart-adding` and `commerce:cart-add-failed` events inside the frame, and messages from anywhere but the page are ignored / WHY: on the pages Rust draws the drawer lives in this frame, and it must open at the press as on the React page (owner, 31 Dec 2026) */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/inbox-frame-look', () => ({ adoptPageLook: vi.fn() }))
vi.mock('./cart-upsell-drawer', () => ({ default: () => null }))
const { default: CartFrame } = await import('./cart-frame')

let root: Root
let host: HTMLElement
const heard: { type: string; detail: unknown }[] = []
const listen = (e: Event) => heard.push({ type: e.type, detail: (e as CustomEvent).detail })
const fromPage = (data: unknown, source: MessageEventSource | null = window) =>
  window.dispatchEvent(new MessageEvent('message', { data, origin: window.location.origin, source }))

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  heard.length = 0
  window.addEventListener('commerce:cart-adding', listen)
  window.addEventListener('commerce:cart-add-failed', listen)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(createElement(CartFrame, { drawer: null, prefix: '' })))
})
afterEach(async () => {
  window.removeEventListener('commerce:cart-adding', listen)
  window.removeEventListener('commerce:cart-add-failed', listen)
  await act(async () => root.unmount())
  host.remove()
})

const line = {
  variantId: 'v9',
  title: 'Glass pad',
  imageUrl: 'https://cdn.test/pad.png',
  handle: 'glass-pad',
  quantity: 1,
  priceText: 'Rs. 2,499',
  variantTitle: 'Large',
}

it("turns the page's adding and failed messages into the drawer's events", () => {
  fromPage({ wcCart: 'adding', line })
  fromPage({ wcCart: 'failed', variantId: 'v9', error: 'Sold out' })
  expect(heard).toEqual([
    {
      type: 'commerce:cart-adding',
      detail: { ...line, linePaise: null },
    },
    { type: 'commerce:cart-add-failed', detail: { variantId: 'v9', error: 'Sold out' } },
  ])
})

it('ignores the messages from anywhere but the page', () => {
  fromPage({ wcCart: 'adding', line }, null)
  expect(heard).toEqual([])
})
