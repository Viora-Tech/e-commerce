import { discountDetailQuery } from '@spa/lib/discounts-queries'
import DiscountDetailPage from '@spa/pages/discounts-area/discount-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(admin)/discounts/[id]/loading'
import Missing from '@/app/(admin)/discounts/[id]/not-found'

export const Route = createFileRoute('/_admin/discounts/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const discount = await context.queryClient.ensureQueryData(discountDetailQuery(params.id))
      if (!discount) throw notFound()
      return discount
    }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title || 'Discount' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: DiscountDetailPage,
})
