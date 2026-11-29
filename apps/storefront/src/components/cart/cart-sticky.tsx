'use client'

import { CartStickyButton, type DrawerTheme } from '@commerce/blocks/cart-upsell'
import type { StickyCart } from '@commerce/core/cart-upsell'
import { usePathname } from 'next/navigation'
import { cartStickyContent as copy } from '@/data/cart-sticky'

type CartStickyProps = {
  sticky: StickyCart
  count: number
  /** Market prefix for links (`/ae`), or empty. */
  prefix: string
  /** An imported theme's colours; null on our themes (their CSS variables are on the page). */
  theme: DrawerTheme | null
}

/** Where the button shows: every page, product and collection pages, or all but the home. */
function shownOn(pages: StickyCart['pages'], path: string, prefix: string): boolean {
  const p = prefix && path.startsWith(prefix) ? path.slice(prefix.length) || '/' : path
  if (p.startsWith('/cart') || p.startsWith('/checkout')) return false
  if (pages === 'shopping') return p.startsWith('/products/') || p.startsWith('/collections')
  if (pages === 'notHome') return p !== '/'
  return true
}

/**
 * The Cart drawer app's sticky cart button on the storefront (both our themes and imported
 * Liquid themes mount it from the store layout): a link to the cart, so the live Cart drawer
 * opens on it. Never on the cart or checkout pages.
 */
export default function CartSticky({ sticky, count, prefix, theme }: CartStickyProps) {
  // Hooks
  const path = usePathname()

  // Early returns
  if (!shownOn(sticky.pages, path, prefix)) return null

  // Render logic
  return (
    <CartStickyButton
      look={sticky}
      count={count}
      href={`${prefix}/cart`}
      label={copy.label(count)}
      theme={theme}
    />
  )
}
