import { settingsSecret } from '@commerce/config'
import {
  CUSTOM_REASON_MAX_LENGTH,
  CUSTOM_REASON_PREFIX,
  ExchangeRulesSchema,
  GoogleReturnsSchema,
  MAX_CUSTOM_REASONS,
  permissions,
  REFUND_METHODS,
  RETURN_KINDS,
  RETURN_REASONS,
  RETURN_RESOLUTIONS,
  RETURN_STATUSES,
  RefundFeeSchema,
  SelfServiceSchema,
  WarrantyRulesSchema,
} from '@commerce/core'
import { z } from 'zod'
import { can, PAGE_SIZE_MAX, SEARCH_MAX } from '../procedures'
import { storeRegistries } from '../services/apps.service'
import {
  approveStoreReturn,
  arrangeStoreReturnPickup,
  closeStoreReturn,
  createStoreReturn,
  exchangeStoreReturn,
  listStoreReturns,
  orderReturns,
  receiveStoreReturn,
  refundStoreReturn,
  rejectStoreReturn,
  reshipStoreReturn,
  restockStoreReturn,
  returnDetail,
  setStoreReturnCourierCost,
  storeCreditStoreReturn,
  storeReturnCounts,
  storeReturnPolicy,
  storeRtoSummary,
  updateStoreReturnPolicy,
} from '../services/returns.service'
import { serialListInput } from './serial-input'

const pickup = z.discriminatedUnion('method', [
  z.object({ method: z.literal('courier'), providerId: z.string().min(1).max(60) }),
  z.object({ method: z.literal('customer') }),
  z.object({ method: z.literal('later') }),
])

/**
 * Orders → Returns: customer returns and RTO tasks. Reading is orders.read;
 * deciding and receiving is orders.write; anything that moves money is
 * orders.refund; re-shipping books a courier, so orders.fulfil.
 */
export const returnsRouter = {
  list: can(permissions.ORDERS_READ)
    .input(
      z.object({
        page: z.number().int().min(1).default(1),
        perPage: z.number().int().min(1).max(PAGE_SIZE_MAX).default(25),
        status: z.array(z.enum(RETURN_STATUSES)).max(7).optional(),
        kind: z.enum(RETURN_KINDS).optional(),
        search: z.string().trim().max(SEARCH_MAX).optional(),
        /** The filter panel's Reason, Outcome and Asked on. */
        reasons: z.array(z.enum(RETURN_REASONS)).max(RETURN_REASONS.length).optional(),
        resolutions: z.array(z.enum(RETURN_RESOLUTIONS)).max(RETURN_RESOLUTIONS.length).optional(),
        requestedFrom: z.iso.datetime().optional(),
        requestedTo: z.iso.datetime().optional(),
      }),
    )
    .handler(({ context, input }) => listStoreReturns(context.tx, context.scope.storeId, input)),

  counts: can(permissions.ORDERS_READ).handler(({ context }) =>
    storeReturnCounts(context.tx, context.scope.storeId),
  ),

  get: can(permissions.ORDERS_READ)
    .input(z.object({ id: z.uuid() }))
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return returnDetail(context.tx, context.scope.storeId, shipping, settingsSecret(), input.id)
    }),

  /** The order page's Returns card: what can still go back and every return so far. */
  forOrder: can(permissions.ORDERS_READ)
    .input(z.object({ orderId: z.uuid() }))
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return orderReturns(context.tx, context.scope.storeId, shipping, input.orderId)
    }),

  /** Open a return on the shopper's behalf. Not held to the window; never more than shipped. */
  create: can(permissions.ORDERS_WRITE)
    .input(
      z.object({
        orderId: z.uuid(),
        lines: z
          .array(z.object({ orderLineId: z.uuid(), quantity: z.number().int().min(1).max(999) }))
          .min(1)
          .max(100),
        reason: z.union([
          z.enum(RETURN_REASONS),
          z
            .string()
            .startsWith(CUSTOM_REASON_PREFIX)
            .max(CUSTOM_REASON_PREFIX.length + CUSTOM_REASON_MAX_LENGTH),
        ]),
        note: z.string().trim().max(1000).optional(),
      }),
    )
    .handler(({ context, input }) => createStoreReturn(context.tx, context.scope.storeId, input)),

  approve: can(permissions.ORDERS_WRITE)
    .input(z.object({ id: z.uuid(), pickup }))
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return approveStoreReturn(
        context.tx,
        context.scope.storeId,
        shipping,
        settingsSecret(),
        input.id,
        input.pickup,
      )
    }),

  arrangePickup: can(permissions.ORDERS_FULFIL)
    .input(z.object({ id: z.uuid(), pickup }))
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return arrangeStoreReturnPickup(
        context.tx,
        context.scope.storeId,
        shipping,
        settingsSecret(),
        input.id,
        input.pickup,
      )
    }),

  reject: can(permissions.ORDERS_WRITE)
    .input(z.object({ id: z.uuid(), note: z.string().trim().min(1).max(1000) }))
    .handler(({ context, input }) =>
      rejectStoreReturn(context.tx, context.scope.storeId, input.id, input.note),
    ),

  receive: can(permissions.ORDERS_WRITE)
    .input(
      z.object({
        id: z.uuid(),
        condition: z.enum(['good', 'damaged', 'used']),
        note: z.string().trim().max(1000).optional(),
        restock: z.boolean().optional(),
        /** Serial numbers scanned off the items; left out, worked out when there is no doubt. */
        serials: serialListInput.optional(),
      }),
    )
    .handler(({ context, input }) =>
      receiveStoreReturn(context.tx, context.scope.storeId, input.id, {
        ...input,
        by: context.session.user.email,
      }),
    ),

  restock: can(permissions.ORDERS_WRITE)
    .input(z.object({ id: z.uuid(), serials: serialListInput.optional() }))
    .handler(({ context, input }) =>
      restockStoreReturn(context.tx, context.scope.storeId, input.id, {
        serials: input.serials,
        by: context.session.user.email,
      }),
    ),

  close: can(permissions.ORDERS_WRITE)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) => closeStoreReturn(context.tx, context.scope.storeId, input.id)),

  refund: can(permissions.ORDERS_REFUND)
    .input(
      z.object({
        id: z.uuid(),
        amountPaise: z.number().int().positive(),
        /** Paid back by hand (UPI, bank transfer, cash): recorded, no gateway call. */
        method: z.enum(REFUND_METHODS).exclude(['store_credit']).optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      const { payments } = await storeRegistries(context.tx, context.scope.storeId)
      return refundStoreReturn(
        context.tx,
        context.scope.storeId,
        payments,
        settingsSecret(),
        input.id,
        input.amountPaise,
        input.method,
      )
    }),

  /**
   * Settle a received return with store credit: the amount goes onto the store credit balance of
   * the order's customer (never a gift card code); refused for an order with no email or phone.
   */
  storeCredit: can(permissions.ORDERS_REFUND)
    .input(
      z.object({
        id: z.uuid(),
        amountPaise: z.number().int().positive(),
        /** The last day the credit can be spent (`YYYY-MM-DD`); null never expires. */
        expiresOn: z.iso.date().nullish(),
      }),
    )
    .handler(async ({ context, input }) => {
      return storeCreditStoreReturn(
        context.tx,
        context.scope.storeId,
        settingsSecret(),
        input.id,
        input.amountPaise,
        context.session.user.email,
        input.expiresOn,
      )
    }),

  // An exchange makes a draft order: drafts.write too (and its "Needs approval" tick).
  exchange: can(permissions.ORDERS_WRITE, () => [permissions.DRAFTS_WRITE])
    .input(
      z.object({
        id: z.uuid(),
        lines: z
          .array(z.object({ variantId: z.uuid(), quantity: z.number().int().min(1).max(999) }))
          .max(100)
          .optional(),
      }),
    )
    .handler(({ context, input }) => {
      return exchangeStoreReturn(context.tx, context.scope.storeId, input.id, input.lines)
    }),

  reship: can(permissions.ORDERS_FULFIL)
    .input(z.object({ id: z.uuid() }))
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return reshipStoreReturn(
        context.tx,
        context.scope.storeId,
        shipping,
        settingsSecret(),
        input.id,
      )
    }),

  setCourierCost: can(permissions.ORDERS_WRITE)
    .input(z.object({ id: z.uuid(), paise: z.number().int().min(0).max(10_000_000).nullable() }))
    .handler(({ context, input }) =>
      setStoreReturnCourierCost(context.tx, context.scope.storeId, input.id, input.paise),
    ),

  /** Shipments workspace: RTO counts and costs over the last N days. */
  rtoSummary: can(permissions.ORDERS_READ)
    .input(z.object({ sinceDays: z.number().int().min(1).max(365).default(30) }))
    .handler(({ context, input }) =>
      storeRtoSummary(context.tx, context.scope.storeId, input.sinceDays),
    ),

  policy: can(permissions.SETTINGS_READ).handler(({ context }) =>
    storeReturnPolicy(context.tx, context.scope.storeId),
  ),

  savePolicy: can(permissions.SETTINGS_MANAGE)
    .input(
      z.object({
        enabled: z.boolean(),
        windowDays: z.number().int().min(1).max(90),
        reasons: z.array(z.enum(RETURN_REASONS)).min(1),
        customReasons: z
          .array(z.string().trim().min(1).max(CUSTOM_REASON_MAX_LENGTH))
          .max(MAX_CUSTOM_REASONS)
          .optional(),
        restockAutomatically: z.boolean(),
        refundMethod: z.enum(['original', 'store_credit']),
        // Kept: without them every save turned exchanges and auto-approval back off.
        exchanges: z.boolean().optional(),
        exchange: ExchangeRulesSchema.optional(),
        warranty: WarrantyRulesSchema.optional(),
        autoApprove: z
          .object({
            enabled: z.boolean(),
            reasons: z.array(z.enum(RETURN_REASONS)),
            maxValuePaise: z.number().int().min(0),
          })
          .optional(),
        reviewEvery: z.boolean().optional(),
        onePerOrder: z.boolean().optional(),
        unboxingVideo: z.boolean().optional(),
        showLink: z.boolean().optional(),
        refundFee: RefundFeeSchema.optional(),
        selfService: SelfServiceSchema.optional(),
        // Settings › Returns › Returns shown to Google; null puts the markup back on the switch.
        shownToGoogle: GoogleReturnsSchema.nullable().optional(),
      }),
    )
    .handler(({ context, input }) =>
      updateStoreReturnPolicy(context.tx, context.scope.storeId, input),
    ),
}
