import { createFileRoute } from '@tanstack/react-router'
import OrdersBulkLoader from '@/components/orders/bulk-edit/orders-bulk-loader'
import { ordersBulkEditContent } from '@/data/orders-bulk-edit'

export const Route = createFileRoute('/_admin/orders/bulk-edit')({
  head: () => ({ meta: [{ title: ordersBulkEditContent.title }] }),
  component: OrdersBulkLoader,
})
