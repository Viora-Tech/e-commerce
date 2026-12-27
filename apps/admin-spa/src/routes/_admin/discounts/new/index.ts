import DiscountNewPage from '@spa/pages/discounts-area/discount-new-page'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/discounts/new/loading'

export const Route = createFileRoute('/_admin/discounts/new/')({
  head: () => ({ meta: [{ title: 'Create discount' }] }),
  pendingComponent: Pending,
  component: DiscountNewPage,
})
