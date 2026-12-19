/**
 * The Quantity breaks app (`quantityBreaks.*`): its deals (list, read, save, pause, duplicate,
 * delete), what they brought in, the product the editor previews on, and the cart switches. A deal
 * changes what shoppers pay, so every write needs discounts write access; the app must be
 * installed. Its refusals (a product already in another live deal) reach the admin with their words.
 */
import {
  DealInputSchema,
  DealNotFound,
  DealOverlap,
  dealNumbers,
  dealPreview,
  deleteDeal,
  duplicateDeal,
  getDeal,
  listDeals,
  permissions,
  QuantityBreaksSettingsSchema,
  quantityBreakStats,
  quantityBreaksState,
  saveDeal,
  saveQuantityBreaksSettings,
  setDealLive,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can } from '../procedures'

type Ctx = { tx: StoreTx; scope: { storeId: string } }

const ctxOf = (context: Ctx) => ({ storeId: context.scope.storeId, tx: context.tx })

/** The store's app state; PRECONDITION_FAILED when it has not installed the app. */
async function requireApp(context: Ctx) {
  const state = await quantityBreaksState(context.tx, context.scope.storeId)
  if (!state.installed) {
    throw new ORPCError('PRECONDITION_FAILED', { message: 'Install the Quantity breaks app first' })
  }
  return state
}

/** Run a deal action behind the installed check, its refusals as API errors. */
async function withDeals<T>(
  context: Ctx,
  work: (ctx: ReturnType<typeof ctxOf>) => Promise<T>,
): Promise<T> {
  await requireApp(context)
  try {
    return await work(ctxOf(context))
  } catch (err) {
    if (err instanceof DealNotFound) throw new ORPCError('NOT_FOUND', { message: 'Deal not found' })
    if (err instanceof DealOverlap) {
      throw new ORPCError('CONFLICT', { message: err.message, data: { conflict: err.conflict } })
    }
    throw err
  }
}

const byId = z.object({ id: z.uuid() })
const scope = z.object({
  appliesTo: z.enum(['products', 'collections', 'all']),
  appliesToIds: z.array(z.uuid()).max(500).default([]),
})

export const quantityBreaksRouter = {
  /** Every deal with its last 30 days, and the totals against the 30 days before. */
  overview: can(permissions.DISCOUNTS_READ).handler(({ context }) =>
    withDeals(context, async (ctx) => ({
      deals: await listDeals(ctx),
      stats: await quantityBreakStats(ctx),
    })),
  ),

  /** One deal and what it brought in since it began. */
  get: can(permissions.DISCOUNTS_READ)
    .input(byId)
    .handler(({ context, input }) =>
      withDeals(context, async (ctx) => ({
        deal: await getDeal(ctx, input.id),
        numbers: await dealNumbers(ctx, input.id),
      })),
    ),

  /** The first product a deal covers, to preview its cards with real prices. */
  preview: can(permissions.DISCOUNTS_READ)
    .input(scope)
    .handler(({ context, input }) => withDeals(context, (ctx) => dealPreview(ctx, input))),

  /** Create (no id) or save a deal; refused when one of its products is in another live deal. */
  save: can(permissions.DISCOUNTS_WRITE)
    .input(z.object({ id: z.uuid().optional(), deal: DealInputSchema }))
    .handler(({ context, input }) =>
      withDeals(context, (ctx) => saveDeal(ctx, input.deal, input.id)),
    ),

  /** Pause a deal, or put it live again. */
  setLive: can(permissions.DISCOUNTS_WRITE)
    .input(byId.extend({ live: z.boolean() }))
    .handler(({ context, input }) =>
      withDeals(context, async (ctx) => {
        await setDealLive(ctx, input.id, input.live)
        return { ok: true }
      }),
    ),

  /** A paused copy of a deal. */
  duplicate: can(permissions.DISCOUNTS_WRITE)
    .input(byId)
    .handler(({ context, input }) => withDeals(context, (ctx) => duplicateDeal(ctx, input.id))),

  delete: can(permissions.DISCOUNTS_WRITE)
    .input(byId)
    .handler(({ context, input }) =>
      withDeals(context, async (ctx) => {
        await deleteDeal(ctx, input.id)
        return { ok: true }
      }),
    ),

  /** What the cart shows about a deal. */
  settings: can(permissions.DISCOUNTS_READ).handler(
    async ({ context }) => (await requireApp(context)).settings,
  ),

  saveSettings: can(permissions.DISCOUNTS_WRITE)
    .input(QuantityBreaksSettingsSchema)
    .handler(async ({ context, input }) => {
      await requireApp(context)
      return saveQuantityBreaksSettings(context.tx, context.scope.storeId, input)
    }),
}
