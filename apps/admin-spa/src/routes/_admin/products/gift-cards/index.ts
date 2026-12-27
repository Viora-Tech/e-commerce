import { giftCardsListQuery } from '@spa/lib/products-extras-queries'
import GiftCardsListPage from '@spa/pages/products-area/gift-cards-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/products/gift-cards/loading'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/products/gift-cards/')({
  // The first page is read once, for the address the list opened on; the list fetches its own
  // rows as tabs and filters change.
  loader: ({ context, location }) =>
    storeGuard(() =>
      context.queryClient.ensureQueryData(giftCardsListQuery(location.search as SearchParams)),
    ),
  shouldReload: false,
  head: () => ({ meta: [{ title: 'Gift cards' }] }),
  pendingComponent: Pending,
  component: GiftCardsListPage,
})
