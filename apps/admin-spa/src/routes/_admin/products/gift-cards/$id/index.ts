import { giftCardQuery } from '@spa/lib/products-extras-queries'
import GiftCardDetailPage from '@spa/pages/products-area/gift-card-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/products/gift-cards/[id]/loading'

export const Route = createFileRoute('/_admin/products/gift-cards/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const card = await context.queryClient.ensureQueryData(giftCardQuery(params.id))
      if (!card) throw notFound()
    }),
  head: () => ({ meta: [{ title: 'Gift card' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: GiftCardDetailPage,
})
