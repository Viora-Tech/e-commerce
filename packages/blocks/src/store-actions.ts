'use client'

import { createContext, use } from 'react'

/**
 * Adds a line to the shopper's cart. A refusal the shopper can act on (a pre-order campaign
 * that keeps pre-orders apart, #143) comes back as `{ error }` to show by the button.
 */
export type AddToCart = (
  variantId: string,
  quantity: number,
) => Promise<{ error: string } | undefined>

/**
 * Buy it now: checks out only `quantity` of the variant, in a cart of its own (the shopper's
 * cart stays as it was), with `pay` preselected when the EMI sheet asks. Answers where checkout
 * opens, or a refusal (`{ error }`) to show by the button.
 */
export type BuyNow = (
  variantId: string,
  quantity: number,
  pay?: string | null,
) => Promise<{ href: string } | { error: string }>

/**
 * What the storefront lets a card do for the shopper (a server action under the hood). The
 * admin canvas provides nothing, so a card's buttons there are a picture and never write.
 */
export type StoreActions = {
  /** Adds one line to the shopper's cart; the header's count refreshes with the layout. */
  addToCart?: AddToCart | undefined
  /** The same add without `announceCartAdded`, for product blocks that announce it themselves. */
  addLine?: AddToCart | undefined
}

export const StoreActionsContext = createContext<StoreActions>({})

/**
 * Fired on `window` after anything adds to the cart (a card's Quick add, the product page), so
 * the storefront's cart drawer can open with the new line (Theme settings → Cart → Drawer).
 */
export const CART_ADDED_EVENT = 'commerce:cart-added'

/**
 * Opens the cart drawer without an add (a plain HTML page's cart frame, `lib/cart-frame.ts`,
 * passes on a click on the header's bag this way).
 */
export const CART_OPEN_EVENT = 'commerce:cart-open'

/**
 * What an add came from, for the add-to-cart animation (`lib/cart-motion.ts`): the button pressed
 * and the product picture that flies to the cart. Both optional: without a button the animation
 * takes the focused one, without a picture it finds the largest one near the button. `rect` and
 * `src` stand in for `image` when the picture is in another document (the cart frame).
 */
export type CartAddedDetail = {
  button?: Element | null | undefined
  image?: Element | null | undefined
  rect?: { left: number; top: number; width: number; height: number } | undefined
  src?: string | undefined
  /** The variant added, so the picture lands on its line in the drawer. */
  variantId?: string | undefined
}

export function announceCartAdded(detail: CartAddedDetail = {}): void {
  if (typeof window !== 'undefined')
    window.dispatchEvent(new CustomEvent<CartAddedDetail>(CART_ADDED_EVENT, { detail }))
}

/**
 * Fired on `window` the moment a shopper presses Add to cart, before the cart answers, so the
 * Cart drawer can open at once with the line it already knows (owner, 31 Dec 2026: "a cart
 * drawer should come asap"). Then `commerce:cart-added` follows when the cart took it, or
 * `commerce:cart-add-failed` when it refused.
 */
export const CART_ADDING_EVENT = 'commerce:cart-adding'

/** The cart refused an add announced with `announceCartAdding` (or the request failed). */
export const CART_ADD_FAILED_EVENT = 'commerce:cart-add-failed'

/** The line being added, as the page shows it: what the drawer draws until the cart answers. */
export type CartAddingDetail = {
  variantId: string
  title: string
  /** Null for a product's only variant. */
  variantTitle?: string | null | undefined
  imageUrl?: string | null | undefined
  /** The product's handle, for the line's link. */
  handle?: string | null | undefined
  quantity: number
  /** What the add costs (price times quantity, or a quantity break's total); null when unknown. */
  linePaise?: number | null | undefined
  /** The price as the page wrote it, when its paise are not known (a page Rust draws). */
  priceText?: string | null | undefined
}

export type CartAddFailedDetail = {
  variantId: string
  /** The cart's reason, or empty when the request itself failed. */
  error?: string | undefined
}

export function announceCartAdding(detail: CartAddingDetail): void {
  if (typeof window !== 'undefined')
    window.dispatchEvent(new CustomEvent<CartAddingDetail>(CART_ADDING_EVENT, { detail }))
}

export function announceCartAddFailed(detail: CartAddFailedDetail): void {
  if (typeof window !== 'undefined')
    window.dispatchEvent(new CustomEvent<CartAddFailedDetail>(CART_ADD_FAILED_EVENT, { detail }))
}

/** The storefront's actions, or none in the editor. */
export function useStoreActions(): StoreActions {
  return use(StoreActionsContext)
}

/**
 * Pixels app: a storefront event a block or page reports (PageView, ViewContent, AddToCart,
 * InitiateCheckout, AddPaymentInfo, Purchase, Search). The storefront's listener sends it to the store's pixels only
 * after a yes to marketing; with no listener (the editor, no consent) nothing happens.
 */
export const COMMERCE_TRACK_EVENT = 'commerce:track'

export type CommerceTrackDetail = {
  name:
    | 'PageView'
    | 'ViewContent'
    | 'AddToCart'
    | 'InitiateCheckout'
    | 'AddPaymentInfo'
    | 'Purchase'
    | 'Search'
  /** Set for events tied to a record (`ord_<orderId>`, `ic_<cartId>`, `api_<cartId>_<method>`); else the listener mints one. */
  eventId?: string | undefined
  productId?: string | undefined
  variantId?: string | undefined
  valuePaise?: number | undefined
  contentIds?: string[] | undefined
  numItems?: number | undefined
  /** Search: the words the shopper searched for (Meta's `search_string`). */
  searchString?: string | undefined
  /** Set by the listener once sent, so a late listener does not send it twice. */
  handled?: boolean | undefined
}

const TRACK_QUEUE = '__commerceTrack'
const TRACK_QUEUE_MAX = 20

type TrackWindow = { [TRACK_QUEUE]?: CommerceTrackDetail[] }

/**
 * Report an event. It is also kept on `window` (the last 20), because a page's event can fire
 * before the listener mounts (child effects run before the layout's).
 */
export function trackCommerce(detail: CommerceTrackDetail): void {
  if (typeof window === 'undefined') return
  const w = window as unknown as TrackWindow
  w[TRACK_QUEUE] ??= []
  const queue = w[TRACK_QUEUE]
  queue.push(detail)
  if (queue.length > TRACK_QUEUE_MAX) queue.shift()
  window.dispatchEvent(new CustomEvent(COMMERCE_TRACK_EVENT, { detail }))
}

/** Events reported before the listener mounted and not yet sent. */
export function pendingCommerceTracks(): CommerceTrackDetail[] {
  if (typeof window === 'undefined') return []
  return ((window as unknown as TrackWindow)[TRACK_QUEUE] ?? []).filter((d) => !d.handled)
}
