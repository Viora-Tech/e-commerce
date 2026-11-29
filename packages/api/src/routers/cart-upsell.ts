/**
 * The Cart drawer & upsells app (`cartUpsell.*`): its state, saving the editor's draft, Publish
 * (which writes the reward tiers' and the upsell's automatic discounts) and Unpublish, and the
 * products the editor previews with. Publish changes what shoppers pay, so it needs discounts
 * write access.
 */
import {
  CartDrawerIncomplete,
  CartDrawerNotSetUp,
  cartDrawerState,
  cartPreviewProducts,
  cartUpsellInstalled,
  permissions,
  publishCartDrawer,
  saveCartDrawerDraft,
  unpublishCartDrawer,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can, PAGE_SIZE_MAX } from '../procedures'

type Ctx = { tx: StoreTx; scope: { storeId: string } }

const ctxOf = (context: Ctx) => ({ storeId: context.scope.storeId, tx: context.tx })

/** PRECONDITION_FAILED when the store has not installed the app. */
async function requireInstalled(context: Ctx): Promise<void> {
  if (!(await cartUpsellInstalled(context.tx, context.scope.storeId))) {
    throw new ORPCError('PRECONDITION_FAILED', { message: 'Install the Cart drawer app first' })
  }
}

export const cartUpsellRouter = {
  /** The drawer's draft and live config, and when it was last published. */
  state: can(permissions.DISCOUNTS_READ).handler(async ({ context }) => {
    await requireInstalled(context)
    return cartDrawerState(ctxOf(context))
  }),

  /** Products for the live preview and the upsell picker: the ids given, or the newest few. */
  previewProducts: can(permissions.DISCOUNTS_READ)
    .input(z.object({ ids: z.array(z.uuid()).max(PAGE_SIZE_MAX).default([]) }))
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      return cartPreviewProducts(ctxOf(context), input.ids)
    }),

  /** Save the editor's draft (shoppers see nothing until Publish). */
  saveDraft: can(permissions.DISCOUNTS_WRITE)
    .input(z.object({ config: z.unknown() }))
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      return saveCartDrawerDraft(ctxOf(context), input.config)
    }),

  /** Make the draft live and write its reward and upsell discounts. */
  publish: can(permissions.DISCOUNTS_WRITE).handler(async ({ context }) => {
    await requireInstalled(context)
    try {
      return await publishCartDrawer(ctxOf(context))
    } catch (err) {
      if (err instanceof CartDrawerNotSetUp || err instanceof CartDrawerIncomplete) {
        throw new ORPCError('PRECONDITION_FAILED', { message: err.message })
      }
      throw err
    }
  }),

  /** Take the drawer off the store and switch its discounts off. */
  unpublish: can(permissions.DISCOUNTS_WRITE).handler(async ({ context }) => {
    await requireInstalled(context)
    await unpublishCartDrawer(ctxOf(context))
    return { ok: true }
  }),
}
