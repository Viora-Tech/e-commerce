import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import CheckoutEditor from '@/components/settings/checkout-editor'
import { appRouter, call, serverContext } from '@/lib/api'
import { getSession } from '@/lib/auth'
import { routes } from '@/lib/routes'
import { storefrontOrigin } from '@/lib/storefront-origin'

export const metadata: Metadata = { title: 'Customize checkout' }

/**
 * Settings → Checkout → Customize: the full-screen checkout editor over the store's real
 * checkout. The preview token is the theme editor's (`store.getTheme`: signed for this store,
 * short-lived); the storefront checks it before it draws anything unsaved.
 */
export default async function Page() {
  const session = await getSession()
  if (!session) redirect(routes.login())
  const context = await serverContext()
  const theme = await call(appRouter.store.getTheme, undefined, { context }).catch(() => null)
  if (!theme) redirect(routes.settings.checkout())
  return <CheckoutEditor origin={await storefrontOrigin()} previewToken={theme.previewToken} />
}
