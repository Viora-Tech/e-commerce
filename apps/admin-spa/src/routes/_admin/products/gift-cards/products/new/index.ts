import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/products/gift-cards/products/new/loading'
import GiftCardProductForm from '@/components/gift-cards/gift-card-product-form'

export const Route = createFileRoute('/_admin/products/gift-cards/products/new/')({
  head: () => ({ meta: [{ title: 'Create gift card product' }] }),
  pendingComponent: Pending,
  component: GiftCardProductForm,
})
