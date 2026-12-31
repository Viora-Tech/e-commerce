'use client'

import {
  CART_ADD_FAILED_EVENT,
  CART_ADDED_EVENT,
  CART_ADDING_EVENT,
  CART_OPEN_EVENT,
  type CartAddedDetail,
  type CartAddFailedDetail,
  type CartAddingDetail,
} from '@commerce/blocks'
import { type ComponentProps, useEffect } from 'react'
import { type CartFrameMessage, cartMessageOf } from '@/lib/cart-frame'
import { adoptPageLook } from '@/lib/inbox-frame-look'
import CartUpsellDrawer from './cart-upsell-drawer'

type CartFrameProps = {
  /** The version this shopper gets (`requestCartDrawer`), or null: the page opens the cart page. */
  drawer: ComponentProps<typeof CartUpsellDrawer>['drawer'] | null
  prefix: string
}

/** The page's tokens the drawer reads (`cart-upsell-styles.ts`), with their own fallbacks. */
const TOKENS = [
  '--color-bg',
  '--color-ink',
  '--color-muted',
  '--color-line',
  '--color-success',
  '--color-brand',
  '--color-on-brand',
  '--btn-bg',
  '--btn-text',
  '--radius-button',
  '--font-body',
]

const post = (message: CartFrameMessage) => {
  if (window.parent !== window) window.parent.postMessage(message, window.location.origin)
}

/**
 * The Cart drawer app's drawer inside a page's cart frame (`lib/cart-frame.ts`). It draws the same
 * `CartUpsellDrawer` the React pages mount, takes on the page's colours and fonts, and passes
 * the page's adds (the line at the press, then the answer with the picture's box, for the
 * flight, or the refusal) and cart-link clicks to it. It tells
 * the page which drawer this shopper gets, and when the drawer opens and has closed, so the page
 * shows the frame only while it is open.
 */
export default function CartFrame({ drawer, prefix }: CartFrameProps) {
  // Hooks
  useEffect(() => {
    adoptPageLook(TOKENS, true)
    const motion = drawer?.config.design.addAnimation ?? 'simple'
    ;(window as unknown as { __commerceCartMotion?: string }).__commerceCartMotion = motion
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || event.origin !== window.location.origin) return
      const message = cartMessageOf(event.data)
      if (message?.wcCart === 'added') {
        const detail: CartAddedDetail = {
          button: null,
          variantId: message.variantId ?? undefined,
          rect: message.rect ?? undefined,
          src: message.src ?? undefined,
        }
        window.dispatchEvent(new CustomEvent(CART_ADDED_EVENT, { detail }))
      } else if (message?.wcCart === 'adding') {
        const detail: CartAddingDetail = { ...message.line, variantTitle: null, linePaise: null }
        window.dispatchEvent(new CustomEvent(CART_ADDING_EVENT, { detail }))
      } else if (message?.wcCart === 'failed') {
        const detail: CartAddFailedDetail = { variantId: message.variantId, error: message.error }
        window.dispatchEvent(new CustomEvent(CART_ADD_FAILED_EVENT, { detail }))
      } else if (message?.wcCart === 'open') window.dispatchEvent(new Event(CART_OPEN_EVENT))
    }
    // The drawer's own dialog opening and closing (`CartUpsellDrawer`).
    let open = false
    const watch = new MutationObserver(() => {
      const now = document.querySelector('dialog[open]') !== null
      if (now && !open) post({ wcCart: 'open' })
      open = now
    })
    watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] })
    const onClose = (e: Event) => {
      if (e.target instanceof HTMLDialogElement) post({ wcCart: 'closed' })
    }
    // Capture: a dialog's `close` does not bubble.
    document.addEventListener('close', onClose, true)
    window.addEventListener('message', onMessage)
    // After the drawer's own effect (a child's runs first), so it hears the first add.
    post({
      wcCart: 'ready',
      drawer: drawer !== null,
      openOnAdd: drawer?.config.settings.openOnAdd ?? false,
      motion,
    })
    return () => {
      watch.disconnect()
      document.removeEventListener('close', onClose, true)
      window.removeEventListener('message', onMessage)
    }
  }, [drawer])

  // Render logic
  return drawer ? <CartUpsellDrawer drawer={drawer} prefix={prefix} /> : null
}
