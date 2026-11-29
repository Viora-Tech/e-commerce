import { sql } from 'drizzle-orm'
import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { newId, store } from './schema'

/*
 * The Cart drawer & upsells app (`packages/core/src/cart-upsell/`): one row per cart drawer a
 * store designs. `draft` is the editor's working copy; `live` is what shoppers see, copied from
 * the draft on Publish (null until the first publish). Both hold a `CartDrawerConfig`
 * (`@commerce/core/cart-upsell`), validated by the app on every read and write. A store keeps
 * several (Upcart's carts list, 0279): `role` 'a' is the main cart shoppers get when it is live,
 * 'b' is the A/B test's other cart, shown to `traffic_percent` of measured visitors while both
 * are live (0278), and null is a draft on the shelf. At most one 'a' and one 'b' per store.
 */
export const cartDrawer = pgTable(
  'cart_drawer',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    name: text('name').notNull().default('Default cart'),
    draft: jsonb('draft').$type<Record<string, unknown>>().notNull(),
    live: jsonb('live').$type<Record<string, unknown>>(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    /** 'a' (main cart), 'b' (A/B test's other cart) or null (a draft). */
    role: text('role').$type<'a' | 'b'>(),
    /** Version B only: the share of measured visitors (1 to 99) who see it. Null on Version A. */
    trafficPercent: integer('traffic_percent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('cart_drawer_store').on(t.storeId),
    uniqueIndex('cart_drawer_store_role').on(t.storeId, t.role).where(sql`${t.role} is not null`),
  ],
)

/** What a Cart drawer event was. */
const CART_UPSELL_EVENT_KINDS = ['drawer_open', 'upsell_view', 'add', 'post_purchase_add'] as const
export type CartUpsellEventKind = (typeof CART_UPSELL_EVENT_KINDS)[number]

/** Where an add came from (the analytics' "added revenue per source"). */
export const CART_UPSELL_SOURCES = [
  'drawer',
  'upsell',
  'gift',
  'addon',
  'bundle',
  'quantity_break',
  'post_purchase',
] as const
export type CartUpsellSource = (typeof CART_UPSELL_SOURCES)[number]

/*
 * The app's funnel: drawer opens, upsell views and adds by source, each with the cart (so an
 * add is matched to the order the cart became) and the A/B version the shopper saw. A
 * post-purchase add carries its order and is unique per order and variant, which is also what
 * stops a double tap adding the item twice.
 */
export const cartUpsellEvent = pgTable(
  'cart_upsell_event',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    drawerId: uuid('drawer_id'),
    /** `a` or `b`. */
    arm: text('arm').notNull().default('a'),
    kind: text('kind').$type<CartUpsellEventKind>().notNull(),
    source: text('source').$type<CartUpsellSource>(),
    cartId: uuid('cart_id'),
    orderId: uuid('order_id'),
    productId: uuid('product_id'),
    variantId: uuid('variant_id'),
    quantity: integer('quantity').notNull().default(0),
    /** What the add cost the shopper (unit price × quantity) when it was made. */
    amountPaise: integer('amount_paise').notNull().default(0),
    /** Small extras (upsell product ids shown). */
    detail: jsonb('detail').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('cart_upsell_event_store_time').on(t.storeId, t.createdAt),
    index('cart_upsell_event_cart').on(t.cartId),
    uniqueIndex('cart_upsell_event_post_purchase')
      .on(t.orderId, t.variantId)
      .where(sql`${t.kind} = 'post_purchase_add'`),
  ],
)
