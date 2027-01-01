/** SOURCE OF TRUTH: icon tile colours — WHAT: one soft tint per meaning for every icon tile (`IconBadge`) / WHY: the same kind of thing looks the same on every page (Figma "Colour tiles · one colour per meaning", 29 Nov 2026); tints reuse the status chip tones, pink and teal follow the same recipe */
import type { ChipTone } from './tone'

/** The chip tones plus the two tile-only tones. `warning` is the older name for `attention`. */
export type TileTone = ChipTone | 'pink' | 'teal' | 'warning'

/** Tile fill and icon colour per tone: the tone's soft tint, the icon in the tone's own shade. */
export const TILE_CLASS: Record<TileTone, string> = {
  success: 'bg-success-soft text-success',
  info: 'bg-info-soft text-info',
  violet: 'bg-violet-soft text-violet',
  attention: 'bg-warning-soft text-warning',
  warning: 'bg-warning-soft text-warning-foreground dark:text-warning',
  pink: 'bg-pink-soft text-pink',
  teal: 'bg-teal-soft text-teal',
  danger: 'bg-danger-soft text-danger',
  neutral: 'bg-muted text-muted-foreground',
}

/**
 * The one policy: what a tile shows decides its colour. Red is for problems only, never to
 * decorate; anything without a meaning here stays grey.
 */
export const TILE = {
  /** Revenue, earnings, payments, paid orders, WhatsApp chat. */
  money: 'success',
  chat: 'success',
  /** Carts, orders, analytics, guides, docs, information. */
  carts: 'info',
  orders: 'info',
  guides: 'info',
  /** Videos, images, AI, design, previews, A/B tests. */
  media: 'violet',
  ai: 'violet',
  design: 'violet',
  ab: 'violet',
  /** Offers, discounts, upsells, things waiting on you. */
  offers: 'attention',
  discounts: 'attention',
  waiting: 'attention',
  /** Customers, rewards, gifts, loyalty, reviews. */
  customers: 'pink',
  rewards: 'pink',
  gifts: 'pink',
  /** Delivery, couriers, pickups, stock, warehouses. */
  shipping: 'teal',
  stock: 'teal',
  /** Failed, errors, money owed. */
  problem: 'danger',
  /** General settings, account, tools with no meaning above. */
  other: 'neutral',
} as const satisfies Record<string, TileTone>
