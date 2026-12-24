import { createFileRoute } from '@tanstack/react-router'
import WeightDisputesPage from '@/components/shipments/weight-disputes-page'
import { courierRechargesContent } from '@/data/courier-recharges'

export const Route = createFileRoute('/_admin/orders/shipments/weight-disputes')({
  head: () => ({ meta: [{ title: courierRechargesContent.disputes.title }] }),
  component: WeightDisputesPage,
})
