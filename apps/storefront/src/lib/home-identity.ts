import 'server-only'
import { liveThemeSettings, parsePreferences } from '@commerce/core'
import { productOfferPolicies } from '@commerce/core/offer-policies'
import { StoreAddressSchema } from '@commerce/core/store-settings'
import { store } from '@commerce/db'
import { eq } from 'drizzle-orm'
import { liveLiquidLogoUrl } from './inbox-logo'
import { socialProfiles } from './seo'
import { storeRead } from './store-cache'

/**
 * What the home page's store markup (`storeGraph`) says about the store: name, logo (an
 * imported theme's header logo first, as the share picture picks it, else our brand logo),
 * social profiles, contact, address, and the returns and India shipping of a rupee store.
 * Shared by the React home page and the plain one, so both write the same JSON-LD.
 */
export async function homeIdentity(storeId: string, origin: string) {
  const liquidLogo = await liveLiquidLogoUrl(storeId)
  const facts = await storeRead(storeId, `home-identity|${liquidLogo ?? ''}`, async (tx) => {
    const [s] = await tx.select().from(store).where(eq(store.id, storeId))
    const theme = await liveThemeSettings(tx, storeId)
    const address = StoreAddressSchema.safeParse(s?.address ?? {})
    return {
      name: s?.name ?? '',
      logo: liquidLogo ?? theme.brand.logo?.url ?? null,
      sameAs: socialProfiles(theme.social.links),
      description: parsePreferences(s?.preferences).seo.description || undefined,
      email: s?.contactEmail,
      phone: s?.contactPhone,
      address: address.success ? address.data : null,
      // India rates and returns are rupee facts, as on the product offers.
      policies: (s?.currency ?? 'INR') === 'INR' ? await productOfferPolicies(tx, storeId) : null,
    }
  })
  const { logo, ...rest } = facts
  return { ...rest, logoUrl: logo ? new URL(logo, origin).href : null, origin }
}
