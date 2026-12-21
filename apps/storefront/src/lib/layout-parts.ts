'use client'

/**
 * The store shell's own browser parts that only some shops or pages draw (a cart drawer, the chat
 * button, Customize's canvas, a market's links), each fetched only where it is drawn. Same pattern
 * and same reasons as `./section-parts.ts`; what every page draws stays a plain import in the layout.
 */
import dynamic from 'next/dynamic'

export const CartDrawer = dynamic(() =>
  import('@/components/cart/cart-drawer').then((m) => m.default),
)
export const CartSticky = dynamic(() =>
  import('@/components/cart/cart-sticky').then((m) => m.default),
)
export const CartUpsellDrawer = dynamic(() =>
  import('@/components/cart/cart-upsell-drawer').then((m) => m.default),
)
export const InboxLauncher = dynamic(() =>
  import('@/components/inbox/inbox-launcher').then((m) => m.default),
)
export const LiquidDesignMode = dynamic(() =>
  import('@/components/theme/liquid-design-mode').then((m) => m.default),
)
export const LiquidQuantityBreaks = dynamic(() =>
  import('@/components/product/liquid-quantity-breaks').then((m) => m.default),
)
export const MarketLinks = dynamic(() =>
  import('@/components/markets/market-links').then((m) => m.default),
)
export const MarketSuggestion = dynamic(() =>
  import('@/components/markets/market-suggestion').then((m) => m.default),
)
export const PreviewBar = dynamic(() =>
  import('@/components/theme/preview-bar').then((m) => m.default),
)
