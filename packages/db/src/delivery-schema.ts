import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { v7 as uuidv7 } from 'uuid'
import { store } from './schema'

/*
 * Delivery options app (0190): the choices a shopper sees at checkout, built from the courier
 * apps the store connected. Design: docs/superpowers/specs/2026-10-29-delivery-options-design.md.
 * The option and rule bodies are JSONB validated by zod in core
 * (`packages/core/src/shipping/delivery-options/config.ts`); they change rarely.
 */

const id = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7())
const storeId = () =>
  uuid('store_id')
    .notNull()
    .references(() => store.id)
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()

/**
 * SOURCE OF TRUTH: deliveryOption
 * WHAT:  One card at checkout (Standard, Express): speed, allowed routes, strategy, price,
 *        insurance, arrival and COD, in `config` (`DeliveryOptionInputSchema`).
 * WHY:   The merchant defines the choices once; the engine picks a route for each per PIN code.
 */
export const deliveryOption = pgTable(
  'delivery_option',
  {
    id: id(),
    storeId: storeId(),
    name: text('name').notNull(),
    position: integer('position').notNull().default(0),
    config: jsonb('config').notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('delivery_option_store').on(t.storeId, t.position)],
)

/**
 * SOURCE OF TRUTH: deliveryRouteRule
 * WHAT:  A product or collection route rule ("Glasspads ship with Delhivery only"): target,
 *        options, allowed routes, default, alternatives, insurance, in `config`
 *        (`RouteRuleInputSchema`). Position orders them; the highest wins a conflict.
 * WHY:   Fragile or high-value products always travel with the courier that insures them.
 */
export const deliveryRouteRule = pgTable(
  'delivery_route_rule',
  {
    id: id(),
    storeId: storeId(),
    name: text('name').notNull(),
    position: integer('position').notNull().default(0),
    config: jsonb('config').notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('delivery_route_rule_store').on(t.storeId, t.position)],
)

/**
 * SOURCE OF TRUTH: deliveryRouteSetting
 * WHAT:  The merchant's facts about one route (`providerId:serviceId`) or one carrier through
 *        one channel (`carrier:delhivery|channel:direct`): insures, the insurance rate (basis
 *        points + minimum), a cost card for routes without a live price, enabled.
 * WHY:   No courier API says whether a route insures or what insurance costs.
 */
export const deliveryRouteSetting = pgTable(
  'delivery_route_setting',
  {
    id: id(),
    storeId: storeId(),
    key: text('key').notNull(),
    /** Null keeps the seeded default (Delhivery direct and aggregators insure). */
    insures: boolean('insures'),
    /** Insurance as basis points of the order value (50 = 0.5%); null: not filled in. */
    insuranceBps: integer('insurance_bps'),
    insuranceMinPaise: integer('insurance_min_paise'),
    /** `CostCardSchema`: first 500 g, each further 500 g, COD fee. */
    costCard: jsonb('cost_card'),
    enabled: boolean('enabled').notNull().default(true),
    /** Checkout names this courier to shoppers; null keeps the default (shown). */
    showName: boolean('show_name'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('delivery_route_setting_key').on(t.storeId, t.key)],
)

/**
 * One parcel's route on an order whose cart shipped from more than one location
 * (`OrderDeliveryRoute.parcels`): the courier quoted for it at checkout, so booking that parcel
 * uses its own (`deliveryForParcel` in core). Owner, 12 Nov 2026: each parcel keeps its courier.
 * The order's own route fields are then the first parcel's; absent for a one-location order.
 */
export type OrderDeliveryParcelRoute = {
  /** Where the parcel leaves from (its fulfilment order's location). */
  locationId: string
  /** A pre-order parcel (its fulfilment order starts `on_hold`). */
  onHold: boolean
  /**
   * The fulfilment order made for it when the order was placed, so booking finds this route
   * even after a pre-order parcel is released (no longer `on_hold`) at a location that also
   * has another parcel. Absent on orders saved before it was stamped.
   */
  fulfillmentOrderId?: string | undefined
  /**
   * The variants this parcel carries, as checkout priced it. Several parcels at one location
   * (a cart split by product rules, owner 21 Nov 2026) are told apart by these: placing the
   * order makes one fulfilment order per route. Absent on orders saved before 21 Nov 2026.
   */
  variantIds?: string[] | undefined
  /** Same shape as `OrderDeliveryRoute.route`. */
  route: {
    key: string
    providerId: string
    channel: 'direct' | 'aggregator'
    carrier: string
    serviceId: string
    serviceLabel: string
  } | null
  insured: boolean
  insurancePaise: number | null
  markupPaise: number
  courierCostPaise: number | null
  promisedEarliest: string | null
  promisedLatest: string | null
}

/**
 * SOURCE OF TRUTH: courierRefusal
 * WHAT:  A courier service that gave no tracking number for a PIN code ("AWB allocation failed"),
 *        kept so the booking screen can mark that row "Failed earlier today" for 24 hours.
 * WHY:   RapidShyp lists Amazon Shipping Surface as serviceable for a PIN code and then cannot
 *        book it (#2627, #2628, 23 Dec 2026): the list alone cannot tell staff it will fail.
 */
export const courierRefusal = pgTable(
  'courier_refusal',
  {
    id: id(),
    storeId: storeId(),
    providerId: text('provider_id').notNull(),
    /** The courier's own service id (RapidShyp courier code); '' when the booking named none. */
    serviceId: text('service_id').notNull().default(''),
    serviceLabel: text('service_label').notNull().default(''),
    pincode: text('pincode').notNull(),
    /** The courier's own words. */
    reason: text('reason').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [index('courier_refusal_lookup').on(t.storeId, t.pincode, t.createdAt)],
)
