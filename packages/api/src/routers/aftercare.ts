/** SOURCE OF TRUTH: aftercare routes — WHAT: exchanges, warranty claims and claims to the brand (Orders → Returns), and the warranty lengths in Settings / WHY: the steps every return shares stay in routers/returns.ts; with both features off nothing here is called except `summary` */
import {
  AnswerBrandClaimSchema,
  answerBrandClaim,
  answerOffer,
  askBrandAgain,
  deleteWarrantyRule,
  holdLonger,
  listWarrantyRules,
  permissions,
  repairItem,
  requestWarranty,
  returnLabel,
  SendBrandClaimSchema,
  saveTestResult,
  saveWarrantyRule,
  sendBrandClaim,
  sendItemBack,
  sendNewItem,
  setClaimsBlocked,
  settleFee,
  storeBrands,
  WARRANTY_PROBLEMS,
  WARRANTY_TEST_RESULTS,
  WarrantyRuleSchema,
  waitingBrandClaims,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { z } from 'zod'
import { can } from '../procedures'
import {
  aftercareDetail,
  aftercareSummary,
  claimOrder,
  offerStoreReturn,
  refuseKindly,
} from '../services/aftercare.service'

const byId = z.object({ id: z.uuid() })
const storeOf = (context: { tx: StoreTx; scope: { storeId: string } }) => ({
  tx: context.tx,
  storeId: context.scope.storeId,
})
const text = (max: number) => z.string().trim().max(max)

export const aftercareRouter = {
  /** Which kinds the shop takes, and how many claims wait for a brand's answer. */
  summary: can(permissions.ORDERS_READ).handler(({ context }) =>
    aftercareSummary(storeOf(context)),
  ),

  /**
   * "Block from claims" or "Allow claims again" for one customer (the customer page and the
   * claim page). Blocked, they can not open a claim online; staff still can for them.
   */
  blockClaims: can(permissions.CUSTOMERS_WRITE)
    .input(z.object({ customerId: z.uuid(), blocked: z.boolean() }))
    .handler(({ context, input }) =>
      refuseKindly(() =>
        setClaimsBlocked(
          storeOf(context),
          input.customerId,
          input.blocked,
          context.session.user.email,
        ),
      ),
    ),

  /** One exchange or warranty claim: the swap, the held item, cover, the test and GST facts. */
  get: can(permissions.ORDERS_READ)
    .input(byId)
    .handler(({ context, input }) => aftercareDetail(storeOf(context), input.id)),

  /** The wanted size sold out: offer another size, waiting for stock, store credit or a refund. */
  offer: can(permissions.ORDERS_WRITE)
    .input(
      byId.extend({
        choice: z.enum(['variant', 'wait', 'store_credit', 'refund']),
        variantId: z.uuid().optional(),
        expectedOn: z.iso.date().nullish(),
      }),
    )
    .handler(({ context, input: { id, ...offer } }) =>
      refuseKindly(() => offerStoreReturn(storeOf(context), id, offer)),
    ),

  /** The customer answered the offer by phone or chat. */
  answerOffer: can(permissions.ORDERS_WRITE)
    .input(byId.extend({ yes: z.boolean() }))
    .handler(({ context, input }) =>
      refuseKindly(() => answerOffer(storeOf(context), input.id, { yes: input.yes })),
    ),

  /** Keep the new item off sale for the shop's hold days from today. */
  holdLonger: can(permissions.ORDERS_WRITE)
    .input(byId)
    .handler(({ context, input }) => refuseKindly(() => holdLonger(storeOf(context), input.id))),

  /** Note that the exchange fee or repair price was paid, or let it go. Takes no payment. */
  settleFee: can(permissions.ORDERS_WRITE)
    .input(byId.extend({ how: z.enum(['paid', 'waived']) }))
    .handler(({ context, input }) =>
      refuseKindly(() => settleFee(storeOf(context), input.id, input.how)),
    ),

  /** Make the free order for the new item, linked to the old order. It is not a sale. */
  sendNewItem: can(permissions.ORDERS_WRITE, () => [permissions.DRAFTS_WRITE])
    .input(byId)
    .handler(({ context, input }) =>
      refuseKindly(() => sendNewItem(storeOf(context), input.id, context.session.user.email)),
    ),

  /** Save what staff found when they tested a claimed item. */
  saveTest: can(permissions.ORDERS_WRITE)
    .input(byId.extend({ result: z.enum(WARRANTY_TEST_RESULTS), note: text(1000).nullish() }))
    .handler(({ context, input: { id, ...test } }) =>
      refuseKindly(() => saveTestResult(storeOf(context), id, test)),
    ),

  /** Repair a claimed item, free or for a price the customer pays first. */
  repair: can(permissions.ORDERS_WRITE)
    .input(byId.extend({ pricePaise: z.number().int().min(0).max(100_000_000) }))
    .handler(({ context, input }) =>
      refuseKindly(() => repairItem(storeOf(context), input.id, input.pricePaise)),
    ),

  /** Note that a claimed item is on its way back to the customer. Books no courier. */
  sendItemBack: can(permissions.ORDERS_WRITE)
    .input(byId.extend({ courier: text(80).nullish(), waybill: text(80).nullish() }))
    .handler(({ context, input: { id, ...parcel } }) =>
      refuseKindly(() => sendItemBack(storeOf(context), id, parcel, context.session.user.email)),
    ),

  /** An order's items with their warranty end dates, for the "Create claim" page. */
  getClaimOrder: can(permissions.ORDERS_READ)
    .input(z.object({ orderId: z.uuid() }))
    .handler(({ context, input }) => claimOrder(storeOf(context), input.orderId)),

  /** Open a warranty claim for a customer who asked by phone or chat. */
  createClaim: can(permissions.ORDERS_WRITE)
    .input(
      z.object({
        orderId: z.uuid(),
        orderLineId: z.uuid(),
        problem: z.enum(WARRANTY_PROBLEMS),
        note: text(1000).nullish(),
        serialNumber: text(100).nullish(),
        photos: z.array(z.url()).max(4).optional(),
        videoUrl: z.url().nullish(),
        wantedPickup: z.enum(['courier', 'customer']).nullish(),
      }),
    )
    .handler(({ context, input }) =>
      refuseKindly(() => requestWarranty(storeOf(context), { ...input, requestedBy: 'merchant' })),
    ),

  /**
   * Open one claim for each faulty item of an order, all or none. `back`: how they come back;
   * `here` when staff already hold them, which opens the claims as received.
   */
  createClaims: can(permissions.ORDERS_WRITE)
    .input(
      z.object({
        orderId: z.uuid(),
        items: z
          .array(
            z.object({
              orderLineId: z.uuid(),
              problem: z.enum(WARRANTY_PROBLEMS),
              note: text(1000).nullish(),
              serialNumber: text(100).nullish(),
            }),
          )
          .min(1)
          .max(20),
        photos: z.array(z.url()).max(4).optional(),
        videoUrl: z.url().nullish(),
        back: z.enum(['courier', 'customer', 'later', 'here']),
        condition: z.enum(['used', 'damaged']).default('damaged'),
      }),
    )
    .handler(({ context, input }) =>
      refuseKindly(async () => {
        const { items, back, condition, ...shared } = input
        const by = context.session.user.email
        const made: { id: string; label: string }[] = []
        // One after the other: each claim takes the next number and counts what is left.
        for (const item of items) {
          const row = await requestWarranty(storeOf(context), {
            ...shared,
            ...item,
            wantedPickup: back === 'courier' || back === 'customer' ? back : null,
            alreadyBack: back === 'here' ? { condition, by } : undefined,
            requestedBy: 'merchant',
          })
          made.push({ id: row.id, label: returnLabel(row.number) })
        }
        return made
      }),
    ),

  /** Claims sent to a brand with no answer yet, the longest wait first. */
  listBrandClaims: can(permissions.ORDERS_READ).handler(({ context }) =>
    waitingBrandClaims(storeOf(context)),
  ),

  /** Note that a faulty item was claimed from its brand. Koomerce does not write to the brand. */
  sendBrandClaim: can(permissions.ORDERS_WRITE)
    .input(SendBrandClaimSchema)
    .handler(({ context, input }) => refuseKindly(() => sendBrandClaim(storeOf(context), input))),

  /** Save the brand's answer; an approved credit joins the two orders' profit. */
  answerBrandClaim: can(permissions.ORDERS_WRITE)
    .input(AnswerBrandClaimSchema)
    .handler(({ context, input }) =>
      refuseKindly(() => answerBrandClaim(storeOf(context), input, context.session.user.email)),
    ),

  /** Ask the brand again: the claim waits from today and its old answer is cleared. */
  askBrandAgain: can(permissions.ORDERS_WRITE)
    .input(byId)
    .handler(({ context, input }) =>
      refuseKindly(() => askBrandAgain(storeOf(context), input.id, context.session.user.email)),
    ),

  /** Settings: what customers can ask for by brand, collection or product, and the brands sold. */
  listWarrantyRules: can(permissions.SETTINGS_READ).handler(async ({ context }) => ({
    rules: await listWarrantyRules(storeOf(context)),
    brands: await storeBrands(storeOf(context)),
  })),

  /** Add or change the rule of one brand, collection or product (warranty, refund, exchange). */
  saveWarrantyRule: can(permissions.SETTINGS_MANAGE)
    .input(WarrantyRuleSchema)
    .handler(({ context, input }) => refuseKindly(() => saveWarrantyRule(storeOf(context), input))),

  /** Remove a rule: those items follow "All other products" again. */
  deleteWarrantyRule: can(permissions.SETTINGS_MANAGE)
    .input(byId)
    .handler(({ context, input }) => deleteWarrantyRule(storeOf(context), input.id)),
}
