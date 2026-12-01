import type { Metadata } from 'next'
import PagesList from '@/components/online-store/pages-list'
import { appRouter, call, serverContext } from '@/lib/api'
import { storefrontOrigin } from '@/lib/storefront-origin'

export const metadata: Metadata = { title: 'Pages' }

export default async function Page() {
  const context = await serverContext()
  // Shopify's "Store access is restricted" banner; a failed read just leaves it off.
  const prefs = await call(appRouter.store.getPreferences, undefined, { context }).catch(() => null)
  return (
    <PagesList
      storefrontOrigin={await storefrontOrigin()}
      passwordOn={prefs?.password.enabled === true}
    />
  )
}
