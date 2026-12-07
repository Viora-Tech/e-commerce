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
 * short-lived); the storefront checks it before it draws anything unsaved. Opened from the theme
 * editor's page picker (`?from=`), its exit goes back to the theme editor.
 */
/** Only the theme editor may be the way back (the page picker's Checkout): never another site. */
const THEME_EDITOR = /^\/online-store\/themes\/[0-9a-f-]{36}\/editor(\?[^#]*)?$/i

type PageProps = { searchParams: Promise<{ from?: string | string[] }> }

export default async function Page({ searchParams }: PageProps) {
  const session = await getSession()
  if (!session) redirect(routes.login())
  const context = await serverContext()
  const theme = await call(appRouter.store.getTheme, undefined, { context }).catch(() => null)
  if (!theme) redirect(routes.settings.checkout())
  const from = (await searchParams).from
  const back = typeof from === 'string' && THEME_EDITOR.test(from) ? from : null
  return (
    <CheckoutEditor
      origin={await storefrontOrigin()}
      previewToken={theme.previewToken}
      backHref={back}
    />
  )
}
