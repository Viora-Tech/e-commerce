// @vitest-environment jsdom
/** SOURCE OF TRUTH: tests for a refused add to cart by the button — WHAT: product cards, the floating bar and the accessories list say the cart's reason, announced; a Blocks card's add is announced once with its button (the animation's anchor) / WHY: they only said "Try again", or nothing */
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import KitAddOns from '../src/components/blocks-kit/product-page/kit-add-ons'
import BlocksCardQuickAdd from '../src/components/blocks-theme/blocks-card-quick-add'
import { type CardScope, CardScopeContext } from '../src/components/blocks-theme/blocks-card-scope'
import ProductCardQuickAdd from '../src/components/product-card-quick-add'
import StoreActionsProvider from '../src/components/store-actions-provider'
import StickyAtc from '../src/components/sticky-atc'
import { addWithExtras } from '../src/product-extras'
import { CART_ADDED_EVENT, type CartAddedDetail, StoreActionsContext } from '../src/store-actions'
import type { CardProduct, ProductDetail } from '../src/types'

const REASON = 'This item has just sold out.'
const add = vi.fn()
let root: Root
let host: HTMLElement

const draw = (node: ReactNode) =>
  act(async () =>
    root.render(
      <StoreActionsContext value={{ addToCart: add, addLine: add }}>{node}</StoreActionsContext>,
    ),
  )
const press = () => act(async () => host.querySelector('button')?.click())
const alerts = () => [...host.querySelectorAll('[role="alert"]')].map((e) => e.textContent)

const product = {
  id: 'p1',
  handle: 'claw',
  title: 'Claw',
  images: [],
  variants: [{ id: 'v1', title: 'Black', pricePaise: 100, mrpPaise: null, purchasable: true }],
} as unknown as ProductDetail

beforeAll(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})
beforeEach(() => {
  add.mockReset()
  add.mockResolvedValue({ error: REASON })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

it('a product card says why, and clears it on the next try', async () => {
  await draw(<ProductCardQuickAdd handle="claw" variantId="v1" soldOut={false} />)
  await press()
  expect(alerts()).toEqual([REASON])
  add.mockResolvedValue(undefined)
  await press()
  expect(alerts()).toEqual([])
  expect(host.textContent).toContain('Added to cart')
})

it('a Blocks card says why', async () => {
  const card = { id: 'p1', handle: 'claw', quickAddVariantId: 'v1', available: 5 } as CardProduct
  await draw(
    <CardScopeContext value={{ inCard: true, product: card } as CardScope}>
      <BlocksCardQuickAdd />
    </CardScopeContext>,
  )
  await press()
  expect(alerts()).toEqual([REASON])
})

it('a Blocks card announces its add once, with its button, for the add-to-cart animation', async () => {
  add.mockResolvedValue(undefined)
  const heard: CartAddedDetail[] = []
  const listen = (e: Event) => heard.push((e as CustomEvent<CartAddedDetail>).detail)
  window.addEventListener(CART_ADDED_EVENT, listen)
  const card = { id: 'p1', handle: 'claw', quickAddVariantId: 'v1', available: 5 } as CardProduct
  await act(async () =>
    root.render(
      <StoreActionsProvider addToCart={add}>
        <CardScopeContext value={{ inCard: true, product: card } as CardScope}>
          <BlocksCardQuickAdd />
        </CardScopeContext>
      </StoreActionsProvider>,
    ),
  )
  await press()
  window.removeEventListener(CART_ADDED_EVENT, listen)
  expect(add).toHaveBeenCalledWith('v1', 1)
  expect(heard).toHaveLength(1)
  expect(heard[0]?.variantId).toBe('v1')
  expect(heard[0]?.button).toBe(host.querySelector('button'))
})

it('the floating bar says why', async () => {
  await draw(
    <StickyAtc
      product={product}
      placement="bar"
      addLabel="Add"
      soldOutLabel="Sold out"
      onAddToCart={add}
      preview
    />,
  )
  await press()
  expect(alerts()).toEqual([REASON])
})

it('an accessory the cart refused says why and stays ticked, the product still added', async () => {
  await draw(
    <KitAddOns
      productId="p1"
      heading=""
      items={[
        {
          id: 'a1',
          title: 'Grip tape',
          image: null,
          variants: [
            { id: 'av1', title: 'Default', pricePaise: 100, mrpPaise: null, purchasable: true },
          ],
        },
      ]}
    />,
  )
  const tick = host.querySelector('input') as HTMLInputElement
  await act(async () => tick.click())
  add.mockImplementation(async (id: string) => (id === 'av1' ? { error: REASON } : undefined))
  let refused: unknown
  await act(async () => {
    refused = await addWithExtras('p1', add)('v1', 1)
  })
  expect(refused).toBeUndefined()
  expect(tick.checked).toBe(true)
  expect(alerts()).toEqual([REASON])
})
