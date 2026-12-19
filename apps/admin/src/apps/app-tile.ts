/** SOURCE OF TRUTH: built-in apps' icon tile colours — WHAT: which `TILE` meaning each app without its own company logo shows in the Installed apps list / WHY: the Apps list (Figma 29 Nov 2026) draws our apps as soft coloured tiles, one colour per meaning; apps with a company logo keep the logo */
import { TILE, type TileTone } from '@/components/status/tile-tone'

/** By app id: what the app is about. */
const BY_ID: Record<string, TileTone> = {
  'cart-upsell': TILE.carts,
  'quantity-breaks': TILE.carts,
  loyalty: TILE.rewards,
  reviews: TILE.customers,
  affiliates: TILE.money,
  'gst-invoices': TILE.money,
  'emi-pay-later': TILE.money,
  'back-in-stock': TILE.guides,
  inbox: TILE.chat,
  social: TILE.media,
  'delivery-options': TILE.shipping,
  'cod-rto': TILE.shipping,
  pixels: TILE.carts,
}

/** By category, for an app not listed above. */
const BY_CATEGORY: Record<string, TileTone> = {
  shipping: TILE.shipping,
  payments: TILE.money,
  invoicing: TILE.money,
  messages: TILE.chat,
  analytics: TILE.carts,
}

/** The tile tone for an app with no company logo; grey when it has no meaning above. */
export function appTileTone(id: string, category: string | null): TileTone {
  return BY_ID[id] ?? (category ? BY_CATEGORY[category] : undefined) ?? TILE.other
}
