import { giftCardTodayQuery } from '@spa/lib/products-extras-queries'
import GiftCardNewPage from '@spa/pages/products-area/gift-card-new-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/products/gift-cards/new/loading'

export const Route = createFileRoute('/_admin/products/gift-cards/new/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(giftCardTodayQuery())),
  head: () => ({ meta: [{ title: 'Create gift card' }] }),
  pendingComponent: Pending,
  component: GiftCardNewPage,
})
