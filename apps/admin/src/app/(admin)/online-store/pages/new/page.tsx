import type { Metadata } from 'next'
import PageForm from '@/components/online-store/page-form'
import { activeStoreName } from '@/lib/active-store-name'
import { appRouter, call, serverContext } from '@/lib/api'
import { storefrontOrigin } from '@/lib/storefront-origin'

export const metadata: Metadata = { title: 'Add page' }

/** Shopify's Add page: the page form with nothing in it; Save creates the page. */
export default async function Page() {
  const context = await serverContext()
  const [themes, storeName] = await Promise.all([
    call(appRouter.themes.list, undefined, { context }).catch(() => []),
    activeStoreName(),
  ])
  const live = themes.find((t) => t.role === 'main')
  const templates = live
    ? await call(appRouter.themes.templates.list, { themeId: live.id }, { context }).catch(() => [])
    : []
  return (
    <PageForm
      page={null}
      suffixes={templates.filter((t) => t.template === 'page' && t.suffix).map((t) => t.suffix)}
      storefrontOrigin={await storefrontOrigin()}
      storeName={storeName}
    />
  )
}
