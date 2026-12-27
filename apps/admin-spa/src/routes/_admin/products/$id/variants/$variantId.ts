import { variantProductQuery } from '@spa/lib/products-queries'
import VariantRoutePage from '@spa/pages/products-area/variant-route-page'
import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/_admin/products/$id/variants/$variantId')({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(variantProductQuery(params.id)),
  // "60% / Black · Wooting 60HE" in the tab.
  head: ({ loaderData, params }) => {
    const variant = loaderData?.variants.find((v) => v.id === params.variantId)
    if (!loaderData || !variant) return { meta: [{ title: 'Variant' }] }
    const name = variant.optionValues.join(' / ') || loaderData.title
    return { meta: [{ title: `${name} · ${loaderData.title}` }] }
  },
  component: VariantRoutePage,
})
