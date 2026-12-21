import { loadEnv, settingsSecret } from '@commerce/config'
import {
  checkoutTextFor,
  liveThemeSettings,
  publishedPolicyLinks,
  storeCheckoutCountries,
  storeCheckoutLook,
  storeCheckoutSettings,
  verifyThemePreviewToken,
} from '@commerce/core'
import { THEME_PREVIEW_PARAM } from '@commerce/core/theme-preview'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import CheckoutPreview from '@/components/checkout/checkout-preview'
import PageStyles from '@/components/theme/page-styles'
import { checkoutPreviewCart } from '@/lib/checkout-preview-cart'
import { liveLiquidLogoUrl } from '@/lib/inbox-logo'
import { storeCheckoutMethods, storePaymentMethodRules } from '@/lib/payments'
import { NO_INDEX } from '@/lib/seo'
import { storeSignIn } from '@/lib/sign-in-methods'
import { inStore } from '@/lib/store-context'

type Props = {
  params: Promise<{ storeId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export const metadata: Metadata = { robots: NO_INDEX }

// A preview is one merchant's draft behind a short-lived token: never cached.
export const dynamic = 'force-dynamic'

/**
 * The checkout editor's preview (admin Settings → Checkout → Customize): the real checkout form
 * with this store's settings, ways to pay and policies, over a sample cart of its own products.
 * Only with a preview token the admin signed for this store; the admin then posts its unsaved
 * branding (`CheckoutPreview`). Outside `/checkout` on purpose: checkout refuses every frame
 * (D-01), and this page takes no order.
 */
export default async function CheckoutPreviewPage({ params, searchParams }: Props) {
  const { storeId } = await params
  const token = (await searchParams)[THEME_PREVIEW_PARAM]
  const secret = settingsSecret()
  if (
    typeof token !== 'string' ||
    !secret ||
    !verifyThemePreviewToken({ secret, storeId, token })
  ) {
    notFound()
  }
  const [cart, methods, settings, policies, look, methodRules, countries, signIn, theme] =
    await Promise.all([
      inStore(storeId, (tx) => checkoutPreviewCart(tx, storeId)),
      inStore(storeId, (tx) => storeCheckoutMethods(tx, storeId)),
      inStore(storeId, (tx) => storeCheckoutSettings({ tx, storeId })),
      inStore(storeId, (tx) => publishedPolicyLinks({ tx, storeId })),
      inStore(storeId, (tx) => storeCheckoutLook({ tx, storeId })),
      inStore(storeId, (tx) => storePaymentMethodRules(tx, storeId)),
      inStore(storeId, (tx) => storeCheckoutCountries(tx)),
      storeSignIn(storeId),
      inStore(storeId, (tx) => liveThemeSettings(tx, storeId)),
    ])
  // What the checkout shows without a branding logo: our theme's, else an imported theme's.
  const themeLogoUrl = theme.brand.logo?.url ?? (await liveLiquidLogoUrl(storeId))
  const adminOrigin = new URL(loadEnv(process.env).ADMIN_URL).origin

  return (
    <>
      <PageStyles page="page:checkout-preview" />
      <CheckoutPreview
        adminOrigin={adminOrigin}
        themeLogoUrl={themeLogoUrl}
        form={{
          cart,
          methods,
          discount: null,
          settings,
          policies,
          look: { ...look, logoUrl: look.logoUrl ?? themeLogoUrl },
          methodRules,
          countries,
          defaultCountry: 'IN',
          text: checkoutTextFor(settings.content, 'en'),
          signIn: { methods: signIn.methods, checkout: 'guest', options: signIn.options },
        }}
      />
    </>
  )
}
