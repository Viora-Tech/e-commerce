/** SOURCE OF TRUTH: the Cart drawer Discounts page's plain words for an app discount — WHAT: its reward ("10% off", "Free gift") and its triggers ("Cart total ₹999 or more · 2 products in the cart") from the builder form / WHY: the list rows and the builder's trigger and reward rows say the same thing */
import type {
  AppDiscountForm,
  AppDiscountReward,
  AppDiscountTrigger,
} from '@commerce/core/cart-upsell'
import type { cartUpsellDiscountsContent } from '@/data/cart-upsell-discounts'
import type { Formatters } from '@/lib/format'

type Describe = (typeof cartUpsellDiscountsContent)['describe']

/** The reward in a few words. */
export function rewardText(r: AppDiscountReward, d: Describe, f: Formatters): string {
  if (r.kind === 'percent') return d.percent(String(r.value / 100))
  if (r.kind === 'fixed') return d.fixed(f.moneyWhole(r.paise))
  if (r.kind === 'freeShipping') return d.freeShipping
  return d.gift
}

/** One trigger in a few words. */
export function triggerText(t: AppDiscountTrigger, d: Describe, f: Formatters): string {
  if (t.kind === 'products') return d.products(t.ids.length)
  if (t.kind === 'collections') return d.collections(t.ids.length)
  if (t.kind === 'cartTotal') return d.cartTotal(f.moneyWhole(t.paise))
  return d.cartQuantity(t.quantity)
}

/** Every trigger, joined; "Every cart" when there is none. */
export function whenText(form: AppDiscountForm, d: Describe, f: Formatters): string {
  return form.triggers.length
    ? form.triggers.map((t) => triggerText(t, d, f)).join(' · ')
    : d.always
}
