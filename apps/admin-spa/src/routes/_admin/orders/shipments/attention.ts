import AttentionPage from '@spa/pages/orders-area/shipments-attention-page'
import { createFileRoute } from '@tanstack/react-router'
import { shipmentsContent } from '@/data/shipments'

export const Route = createFileRoute('/_admin/orders/shipments/attention')({
  head: () => ({ meta: [{ title: shipmentsContent.ndrSheet.title }] }),
  component: AttentionPage,
})
