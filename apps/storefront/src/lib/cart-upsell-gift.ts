import 'server-only'
import type { DrawerData } from '@commerce/blocks/cart-upsell'
import {
  type CartDrawerConfig,
  type GiftMemory,
  giftTierStates,
  parseGiftMemory,
  planGiftSync,
} from '@commerce/core'
import { cookies } from 'next/headers'
import { setQuantityAction } from './cart-actions'

/**
 * The Cart drawer's automatic gift (`rewards.autoGift`): the drawer puts a reached gift tier's
 * gift in and takes it out again when the tier is lost (`planGiftSync`). Which gifts it put in,
 * and which the shopper took out, live in a session cookie (no column on the cart line).
 */

/** The session cookie with the gift memory; httpOnly, gone when the browser closes. */
const GIFT_COOKIE = 'cu_gift'

/**
 * Brings the cart in line with the gift tiers. `add` puts one unit in (the drawer's own add, so
 * the analytics count it as a gift) and resolves with a refusal or undefined. True when the cart
 * changed, so the caller reads the drawer again.
 */
export async function syncAutoGift(
  config: CartDrawerConfig,
  data: DrawerData,
  add: (variantId: string) => Promise<{ error: string } | undefined>,
): Promise<boolean> {
  const tiers = giftTierStates(config, data)
  if (tiers.length === 0) return false
  const jar = await cookies()
  const plan = planGiftSync(tiers, data.lines, parseGiftMemory(jar.get(GIFT_COOKIE)?.value))
  let memory: GiftMemory = plan.memory
  let changed = plan.set.length > 0
  for (const a of plan.add) {
    const refused = await add(a.variantId).catch(() => ({ error: '' }))
    if (!refused) {
      changed = true
      continue
    }
    // Sold out or refused by the cart: not offered again this session, never retried in a loop.
    memory = {
      added: memory.added.filter((id) => id !== a.productId),
      declined: [...memory.declined.filter((id) => id !== a.productId), a.productId].slice(-8),
    }
  }
  for (const s of plan.set) await setQuantityAction(s.lineId, s.quantity)
  if (plan.changed || memory !== plan.memory) {
    jar.set(GIFT_COOKIE, JSON.stringify(memory), { httpOnly: true, sameSite: 'lax', path: '/' })
  }
  return changed
}
