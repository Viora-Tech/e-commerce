/** SOURCE OF TRUTH: the Cart drawer app's sticky cart button settings — WHAT: its zod shape and choices (on/off, icon, position, devices, pages, count, custom CSS) / WHY: browser-safe, so the admin's Sticky cart page and the server (`app-settings.ts`) share one shape */
import { z } from 'zod'

export const STICKY_ICONS = ['bag', 'basket', 'cart'] as const
export const STICKY_POSITIONS = ['bottomRight', 'bottomLeft'] as const
export const STICKY_DEVICES = ['all', 'desktop', 'mobile'] as const
/** Every page; or only product and collection pages; or every page but the home page. */
export const STICKY_PAGES = ['all', 'shopping', 'notHome'] as const

export const StickySchema = z.object({
  enabled: z.boolean().default(false),
  icon: z.enum(STICKY_ICONS).default('bag'),
  position: z.enum(STICKY_POSITIONS).default('bottomRight'),
  devices: z.enum(STICKY_DEVICES).default('all'),
  pages: z.enum(STICKY_PAGES).default('all'),
  showCount: z.boolean().default(true),
  /** Scoped to the button (`.cu-sticky`) when drawn. */
  css: z.string().max(5_000).default(''),
})
export type StickyCart = z.infer<typeof StickySchema>
