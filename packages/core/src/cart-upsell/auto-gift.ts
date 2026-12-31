/** SOURCE OF TRUTH: the automatic free gift — WHAT: what the drawer must add or take out so a reached gift tier's gift is in the cart and a gift it put in leaves when the tier is lost (`planGiftSync`), the session memory of that (`parseGiftMemory`), and the gift lines marked for the drawer (`markGiftLines`) / WHY: the gift's price comes off through the tier's own automatic discount (written on Publish), so the cart only needs the line; the memory keeps a shopper's "no thanks" and never removes a gift the shopper chose themselves. Pure */
import type { DrawerData } from '@commerce/blocks/cart-upsell'
import { z } from 'zod'
import type { CartDrawerConfig } from './schemas'

/** Gift products the drawer put in, and the ones the shopper took out (not added again). */
export type GiftMemory = { added: string[]; declined: string[] }

const MAX_REMEMBERED = 8

const GiftMemorySchema = z.object({
  added: z.array(z.uuid()).max(MAX_REMEMBERED).default([]),
  declined: z.array(z.uuid()).max(MAX_REMEMBERED).default([]),
})

/** The memory from its cookie value; empty when missing or not ours. */
export function parseGiftMemory(raw: string | null | undefined): GiftMemory {
  if (!raw) return { added: [], declined: [] }
  try {
    const r = GiftMemorySchema.safeParse(JSON.parse(raw))
    return r.success ? r.data : { added: [], declined: [] }
  } catch {
    return { added: [], declined: [] }
  }
}

/** A gift tier as the sync reads it: its gift, and whether the cart earns it now. */
export type GiftTierState = { productId: string; variantId: string; earned: boolean }

/** The gift tiers of a config with the bar's reached state (reached and not taken over). */
export function giftTierStates(config: CartDrawerConfig, data: DrawerData): GiftTierState[] {
  if (!config.rewards.autoGift || !data.rewards) return []
  const byId = new Map(data.rewards.tiers.map((t) => [t.id, t]))
  return config.rewards.tiers.flatMap((t) => {
    if (t.reward.kind !== 'gift' || !t.reward.productId || !t.reward.variantId) return []
    const bar = byId.get(t.id)
    if (!bar) return []
    return [
      {
        productId: t.reward.productId,
        variantId: t.reward.variantId,
        earned: bar.reached && !bar.superseded,
      },
    ]
  })
}

export type GiftSyncPlan = {
  /** Variants to add, one each. */
  add: { productId: string; variantId: string }[]
  /** Lines to set to a new quantity (0 takes the line out). */
  set: { lineId: string; quantity: number }[]
  memory: GiftMemory
  /** Whether the memory changed (the cookie is written again). */
  changed: boolean
}

/**
 * What to do so the cart matches the gift tiers. Earned and not in the cart: add it, unless the
 * shopper took out the one the drawer put in (then it is declined for the session). Not earned
 * and in the cart: take one out, only when the drawer put it in. A gift the shopper added
 * themselves is never touched.
 */
export function planGiftSync(
  tiers: readonly GiftTierState[],
  lines: readonly { id: string; productId: string; quantity: number }[],
  memory: GiftMemory,
): GiftSyncPlan {
  const added = new Set(memory.added)
  const declined = new Set(memory.declined)
  const add: GiftSyncPlan['add'] = []
  const set: GiftSyncPlan['set'] = []
  const seen = new Set<string>()
  for (const t of tiers) {
    if (seen.has(t.productId)) continue
    seen.add(t.productId)
    const line = lines.find((l) => l.productId === t.productId)
    if (t.earned && !line) {
      if (added.has(t.productId)) {
        added.delete(t.productId)
        declined.add(t.productId)
      } else if (!declined.has(t.productId)) {
        add.push({ productId: t.productId, variantId: t.variantId })
        added.add(t.productId)
      }
    } else if (!t.earned && line && added.has(t.productId)) {
      set.push({ lineId: line.id, quantity: Math.max(0, line.quantity - 1) })
      added.delete(t.productId)
    } else if (!t.earned && !line) {
      added.delete(t.productId)
    }
  }
  const next = {
    added: [...added].slice(-MAX_REMEMBERED),
    declined: [...declined].slice(-MAX_REMEMBERED),
  }
  const changed =
    next.added.join() !== memory.added.join() || next.declined.join() !== memory.declined.join()
  return { add, set, memory: next, changed }
}

/**
 * The drawer data with each earned gift's line marked (`gift`): one unit, while its tier's
 * discount takes it off, so the line can say Free and offer its variants.
 */
export function markGiftLines(config: CartDrawerConfig, data: DrawerData): DrawerData {
  if (!config.rewards.autoGift || !data.rewards) return data
  const byId = new Map(data.rewards.tiers.map((t) => [t.id, t]))
  const free = new Set(
    config.rewards.tiers.flatMap((t) => {
      const bar = byId.get(t.id)
      return t.reward.kind === 'gift' && bar?.applied && !bar.superseded ? [t.reward.productId] : []
    }),
  )
  if (free.size === 0) return data
  return {
    ...data,
    lines: data.lines.map((l) =>
      free.has(l.productId) && l.quantity === 1 ? { ...l, gift: true as const } : l,
    ),
  }
}
