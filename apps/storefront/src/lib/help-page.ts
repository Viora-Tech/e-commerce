import 'server-only'
import {
  loadReturnPolicy,
  metaobjectsByType,
  parseCheckoutSettings,
  parseShippingSettings,
  readStoreProfile,
} from '@commerce/core'
import { store } from '@commerce/db'
import { formatMoney } from '@commerce/money'
import { emiForBuyer } from '@commerce/plugin-emi/offer'
import { eq } from 'drizzle-orm'
import { storeEmiOffers } from './emi-offers'
import { faqFromEntries, type HelpFacts } from './help-faq'
import type { FaqItem } from './help-faq-filter'
import { storeRead } from './store-cache'
import { whatsAppHelp } from './whatsapp-help'

/** The metaobject type the preset "FAQ" makes (Content › Content types › FAQ). */
export const FAQ_TYPE = 'faq'

/** How to reach the shop: Settings › General's email and phone, empty ones left out. */
export type HelpContact = {
  email: string | null
  phone: string | null
  /** `wa.me` link from the phone number, when it is a full mobile number. */
  whatsapp: string | null
}

export type HelpPageData = {
  contact: HelpContact
  /** The merchant's own questions; empty means the page shows the starter list. */
  entries: FaqItem[]
  facts: HelpFacts
}

/**
 * What the Help page needs from the store, cached per store version (the cache trigger covers
 * `store`, `metaobject` and `metaobject_definition`, so a saved setting or entry shows on the
 * next request). Read only; nothing is written.
 */
export function loadHelpPage(storeId: string): Promise<HelpPageData> {
  return storeRead(storeId, 'help-page', async (tx) => {
    const ctx = { tx, storeId }
    const [profile, policy, rows, entries, emi] = await Promise.all([
      readStoreProfile(ctx),
      loadReturnPolicy(ctx),
      tx
        .select({ shipping: store.shipping, preferences: store.preferences })
        .from(store)
        .where(eq(store.id, storeId)),
      metaobjectsByType(ctx, FAQ_TYPE, { limit: 100 }),
      storeEmiOffers(tx, storeId),
    ])
    const ship = parseShippingSettings(rows[0]?.shipping).policy
    const cod = parseCheckoutSettings(rows[0]?.preferences).cod
    const email = profile.contactEmail.trim() || null
    const phone = profile.contactPhone.trim() || null
    return {
      contact: { email, phone, whatsapp: whatsAppHelp(phone) },
      entries: faqFromEntries(entries),
      facts: {
        cutoff: ship.cutoff,
        workingDays: ship.workingDays,
        transit: { min: ship.defaultMinTransitDays, max: ship.defaultMaxTransitDays },
        cod: {
          on: ship.codAllowed,
          limit: cod.maxOrderPaise > 0 ? formatMoney(cod.maxOrderPaise) : null,
        },
        // What an ordinary shopper sees: a sandbox-only gateway (staff only) does not count.
        emi: emi.config !== null && emiForBuyer(emi.config, { staff: false }) !== null,
        returns: { open: policy.enabled, windowDays: policy.windowDays },
        warranty: {
          on: policy.warranty.enabled,
          length: policy.warranty.length,
          unit: policy.warranty.unit,
        },
        cancel: policy.selfService.cancel,
        changeAddress: policy.selfService.changeAddress,
      },
    }
  })
}
